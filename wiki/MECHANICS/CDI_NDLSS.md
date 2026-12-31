# CDI-nDLSS 3.0-SR / 2.2 自研神经超分、光线重构与多帧生成

> 文档数据戳：`v1.23.0` + **`CDI-nDLSS 3.0-SR (NDS3 v1)`** · 2027-01-01 · 参考基准硬件：**`40 CU RDNA 3.5`**（本地） & **`NVIDIA Tesla T4`**（Colab 真实硬件 Vulkan WebGPU，无 `shader-f16` 路径验证） · 完整管线说明见 [docs/WEBGPU_ULTRA.md](../../docs/WEBGPU_ULTRA.md)。

[返回机制目录](README.md) · [渲染与环境](RENDERING_AND_ENVIRONMENT.md) · [🤗 模型权重 (Hugging Face)](https://huggingface.co/Kisara-Lab/CDI-nDLSS-2.2) · [English](../en/MECHANICS/CDI_NDLSS.md)

**CDI-nDLSS**（Coldwar Intercept neural DLSS）是项目在原生 WebGPU + WGSL `shader-f16` 管线上自研的实时神经渲染栈，覆盖**超分辨率（SR）**、**反照率解调时域光线重构（RR）**、**FP16 神经 TAAU（最低 `0.33× Extreme`）**与**解耦引擎引导神经多帧生成（`NFG1` MFG `2×/3×/4×`）**。

## 演进路线：`1.0 → 3.0-SR`

| 代际 | 核心架构 | 参数量 / 权重体积 | 关键突破 |
| --- | --- | --- | --- |
| **1.0** (`#161`) | 3 层残差 FP16 CNN + OIT Reactive Mask | 轻量初代模型 | Smart DRS、光流 FG `2×`、5 档缩放，EPIC 帧率提升 `3×–5.5×` |
| **2.0 / 2.1** (`#163`) | `NDS2 v3` 半分辨率 16ch DW-Sep U-Net | `2,692` / `5,416 B` | 原生 `enable f16;`、硬件双线性 8ch 引导纹理、SR 提速 **`7.6×–9.6×`**（`1080p`: `11.48 → 1.32–1.39 ms`） |
| **2.2-A** (`#163`) | `NDS2 v4` 反照率解调时域光线重构 | 迭代升级 | 解调原始 `SSGINode`/`SSRNode` 探针，5-tap Karis SSR 萤火虫钳制消除暗甲板白点 |
| **2.2-B** (`#163`) | **`NDS2 v5` FP16 神经 TAAU + `Extreme 0.33×`** | **`4,896` / `9,824 B`** | 5-tap Catmull-Rom + `3×3` YCoCg 方差钳制 + `12→8→2` 学习门控 + Halton(2,3) 抖动 |
| **2.2-C** (`#163`) | **`NFG1 v1` 解耦神经 MFG (`2×/3×/4×`)** | **`1,600` / `3,232 B`** | 半分辨率光流/遮挡细化 + 全分辨率深度保护合成 + 亮度主控残差与色差约束 |
| **3.0-SR** (本轮) | **`NDS3 v1` 4 层移位窗口 FlashAttention Transformer + SPADE/FiLM** | **`131,800` / `263,632 B`** | WebGPU `STORAGE` 缓冲、向量化 `8×8` 窗口注意力（`≤ 16 KB` 共享内存）、`0.25× Hyper-Extreme`、全 WebGPU 三档打通、`Generative / Faithful` 双风格单权重切换 |

---

## `CDI-nDLSS 3.0-SR`（`NDS3 v1`，对标 DLSS 4.5 第二代 Transformer）

- **源码与权重**：`src/visual/webgpu-cdi-ndlss3.ts`、`public/models/cdi-ndlss3-f16.bin`（**`263,632 B`**，**`131,800` FP16 参数**）、`public/models/cdi-ndlss3-meta.json`
- **共存与回退**：默认启用 `3.0-SR`（`?ndlssGen=3`），保留 `2.2`（`NDS2 v5`，`4,896` 参数，`?ndlssGen=2`）作为轻量极速档与自动回退；MFG 沿用现有 `NFG1 v1`（`2×/3×/4×`）。
- **核心架构**：
  1. **Pass 0（`NEURAL_TAAU`）**：5-tap Catmull-Rom + `3×3` YCoCg 方差钳制 + `12→16→2` 学习门控，新增 **`cdi-ndlss-hyper-extreme` (`0.25×`，`93.75%` AI 像素)** 档位。
  2. **Pass 1–2（半/四分之一分辨率编码）**：`28 → 32`（`Direct HDR + 反照率解调 GI/AO + 5-tap Karis SSR + Albedo + Normal + metalRough + LinDepth + Velocity + Revealage + PrevLatent + [tierCond, styleCond]`）+ `3×3` DW-Sep 残差块 + 降采样至 `1/4`。
  3. **Pass 3–4（4 层 `8×8` 移位窗口 FlashAttention Transformer）**：`1/4` 分辨率 `2× (D=48, 4 Heads, d_h=12, FF=96)` + `1/8` 分辨率 `2× (D=64, 4 Heads, d_h=16, FF=128)`，交替 `(0,0)/(4,4)` 移位跨块通信；采用 `var<workgroup>` 打包 FP16 KV（严格 `≤ 16 KB` 核心上限）与 **向量化 `vec4<f32>` 在线 Softmax**（`Tesla T4` 无 `f16` 下实测耗时从 `31.36 ms` 腰斩至 **`14.18–23.09 ms`**）。
  4. **Pass 5（解码与多头输出）**：`1/8 → 1/4 → 1/2` 跳跃融合 + 拆分为 `4 + 1` 张存储纹理输出（严格兼容核心上限 `maxStorageTexturesPerShaderStage = 4`）。
  5. **Pass 6（全分辨率 G-Buffer SPADE/FiLM 亮度等比色度安全合成头）**：针对 `High/Ultra`（1 级联 `64²` FFT）与 `EPIC`（3 级联 `128²` FFT）海浪异相场景，采用**亮度等比缩放 + 比例色度安全钳制**（`maxChroma = min(0.032, liftedLum * 0.12)`）与 `sharpDelta × 1.35`，从数学上杜绝深水波谷 `G` 通道压负产生的品红斑。
- **训练与数据管线（全程 Colab `Tesla T4` 真实硬件 Vulkan WebGPU）**：
  - 采集脚本：`scripts/capture-cdi-ndlss3-dataset.mjs`（20 个多档对齐场景域 × 4 帧 × 3 档 = **240 组对齐序列**，覆盖全 24h 天光、三舰近景/雷达桁架/甲板、`F-14A` 与地平线，0 报错）。
  - 训练脚本：`scripts/train-cdi-ndlss3.py`（Stage 1 `1,000` 步重构/时域/色度/窗口接缝 TV 预热 + Stage 2 `1,000` 步 **G-Buffer 物理微细节教师 + 真实 `VGG19` 感知损失 + 多尺度 Spectral-Norm PatchGAN + Faithful 锚点**）。
- **Colab `Tesla T4`（`arch: "turing"`, `f16: false`）实机 WebGPU 验证数据**：

| 测试维度 | 对比基线 | **`CDI-nDLSS 3.0-SR`** | 备注 |
| --- | ---: | ---: | --- |
| `High-WebGPU 0.62×` → `EPIC 2.0×` | Native `19.33 dB` / `2.2` `19.95 dB` | **`19.90 dB`**（`+0.57 dB` vs Native） | 零品红斑、零 `8×8` 窗口缝；受 `0.62×` 与比例色度保护影响，远景高光略软于原生 |
| `EPIC 0.62×` → `EPIC 2.0×` | `2.2` `21.76 dB` | Faithful **`22.23 dB`** / Gen **`22.55 dB`**（**`+0.79 dB`** vs `2.2`） | 黄昏海面曝光与质感显著贴近 `GT` |
| `EPIC 0.25× Hyper-Extreme` | TAAU `0.25×` 满屏摩尔纹 | **`3.0-SR Gen` 零棋盘格/摩尔纹** | `93.75%` AI 像素重绘海面与舰体 |
| 留出验证集 (`stage2`, `high/ultra/epic`) | Raw `21.156 / 24.278 / 26.113` | **`21.416 / 24.259 / 26.153 dB`** | 全部 3 档 `0.25×–0.62×` 正向收敛（`epic` 全正，`high` 全 `+0.26~+0.30 dB`） |
| 回归验证（`verify-cdi-ndlss3.mjs` / `verify-cdi-ndlss.mjs`） | 0 报错门禁 | **`passed: true`（0 console/page errors）** | 验证 `v3` 默认 `131,800`、`v2` 回退 `4,896`、`0.25×`、`MFG 2×/3×/4×`、`cutGuard` |

![CDI-nDLSS 3.0-SR 低档升舱对比 (High-WebGPU -> EPIC 2.0x SSAA)](../assets/rendering/cdi-ndlss3-lowtier-lift.png)

![CDI-nDLSS 3.0-SR Ultra 升舱与 0.25x Hyper-Extreme 对比](../assets/rendering/cdi-ndlss3-ultra-and-hyper.png)

![CDI-nDLSS 3.0-SR 2.2 vs Faithful vs Generative 对比](../assets/rendering/cdi-ndlss3-style-ab.png)

![CDI-nDLSS 3.0-SR 2.5x 桅杆桁架与海面细节特写](../assets/rendering/cdi-ndlss3-zoom-detail.png)

---

## 端到端计算图

```mermaid
flowchart LR
  G["G-Buffer / Velocity / Depth / metalRough MRT"] --> RR["2.2-A 光线重构 (反照率解调 + 5-tap Karis)"]
  P["原始 SSGI / SSR 探针"] --> RR
  RR --> TAAU["2.2-B 神经 TAAU (NDS2 v5, FP16 Catmull-Rom + YCoCg)"]
  G --> TAAU
  OIT["OIT Revealage 反应掩码"] --> TAAU
  TAAU --> REAL["实时帧输出 (0.33x-1.0x -> 100%)"]
  REAL --> NFG["2.2-C NFG1 v1 神经 MFG (半分辨率光流 + 深度保护合成)"]
  G --> NFG
  NFG --> OUT["2x / 3x / 4x 帧序列 (含切镜保护)"]
```

## 三大核心模块技术细节

### 2.2-A：反照率解调时域光线重构（Ray Reconstruction）

- **源码**：`src/visual/webgpu-cdi-ndlss2.ts`、`src/visual/webgpu-postprocessing.ts`
- **原理**：在 `EPIC` / `High-WebGPU Base` 下将低采样率 `SSGINode` 与 `SSRNode` 探针按表面反照率（albedo）解调，绕开高开销的双边/递归去噪环节，直接在 `NDS2` 网络内完成时域融合与高频几何保留。
- **5-tap Karis/邻域 SSR 萤火虫钳制**：在 `UP_FUSE` 阶段与 PyTorch 训练器中同步加入 5-tap 邻域钳制，彻底消除 1-spp `stochasticSsrNode` 在暗色钢制甲板上的孤立白点噪声。
- **风格预设**：支持 `neutral`（中性还原）与 `enhanced`（默认，强化金属/海面微反差），可通过 `#sbCdiNdlssStyle` 或 `?ndlssStyle=neutral|enhanced` 实时切换。

![CDI-nDLSS 2.2-A 光线重构与暗甲板去萤火虫对比](../assets/rendering/cdi-ndlss22-rr-ab.png)

### 2.2-B：FP16 神经 TAAU 与 `Extreme 0.33×`（`NDS2 v5`）

- **权重文件**：`public/models/cdi-ndlss2-f16.bin`（`9,824 B`，`4,896` 参数，FP16 打包至 `612 × vec4<u32>` 常量缓冲）
- **关键算子**：
  - `Halton(2,3)` 亚像素相机抖动（`±0.375 px` via `camera.setViewOffset`）与内部渲染分辨率 `fgCaptureRT`。
  - `NEURAL_TAAU` 通道采用 **5-tap Catmull-Rom** 当前帧/历史帧重采样（替代双线性模糊），结合 `3×3` YCoCg 邻域方差钳制抑制拖影。
  - 轻量学习门控（`12 → 8 → 2`）动态平衡高频细节保留与抗锯齿权重，并对舰体轮廓与雷达桁架施加克制的微锐化。
- **档位与 Smart DRS**：支持 `cdi-ndlss-balanced` (`0.62×`)、`cdi-ndlss-performance` (`0.54×`)、`cdi-ndlss-ultraperf` (`0.45×`)、**`cdi-ndlss-extreme` (`0.33×`)** 及 `cdi-ndlss-auto` 动态分辨率缩放。

![CDI-nDLSS 2.2-B 神经 TAAU 0.33x / 0.45x / 0.62x 对比](../assets/rendering/cdi-ndlss22-taau-scales.png)

### 2.2-C：解耦引擎引导神经多帧生成（`NFG1 v1`）

- **源码**：`src/visual/webgpu-cdi-ndlss-fg.ts`
- **权重文件**：`public/models/cdi-ndlss-fg-f16.bin`（`3,232 B`，`1,600` 参数，FP16 打包至 `200 × vec4<u32>` 常量缓冲）
- **管线设计**：
  - **半分辨率流场/遮挡网络**（`NFG_ENC` → `NFG_D1` → `NFG_D2` → `NFG_HEAD`）：结合前后帧颜色、深度与引擎精确运动矢量输出残差光流、置信度与遮挡引导图；残差光流严格钳制在 **`±0.012`**，避免细鞭状天线与雷达罩在高角速度甩镜下撕裂。
  - **全分辨率深度保护合成**（`NFG_WARP_SYNTH`）：接入 `prevDepth`/`curDepth` 精确深度跳变与出界保护（`edgeGuard`），同时采用亮度主控混合 + 幅值收敛残差（`0.14`）及 OIT 反应掩码抑制绿/品红边缘伪影。
  - **回退与切镜保护**：支持 `2× / 3× / 4×`（`t ∈ {0.25, 0.50, 0.75}`），切镜时自动触发 `fgCutGuard` 直出真实帧；权重加载失败或传入 `?mfgMode=classic` 时无缝切换至经典双向光流实现。

![CDI-nDLSS 2.2-C NFG1 v1 vs Classic MFG 4x 快速甩镜对比](../assets/rendering/cdi-ndlss22-nfg1-vs-classic.png)

## 离线训练与数据管线

| 模块 | 数据采集脚本 | 训练脚本 | 损失函数与训练设置 |
| --- | --- | --- | --- |
| **`NDS2 v5` (SR/RR/TAAU)** | `scripts/capture-cdi-ndlss22-dataset.mjs`（10 域 × 4 帧 = 120 组） | `scripts/train-cdi-ndlss22-v5.py` | 4 帧 BPTT，720 步热启动，`Charbonnier L1 + 0.25 MS-SSIM + 0.35 Sobel + 0.15 Temporal` |
| **`NFG1 v1` (Neural MFG)** | `scripts/capture-cdi-ndlss-fg-dataset.mjs`（10 组动态 5 帧序列） | `scripts/train-cdi-ndlss-fg.py` | 可微 `F.grid_sample`，480 步，`Charbonnier L1 + 0.25 MS-SSIM + 0.35 Sobel + 0.20 c_loss`（色差惩罚） |

## 画质指标与 `40 CU RDNA 3.5` 实测性能

### 训练 / 实机画质指标

| 模型 / 指标 | 数值 | 对比基线 |
| --- | ---: | --- |
| `NDS2 v5` 留出集 `0.62×` PSNR | **`30.329 dB`** | `+0.913 dB` vs Raw |
| `NDS2 v5` 留出集 `Extreme 0.33×` PSNR | **`30.108 dB`** | — |
| `NDS2 v5` `High → EPIC` 泛化 PSNR | **`23.877 dB`** | `+0.476 dB` vs Raw |
| 实机 `Extreme 0.33×` vs 回退 TAAU `0.45×` | **`20.64 dB`** | **`+1.54 dB`** vs `19.10 dB`（像素渲染量约减半） |
| `NFG1 v1` 留出集 `t = 0.25` PSNR | **`19.528 dB`** | `+0.378 dB` vs Classic `19.150 dB` |
| `NFG1 v1` 留出集 `t = 0.50` PSNR | **`19.773 dB`** | **`+1.243 dB`** vs Classic `18.530 dB` |
| `NFG1 v1` 留出集 `t = 0.75` PSNR | **`19.783 dB`** | `+0.969 dB` vs Classic `18.814 dB` |
| `NFG1 v1` 三相位平均增益 | **`+0.864 dB`** | vs Classic 引擎速度插值 |

### 单通道 GPU 耗时预算（`40 CU RDNA 3.5`）

| 指标 | 硬预算 | `720p` | `1080p` | `1440p` |
| --- | --- | ---: | ---: | ---: |
| `gpuNdlssSrMs` (`2.2-A/B`, `NDS2 v5`) | `1080p ≤ 2.5 ms` / `1440p ≤ 4.5 ms` | `0.69–0.89 ms` | **`1.60–1.95 ms`** | **`3.03–3.16 ms`** |
| `gpuNdlssFgMs` (`2.2-C`, `NFG1 v1`) | `1080p ≤ 1.5 ms` / `1440p ≤ 2.5 ms` | `0.40–0.47 ms` | **`0.93–1.22 ms`** | **`1.79–2.28 ms`** |

### `720p / 1080p / 1440p` 稳态 FPS（Avg / Med FPS，零报错）

| 模式 | `720p` | `1080p` | `1440p` |
| --- | ---: | ---: | ---: |
| `High-WebGPU` Native (`1.00×`) | `47.0 / 50.0` | `54.9 / 50.0` | `45.3 / 50.0` |
| `High-WebGPU` + SR `0.62×` | `55.7 / 50.0` | `54.9 / 50.0` | `48.1 / 50.0` |
| `High-WebGPU` + SR + `MFG 2×` | `77.1 / 100.0` | `58.0 / 50.3` | `64.4 / 50.5` |
| `High-WebGPU` + SR + `MFG 3×` | `83.9 / 100.0` | `73.4 / 100.0` | `84.0 / 100.0` |
| `High-WebGPU` + SR + `MFG 4×` | `87.1 / 100.0` | `77.0 / 100.0` | `81.0 / 100.0` |
| `EPIC` Native (`1.00×`) | `35.0 / 33.3` | `23.3 / 25.0` | `26.5 / 25.0` |
| `EPIC` + SR Bal `0.62×` | `34.0 / 33.3` | `27.3 / 25.1` | `32.1 / 33.3` |
| `EPIC` + SR UltraPerf `0.45×` | `46.1 / 50.0` | `36.8 / 33.4` | `31.8 / 33.3` |
| `EPIC` + SR Extreme `0.33×` | `43.8 / 50.0` | `28.9 / 33.3` | `33.0 / 33.3` |
| `EPIC` + SR Extreme `0.33×` + `MFG 2×` | `61.0 / 99.0` | `56.6 / 50.3` | `55.3 / 50.3` |
| `EPIC` + SR Bal `0.62×` + `MFG 2×` | `60.3 / 50.3` | `46.5 / 98.0` | `45.2 / 49.8` |
| `EPIC` + SR Bal `0.62×` + `MFG 3×` | `69.1 / 100.0` | `62.7 / 99.0` | `57.3 / 99.0` |
| `EPIC` + SR Bal `0.62×` + `MFG 4×` | `72.3 / 100.0` | `69.1 / 100.0` | `63.5 / 99.0` |

> 上述数据采自无头 Chromium `bench-final.mjs`，受 25/33/50/100 FPS 离散帧桶与长循环热波动影响；在单跑 `compare-mfg-22c.mjs` 的 `MFG 4×` 场景下，`NFG1 v1` 耗时为 `720p: 0.42 ms` / `1080p: 0.93 ms` / `1440p: 1.92 ms`。

## URL A/B 开关、遥测键与验证命令

- **URL 参数**：`?upscaler=cdi-ndlss|traa|taau|fsr1`、`?ndlssGen=3|2`、`?scale=0.25~1.0`、`?ndlssFg=off|2x|3x|4x`、`?ndlssStyle=generative|faithful`（兼容 `enhanced|neutral`）、`?rrBypass=1`、`?taauFallback=1`、`?mfgMode=classic`、`?gpuStats=on`
- **关键 `#scene` dataset 遥测**：`data-web-gpu-cdi-ndlss`、`data-web-gpu-cdi-ndlss-ver` (`v3 | v2`)、`data-web-gpu-cdi-ndlss-gen` (`3 | 2`)、`data-web-gpu-cdi-ndlss-params` (`131800 | 4896`)、`data-web-gpu-cdi-ndlss-weights` (`trained-f16-bin`)、`data-web-gpu-cdi-ndlss-rr` (`on`)、`data-web-gpu-cdi-ndlss-taau` (`neural`)、`data-web-gpu-cdi-ndlss-style` (`generative | faithful`)、`data-web-gpu-cdi-ndlss-fg-backend` (`neural-nfg1 | classic | off`)、`data-web-gpu-cdi-ndlss-fg-mode`、`data-gpu-ndlss-sr-ms`、`data-gpu-ndlss-fg-ms`
- **验证命令**：`npm run verify:cdi-ndlss3`（生成 4 张无遮挡对比图与 PSNR 报告）及 `npm run verify:cdi-ndlss`（断言 `v3` 默认 `131800`、`v2` 回退 `4896`、`0.25×` Hyper-Extreme、`MFG 2×/3×/4×`、`fgCutGuardTriggered=true` 与零报错）。
