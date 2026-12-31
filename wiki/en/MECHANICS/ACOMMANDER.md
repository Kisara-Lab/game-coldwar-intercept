# Acommander v1: Neural Red-Side Coordinator & Headless Battle Sim

`Acommander v1` is an in-house, **scenario-agnostic Red-side tactical coordinator** powered by a unified renderless **`Headless Battle Sim`**. It never bypasses physical launch ownership—operating strictly within **Red fog-of-war observations**, **real C2 latency/packet-drop/blackout degradation**, and **scenario-editor constraints**, it coordinates bombers, SEAD flights, fighter escorts, and surface ships for multi-axis focus fire and Joint TOT saturation strikes.

> **Open Weights & Technical Report**: [🤗 Hugging Face (`Kisara-Lab/Acommander-v1`)](https://huggingface.co/Kisara-Lab/Acommander-v1) (`Apache-2.0` · official `model.safetensors`, `129,309` FP16 params · technical report `KL-TR-2026-02`).

> [!NOTE]
> **Retraining Note**: The bundled `acommander-v1-f16.bin` weights were trained prior to the PR #169 review refinements (noisy air tracks / finite-difference velocity estimation, uniform 5-profile RL sampling, and battle-grouped BC train/val splitting). They are marked `pending-retrain-post-pr169-review` in `acommander-v1-meta.json` for retraining in the next pass.

![Scenario Editor Quick Sim Comparison](../../assets/acommander/acommander-editor-quicksim.png)

*Built-in `⚡ Quick Sim` drawer inside the Visual Scenario Editor: runs `Headless Battle Sim` + `acommander-v1-f16.bin` directly in the browser to benchmark `Classic C2` vs `Acommander Tactical` vs `Acommander Ruthless` across 5 deterministic seeds.*

---

## 1. Fairness & Generalization Guarantees

1. **Strict Fog-of-War (Zero Blue Truth)**: reads only Red-observed cues (`SovietC2Observation` GCI tracks, `maritimeAreas`, passive ESM emitter cues, and observed SAM density)—never Blue ground-truth positions, silent radars, or hidden magazines.
2. **Real C2 & Physical Launch Ownership**: orders travel through real Red C2 latency/drop queues and respect command-node destruction & space-weather blackouts (`DEGRADED` fallback). Every weapon still launches via its owning platform's organic cycle.
3. **SE(2) Invariance & Capability Encoding**: zero hardcoded platform-ID one-hots and zero absolute world coordinates. Continuous capability vectors + relative polar coordinates + pairwise `Edge(i, j)` TOF/weather features generalize directly to any custom Scenario Editor layout, rotation, scale, or future weapon.
4. **Hard Scenario Constraints**:
   - Per-unit `AI Control = Scripted Only` opt-out in the Scenario Editor;
   - Locked non-offensive roles (`aew / egress / return`) never receive strike orders;
   - Strict `weaponsHoldUntil` enforcement and `exclusion` zone projection.

---

## 2. Architecture & Artifact (`ACMD-v1-fp16`)

- **Network**: Entity-Attention + Edge-Biased Red→Blue Cross-Attention + Pointer Head (`D_MODEL = 64`, `4` heads, `2` layers, `D_FF = 128`, Global FiLM conditioning).
- **Outputs**: dynamic pointer assignment (`N_red × (N_blue + 1)`), `8` macro tactics (`commit / hold-regroup / sead-lead / pincer-left / pincer-right / aew-hunt / cap-tieup / egress`), Joint TOT offset, flank angle (`[-60°, +60°]`), and priority.
- **Size & Parity**:
  - Parameters: **`129,309` FP16 params**
  - Weights: [`public/models/acommander-v1-f16.bin`](../../../public/models/acommander-v1-f16.bin) (**`264,322 B`**)
  - Metadata: [`public/models/acommander-v1-meta.json`](../../../public/models/acommander-v1-meta.json)
  - PyTorch CUDA ↔ pure TypeScript `Float32Array` max abs error: **`0.000113`** (limit `< 0.05`)
  - Hugging Face release (`safetensors` + runtime + training scripts): [`Kisara-Lab/Acommander-v1`](https://huggingface.co/Kisara-Lab/Acommander-v1)

![Acommander v1 End-to-End Architecture & Inference Pipeline](../../assets/acommander/fig3_architecture_pipeline.png)

*Figure 1: Scenario-agnostic fog-of-war inference pipeline from `SovietC2Observation` relative polar/capability encoding through Edge-Biased Cross-Attention + FiLM, constraint masking, and physical C2 dispatch.*

---

## 3. Colab `Tesla T4` Two-Stage Training & Held-Out 100-Scenario Benchmark

- **Stage 1 (Behavior Cloning)**: `3,600` procedural Scenario Editor campaigns × `6` strategy rollouts = **`21,600` battles** (`24,698` decision samples) collected via parallel Node workers. Over `28` BC epochs: `train_loss 1.4267 → 0.4957`, `val_loss = 0.6523`, `ptr_acc = 89.5%`, `tac_acc = 95.0%`.
- **Stage 2 (Online Advantage-Weighted RL)**: `6` online rollout/update rounds (`160` battles/round with BC replay), evaluated on **`100` disjoint Held-Out procedural campaigns** (`off=78.92` → `tac=114.19` → `ruth=149.52`).

![Acommander v1 Two-Stage Training & Iteration Curves](../../assets/acommander/fig1_training_iteration_curve.png)

*Figure 2: Stage 1 Behavior Cloning (28 epochs) and Stage 2 Online Advantage-Weighted RL (6 rounds) training and evaluation curves (Google Colab `Tesla T4`).*

| Metric (Held-Out 100 Scenarios) | Classic C2 (`off`) | `Acommander Tactical` | `Acommander Ruthless` |
| --- | ---: | ---: | ---: |
| **Composite Red Score** | `78.92` | **`114.19` (+44.7%)** | **`149.52` (+89.5%)** |
| **Peak Simultaneous Incoming** | `6.39` | **`11.11` (+73.9%)** | **`14.94` (+133.8%)** |
| **Fire-Control Saturation (s)** | `6.69 s` | **`8.84 s` (+32.1%)** | **`8.85 s` (+32.3%)** |
| **Peak Arrival Burst (3s)** | `0.39` | `0.33` | **`0.54` (+38.5%)** |
| **Avg Anti-Ship Hits** | `0.69` | `0.55` | **`0.71`** |
| **Avg Red Losses** | `2.43` | **`2.37`** | **`2.23` (−8.2%)** |
| **Blue Hull Remaining** | `88.34%` | `90.48%` | **`87.94%`** |
| **Fog / Constraint Violations** | **`0 / 0`** | **`0 / 0`** | **`0 / 0`** |

![Held-Out 100 Procedural Scenario Benchmark Comparison](../../assets/acommander/fig2_heldout100_benchmarks.png)

*Figure 3: Multi-metric comparison of `Classic C2`, `Acommander Tactical`, and `Acommander Ruthless` across 100 unseen procedural Scenario Editor campaigns (0 fog / 0 constraint violations).*

![Acommander Tactical Network Overlay](../../assets/acommander/acommander-tactical-network.png)

---

## 4. Entry Points & Verification

- **In-game**: Mission Lobby C2 tab / Settings modal (`OFF / Tactical / Ruthless`) or `?acommander=off|tactical|ruthless`.
- **Scenario Editor**: toggle `AI Control` (`Acommander` / `Scripted Only`) on any Red unit; click **`⚡ Quick Sim`** in the top bar for instant 5-seed balance checks.
- **Verification**:

```bash
npm run verify:headless-sim   # Schema validity, determinism, speed, zero violations
npm run verify:acommander     # FP16 parity check + Held-Out 100 generalization gate
```
