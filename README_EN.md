# NTU Intercept

**A 3D Cold War naval and joint-air combat sandbox.** Every engagement runs through an observable, auditable chain—from radar measurements, track quality, datalinks, and fire-control authorization through physical launchers, phased guidance, electronic warfare, 3D battle damage, and AAR/Tacview review.

> Current version: **`v1.23.0`** · reviewed 2026-12-31 · Benchmark GPU: **`40 CU RDNA 3.5`**.<br>
> `package.json` and the web HUD report `V1.23.0`. See [CHANGELOG](CHANGELOG.md) for full release notes.

## Live Demo

### [▶ Run NTU Intercept](https://kisara-lab.github.io/game-coldwar-intercept/)

No installation is required. Desktop Edge or Chrome is recommended; initial shader compilation may take several seconds. Use High quality on limited hardware; WebGPU Ultra and EPIC are experimental high-load paths with automatic fallback to WebGL2.

[中文](README.md) · [English Wiki](wiki/en/README.md) · [Chinese Wiki](wiki/README.md) · [🤗 Hugging Face (CDI-nDLSS 2.2)](https://huggingface.co/Kisara-Lab/CDI-nDLSS-2.2) · [🤗 Hugging Face (Acommander-v1)](https://huggingface.co/Kisara-Lab/Acommander-v1) · [Latest Release](https://github.com/Kisara-Lab/game-coldwar-intercept/releases/latest) · [Changelog](CHANGELOG.md)

![USS Long Beach CGN-9 EPIC + CDI-nDLSS 2.2](readme-epic-ndlss22-hero.png)

*Golden-hour validation capture under `EPIC • North Atlantic Observatory` + `CDI-nDLSS 2.2` (`0.62×` Ray Reconstruction + Neural TAAU). Historical names provide context; all performance values are game-scaled.*

---

## v1.23.0 Highlights

- **In-House Neural Rendering Stack [`CDI-nDLSS 3.0-SR / 2.2`](wiki/en/MECHANICS/CDI_NDLSS.md)** (`#161` / `#163` / new)
  - **3.0-SR (`NDS3 v1`, `131,800` FP16 params, `263,632 B`)**: WebGPU `STORAGE` buffer, 4-layer `8×8` Shifted-Window FlashAttention Transformer (vectorized `vec4<f32>`, `≤ 16 KB` workgroup memory) + full-res G-Buffer SPADE/FiLM luminance-proportional chroma-safe synthesis across `High-WebGPU / Ultra / EPIC`, adding **`0.25× Hyper-Extreme`** and single-weight **`Generative / Faithful`** modes (keeping `2.2` as fast CNN fallback).
  - **2.2-A Ray Reconstruction (RR)**: albedo-demodulated `SSGINode`/`SSRNode` probes with a 5-tap Karis SSR firefly clamp that removes dark-deck 1-spp sparkles, supporting `neutral | enhanced` styles.
  - **2.2-B FP16 Neural TAAU + `Extreme 0.33×` (`NDS2 v5`, `4,896` params)**: 5-tap Catmull-Rom resampling, `3×3` YCoCg variance clamping, learned `12→8→2` temporal gate, and Halton(2,3) jitter; live `Extreme 0.33×` beats fallback TAAU `0.45×` by **`+1.54 dB`**.
  - **2.2-C Decoupled Neural MFG `NFG1 v1` (`1,600` params, `2×/3×/4×`)**: exact depth-guarded disocclusion warp, `±0.012` residual flow clamp, and luminance-dominated chroma-safe residual; beats classic velocity warp by **`+0.864 dB`** avg across `t ∈ {0.25, 0.50, 0.75}` (`+1.243 dB` at `t=0.50`).
- **EPIC Round 1 Physical Optics & Dual-Track Super-Resolution** (`#159` / `#160`): Stochastic GGX SSR (`metalRough` MRT), 2-bounce SSGI (`ReprojectedBeautyNode`), 3D shadow ray-marched `GodraysNode`, Weighted Blended OIT + depth Soft Particles, and up to **`2.0× SSAA`** reference scaling.
- **Lightweight `High-WebGPU Base` & Phase 1 Optimizations** (`#163`): hardware WebGPU automatically powers `high-quality` with safe WebGL2 fallback; fixed `F-14A` zero-normal silhouette borders, converted `CG-57` `Mk 41` VLS lids to dirty-checked `InstancedMesh`, added dynamic planar reflection culling, and wired real `gpuNdlssFgMs` profiler readback.
- **Everything from v1.22**: 24-hour dynamic time-of-day & 4K Milky Way sky, independent per-ship CAD warship rebuilds (4-tier LOD) with 3D battle damage & cell-by-cell VLS destruction, launcher-family launch VFX, 4 speculative weapons (`P-95 Hailstorm`, `P-98 Flashveil`, `P-105 Sidestep`, `RIM-165`), Mission Lobby, Free-Cam (`V`) / Hide UI (`H`) / Photo Studio (`P`), and the live Visual Scenario Editor (`scenario-editor.html`).

---

## Graphics Tiers & `40 CU RDNA 3.5` Benchmark Summary

| Tier | Backend | Highlights |
| --- | --- | --- |
| `standard` (`STD`) | WebGL2 | Baseline lighting, ocean, and lightweight silhouettes |
| `high-quality` (`HIGH`) | **`High-WebGPU Base`** / WebGL2 fallback | `metalRough` MRT + `0.35×` mirror SSR + **`CDI-nDLSS 2.2` / `MFG`** (safe WebGL2 fallback) |
| `webgpu-ultra` (`ULTRA`) | Native WebGPU + TSL | `ClusteredLighting`, Bruneton 3-LUT, 16×64 FFT, 0.5× planar water reflections, 0.5× SSGI, 4K shadows, Froxel, 131K particles |
| `webgpu-epic` (`EPIC`) | Native WebGPU + TSL | **Full Physical Optics**, dual-track super-resolution (`2.0× SSAA` / **`CDI-nDLSS 2.2`**), 4K Milky Way, 8K shadows, 128² 3-cascade FFT, 262K particles (risk gate) |

| Metric (`40 CU RDNA 3.5`, 0 errors) | Hard Budget | `720p` | `1080p` | `1440p` |
| --- | --- | ---: | ---: | ---: |
| `gpuNdlssSrMs` (`NDS2 v5`, 2.2-A/B) | `1080p ≤ 2.5 ms` / `1440p ≤ 4.5 ms` | `0.69–0.89 ms` | **`1.60–1.95 ms`** | **`3.03–3.16 ms`** |
| `gpuNdlssFgMs` (`NFG1 v1`, 2.2-C) | `1080p ≤ 1.5 ms` / `1440p ≤ 2.5 ms` | `0.40–0.47 ms` | **`0.93–1.22 ms`** | **`1.79–2.28 ms`** |
| `High-WebGPU` + SR + `MFG 4×` (Avg/Med FPS) | — | `87.1 / 100.0` | `77.0 / 100.0` | `81.0 / 100.0` |
| `EPIC` + SR Extreme `0.33×` + `MFG 2×` | — | `61.0 / 99.0` | `56.6 / 50.3` | `55.3 / 50.3` |
| `EPIC` + SR Bal `0.62×` + `MFG 4×` | — | `72.3 / 100.0` | `69.1 / 100.0` | `63.5 / 99.0` |

> See [CDI-nDLSS 2.2 Wiki](wiki/en/MECHANICS/CDI_NDLSS.md) and [docs/WEBGPU_ULTRA.md](docs/WEBGPU_ULTRA.md) for the full 13-mode FPS matrix, comparison captures, and architecture graph.

---

## Why It Is Different & Simulation Invariants

![Fleet physical-launch verification](verification-fleet-launch-cycle.png)

*Multi-ship physical-launch verification: companion ships must complete their own track, magazine, launcher cell, and departure cycle; coordinators may not bypass ownership.*

1. Weapons use observed tracks until their own seekers acquire; they do not read target truth directly.
2. Link 11/16 cues do not automatically grant shipboard weapon authority.
3. Fleet coordinators assign tasks but cannot consume ammunition or spawn weapons.
4. Shipboard SAMs must pass through the firing ship's track, fire control, magazine, channels, and Mk 10/Mk 41 state machine.
5. `weapons-away`, AAR, and ACMI launch records are created only after physical departure.
6. Every ship, aircraft, missile, and decoy is an independently owned entity (**428 runtime diagnostic fields**).

## Current Capabilities

| Status | Capability |
| --- | --- |
| **Stable** | Core simulation loop, radar tracks, shipboard AAW, physical launchers, ECM/decoys, AAR/ACMI, Visual Scenario Editor, immersive Mission Lobby |
| **Optional** | Multi-ship force, joint-air combat, AEW/GCI, Link 11/16, era-gated CEC, ARM/SEAD, 4 speculative weapons (`P-95 / P-98 / P-105 / RIM-165`) |
| **Experimental** | `High-WebGPU Base`, WebGPU Ultra, `EPIC • North Atlantic Observatory`, full physical optics, `CDI-nDLSS 2.2` (RR / Neural TAAU / `NFG1` MFG), 4K Milky Way, 3-cascade FFT, Photo Studio (`P`) |

## Quick Start

Node.js 20.19+ or 22.12+ is required.

```bash
npm install
npm run dev                  # http://127.0.0.1:5173/
npm run build                # tsc + vite build + verify:seo:built
npm run verify:cdi-ndlss     # End-to-end CDI-nDLSS 2.2 WebGPU & PSNR check
npm run verify:docs          # Local markdown link & image integrity check
```

## Documentation Map

| Topic | Document |
| --- | --- |
| In-house neural SR, Ray Reconstruction & Neural MFG | [CDI-nDLSS 2.2 Wiki](wiki/en/MECHANICS/CDI_NDLSS.md) · [WEBGPU_ULTRA.md](docs/WEBGPU_ULTRA.md) |
| Neural Red-side coordinator & Headless Battle Sim | [Acommander v1 Wiki](wiki/en/MECHANICS/ACOMMANDER.md) · [🤗 Hugging Face (Acommander-v1)](https://huggingface.co/Kisara-Lab/Acommander-v1) |
| Graphics tiers, physical optics, 24h time & sky/water | [Rendering & Environment Wiki](wiki/en/MECHANICS/RENDERING_AND_ENVIRONMENT.md) |
| Run the demo and learn controls, cameras, and AAR | [Live demo](https://kisara-lab.github.io/game-coldwar-intercept/) · [Operations guide](docs/zh/OPERATIONS.md) |
| Build scenarios visually and edit JSON | [Scenario Editor Wiki](wiki/en/SCENARIOS/SCENARIO_EDITOR.md) · [Scenario platform](wiki/en/SCENARIOS/SCENARIO_PLATFORM.md) |
| OODA loop, sensors, guidance, EW, and damage | [Simulation manual](docs/zh/SIMULATION.md) · [Mechanics Wiki](wiki/en/MECHANICS/README.md) |
| Ships, aircraft, and missile parameters | [Platforms](wiki/en/PLATFORMS/README.md) · [Missile parameters](wiki/en/WEAPONS/MISSILE_PARAMETERS.md) |
| Telemetry, AAR, Tacview, and architecture boundaries | [Telemetry](wiki/en/MECHANICS/TELEMETRY.md) · [Architecture](ARCHITECTURE.md) |
| Regression checks and release notes | [Verification](docs/zh/VERIFICATION.md) · [CHANGELOG](CHANGELOG.md) |

## Source Map

```text
src/
  air/             Air platforms, flight dynamics, AI, sensors, weapons, AEW, and model assets
  fleet/           Fleet, formations, Link 11, command, and task allocation
  ships/           Per-ship runtime, sensors, weapons, ECM, CIWS, and damage
  ship-defense/    Shared shipboard engagement, targets, launchers, and visual runtime
  datalink/        Link 11, Link 16, era config, and observability
  cec/             Measurement fusion, covariance, network, and engagement support
  defense/         Shared target sources, observation selection, and settlement
  sensors/         Passive IRST/ESM
  arm/             Emitters, homing, and SEAD
  radar/           Horizon, RCS, unit conversion, and pulse-Doppler filtering
  tracks/          Track-conflict fusion
  soviet-c2/       Soviet GCI, maritime targeting, and salvo coordination
  threats/         Anti-ship missile catalog & models (incl. speculative weapons)
  scenarios/       Built-in scenarios
  scenario-system/ Versioned JSON, compiler, session, objectives, guidance, and orders
  space-weather/   Space weather timeline, zones, and propagation effects
  environment/     Weather fronts
  lost-comms/      Lost-comms doctrine
  audio/           Dynamic score and theme tracks
  platforms/       Enemy platform catalog, models, and runtime
  surface/         Surface asset gallery
  aar/             AAR, ACMI recorder, and exporter
  editor/          Visual Scenario Editor
  models/          Procedural warships (models/ships/* 4-tier CAD), aircraft, and weapons
  visual/          WebGPU Ultra/EPIC physical optics, CDI-nDLSS 2.2 (NDS2 v5 + NFG1 v1), FFT ocean, 4K Milky Way, 24h time, battle damage & launch VFX
  main.ts          Scene wiring, frame loop, UI, and compatibility bridges
  input.ts         Input guards and hotkey routing
public/models/     FP16 neural weights (cdi-ndlss2-f16.bin / cdi-ndlss-fg-f16.bin)
scripts/           Unit, browser, dataset capture, PyTorch training, and regression gates
docs/              Architecture, simulation, scenario, radar, WebGPU, and verification docs
wiki/              Bilingual mechanics, CDI-nDLSS, platform, weapon, and scenario encyclopedia
```

## License

Licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE) for learning, research, and non-commercial use.
