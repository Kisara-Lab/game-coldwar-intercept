# 毁伤、发射特效与 AAR

> 文档数据戳：v1.22.0 · 2026-12-27

命中由战斗部、引信、接近距离和交会几何结算。飞机拥有机体、发动机、雷达、飞控和武器系统健康；损伤会降低推力、红外特征、探测能力、过载或封锁挂点。击坠通过受损、失控/解体、坠海事件链表现，不直接删除模型。

## 3D 实体舰船战损系统（v1.22.0）

源码：`src/visual/ship-damage-system.ts`、`src/models/naval-detail-kit.ts`。

- **四档战损 LOD**：随画质从 `256px` 升至 `1024px` 焦痕与撕裂贴图，外翻装甲花瓣 `6 → 14` 片，Ultra/EPIC 档新增悬挂电缆细节。
- **双材质焦痕与齐平相控阵破坏**：同时覆盖 `hullMat` 与 `superMat`，SPY-1B 四面阵使用齐平 `+Z` 毁伤覆层；桅杆共享 `foldPivot` 实现拟真折弯倾覆。
- **逐单元 VLS 与实舰发射筒破坏**：
  - **CG-57 Mk 41 VLS**：逐单元炸飞舱盖并暴露井口残骸（已受损单元受发射运行时保护，不可再开盖发射）。
  - **Moskva S-300F 垂直发射区**：圆形转鼓式发射井逐井破坏（替代旧版黑色方块贴片）。
  - **Moskva P-500 Bazalt**：发射筒随双联摇架挂载并支持盖板炸飞与破损表现。
- **集束微型破口**：支持 `P-95 Hailstorm` 子弹药的 `isMicro` 微型表面破口与设备灼烧。

## 分发射器家族发射特效（v1.22.0）

源码：`src/visual/launch-effects.ts`。

- `mk41-vls`：垂直核心火焰 + 360° 甲板冲击环。
- `mk10-rail`：导轨尾部助推射流与无穿模装填行程。
- `harpoon-canister`：发射口火焰 + 尾部反喷气浪。
- `bazalt-canister`：双端爆轰气浪 + 带物理翻滚抛飞的白色筒盖。

## AAR 与 Tacview

AAR/Telemetry 记录实体 ID、平台/武器类型、航迹质量、制导阶段、发射架事件、ECM/诱饵、命中与子系统损伤；Tacview 导出只写已发生的实体事件。

验证：`npm run verify:ship-damage-visuals`、`npm run verify:launch-effects`。
