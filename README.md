# NTU Intercept

## v1.22.0：WebGPU EPIC 天文观测、独立舰船 CAD 建模、空想武器、任务大厅与场景编辑器

新增实验性 **`EPIC • North Atlantic Observatory`** 发烧画质（含风险确认强开）、**24 小时动态时间系统与真实银河星空**、**三舰独立高精 CAD 建模 + 4 档 LOD + 3D 实体战损与逐单元 VLS 破坏**、**分发射器家族发射特效与动画**、**4 款空想武器**（`P-95 Hailstorm` / `P-98 Flashveil` / `P-105 Sidestep` / `RIM-165`）、**沉浸式左侧任务大厅 + 精简顶栏 `MORE ▾`**、**自由镜头 (`V`) / 右键自由环视 / 一键赏景隐藏 UI (`H`) / 摄影棚 (`P`)**，以及全功能**可视化场景编辑器**（`scenario-editor.html`）。完整变更见 [CHANGELOG](CHANGELOG.md)。

**冷战海空联合交战与导弹拦截 3D 沙盘。** 从雷达探测、航迹质量、数据链和火控授权，到实体发射器、分阶段制导、电子战、毁伤与 AAR，整条交战链都可以观察和复核。

> 当前版本：**`v1.22.0`** · 核对日期：2026-12-27。<br>
> `package.json` 与网页 HUD 同步显示 `V1.22.0`；详细变更见 [CHANGELOG](CHANGELOG.md)。

## 在线演示

### [▶ 立即运行 NTU Intercept](https://cwi.kisara.info)

无需安装。推荐使用桌面版 Edge 或 Chrome；首次加载及着色器编译可能需要数秒。性能有限时使用 High 画质，WebGPU Ultra、计算云和 FFT 海洋属于实验性高负载功能。

[English](README_EN.md) · [中文 Wiki](wiki/README.md) · [English Wiki](wiki/en/README.md) · [Latest Release](https://github.com/Sekai6/game-coldwar-intercept/releases/latest) · [变更清单](CHANGELOG.md)

![USS Lake Champlain CG-57 Ultra aurora combat validation](readme-cg57-ultra-aurora.png)

*WebGPU Ultra 极光环境下的 USS Lake Champlain (CG-57) 作战验证画面。画面是项目内测试证据，不代表现实装备性能。*

NTU Intercept 是一个基于 TypeScript、Three.js 与 Vite 的冷战海空联合交战沙盘。项目使用真实舰船、飞机、雷达和武器名称建立时代背景，但所有性能参数均经过游戏化缩放，不应作为工程、训练或现实装备能力资料。

### 进入演示后看什么

1. 等待搜索雷达建立带误差的来袭目标航迹，观察质量、年龄和不确定度变化。
2. 开启 `NAVAL FORCE` 后观察舰队共享提示，但每艘舰仍须用本舰火控完成武器授权。
3. 用数字键、`L` 和 `C` 切换舰船、飞机、导弹、发射舰与电影镜头，确认 Mk 10/Mk 41 物理离架。
4. 结束演习后进入 AAR，核对事件时间线、实体轨迹、发射所有权，并可导出 Tacview ACMI。

## 为什么这个项目值得看

它不是把导弹画成一条直线、把“进入射程”当成命中的展示程序，而是把一次交战拆成可以检查的因果链：目标先被传感器以误差探测，航迹经过老化和数据链延迟，火控再判断是否达到武器级质量，舰艇最后通过自己的发射器、弹药和物理挂点完成离舰。任何一步失败，画面和 AAR 都应留下可解释的结果。

项目的核心闪光点有三处：

1. **真实的观测边界**：雷达地平线、RCS、扫描刷新、测量误差、ECM 和诱饵会改变“什么时候知道”，而不是只改变一个命中率数字。
2. **不可旁路的实体交战**：舰队协调器只分配任务；每艘舰独立验证本舰航迹、火控、通道、弹药和 Mk 10/Mk 41 状态机，只有物理离架才算 `weapons-away`。
3. **可复盘的联合战斗**：舰船、飞机、导弹和诱饵都能进入 AAR/Tacview，能从 owner、发射点、航迹和时间线核对“谁真的发射了什么”。

从[联合空战 Wiki](wiki/SCENARIOS/JOINT_AIR.md)或[多舰防空机制](wiki/MECHANICS/FLEET_AAW.md)开始，可以快速看到这些机制如何串起来。

[English](README_EN.md) | [机制手册](docs/zh/SIMULATION.md) | [架构与扩展](docs/zh/ARCHITECTURE.md) | [操作与 AAR](docs/zh/OPERATIONS.md) | [验证与发布](docs/zh/VERIFICATION.md) | [Wiki](wiki/README.md)

## v1.20.0 水面舰艇资产升级

v1.20.0 对 USS Long Beach (CGN-9)、USS Lake Champlain (CG-57) 与 Project 1164/Slava 三型程序化舰艇进行第二轮建模和 LOD 升级。调整以真实舰长、舰宽、上层建筑布局和武器/传感器相对位置为视觉依据，但不改变游戏化性能参数，也不绕开发射器、弹药与本舰火控回路。

- Long Beach 恢复约 `9.86:1` 的真实长宽比，降低过高的垂直尺度，并重做 NTU 舰艏双 Mk 10、舰艉飞行甲板、Mk 143 ABL、SPS-48/SPS-49 与 SPG-55 轮廓。
- CG-57 分离前后 AEGIS 上层建筑、机库和设备甲板，重做 SPY-1、SPG-62、双格构桅、矩形排气与 Mk 41/Mk 45 比例。
- Project 1164 增加阶梯舰桥、每舷四组双联 P-500、S-300F 区域、Top Dome、Top Steer/Top Pair、AK-130、Osa、RBU、AK-630 和舰艉航空区。
- 三舰启用画质感知 LOD。Standard 画质保留平台识别轮廓；Long Beach 舰岛冠部/窗带不会消失，CG-57 前后 Mk 41 也有与真实发射实体同坐标的视觉代理。

新增独立水面资产画廊，以单个 Chromium renderer 串行生成 18 张 Ultra/High/Standard 固定视角截图，并报告可见尺寸和三角面。低模代理只承担显示，不拥有弹药、单元、挂点或发射权限；运行时验证仍要求 CG-57 从本舰真实 Mk 41 单元完成物理离架。

## Kh-22 三档精细模型

Kh-22 使用独立的程序化模型，不再复用苏系导弹通用外形。长卵形头罩、后掠主翼、翼根整流、十字尾翼与发动机喷口构成基础识别轮廓，Ultra 进一步加入舱盖、锁扣和铆钉；重复零件按材质合批，避免细节增加等量绘制调用。

- Ultra：10,000 三角面、14 个可见网格；High：5,000 三角面、13 个可见网格；Standard：1,852 三角面、11 个可见网格。
- 三档共享一致的总体尺寸与 `-Z` 前向。Low 固定 Standard，High 使用中档并在远距离切换 Standard，Ultra 按近、中、远距离依次使用三档。
- 本次仅替换视觉模型，保留既有飞行、伤害、RCS、末段机动、粒子尾迹、海雾、导引头视锥和激波锥参数。

## 实机验证画面

![舰队实体发射验证](verification-fleet-launch-cycle.png)

*多舰防空实体发射验证：附属舰必须通过自己的航迹、弹药、发射单元和物理离架流程，不能由旗舰或舰队协调器旁路生成导弹。*

## 当前能力

| 状态 | 能力 |
|---|---|
| **Stable** | 核心模拟回路、雷达航迹、舰载防空、实体发射器、ECM/诱饵、AAR/ACMI、可视化场景编辑器、沉浸式任务大厅 |
| **Optional** | 多舰编队、联合空战、AEW/GCI、Link 11/16、年代限制 CEC、ARM/SEAD、4 款空想武器（`P-95 / P-98 / P-105 / RIM-165`） |
| **Experimental** | 原生 WebGPU Ultra、`EPIC • North Atlantic Observatory`、SSGI / 4K-8K TileShadow、平面水反、4K 银河星空、3 级联 FFT 海洋、Froxel、间接近光粒子、摄影棚 (`P`) |

- 独立舰艇实体：USS Long Beach (CGN-9)、USS Lake Champlain (CG-57) 与 Moskva。
- 独立空中实体：F-14A、A-6E、Tu-16K、MiG-29A、E-2C 与 Tu-126。
- 六型空中资产采用统一 2 米/单位视觉尺度与独立 Ultra/High/Low 程序化几何。
- 舰空、空空与空舰武器的三维运动、动力段、转弯限制和分阶段制导。
- 雷达地平线、RCS 距离修正、扫描周期、测量误差、航迹老化和武器级授权。
- NTU 年代 Link 11、可选 Link 16 年代层、苏联 GCI 与海上目标指示模型。
- ECM、烧穿距离、箔条、热焰弹、SRBOC、CIWS 与系统毁伤。
- 多舰编队、OTC/AAWC/ASuWC、独立弹药和本舰发射器闭环。
- 高级飞行 AI、空气动力学包线、推力档位、燃油与损伤管理。
- WebGL 高画质和实验性 WebGPU Ultra 渲染路径。
- AAR 与 Tacview ACMI 导出。
- main 后续能力：IRST/ESM 与 EMCON、独立年代限制的 CEC、ARM/SEAD，以及目录控制的空中搜索下视多普勒过滤。游戏化口径和限制见[雷达模型](docs/zh/RADAR-MODEL.md)与[版本说明](wiki/VERSIONING.md)。

## 遥测与数据分析

项目当前暴露 **428 个运行时诊断字段**，并记录固定步长 AAR 快照、七类事件流、Link 11/16 传输诊断、舰队/C2 状态和 Tacview 对象。它们可用于监视、回归验证、航迹/能量曲线分析和外部绘图。完整数据域与边界见[遥测与分析](docs/zh/TELEMETRY.md)。

## 真实性边界

项目追求机制上的因果关系，而不是复刻保密或不可验证的装备性能。以下约束是当前实现的核心：

1. 武器在导引头捕获前只使用观测航迹或数据链更新，不直接读取目标真值。
2. Link 11/16 提示本身不自动授予舰载武器开火权。
3. 舰队协调器只能分配任务，不能扣弹、占用发射器或生成导弹。
4. 舰载 SAM 必须经过本舰火控、弹药、通道和 Mk 10/Mk 41 状态机后物理离架。
5. 只有物理离架后才记录 `weapons-away`，并进入 AAR 与 ACMI。
6. 每艘舰、每架飞机、每枚导弹和每个诱饵都是独立实体。

详细管线见[机制手册](docs/zh/SIMULATION.md)。

## 快速开始

要求 Node.js 20.19+ 或 22.12+。

```bash
npm install
npm run dev
```

默认地址：`http://127.0.0.1:5173/`

生产构建：

```bash
npm run build
```

## 推荐入口

| 目标 | 文档 |
|---|---|
| 立即试玩并了解镜头、控制和 AAR | [在线演示](https://cwi.kisara.info) · [操作指南](docs/zh/OPERATIONS.md) |
| 使用可视化场景编辑器与 JSON 想定 | [场景编辑器百科](wiki/SCENARIOS/SCENARIO_EDITOR.md) · [场景平台文档](docs/zh/SCENARIO_SYSTEM.md) |
| 了解渲染画质、24h 时间与星空/水反 | [渲染与环境百科](wiki/MECHANICS/RENDERING_AND_ENVIRONMENT.md) · [WEBGPU_ULTRA.md](docs/WEBGPU_ULTRA.md) |
| 理解 OODA、传感器、制导、电子战和毁伤 | [机制手册](docs/zh/SIMULATION.md) · [机制 Wiki](wiki/MECHANICS/README.md) |
| 查看舰船、飞机和每型导弹参数（含 4 款空想武器） | [平台目录](wiki/PLATFORMS/README.md) · [导弹参数总表](wiki/WEAPONS/MISSILE_PARAMETERS.md) |
| 研究遥测、AAR 和 Tacview 数据 | [遥测与分析](docs/zh/TELEMETRY.md) · [AAR 机制](wiki/MECHANICS/DAMAGE_AND_AAR.md) |
| 开发新平台或理解所有权边界 | [架构与扩展](docs/zh/ARCHITECTURE.md) · [ARCHITECTURE.md](ARCHITECTURE.md) |
| 运行回归测试或准备发布 | [验证与发布](docs/zh/VERIFICATION.md) · [CHANGELOG](CHANGELOG.md) |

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
  threats/         反舰导弹目录及模型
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
  visual/          海洋与平面水反、Bruneton 大气、4K 银河星空、24h 动态时间、WebGPU Ultra/EPIC、实体战损与发射特效
  main.ts          场景装配、帧循环、UI 与兼容桥接
  input.ts         输入目标判断与快捷键保护
scripts/           逻辑、浏览器、截图和回归验证
docs/              架构、机制、场景、雷达与验证文档
wiki/              中英文机制、平台、武器和场景索引
.github/workflows/ Review CI
```

## 项目状态

当前版本为 `v1.22.0`，网页 HUD 显示 `V1.22.0`。发布功能、边界和验证证据见 [CHANGELOG.md](CHANGELOG.md)。

## 许可

项目使用 [PolyForm Noncommercial License 1.0.0](LICENSE)，允许学习、研究和非商业用途，禁止未经许可的商业使用。
