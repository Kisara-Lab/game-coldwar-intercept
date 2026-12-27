# 可视化场景编辑器

> 文档数据戳：v1.22.0 · 2026-12-27 · 入口：`scenario-editor.html`（开屏任务大厅底部居中直达按钮 **`SCENARIO EDITOR` / 「场景编辑器」**）。

[返回场景目录](README.md) · [场景平台文档](../../docs/zh/SCENARIO_SYSTEM.md) · [English](../en/SCENARIOS/SCENARIO_EDITOR.md)

## 核心能力

可视化场景编辑器将版本化场景 JSON 完整映射为可交互的战术海图与属性面板，支持**即时校验、撤销/重做、导入/导出 JSON、本地草稿槽位**与**一键试玩（Play in Sim）**。

1. **战术海图编辑**：放置/拖拽舰船、航空编队与威胁波次，绘制航线、气象锋面、发射走廊与部署区，测距标尺与网格吸附。
2. **兵力与挂载（含 `RIM-165`）**：
   - 支持 `long-beach`、`ticonderoga`、`slava-moskva` 与全部 7 型空中平台。
   - 舰船挂载面板现已包含 **`RIM-165 (RCS)`**（青色标注）与 `RIM-67 / SM-2MR / SM-2ER / ciws / surfaceStrike`；点击「Play in Sim」时旗舰自定义弹药会同步至主模拟器弹药库。
3. **13 型威胁波次（含 3 款空想反舰导弹）**：
   - 原有 10 型之外，已接入 **`P-95 Hailstorm`**、**`P-98 Flashveil`**、**`P-105 Sidestep`**。
   - 切换武器时自动填充合理巡航高度（`1.4 / 4.5 / 2.2`）、显示机制说明卡片，并自动锁定为 `in-flight` 发射源。
4. **24 小时动态时间与环境设置**：
   - 8 档 `Time of Day` 预设：`afternoon / polar-twilight / dawn / noon / golden / dusk / blue-hour / midnight`。
   - 可配置 **`Start Hour (0-24)`**（精确起始时刻）、**`Time Flow`（`0 / 1 / 60 / 360`）**、**`Coast Backdrop`（远岸地形）**、空间天气与极光控制。
5. **触发器、目标与简报**：配置延迟激活波次、空间天气阶段切换、通信窗口、单位雷达/ECM 状态、胜负目标与开场简报。
6. **中英文切换**：顶栏一键切换编辑器界面语言。

## 与主模拟器衔接

点击右上角 **`Play in Sim`** 会将当前草稿写入本地验证槽位并跳转至 `index.html?scenarioDraft=<slot>`，自动加载并应用：
- 旗舰型号、位置、航向与 **`flagship.loadout`（含 `RIM-165`）**
- 敌方水面平台与全部威胁波次（含延迟波次）
- `simulation.autoFire`、`environment.timeOfDay`、`environment.startHour`、`environment.timeFlowRate`、`environment.coastBackdropId`

## 源码与验证

- 源码：`src/editor/editor-app.ts`、`src/editor/tactical-canvas.ts`、`src/editor/storage.ts`、`src/scenario-system/`。
- 验证：`npm run verify:scenario-editor`、`npm run verify:scenario-system`、`npm run verify:scenario-triggers`、`npm run verify:scenario-objectives`。
