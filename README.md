# NTU Intercept

**冷战海空联合交战与导弹拦截 3D 沙盘** —— 从雷达探测、航迹质量、数据链与火控授权，到逐单元实体发射器、分阶段制导、电子战、3D 战损与 AAR/Tacview 复盘，整条交战因果链均可观察、可审计。

> 当前版本：**`v1.23.0`** · 核对日期：2026-12-31 · 基准显卡：**`40 CU RDNA 3.5`**。<br>
> `package.json` 与网页 HUD 同步显示 `V1.23.0`；完整变更见 [CHANGELOG](CHANGELOG.md)。

## 在线演示

### [▶ 立即运行 NTU Intercept](https://kisara-lab.github.io/game-coldwar-intercept/)

无需安装，推荐使用桌面版 Edge 或 Chrome；首次加载及着色器编译需数秒。性能有限时使用 High 画质，WebGPU Ultra 与 EPIC 属于实验性高负载路径（支持自动安全回退至 WebGL2）。

[English](README_EN.md) · [中文 Wiki](wiki/README.md) · [English Wiki](wiki/en/README.md) · [🤗 Hugging Face (CDI-nDLSS 2.2)](https://huggingface.co/Kisara-Lab/CDI-nDLSS-2.2) · [🤗 Hugging Face (Acommander-v1)](https://huggingface.co/Kisara-Lab/Acommander-v1) · [Latest Release](https://github.com/Kisara-Lab/game-coldwar-intercept/releases/latest) · [变更清单](CHANGELOG.md)

![USS Long Beach CGN-9 EPIC + CDI-nDLSS 2.2](readme-epic-ndlss22-hero.png)

*`EPIC • North Atlantic Observatory` + `CDI-nDLSS 2.2`（`0.62×` 光线重构 + 神经 TAAU）黄金时刻实机验证画面。项目使用真实舰机名称构建时代背景，所有性能参数均经游戏化缩放。*

---

## v1.23.0 核心升级

- **自研神经渲染栈 [`CDI-nDLSS 3.0-SR / 2.2`](wiki/MECHANICS/CDI_NDLSS.md)**（`#161` / `#163` / 本轮）
  - **3.0-SR（`NDS3 v1`，`131,800` FP16 参数，`263,632 B`）**：WebGPU `STORAGE` 缓冲、4 层 `8×8` 移位窗口 FlashAttention Transformer（向量化 `vec4<f32>`、`≤ 16 KB` 共享内存）+ 全分辨率 G-Buffer SPADE/FiLM 亮度等比色度安全合成头，打通 `High-WebGPU / Ultra / EPIC` 三档并新增 **`0.25× Hyper-Extreme`** 与单权重 **`Generative / Faithful`** 切换（保留 `2.2` 作为轻量极速档/回退）。
  - **2.2-A 光线重构（RR）**：反照率解调 `SSGINode`/`SSRNode` 探针 + 5-tap Karis SSR 萤火虫钳制，消除暗甲板孤立白点噪声，支持 `neutral / enhanced` 风格。
  - **2.2-B FP16 神经 TAAU + `Extreme 0.33×`（`NDS2 v5`，`4,896` 参数）**：5-tap Catmull-Rom 重采样、`3×3` YCoCg 方差钳制、`12→8→2` 学习门控与 Halton(2,3) 抖动；实机 `Extreme 0.33×` 较回退 TAAU `0.45×` 高 **`+1.54 dB`**。
  - **2.2-C 解耦神经多帧生成 `NFG1 v1`（`1,600` 参数，`2×/3×/4×`）**：精确深度遮挡保护、`±0.012` 残差流钳制与亮度主控色差约束；验证集三相位平均较经典速度插值 **`+0.864 dB`**（`t=0.50` **`+1.243 dB`**）。
- **EPIC 第一轮物理光学与双轨超分**（`#159` / `#160`）：Stochastic GGX SSR（逐像素 `metalRough` MRT）、2-bounce SSGI（`ReprojectedBeautyNode`）、3D 阴影射线步进 `GodraysNode`、Weighted Blended OIT + 深度软粒子，参考轨最高支持 **`2.0× SSAA`**。
- **轻量 `High-WebGPU Base` 与 Phase 1 优化**（`#163`）：硬件 WebGPU 环境下 `high-quality` 自动启用轻量原生 WebGPU（无支持/CI 安全回退 WebGL2）；修复 `F-14A` 零法线黑边、`CG-57` `Mk 41` VLS 井盖 `InstancedMesh` 合批、动态平面水反剔除与 `gpuNdlssFgMs` 探针回读。
- **保留全部 v1.22 核心内容**：24 小时动态时间与 4K 银河星空、三舰独立高精 CAD 建模（4 档 LOD）与 3D 实体战损、分发射器发射特效、4 款空想武器（`P-95 Hailstorm` / `P-98 Flashveil` / `P-105 Sidestep` / `RIM-165`）、沉浸式任务大厅、自由镜头 (`V`) / 隐藏 UI (`H`) / 摄影棚 (`P`) 与可视化场景编辑器（`scenario-editor.html`）。

---

## 画质档位与 `40 CU RDNA 3.5` 基准摘要

| 档位 | 渲染后端 | 核心特性 |
| --- | --- | --- |
| `standard` (`STD`) | WebGL2 | 基础光照、标准海面与低负载识别轮廓 |
| `high-quality` (`HIGH`) | **`High-WebGPU Base`** / WebGL2 回退 | `metalRough` MRT + `0.35×` 镜像 SSR + **`CDI-nDLSS 2.2` / `MFG`**（无支持自动回退 WebGL2） |
| `webgpu-ultra` (`ULTRA`) | 原生 WebGPU + TSL | `ClusteredLighting`、Bruneton 3-LUT、16×64 FFT、0.5× 平面水反、0.5× SSGI、4K 阴影、Froxel、131K 粒子 |
| `webgpu-epic` (`EPIC`) | 原生 WebGPU + TSL | **物理光学全家桶**、双轨超分（`2.0× SSAA` / **`CDI-nDLSS 2.2`**）、4K 银河、8K 阴影、128² 三级联 FFT、262K 粒子（需风险确认） |

| 指标（`40 CU RDNA 3.5`，0 报错） | 硬预算 | `720p` | `1080p` | `1440p` |
| --- | --- | ---: | ---: | ---: |
| `gpuNdlssSrMs` (`NDS2 v5`, 2.2-A/B) | `1080p ≤ 2.5 ms` / `1440p ≤ 4.5 ms` | `0.69–0.89 ms` | **`1.60–1.95 ms`** | **`3.03–3.16 ms`** |
| `gpuNdlssFgMs` (`NFG1 v1`, 2.2-C) | `1080p ≤ 1.5 ms` / `1440p ≤ 2.5 ms` | `0.40–0.47 ms` | **`0.93–1.22 ms`** | **`1.79–2.28 ms`** |
| `High-WebGPU` + SR + `MFG 4×` (Avg/Med FPS) | — | `87.1 / 100.0` | `77.0 / 100.0` | `81.0 / 100.0` |
| `EPIC` + SR Extreme `0.33×` + `MFG 2×` | — | `61.0 / 99.0` | `56.6 / 50.3` | `55.3 / 50.3` |
| `EPIC` + SR Bal `0.62×` + `MFG 4×` | — | `72.3 / 100.0` | `69.1 / 100.0` | `63.5 / 99.0` |

> 完整 13 档 FPS 矩阵、对比截图与架构图见 [CDI-nDLSS 2.2 百科](wiki/MECHANICS/CDI_NDLSS.md) 与 [docs/WEBGPU_ULTRA.md](docs/WEBGPU_ULTRA.md)。

---

## 为什么值得看 & 真实性边界

![舰队实体发射验证](verification-fleet-launch-cycle.png)

*多舰防空实体发射验证：附属舰必须通过本舰航迹、弹药、发射单元和物理离架流程，禁止由旗舰或协调器旁路生成导弹。*

1. 武器在导引头捕获前只使用观测航迹或数据链更新，不直接读取目标真值。
2. Link 11/16 提示本身不自动授予舰载武器开火权。
3. 舰队协调器只能分配任务，不能扣弹、占用发射器或生成导弹。
4. 舰载 SAM 必须经过本舰火控、弹药、通道和 Mk 10/Mk 41 状态机后物理离架。
5. 只有物理离架后才记录 `weapons-away`，并进入 AAR 与 Tacview ACMI。
6. 每艘舰、每架飞机、每枚导弹和每个诱饵都是独立实体（暴露 **428 个运行时诊断字段**）。

## 当前能力矩阵

| 状态 | 能力 |
| --- | --- |
| **Stable** | 核心模拟回路、雷达航迹、舰载防空、实体发射器、ECM/诱饵、AAR/ACMI、可视化场景编辑器、沉浸式任务大厅 |
| **Optional** | 多舰编队、联合空战、AEW/GCI、Link 11/16、年代限制 CEC、ARM/SEAD、4 款空想武器（`P-95 / P-98 / P-105 / RIM-165`） |
| **Experimental** | `High-WebGPU Base`、WebGPU Ultra、`EPIC • North Atlantic Observatory`、物理光学全家桶、`CDI-nDLSS 2.2`（RR / 神经 TAAU / `NFG1` MFG）、4K 银河、三级联 FFT、摄影棚 (`P`) |

## 快速开始

要求 Node.js 20.19+ 或 22.12+。

```bash
npm install
npm run dev                  # http://127.0.0.1:5173/
npm run build                # tsc + vite build + verify:seo:built
npm run verify:cdi-ndlss     # CDI-nDLSS 2.2 端到端 WebGPU 与画质验证
npm run verify:docs          # 本地文档链接与图片校验
```

## 推荐入口

| 目标 | 文档 |
| --- | --- |
| 自研神经超分、光线重构与神经多帧生成 | [CDI-nDLSS 2.2 百科](wiki/MECHANICS/CDI_NDLSS.md) · [WEBGPU_ULTRA.md](docs/WEBGPU_ULTRA.md) |
| 红方神经协调指挥与无头推演引擎 | [Acommander v1 百科](wiki/MECHANICS/ACOMMANDER.md) · [🤗 Hugging Face (Acommander-v1)](https://huggingface.co/Kisara-Lab/Acommander-v1) |
| 渲染画质、物理光学、24h 时间与星空/水反 | [渲染与环境百科](wiki/MECHANICS/RENDERING_AND_ENVIRONMENT.md) |
| 立即试玩并了解镜头、控制和 AAR | [在线演示](https://kisara-lab.github.io/game-coldwar-intercept/) · [操作指南](docs/zh/OPERATIONS.md) |
| 使用可视化场景编辑器与 JSON 想定 | [场景编辑器百科](wiki/SCENARIOS/SCENARIO_EDITOR.md) · [场景平台文档](docs/zh/SCENARIO_SYSTEM.md) |
| 理解 OODA、传感器、制导、电子战和毁伤 | [机制手册](docs/zh/SIMULATION.md) · [机制 Wiki](wiki/MECHANICS/README.md) |
| 查看舰船、飞机和每型导弹参数 | [平台目录](wiki/PLATFORMS/README.md) · [导弹参数总表](wiki/WEAPONS/MISSILE_PARAMETERS.md) |
| 研究遥测、AAR、Tacview 与架构边界 | [遥测与分析](docs/zh/TELEMETRY.md) · [架构与扩展](docs/zh/ARCHITECTURE.md) · [ARCHITECTURE.md](ARCHITECTURE.md) |
| 运行回归测试或查看发布记录 | [验证与发布](docs/zh/VERIFICATION.md) · [CHANGELOG](CHANGELOG.md) |

## 源码地图

```text
src/
  air/             空中平台、飞行动力学、AI、传感器、武器、AEW 与模型资产
  fleet/           舰队、编队、Link 11、指挥与任务分配
  ships/           独立舰艇运行时、传感器、武器、ECM、CIWS 与毁伤
  ship-defense/    通用舰载交战、目标、发射器和视觉运行时
  datalink/        Link 11、Link 16、年代配置与可观测性
  cec/             独立测量融合、协方差、网络与交战支持
  defense/         共享目标源、观测选择与交战结算
  sensors/         被动 IRST/ESM
  arm/             辐射源、寻的与 SEAD
  radar/           视距、RCS、单位换算与搜索多普勒过滤
  tracks/          航迹冲突融合
  soviet-c2/       苏联 GCI、海上目标指示和齐射协调
  threats/         反舰导弹目录及模型（含空想武器）
  scenarios/       场景数据
  scenario-system/ 版本化 JSON、编译、会话、目标、引导与指令
  space-weather/   空间天气时序、区域与传播影响
  environment/     天气锋面
  lost-comms/      失联恢复条令
  audio/           动态配乐与主题音轨
  platforms/       敌方平台目录、模型与执行
  surface/         水面资产画廊
  aar/             AAR、ACMI 记录与下载
  editor/          可视化场景编辑器（画布、历史栈、存储、属性与触发器）
  models/          程序化舰船（models/ships/* 独立 CAD + 4 档 LOD）、飞机和武器模型
  visual/          WebGPU Ultra/EPIC 物理光学、CDI-nDLSS 2.2 (NDS2 v5 + NFG1 v1)、FFT 海洋与水反、4K 银河、24h 时间、实体战损与发射特效
  main.ts          场景装配、帧循环、UI 与兼容桥接
  input.ts         输入目标判断与快捷键保护
public/models/     FP16 神经权重（cdi-ndlss2-f16.bin / cdi-ndlss-fg-f16.bin）
scripts/           逻辑、浏览器、数据集采集、PyTorch 训练与回归验证
docs/              架构、机制、场景、雷达、WebGPU 与验证文档
wiki/              中英文机制、CDI-nDLSS、平台、武器和场景百科
```

## 许可

项目使用 [PolyForm Noncommercial License 1.0.0](LICENSE)，允许学习、研究和非商业用途，禁止未经许可的商业使用。
