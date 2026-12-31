# Acommander v1：红方神经协调指挥模型与无头仿真内核

`Acommander v1` 是项目自研的 **场景无关（Scenario-Agnostic）红方战术协调指挥模型**，运行于统一的无渲染 **`Headless Battle Sim`** 之上。它不替代底层物理发射闭环，而是在严格遵守**红方盲视野（Fog-of-War）**、**通信延迟/丢包/黑障退化**与**剧本约束**的前提下，统筹红方轰炸机、SEAD 反辐射编队、护航战斗机与水面舰发起多轴向集火与联合到靶时间（Joint TOT）饱和攻击。

> **开源权重与技术报告**：[🤗 Hugging Face (`Kisara-Lab/Acommander-v1`)](https://huggingface.co/Kisara-Lab/Acommander-v1)（`Apache-2.0` · 官方 `model.safetensors` `129,309` FP16 参数 · 技术报告 `KL-TR-2026-02`）。

> [!NOTE]
> **权重复训标记**：当前仓库附带的 `acommander-v1-f16.bin` 为 PR #169 行内审查修复（空中航迹加噪/差分速度估计、RL 五档蓝方防御均匀采样、按战斗分组切分 BC 验证集）**之前**训练的首版权重，已在 `acommander-v1-meta.json` 中标记为 `pending-retrain-post-pr169-review`，计划在下一轮复训刷新。

![场景编辑器一键快速推演对比](../assets/acommander/acommander-editor-quicksim.png)

*可视化场景编辑器内置 `⚡ Quick Sim / 快速推演` 面板：直接调用 `Headless Battle Sim` + `acommander-v1-f16.bin` 在浏览器中秒级对比 `Classic C2` vs `Acommander Tactical` vs `Acommander Ruthless`。*

---

## 一、核心设计铁律（零作弊 / 任意战役泛化）

1. **严格盲视野（Zero Blue Truth）**：仅读取红方真实观测态（`SovietC2Observation` 中的 GCI 航迹、`maritimeAreas` 海洋目标区、被动 ESM 辐射源线索与近期观测防空发射密度），绝对不读取蓝方真值位置、未开机雷达或剩余弹药。
2. **绝不旁路发射闭环**：所有意图通过既有红方 C2 链路下发，受**真实通信延迟、丢包、年代限制与太空天气黑障**约束；每架机与每艘舰仍须通过本平台航迹与物理发射器开火。**斩首指挥节点或撞上极夜黑障会真实触发 `DEGRADED` 退化。**
3. **SE(2) 不变性与能力编码**：模型不识别写死的舰机型号 ID，只接收连续物理能力向量（反舰/SEAD/护航/AEW 能力、剩余弹药比、射程与弹速、雷达静默）以及相对蓝方观测重心的极坐标与 `Edge(i, j)` 成对飞行时间/天气衰减边特征，**天然通吃场景编辑器中的任意兵力、旋转、缩放与未来新平台**。
4. **剧本护栏（Constraint Mask）**：
   - 支持在场景编辑器中为红方舰船/编队单独勾选 `AI Control = Scripted Only`；
   - 强制锁定 `aew / egress / return` 非攻击角色；
   - 严格遵守 `weaponsHoldUntil` 与 `exclusion` 禁区投影。

---

## 二、模型架构与产物（`ACMD-v1-fp16`）

- **结构**：Entity-Attention + Edge-Biased Red→Blue Cross-Attention + Pointer Head（`D_MODEL = 64`、`4` Heads、`2` Layers、`D_FF = 128`、Global FiLM 条件化）。
- **输出**：动态指针目标分配（`N_red × (N_blue + 1)`）、`8` 类宏观战术（`commit / hold-regroup / sead-lead / pincer-left / pincer-right / aew-hunt / cap-tieup / egress`）、联合 TOT 提前量、包抄夹角（`[-60°, +60°]`）与优先级。
- **体量与精度**：
  - 参数量：**`129,309` FP16 参数**
  - 权重文件：[`public/models/acommander-v1-f16.bin`](../../public/models/acommander-v1-f16.bin)（**`264,322 B`**）
  - 元数据：[`public/models/acommander-v1-meta.json`](../../public/models/acommander-v1-meta.json)
  - PyTorch CUDA ↔ 纯 TypeScript `Float32Array` 前向最大误差：**`0.000113`**（远优于 `0.05` 阈值）
  - Hugging Face 开源仓库（`safetensors` + 源码 + 训练脚本）：[`Kisara-Lab/Acommander-v1`](https://huggingface.co/Kisara-Lab/Acommander-v1)

![Acommander v1 端到端架构与推理管线](../assets/acommander/fig3_architecture_pipeline.png)

*图 1：Acommander v1 场景无关盲视野推理管线——从 `SovietC2Observation` 相对极坐标/能力编码、Edge-Biased Cross-Attention + FiLM 到约束掩码与物理 C2 下发。*

---

## 三、Google Colab `Tesla T4` 两阶段训练与 Held-Out 100 局基准

- **Stage 1（行为克隆 BC 预热）**：使用统一 `Headless Battle Sim` 在程序化编辑器战役生成器上并行采样 **`3,600` 个随机战役 × `6` 候选策略 = `21,600` 局战斗**（`24,698` 条决策样本）；28 轮 BC 训练后 `train_loss 1.4267 → 0.4957`、`val_loss = 0.6523`、`ptr_acc = 89.5%`、`tac_acc = 95.0%`。
- **Stage 2（在线优势加权 RL 微调）**：`6` 轮在线自推演（每轮 `160` 局，混合 BC 回放防遗忘），在 **从未见过的 100 个 Held-Out 随机编辑器战役** 上持续爬升（`off=78.92` → `tac=114.19` → `ruth=149.52`）。

![Acommander v1 两阶段训练与迭代曲线](../assets/acommander/fig1_training_iteration_curve.png)

*图 2：Acommander v1 Stage 1 行为克隆（28 Epoch）与 Stage 2 在线优势加权 RL（6 轮）训练及评估迭代曲线（Google Colab `Tesla T4`）。*

| 指标（Held-Out 100 局随机战役） | Classic C2 (`off`) | `Acommander Tactical` | `Acommander Ruthless` |
| --- | ---: | ---: | ---: |
| **综合战果分** | `78.92` | **`114.19` (+44.7%)** | **`149.52` (+89.5%)** |
| **同时在空来袭弹峰值** | `6.39` | **`11.11` (+73.9%)** | **`14.94` (+133.8%)** |
| **蓝方火控通道饱和时长** | `6.69 s` | **`8.84 s` (+32.1%)** | **`8.85 s` (+32.3%)** |
| **3 秒内集中命中峰值** | `0.39` | `0.33` | **`0.54` (+38.5%)** |
| **反舰命中均值** | `0.69` | `0.55` | **`0.71`** |
| **红方战损均值** | `2.43` | **`2.37`** | **`2.23` (−8.2%)** |
| **蓝方剩余船体** | `88.34%` | `90.48%` | **`87.94%`** |
| **盲视野违规 / 约束违规** | **`0 / 0`** | **`0 / 0`** | **`0 / 0`** |

![Held-Out 100 局随机编辑器战役基准对比](../assets/acommander/fig2_heldout100_benchmarks.png)

*图 3：在 100 个从未见过的程序化编辑器战役上，`Classic C2`、`Acommander Tactical` 与 `Acommander Ruthless` 的多维战术指标对比（0 盲视野违规 / 0 约束违规）。*

![战术网络视图中的 Acommander 实机运行](../assets/acommander/acommander-tactical-network.png)

---

## 四、使用入口与源码地图

- **游戏内启用**：任务大厅 C2 页签 / 设置弹窗中选择 **`OFF (Classic Soviet C2)` / `Tactical` / `Ruthless`**，或通过 URL 参数 `?acommander=off|tactical|ruthless` 直开。
- **场景编辑器**：选中红方舰船/编队可切换 `AI Control`（`Acommander` / `Scripted Only`）；顶栏点击 **`⚡ Quick Sim / 快速推演`** 即刻运行 5 种子无头对比推演。
- **核心模块**：
  - 无头仿真：`src/sim/battle-metrics.ts`、`src/sim/procedural-scenario-generator.ts`、`src/sim/headless-battle-sim.ts`
  - 决策栈：`src/acommander/types.ts`、`src/acommander/features.ts`、`src/acommander/constraints.ts`、`src/acommander/model.ts`、`src/acommander/runtime.ts`
  - 训练与验证：`scripts/collect-acommander-dataset.mjs`、`scripts/train-acommander.py`、`scripts/verify-headless-sim.mjs`、`scripts/verify-acommander.mjs`、`scripts/verify-acommander-e2e.mjs`

```bash
npm run verify:headless-sim   # 随机战役校验、确定性、耗时与约束零违规
npm run verify:acommander     # FP16 数值对齐 + Held-Out 100 局泛化验证
```
