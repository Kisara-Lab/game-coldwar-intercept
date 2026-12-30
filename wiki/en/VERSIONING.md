# Wiki Versioning

The package and HUD are now **`1.23.0`** (reviewed 2026-12-31). See [CHANGELOG](../../CHANGELOG.md) for the complete release record. Values are game-scaled, not real-world deployment data. Update both languages when mechanisms change.

## v1.23.0 highlights

- **In-house neural rendering stack [`CDI-nDLSS 2.2`](MECHANICS/CDI_NDLSS.md)** (`#161` / `#163`): evolved from `CDI-nDLSS 1.0` to **`NDS2 v5`** (`4,896` params, albedo-demodulated Ray Reconstruction + 5-tap Karis SSR clamp + FP16 Neural TAAU + `Extreme 0.33×`) and **`NFG1 v1`** (`1,600` params, depth-guarded Neural MFG `2×/3×/4×`, `+0.864 dB` avg over classic velocity warp).
- **EPIC Round 1 Physical Optics & Dual-Track Super-Resolution** (`#159` / `#160`): Stochastic GGX SSR (`metalRough` MRT), 2-bounce SSGI, 3D shadow ray-marched `GodraysNode`, Weighted Blended OIT + Soft Particles, and up to **`2.0× SSAA`** reference scaling.
- **Lightweight `High-WebGPU Base` & Phase 1 Optimizations** (`#163`): automatic hardware WebGPU on `high-quality` (safe WebGL2 fallback), `F-14A` safe normals fix, `CG-57` `Mk 41` VLS `InstancedMesh` lids, dynamic planar reflection culling, and real `gpuNdlssFgMs` profiler readback.

## v1.22.0 highlights

- Native zero-readback WebGPU Ultra pipeline (`SSGINode`, 4K `TileShadowNode`, planar water reflections, Milky Way sky, Froxel, indirect GPU particles) plus the opt-in **`EPIC • North Atlantic Observatory`** enthusiast tier with explicit risk confirmation.
- **24-hour dynamic time-of-day system** (6 presets, `0/1/60/360X` flow, nocturnal ship lighting, searchlights default off).
- **Independent per-ship CAD warships (4-tier LOD)**, **3D physical battle damage & cell-by-cell Mk 41 / rotary-drum S-300F VLS destruction**, and **launcher-family launch VFX**.
- **4 speculative weapons**: `P-95 Hailstorm`, `P-98 Flashveil`, `P-105 Sidestep`, and `RIM-165`.
- **Immersive left-docked Mission Lobby**, streamlined masthead (`MORE ▾`), Free-Cam (`V`), RMB free-look, Hide UI (`H`), and Photo Studio (`P`).
- **Visual Scenario Editor** (`scenario-editor.html`) shipped with 13 threats, `RIM-165` loadout sync, and 24h time controls.

## v1.21 and earlier history

v1.21.0 introduced versioned scenarios, Full-Spectrum Blackout, space weather and lost-comms doctrine; v1.21.1 corrected orchestration, missions and objective settlement. Later main includes passive sensing, CEC, ARM/SEAD and radar scale/Doppler changes. See [architecture](../../ARCHITECTURE.md) and the [radar specification](../../docs/zh/RADAR-MODEL.md) for ownership and limits.

## v1.15.0 documentation boundary

v1.15.0 applies a second refinement pass to the six procedural air assets: it corrects shared loft-fuselage normals, improves nozzles, the arresting hook, tail guns, markings, lights, and AEW animation, unifies model and runtime station definitions, and moves F-14 wing sweep to a model-declared 20°–68° geometry contract. The six aircraft retain the common 2 m/unit display scale and separately constructed Ultra, High, and Low geometry.

Platform-page model sections describe this asset release; flight, radar, weapon, and AI values remain game-scaled and do not become real-world performance data because the silhouettes are more detailed. Structural model tests and 63 serial static captures can establish relative dimensions, independent LOD ownership, identifying features, and store contact. They do not replace joint-scenario regression for flight, combat, damage, or AAR behavior.

## v1.1.0 historical boundary

v1.1.0 first placed the six aircraft on one 2 m/unit visual scale and introduced independently constructed Ultra, High, and Low geometry. The v1.0.0 runtime/catalog release must not be described retrospectively as containing those refined assets; v1.15.0 is a later refinement and does not rewrite the historical tag.

Stable means part of the standard entity and telemetry loop; Optional requires a scenario/settings switch; Experimental may change output or performance. These labels do not imply inclusion in a historical release tag.

## Current capability notes

Passive IRST/ESM sensing, EMCON, and CEC are implemented as explicit, era-gated runtime capabilities. CEC is restricted to the `cec-enabled` US network configuration; Soviet platforms do not receive Link 16 or CEC. The `MIG-29A-SEAD` / `Kh-31P-C` pair is a fictional late-Soviet concept and is rejected in earlier eras.

**Passive sensing / emission-control chain**: IRST, ESM, passive tracks, fusion and EMCON are implemented on capable platforms; passive observations do not grant target truth or unrestricted firing authority.

**CEC (Cooperative Engagement Capability)**: separate measurement/covariance fusion, networking, engagement support and missile updates are implemented. Link 11/16 sharing alone is not CEC. Remote support preserves physical launch and terminal-acquisition gates. Historical AIM-54A/C updates remain launcher-owned; the hypothetical AIM-54X CEC has a separate contract.

**Anti-radiation operations and missiles**: emitter state, observed tracks, dedicated seeker acquisition/loss/reacquisition and SEAD mission integration are implemented. Era and catalog gates apply; availability is not universal.

Carrier operations, aerial refuelling, and towed decoys remain future work. The visual scenario editor shipped in v1.22.0; WebGPU Ultra / EPIC run on the experimental native zero-readback backend.
