# Acommander v1：红方神经协调指挥模型与无头仿真内核

`Acommander v1`（当前权重 **`v1.1.0` · `audited-retrain-pr186`**）是项目自研的 **场景无关（Scenario-Agnostic）红方战术协调指挥模型**，运行于统一的无渲染 **`Headless Battle Sim`** 之上。它不替代底层物理发射闭环，而是在严格遵守**红方盲视野（Fog-of-War）**、**通信延迟/丢包/黑障退化**与**剧本约束**的前提下，统筹红方轰炸机、SEAD 反辐射编队、护航战斗机与水面舰发起多轴向集火与联合到靶时间（Joint TOT）饱和攻击。

> **开源权重与技术报告**：[🤗 Hugging Face (`Kisara-Lab/Acommander-v1`)](https://huggingface.co/Kisara-Lab/Acommander-v1)（`Apache-2.0` · 官方 `model.safetensors` `129,309` FP16 参数 · 技术报告 `KL-TR-2026-02 Rev. 1.1`）。

> [!TIP]
> **已完成全量审计复训（PR #186）**：当前仓库与 Hugging Face 附带的 `acommander-v1-f16.bin` 已基于修复全部 112 项审计问题（`#172`–`#184`）及 **非 Zeno 联合 TOT 锚点** 后的仿真内核与训练管线重新训练，严格隔离验证集（`800000+`）与独立 Held-Out 测试集（`900000+`）。

![场景编辑器一键快速推演对比](../assets/acommander/acommander-editor-quicksim.png)

*可视化场景编辑器内置 `⚡ Quick Sim / 快速推演` 面板：通过独立 Web Worker 调用 `Headless Battle Sim` + `acommander-v1-f16.bin`（`NN: 1.0.0`），秒级对比 `Classic C2` vs `Acommander Tactical` vs `Acommander Ruthless`。*

---

## 一、核心设计铁律（零作弊 / 任意战役泛化）

1. **严格盲视野（Zero Blue Truth）**：仅读取红方真实观测态（量化加噪位置与差分速度估计、ESM 辐射源线索与近期观测防空发射密度）；决策、射程判断、ToF 与发射轴线均使用 `estimatedPosition`，仅在命中结算阶段按实体 ID 解析真实舰船。
2. **绝不旁路发射闭环**：所有意图通过既有红方 C2 链路下发，受**真实通信延迟、丢包、年代限制与太空天气黑障**约束；严格遵守 `holdFire`（无 `+60s` 旁路）、`weaponsHoldUntil`、`launchZone`、`strikeWave` 窗口、图鉴 `minRange/maxRange` 与 SEAD 开机雷达条件。**斩首指挥节点或撞上极夜黑障会真实触发 `DEGRADED` 退化（已验证 `39` 个退化步）。**
3. **SE(2) 不变性与能力编码**：模型不识别写死的舰机型号 ID，只接收连续物理能力向量（反舰/SEAD/护航/AEW 能力、剩余弹药比、射程与弹速、雷达静默）以及相对蓝方观测重心的极坐标与 `Edge(i, j)` 成对飞行时间/天气衰减边特征，**天然通吃场景编辑器中的任意兵力、旋转、缩放与未来新平台**。
4. **剧本护栏（Constraint Mask）**：
   - 支持在场景编辑器中为红方舰船/编队单独勾选 `AI Control = Scripted Only`；
   - 强制锁定 `aew / egress / return` 非攻击角色；
   - 严格遵守 `weaponsHoldUntil` 与 `exclusion` 禁区投影。

---

## 二、模型架构与产物（`ACMD-v1-fp16`）

- **结构**：Entity-Attention + Edge-Biased Red→Blue Cross-Attention + Pointer Head（`D_MODEL = 64`、`4` Heads、`2` Layers、`D_FF = 128`、Global FiLM 条件化）。
- **非 Zeno 联合 TOT 锚点**：仅在已入射程且就绪的攻击单元上计算 `computeReadyMaxStrikeTof()`（未入射程返回 `null` 推进接近），并采用对称 `scale = 1.5` 的 `encodeTotLead` / `decodeTotLeadOffset` 与 `2.5s` 释放容差，彻底消除旧版滑动地平线死锁。
- **输出**：动态指针目标分配（`N_red × (N_blue + 1)`，严格尊重 null 列）、`8` 类宏观战术（`commit / hold-regroup / sead-lead / pincer-left / pincer-right / aew-hunt / cap-tieup / egress`）、联合 TOT 提前量、包抄夹角（`[-60°, +60°]`）与优先级。
- **体量与精度**：
  - 参数量：**`129,309` FP16 参数**
  - 权重文件：[`public/models/acommander-v1-f16.bin`](../../public/models/acommander-v1-f16.bin)（**`264,322 B`**）
  - 元数据：[`public/models/acommander-v1-meta.json`](../../public/models/acommander-v1-meta.json)
  - PyTorch CUDA ↔ 纯 TypeScript `Float32Array` 前向最大误差：**`0.000084`**（远优于 `0.05` 阈值）
  - Hugging Face 开源仓库（`safetensors` + 源码 + 训练脚本）：[`Kisara-Lab/Acommander-v1`](https://huggingface.co/Kisara-Lab/Acommander-v1)

![Acommander v1 端到端架构与推理管线](../assets/acommander/fig3_architecture_pipeline.png)

*图 1：Acommander v1（`v1.1` 审计复训版）场景无关盲视野推理管线——含非 Zeno TOT 锚点、Web Worker `NN: 1.0.0` 推理与物理 C2 下发。*

---

## 三、Google Colab `Tesla T4` 两阶段审计复训与基准

- **数据采集**：在通过校验的 **`3,200` 个程序化战役 × `6` 候选策略 = `19,200` 局战斗** 上并行采样（7 线程，`50.12 s`），获得 **`16,890`** 条非退化决策样本（教师搜索均值 **`143.39`** vs Classic C2 **`105.29`**，`+38.10`）。
- **Stage 1（行为克隆 BC 预热）**：按 `scenarioSeed` 分组切分（`2,815` 组，`15,198` 训练 / `1,692` 验证），28 轮训练后 `train_loss 1.2323 → 0.4182`、最佳 `val_loss = 0.4896`（Epoch 20）、单元加权 **`ptr_acc = 92.0%`**、**`tac_acc = 96.3%`**（Epoch 28 为 `96.5%`）。
- **Stage 2（在线优势加权 RL 微调）**：`6` 轮在线自推演（每轮 `120` 局，五档蓝方防御均匀轮换，混合 BC 回放防遗忘），严格按独立 **Validation 100（`800000+`）** 挑选胜出检查点（**RL Round 03**），最后在未参与选型的 **Independent Held-Out 100（`900000+`）** 上一次性终测。

![Acommander v1 两阶段训练与迭代曲线](../assets/acommander/fig1_training_iteration_curve.png)

*图 2：Acommander v1（`v1.1` 审计复训）Stage 1 行为克隆（28 Epoch）、Stage 2 在线 RL（6 轮）以及隔离 Val 100 / Held-Out 100 得分演化（Google Colab `Tesla T4`）。*

| 评估集 | 模式 | 综合战果分 | 同时在空来袭峰值 | 火控通道饱和时长 | 3 秒集中命中峰值 | 红方舰损胜率 | 红方战损均值 | 盲视野 / 约束违规 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Val 100**（`800k+`） | Classic C2 (`off`) | `67.51` | `4.86` | `2.75 s` | `0.40` | `7%` | `3.63` | `0 / 0` |
| **Val 100**（`800k+`） | `Tactical` | **`103.80` (+53.8%)** | **`8.59`** | **`4.97 s`** | **`0.45`** | **`10%`** | **`3.20`** | **`0 / 0`** |
| **Val 100**（`800k+`） | `Ruthless` | **`111.66` (+65.4%)** | **`9.86`** | **`4.47 s`** | **`0.46`** | **`10%`** | **`2.84`** | **`0 / 0`** |
| **Held-Out 100**（`900k+`） | Classic C2 (`off`) | `76.78` | `4.55` | `3.91 s` | `0.43` | `7%` | `3.73` | `0 / 0` |
| **Held-Out 100**（`900k+`） | `Tactical` | **`81.25` (+5.8%)** | **`7.57` (+66.4%)** | **`4.71 s` (+20.5%)** | `0.25` | `6%` | **`3.41` (−8.6%)** | **`0 / 0`** |
| **Held-Out 100**（`900k+`） | `Ruthless` | **`95.44` (+24.3%)** | **`8.85` (+94.5%)** | **`5.89 s` (+50.6%)** | `0.33` | **`9%` (+28.6%)** | **`3.16` (−15.3%)** | **`0 / 0`** |

![Held-Out 100 局随机编辑器战役基准对比](../assets/acommander/fig2_heldout100_benchmarks.png)

*图 3：在隔离的 Val 100（`800k+`）与独立 Held-Out 100（`900k+`）随机编辑器战役上，`Classic C2`、`Tactical` 与 `Ruthless` 的多维战术指标对比（共 600 局评估，`0` 盲视野违规 / `0` 约束违规）。*

![战术网络视图中的 Acommander 实机运行](../assets/acommander/acommander-tactical-network.png)

---

## 四、使用入口与源码地图

- **游戏内启用**：任务大厅 C2 页签 / 设置弹窗中选择 **`OFF (Classic Soviet C2)` / `Tactical` / `Ruthless`**，或通过 URL 参数 `?acommander=off|tactical|ruthless` 直开。
- **场景编辑器**：选中红方舰船/编队可切换 `AI Control`（`Acommander` / `Scripted Only`）；顶栏点击 **`⚡ Quick Sim / 快速推演`** 即刻在独立 Web Worker（`NN: 1.0.0`）中运行 5 种子无头对比推演（实测 `19.2 → 69.0 → 98.7`）。
- **核心模块**：
  - 无头仿真：`src/sim/battle-metrics.ts`、`src/sim/procedural-scenario-generator.ts`、`src/sim/headless-battle-sim.ts`
  - 决策栈：`src/acommander/types.ts`、`src/acommander/features.ts`、`src/acommander/constraints.ts`、`src/acommander/model.ts`、`src/acommander/runtime.ts`
  - 编辑器 Worker：`src/editor/quick-sim-worker.ts`
  - 训练与验证：`scripts/collect-acommander-dataset.mjs`、`scripts/train-acommander.py`、`scripts/verify-headless-sim.mjs`、`scripts/verify-acommander.mjs`、`scripts/verify-acommander-e2e.mjs`、`scripts/verify-audit-172-184.mjs`

```bash
npm run verify:audit-172-184  # 全部 112 项审计修复的 20 组核心回归
npm run verify:headless-sim   # 随机战役校验、确定性、耗时与约束零违规
npm run verify:acommander     # FP16 数值对齐 + Held-Out 100 局泛化门禁（已接入 CI）
```
