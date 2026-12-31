# NTU Intercept Wiki

[English Wiki](en/README.md) · [在线演示](https://kisara-lab.github.io/game-coldwar-intercept/) · [导弹参数](WEAPONS/MISSILE_PARAMETERS.md)

本 Wiki 记录项目当前真实执行的 3D 冷战海空拦截模拟。真实型号用于历史语境，性能数值经过游戏化缩放；源代码、验证命令和实体事件是机制说明的权威依据。

## 目录

- [机制目录](MECHANICS/README.md)
- [平台目录](PLATFORMS/README.md)
- [武器目录](WEAPONS/README.md)
- [场景目录](SCENARIOS/README.md)
- [音乐与氛围](MUSIC.md)
- [版本说明](VERSIONING.md)

## 当前已实现

- 雷达地平线、RCS 修正、概率探测、测量误差与航迹老化。
- IRST、ESM、被动航迹、EMCON 三态和被动航迹融合。
- Link 11、Link 16 年代层与渐进式断链。
- `cec-enabled` 时代的 Long Beach、CG-57、E-2C 测量级 CEC。
- 合法舰载防空闭环：航迹 → 火控 → 交战队列 → 通道 → 弹药 → 逐单元 Mk 41 / Mk 10 发射器 → 物理离舰与分家族发射特效。
- **v1.23.0 新增**：**[CDI-nDLSS 2.2 自研神经渲染栈](MECHANICS/CDI_NDLSS.md)**（反照率解调光线重构、FP16 神经 TAAU + `Extreme 0.33×`、`NFG1 v1` 神经多帧生成 `2×/3×/4×`）、**[Acommander v1 神经协调指挥与无头推演引擎](MECHANICS/ACOMMANDER.md)**（场景编辑器 `⚡ Quick Sim`、盲视野集火与联合 TOT）、**EPIC 物理光学**（Stochastic GGX SSR、2-bounce SSGI、3D 阴影体积光、OIT 与深度软粒子）、双轨超分（最高 `2.0× SSAA`）与轻量 **`High-WebGPU Base`**。
- **v1.22.0 已有**：原生 WebGPU Ultra / **`EPIC • North Atlantic Observatory`** 画质、24 小时动态时间与 4K 银河星空、平面水反、三舰独立 CAD 建模（4 档 LOD）与 3D 实体战损、**4 款空想武器**（[P-95 Hailstorm](WEAPONS/P95_HAILSTORM.md) / [P-98 Flashveil](WEAPONS/P98_FLASHVEIL.md) / [P-105 Sidestep](WEAPONS/P105_SIDESTEP.md) / [RIM-165](WEAPONS/RIM165_SIDETHRUST.md)）、沉浸式左侧任务大厅、精简顶栏与**可视化场景编辑器**（[SCENARIO_EDITOR](SCENARIOS/SCENARIO_EDITOR.md)）。
- F-14、Tu-16K、A-6E、MiG-29、E-2C 与 Tu-126 空中平台。
- AAR/Tacview 遥测、场景 JSON 校验/编译和可复用场景平台。

## 重要边界

历史 AIM-54A/C 只接受 F-14/AWG-9 发射平台中段更新。只有未来/假想的 [AIM-54X CEC](WEAPONS/AIM54X_CEC.md) 才能在 CEC 年代接收网络级中段更新。CEC、Link 11/16、IRST 和 ESM 都不能旁路舰载发射流程。

## 反辐射能力与后续方向

反辐射作战与反辐射导弹已具备基础实体回路（独立 emitter、ESM/IRST、SEAD、AGM-45/AGM-88 寻的生命周期）；**可视化场景编辑器**已于 v1.22.0 上线（见 [SCENARIO_EDITOR](SCENARIOS/SCENARIO_EDITOR.md)）。航母起降、空中加油与拖曳诱饵仍属于后续扩展。
