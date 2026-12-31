# 渲染管线、24 小时动态时间与环境系统

> 文档数据戳：`v1.23.0` · 2026-12-31 · 完整技术与基准数据见 [docs/WEBGPU_ULTRA.md](../../docs/WEBGPU_ULTRA.md) · 自研神经超分/光线重构/神经插帧专题见 [CDI-nDLSS 2.2](CDI_NDLSS.md)。

[返回机制目录](README.md) · [CDI-nDLSS 2.2 百科](CDI_NDLSS.md) · [操作指南](../../docs/zh/OPERATIONS.md) · [English](../en/MECHANICS/RENDERING_AND_ENVIRONMENT.md)

## 四档画质体系

| 档位 | 渲染后端 | 主要特性 |
| --- | --- | --- |
| `standard` (`STD`) | WebGL2 | 基础光照、标准海面与低负载识别轮廓 |
| `high-quality` (`HIGH`) | **WebGPU (`High-WebGPU Base`)** / WebGL2 回退 | 检测到硬件 WebGPU 时自动启用轻量 `High-WebGPU Base`（`metalRough` MRT + `0.35×` 镜像 SSR + **`CDI-nDLSS 2.2` / `MFG`**，跳过重度 `EPIC` 专属通道）；无硬件支持或 CI/SwiftShader 自动安全回退至 WebGL2 High Quality |
| `webgpu-ultra` (`ULTRA`) | 原生 WebGPU + TSL | 零回读管线：`ClusteredLighting`、Bruneton 3-LUT、16×64 FFT 海洋、0.5× 平面水反、0.5× SSGI、4K `2×2` TileShadow、Froxel、131K 间接绘制粒子 |
| `webgpu-epic` (`EPIC`) | 原生 WebGPU + TSL | **North Atlantic Observatory**：需勾选风险确认框强开；**EPIC 物理光学**（Stochastic GGX SSR、2-bounce SSGI、3D 阴影体积光、Weighted Blended OIT、深度软粒子）、双轨超分（最高 `2.0× SSAA` 或 **`CDI-nDLSS 2.2`**）、4K HDR 银河天穹、8K `4×4` 阴影、128² 三级联 FFT、0.75× 5-tap 平面水反、24×40 体积云、160×90×64 Froxel、262K 粒子、2048px 舰船 PBR |

WebGPU 初始化失败或浏览器不支持时会自动安全回退至 WebGL2 High Quality 并明确上报诊断状态。

## EPIC 物理光学与双轨超分（v1.23.0）

- **随机 GGX 反射（Stochastic SSR）**：接入逐像素 `metalRough` MRT，湿润甲板、哑光海军灰舰桥与抛光雷达罩呈现截然不同的物理模糊反射。
- **多反弹 SSGI（`ReprojectedBeautyNode`）**：以上一帧重投影美颜缓冲喂入 `SSGINode`，实现 2-bounce 间接光。
- **真 3D 阴影射线步进体积光**：内置 `GodraysNode` + `BilateralBlurNode` + `depthAwareBlend`，直接采样 8K 阴影贴图；太阳出画后依然能在雷达桁架与云隙间投射真实 3D 光柱。
- **无序透明与深度软粒子**：`OITPassNode`（Weighted Blended OIT）+ `SoftParticles` 消除导弹尾烟、金属尘云与海面/船体交叠处的排序跳变与硬切边。
- **双轨超分与基准对比**：参考轨最高支持 **`2.0× SSAA`**（用于画质验收与截图）；性能轨搭载自研 **[CDI-nDLSS 2.2](CDI_NDLSS.md)**（反照率解调光线重构 + FP16 神经 TAAU `0.33×–0.62×` + `NFG1 v1` 神经多帧生成 `2×/3×/4×`）。
- **Phase 1 渲染与几何优化**：修复 `F-14A` 因天空/海面零法线 `normalize(vec3(0))` NaN 导致的锯齿黑边；`CG-57` `Mk 41` VLS 井盖升级为合批静态井口 + 脏标记 `InstancedMesh` 井盖；动态平面水反剔除高空飞机（`y > 35`）、高空导弹（`y > 40`）及远距舰艇细节（`> 220 m`）。

## 24 小时动态时间与夜间光照

源码：`src/visual/time-of-day-system.ts`、`src/visual/ship-nocturnal-lighting.ts`。

- 以北大西洋约 `62°N` 为基准在 `00:00–24:00` 间无缝循环插值太阳/月亮高度、色温、天空、海面散射、雾密度、曝光与舰船夜间灯光。
- **6 个快捷时段预设**：`05:30`（黎明）、`12:00`（正午）、`16:00`（黄金时刻，默认启动）、`18:45`（黄昏）、`19:45`（蓝调/极地暮光）、`00:30`（午夜）。
- **连续流速**：`0X / 1X / 60X / 360X`（默认 `60X`）。
- **舰载夜间照明与探照灯**：航行灯、舰桥红/暖光与飞行甲板灯随夜幕自动调节；**舰载探照灯默认关闭**，可在时间条点击 `BEAM: OFF/ON` 切换。
- **星空与银河**：参考现实星空维度生成高动态星野与银河带，EPIC 档升级为 `4096×2048` HDR 零回读天穹。

## 平面水反与海面

- WebGPU Ultra/EPIC 支持**实时平面水反（Planar Reflections）**与天空 LUT 混合，真实倒映舰体轮廓、爆炸火光、极光与银河。
- EPIC 档使用三级联 `16×128` radix-2 FFT 频谱与 5-tap 反射滤波，配合开尔文尾迹、命中水花环与三层体积云阴影。

## 自由镜头、纯赏景与摄影棚

- **右键自由环视 / 中键平移 / 左键绕舰仰望星空**
- **`V` 自由漫游镜头**（`WASD` + `Q/E` + `Shift`）
- **`H` 一键隐藏全部 UI**（顶部悬停唤出时间条）
- **`P` 摄影棚 Photo Studio**（WebGPU 下使用 `WebGPUPathTracer`；也是 GPU Timestamp Profiler 开关）

## 验证命令

`verify:webgpu-ultra`、`verify:webgpu-ultra-active`、`verify:webgpu-ssgi-tileshadow`、`verify:webgpu-water-reflections`、`verify:night-sky-milkyway`、`verify:time-of-day`、`verify:webgpu-epic-observatory`、`verify:epic-superres`、`verify:epic-round1`、`verify:cdi-ndlss`、`verify:camera-scenic-ui`。
