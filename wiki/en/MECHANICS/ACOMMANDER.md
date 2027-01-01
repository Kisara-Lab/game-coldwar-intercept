# Acommander v1: Neural Red-Side Coordinator & Headless Battle Sim

`Acommander v1` (current weights **`v1.1.0` · `audited-retrain-pr186`**) is an in-house, **scenario-agnostic Red-side tactical coordinator** powered by a unified renderless **`Headless Battle Sim`**. It never bypasses physical launch ownership—operating strictly within **Red fog-of-war observations**, **real C2 latency/packet-drop/blackout degradation**, and **scenario-editor constraints**, it coordinates bombers, SEAD flights, fighter escorts, and surface ships for multi-axis focus fire and Joint TOT saturation strikes.

> **Open Weights & Technical Report**: [🤗 Hugging Face (`Kisara-Lab/Acommander-v1`)](https://huggingface.co/Kisara-Lab/Acommander-v1) (`Apache-2.0` · official `model.safetensors`, `129,309` FP16 params · technical report `KL-TR-2026-02 Rev. 1.1`).

> [!TIP]
> **Post-Audit Clean Retrain Complete (PR #186)**: Both the repository and Hugging Face now serve weights cleanly retrained after fixing all 112 audit findings (`#172`–`#184`) and the **non-Zeno Joint TOT anchor**, with strict separation between model selection (`Val 100`, `800000+`) and independent testing (`Held-Out 100`, `900000+`).

![Scenario Editor Quick Sim Comparison](../../assets/acommander/acommander-editor-quicksim.png)

*Built-in `⚡ Quick Sim` drawer inside the Visual Scenario Editor: runs `Headless Battle Sim` + `acommander-v1-f16.bin` inside a dedicated Web Worker (`NN: 1.0.0`) to benchmark `Classic C2` vs `Acommander Tactical` vs `Acommander Ruthless` across 5 deterministic seeds.*

---

## 1. Fairness & Generalization Guarantees

1. **Strict Fog-of-War (Zero Blue Truth)**: reads only Red-observed cues with quantized position noise and finite-difference velocity estimates. Decisions, range checks, ToF, and launch axes read only `estimatedPosition`; physical ship IDs are resolved solely at impact settlement.
2. **Real C2 & Physical Launch Ownership**: orders travel through real Red C2 latency/drop queues and strictly honor `holdFire` (no `+60s` bypass), `weaponsHoldUntil`, `launchZone`, `strikeWave` windows, catalog `minRange`/`maxRange`, and emitting-radar checks for SEAD. Command-node loss or blackouts trigger real `DEGRADED` fallbacks (`39` degraded steps verified).
3. **SE(2) Invariance & Capability Encoding**: zero hardcoded platform-ID one-hots and zero absolute world coordinates. Continuous capability vectors + relative polar coordinates + pairwise `Edge(i, j)` TOF/weather features generalize directly to any custom Scenario Editor layout, rotation, scale, or future weapon.
4. **Hard Scenario Constraints**:
   - Per-unit `AI Control = Scripted Only` opt-out in the Scenario Editor;
   - Locked non-offensive roles (`aew / egress / return`) never receive strike orders;
   - Strict `weaponsHoldUntil` enforcement and `exclusion` zone projection.

---

## 2. Architecture & Artifact (`ACMD-v1-fp16`)

- **Network**: Entity-Attention + Edge-Biased Red→Blue Cross-Attention + Pointer Head (`D_MODEL = 64`, `4` heads, `2` layers, `D_FF = 128`, Global FiLM conditioning).
- **Non-Zeno Joint TOT Anchor**: `computeReadyMaxStrikeTof()` anchors only on in-range ready strikers (returning `null` while ingressing), paired with symmetric `scale = 1.5` `encodeTotLead` / `decodeTotLeadOffset` and a `2.5s` release tolerance.
- **Outputs**: dynamic pointer assignment (`N_red × (N_blue + 1)`, honoring the null column), `8` macro tactics (`commit / hold-regroup / sead-lead / pincer-left / pincer-right / aew-hunt / cap-tieup / egress`), Joint TOT offset, flank angle (`[-60°, +60°]`), and priority.
- **Size & Parity**:
  - Parameters: **`129,309` FP16 params**
  - Weights: [`public/models/acommander-v1-f16.bin`](../../../public/models/acommander-v1-f16.bin) (**`264,322 B`**)
  - Metadata: [`public/models/acommander-v1-meta.json`](../../../public/models/acommander-v1-meta.json)
  - PyTorch CUDA ↔ pure TypeScript `Float32Array` max abs error: **`0.000084`** (limit `< 0.05`)
  - Hugging Face release (`safetensors` + runtime + training scripts): [`Kisara-Lab/Acommander-v1`](https://huggingface.co/Kisara-Lab/Acommander-v1)

![Acommander v1 End-to-End Architecture & Inference Pipeline](../../assets/acommander/fig3_architecture_pipeline.png)

*Figure 1: Scenario-agnostic fog-of-war inference pipeline (`v1.1` audited retrain) featuring the non-Zeno TOT anchor, Web Worker `NN: 1.0.0` runtime, constraint masking, and physical C2 dispatch.*

---

## 3. Colab `Tesla T4` Audited Two-Stage Retrain & Benchmarks

- **Dataset**: `3,200` validated procedural campaigns × `6` strategy rollouts = **`19,200` battles**, yielding **`16,890`** non-degraded samples in `50.12 s` (7 parallel workers; teacher search avg **`143.39`** vs Classic C2 **`105.29`**, `+38.10`).
- **Stage 1 (Behavior Cloning)**: battle-grouped `scenarioSeed` split (`2,815` groups: `15,198` train / `1,692` val). Over `28` epochs: `train_loss 1.2323 → 0.4182`, best `val_loss = 0.4896` (Ep 20), unit-weighted **`ptr_acc = 92.0%`**, **`tac_acc = 96.3%`** (`96.5%` Ep 28).
- **Stage 2 (Online Advantage-Weighted RL)**: `6` online rounds (`120` battles/round, uniform 5-profile Blue rotation with BC replay). Selected strictly on disjoint **Validation 100 (`800000+`)** (**RL Round 03** won), then evaluated once on **Independent Held-Out 100 (`900000+`)**.

![Acommander v1 Two-Stage Training & Iteration Curves](../../assets/acommander/fig1_training_iteration_curve.png)

*Figure 2: Stage 1 Behavior Cloning (28 epochs), Stage 2 Online Advantage-Weighted RL (6 rounds), and disjoint Val 100 / Held-Out 100 progression (Google Colab `Tesla T4`).*

| Eval Suite | Mode | Composite Red Score | Peak Incoming | FC Saturation (s) | Peak 3s Burst | Red Win % (Hull) | Red Losses | Fog / Constraint Violations |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Val 100** (`800k+`) | Classic C2 (`off`) | `67.51` | `4.86` | `2.75 s` | `0.40` | `7%` | `3.63` | `0 / 0` |
| **Val 100** (`800k+`) | `Tactical` | **`103.80` (+53.8%)** | **`8.59`** | **`4.97 s`** | **`0.45`** | **`10%`** | **`3.20`** | **`0 / 0`** |
| **Val 100** (`800k+`) | `Ruthless` | **`111.66` (+65.4%)** | **`9.86`** | **`4.47 s`** | **`0.46`** | **`10%`** | **`2.84`** | **`0 / 0`** |
| **Held-Out 100** (`900k+`) | Classic C2 (`off`) | `76.78` | `4.55` | `3.91 s` | `0.43` | `7%` | `3.73` | `0 / 0` |
| **Held-Out 100** (`900k+`) | `Tactical` | **`81.25` (+5.8%)** | **`7.57` (+66.4%)** | **`4.71 s` (+20.5%)** | `0.25` | `6%` | **`3.41` (−8.6%)** | **`0 / 0`** |
| **Held-Out 100** (`900k+`) | `Ruthless` | **`95.44` (+24.3%)** | **`8.85` (+94.5%)** | **`5.89 s` (+50.6%)** | `0.33` | **`9%` (+28.6%)** | **`3.16` (−15.3%)** | **`0 / 0`** |

![Held-Out 100 Procedural Scenario Benchmark Comparison](../../assets/acommander/fig2_heldout100_benchmarks.png)

*Figure 3: Multi-metric comparison of `Classic C2`, `Tactical`, and `Ruthless` across disjoint Val 100 (`800k+`) and Independent Held-Out 100 (`900k+`) campaigns (`600` total eval runs, `0` fog / `0` constraint violations).*

![Acommander Tactical Network Overlay](../../assets/acommander/acommander-tactical-network.png)

---

## 4. Entry Points & Verification

- **In-game**: Mission Lobby C2 tab / Settings modal (`OFF / Tactical / Ruthless`) or `?acommander=off|tactical|ruthless`.
- **Scenario Editor**: toggle `AI Control` (`Acommander` / `Scripted Only`) on any Red unit; click **`⚡ Quick Sim`** in the top bar for instant 5-seed balance checks in the dedicated Web Worker (`NN: 1.0.0`, live score `19.2 → 69.0 → 98.7`).
- **Verification**:

```bash
npm run verify:audit-172-184  # 20 core regressions covering the 112 audit fixes
npm run verify:headless-sim   # Schema validity, determinism, speed, zero violations
npm run verify:acommander     # FP16 parity check + Held-Out 100 generalization gate (CI)
```
