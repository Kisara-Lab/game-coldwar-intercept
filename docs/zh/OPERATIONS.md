# 操作与 AAR

> 文档数据戳：v1.22.0 · 2026-12-27<br>
> 本页描述 v1.22.0 当前实现，涵盖沉浸式任务大厅、精简顶栏、24 小时动态时间条、自由镜头与赏景模式。

[返回 README](../../README.md) | [机制手册](SIMULATION.md) | [架构与扩展](ARCHITECTURE.md) | [验证与发布](VERIFICATION.md) | [场景编辑器](../../wiki/SCENARIOS/SCENARIO_EDITOR.md)

## 启动

```bash
npm install
npm run dev
```

打开 `http://127.0.0.1:5173/`。

## 开屏任务大厅（Mission Lobby）

开屏自动隐藏四周战斗 HUD 与时间条，左侧浮动毛玻璃任务大厅卡片，右侧约 72% 空间完整展示实时 3D 舰船与海面（可直接拖拽旋转赏舰）。

- **快速任务卡（4 选 1）**：`Fleet Defense`（舰艇防空截击）、`Polar Blackout`（极夜断链联合想定）、`Fleet Screen`（双舰协同与数据链）、`Pure Air Combat`（F-14A vs MiG-29A 纯空战）。
- **本舰分段条**：`CGN-9 LONG BEACH` / `CG-57 LAKE CHAMPLAIN`。
- **画质档位分段条**：`STD`（WebGL2）/ `HIGH`（高画质天空雾）/ `ULTRA`（原生 WebGPU）/ `EPIC`（发烧级天文观测档，需显式勾选风险确认框方可强开）。
- **快捷开关胶囊**：`JOINT AIR`（联合空战）、`FLEET SCREEN`（编队协同）、`✦ AURORA`（极光环境）。
- **底部主按钮**：`START EXERCISE` 启动演习；下方三栏直达 **`PURE AIR`**、**`SCENARIO EDITOR`（场景编辑器）**、**`ADVANCED ▸`（展开 4 标签高级沙盒抽屉：威胁与阵位 / 弹药与损管 / 指挥与空战 / 想定与画质）**。
- **右上角工具胶囊**：`TOOLS ▾`（水面舰画廊 / 战机画廊 / 场景编辑器 / WebGPU Lab / 摄影棚）、`SCENIC`（收起大厅纯赏景）、`EN / 中文`、`⚙`（设置）、`?`（帮助与快捷键）。

## 战斗中顶栏与时间条

- **精简顶栏（`#mastheadFlow`）**：直接保留 `PAUSE`、`TIME: 1X`、`FREE CAM`、`HIDE UI`、`MORE ▾`。`MORE ▾` 下拉菜单收纳 `SCENARIO SETUP`、`EDIT SCENARIO`（从编辑器启动时显示）、`PHOTO STUDIO`、`END EXERCISE / AAR`、`RESTART` 及 4 个画廊/编辑器入口。
- **24 小时动态时间条（`#todBar`）**：位于顶栏下方，支持连续时间滑条、`FLOW: 0X/1X/60X/360X`、`BEAM: OFF/ON`（舰载探照灯默认关闭）及 6 个快捷时段按钮（`05:30 / 12:00 / 16:00 / 18:45 / 19:45 / 00:30`）。

## 主要战斗控制

- `AUTO FIRE`：启停旗舰自动舰载防空（切回水面战模式时自动恢复默认开启）。
- `LAUNCH SAM` / `LAUNCH HARPOON`：手动发射防空或反舰导弹（仍须通过本舰火控、弹药与发射器校验）。
- `SHIP ECM` / `SRBOC` / `CIWS`：分别控制舰载干扰、箔条诱饵与近防炮自动交战。
- `SENSORS & DEFENSE` / `OPFOR OVERRIDES`：展开底部折叠弹层控制雷达搜索扇区、照射、EMCON 与敌方演习选项。

## 镜头、漫游与赏景模式

- **鼠标左键拖拽 / 滚轮**：绕舰轨道旋转与缩放（支持低角度仰望星空与银河）。
- **鼠标右键拖拽**：原地自由环视（Free-Look）。
- **鼠标中键 / `Shift` + 右键**：视角平移。
- **`V`**：切换自由漫游镜头（`WASD` 水平移动、`Q/E` 升降、`Shift` 加速）。
- **`H`**：一键隐藏/恢复全部 HUD（纯赏景模式；鼠标移到屏幕顶部可呼出时间条，点击右下角胶囊或按 `Esc` 恢复）。
- **`P`**：打开摄影棚 Photo Studio（WebGPU 下支持路径追踪抓拍；也是 GPU Profiler 快捷键）。
- **数字键 `1–9` / `0` / `F` / `L` / `C`**：舰船、跟踪、导弹跟随、敌方平台、空中态势、舰队全景、聚焦、最近实体发射舰、自动环绕电影镜头。
- **`N` / `Shift+N`**：切换战术网络图层与过滤条件；**`Space`**：暂停/继续。

## 设置与观测

Link 11 是 NTU 基线；Link 16 与 CEC 仅在对应年代设置允许时启用，苏联平台不接入 Link 16。`SHIP ECM`、飞机 ECM、SRBOC、箔条和热焰弹分别控制不同实体能力。发射镜头 HUD 会显示舰名、舰号、发射架、发射单元和武器，独立于手工选择的旗舰视角。

## AAR 与 Tacview ACMI

AAR 记录平台状态、航迹、任务、数据链活动、实体发射、导弹、诱饵、毁伤和结果。舰队物理发射事件至少包含 `shipId / launcherLabel / launchPoint / weapon / time`；任务接受或队列预留不等于 `PHYSICAL LAUNCH`。

建议复盘顺序：先按时间看 `assigned -> accepted -> weapons-away`，再按 owner 检查弹药与发射点，最后检查导弹的航迹、导引头阶段、诱饵竞争和毁伤事件。

结束推演后可下载 `.acmi` 文件并导入 Tacview。验收 ACMI 时必须同时核对：
1. 发射舰弹药是否减少。
2. 是否出现属于该舰的独立导弹对象。
3. 导弹首次坐标是否接近本舰物理发射点。
4. 是否存在对应 `PHYSICAL LAUNCH` 和 `weapons-away`。
5. 未发射舰的弹药是否保持不变。

## 性能注意

浏览器验收严格串行，每次只启动一个 Chromium renderer。不要并行运行多个 WebGPU、体积云、FFT 海洋或长时间联合场景截图任务。
