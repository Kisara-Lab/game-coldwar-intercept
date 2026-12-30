# Changelog

Release history follows repository tags. `Unreleased` describes changes on main after
the latest released version.

## Unreleased

## 1.23.0 - 2026-12-31

### Added

- **Dual-Track Super-Resolution & Observatory Cinematography** (`#159`): dual-track scaling on `EPIC` supporting up to **`2.0× SSAA`** ground-truth reference alongside real-time upscalers and Observatory camera/framing upgrades.
- **EPIC Round 1 Physical Optics** (`#160`):
  - **Stochastic GGX SSR** driven by per-pixel `metalRough` MRT for physically varied wet-deck, matte-steel, and polished-radome reflections.
  - **2-bounce SSGI** fed by `ReprojectedBeautyNode` previous-frame reprojected beauty buffer.
  - **3D shadow ray-marched Godrays** (`GodraysNode` + `BilateralBlurNode` + `depthAwareBlend`) casting volumetric shafts through radar trusses even when the sun is off-screen.
  - **Weighted Blended OIT (`OITPassNode`) & depth Soft Particles**, eliminating smoke/plume sorting flicker and hard ship-hull intersections.
- **`CDI-nDLSS 1`** (`#161`): native FP16 residual AI-SR with OIT Reactive Mask, Smart DRS (`cdi-ndlss-auto`), optical-flow `FG 2×`, 5-tier scaling, and **`3×–5.5×` EPIC FPS optimization**.
- **`High-WebGPU Base` Tier** (`#163`): automatically enables hardware WebGPU for `high-quality` when a non-fallback adapter is present (SwiftShader/CI remains safely on WebGL2), retaining `metalRough` MRT + `0.35×` mirror SSR + `CDI-nDLSS` / `MFG` while bypassing heavy `EPIC`-only passes.
- **`CDI-nDLSS 2 / 2.1 / 2.2` Neural Rendering Stack** (`#163`):
  - **`NDS2 v3` (`2.1`)**: half-res 16ch spatial-major DW-Sep U-Net (`2,692` params) with native WGSL `enable f16;`, hardware-bilinear 8ch guide textures, cached bind groups, **`7.6×–9.6×` faster SR** (`1080p`: `11.48 → 1.32–1.39 ms`), and **`MFG 2×/3×/4×`**.
  - **`2.2-A` Albedo-Demodulated Temporal Ray Reconstruction (`NDS2 v4`)**: demodulates raw `SSGINode`/`SSRNode` probes with albedo, adds `neutral | enhanced` style presets (`#sbCdiNdlssStyle`, `?ndlssStyle=`, `?rrBypass=1`), and applies a **5-tap Karis/neighborhood SSR firefly clamp** eliminating dark-deck 1-spp specular speckles.
  - **`2.2-B` Learned FP16 Neural TAAU + `Extreme 0.33×` (`NDS2 v5`, `4,896` params / `9,824 B`)**: adds `cdi-ndlss-extreme` (`0.33×`), `Halton(2,3)` `±0.375 px` camera jitter, internal-res `fgCaptureRT`, **5-tap Catmull-Rom** resampling, `3×3` YCoCg variance clamp, learned `12→8→2` gate, and subtle hull edge micro-sharpening (`?taauFallback=1`). Live `Extreme 0.33×` (`20.64 dB`) beats fallback TAAU `0.45×` (`19.10 dB`) by **`+1.54 dB`**.
  - **`2.2-C` Decoupled Engine-Guided Neural MFG (`NFG1 v1`, `1,600` params / `3,232 B`)**: half-res flow/occlusion net + full-res synthesis (`?mfgMode=classic` A/B switch), tightened **`±0.012`** residual flow clamp, exact `prevDepth`/`curDepth` disocclusion guard, luminance-dominated residual (`0.14`), and chroma-difference loss (`0.20 * c_loss`). Beats classic velocity warp by **`+0.864 dB`** avg across `t ∈ {0.25, 0.50, 0.75}` (`+1.243 dB` at `t=0.50`).

### Changed

- **Phase 1 Performance Upgrades** (`#163`): converted `CG-57` `Mk 41` VLS wells to merged static meshes + dirty-checked `InstancedMesh` lids wired to `launcher-runtime.ts` and `ship-damage-system.ts`; added dynamic planar reflection exclusion (`setPlanarExclusionCollector`) skipping high-altitude aircraft (`y > 35`), missiles (`y > 40`), and distant ship `highDetail` (`> 220 m`).
- **Overhauled `README.md` / `README_EN.md`**: replaced legacy `v1.20` / `Kh-22` prose blocks with a modern `v1.23.0` overview, fresh UI-hidden `EPIC + CDI-nDLSS 2.2` hero screenshot (`readme-epic-ndlss22-hero.png`), `40 CU RDNA 3.5` benchmark tables, and fixed `Kisara-Lab/game-coldwar-intercept` release links.
- Bumped `package.json` and HUD/About metadata (`index.html`) from `1.22.0` to **`1.23.0`**.

### Fixed

- Eliminated `F-14A` jagged black silhouette border caused by `normalize(vec3(0))` NaNs in zero-cleared sky/ocean texels (`safeNormalizeNormal`, NaN sanitization, background depth-jump guard, `#163`).
- Fixed `TAAU` pale ocean blotch haze over animated waves by raising low-scale `currentFrameWeight` (`#163`).
- Wired `LABEL_PAIR.ndlssFg` timestamp readback in `src/visual/webgpu-profiler.ts` to report real `gpuNdlssFgMs` (`#163`).
- Updated `scripts/verify-cdi-ndlss.mjs` to assert `cdiNdlssRr="on"`, `cdiNdlssTaau="neural"`, `cdiNdlssFgBackend="neural-nfg1"`, and exact `srExtreme` (`upscaler="cdi-ndlss"`, `scale="0.33"`) telemetry keys.

### Documentation

- Added bilingual **`CDI-nDLSS 2.2`** encyclopedia pages: `wiki/MECHANICS/CDI_NDLSS.md` and `wiki/en/MECHANICS/CDI_NDLSS.md` (with Mermaid compute graph, `40 CU RDNA 3.5` benchmarks, and 3 staged comparison images in `wiki/assets/rendering/`).
- Upgraded `wiki/MECHANICS/RENDERING_AND_ENVIRONMENT.md`, `wiki/en/MECHANICS/RENDERING_AND_ENVIRONMENT.md`, and `docs/WEBGPU_ULTRA.md` with EPIC Physical Optics, Dual-Track `2.0× SSAA`, and `High-WebGPU Base`.
- Updated `wiki/README.md`, `wiki/en/README.md`, `wiki/MECHANICS/README.md`, `wiki/en/MECHANICS/README.md`, `wiki/VERSIONING.md`, and `wiki/en/VERSIONING.md` to `v1.23.0`.

### Verification

- **`40 CU RDNA 3.5` GPU Budgets**: `gpuNdlssSrMs` `720p: 0.69–0.89 ms` / `1080p: 1.60–1.95 ms` (`≤ 2.5 ms`) / `1440p: 3.03–3.16 ms` (`≤ 4.5 ms`); `gpuNdlssFgMs` `720p: 0.40–0.47 ms` / `1080p: 0.93–1.22 ms` (`≤ 1.5 ms`) / `1440p: 1.79–2.28 ms` (`≤ 2.5 ms`).
- `npm run build` (`tsc && vite build && verify:seo:built`), `npm run verify:seo`, `npm run verify:docs`, `npm run verify:app-smoke`, `npm run verify:cdi-ndlss` (`passed: true`, 0 console/page errors).

## 1.22.0 - 2026-12-27

### Added

- **Native WebGPU Ultra Full Pipeline & `EPIC • North Atlantic Observatory` Tier**:
  - Wired native `SSGINode` (half-res recurrent GI + denoiser) and `TileShadowNode` (`2×2` `4096×4096` Ultra / `4×4` `8192×8192` EPIC flagship-following shadows) alongside Bruneton 3-LUT atmosphere, 3D Froxel scattering (`120×68×48` / `160×90×64`), Hi-Z pyramid, switchable `TRAA`/`TAAU`/`FSR1` upscalers, `shader-f16`/`subgroups` gating, indirect GPU particle compaction (`131K` / `262K`), `BundleGroup`, and live GPU timestamp profiler (`[P]`).
  - Added **planar water reflections** (`0.5×` Ultra / `0.75×` 5-tap EPIC) and **real-astronomical celestial Milky Way night sky** (`4096×2048` HDR on EPIC).
  - Added the opt-in enthusiast **EPIC • North Atlantic Observatory** tier with an explicit risk confirmation checkbox and force-override modal (`#sbWebGpuEpicRiskBox` / `#epicRiskGateModal`).
- **24-Hour Dynamic Time-of-Day System** (`src/visual/time-of-day-system.ts`): 6 quick presets (`05:30` Dawn, `12:00` Noon, `16:00` Golden, `18:45` Dusk, `19:45` Blue Hour, `00:30` Midnight), continuous clock flow (`0X / 1X / 60X / 360X`), synchronized sky/sun/moon/fog/exposure, ship nocturnal lighting, and toggleable searchlights (default off).
- **4 Concept / Speculative Weapons**:
  - **P-95 Hailstorm** (`src/threats/p95-hailstorm.ts`): anti-ship cluster munition dispensing 42 submunitions (28 EFP + 14 anti-radar) across 3 waves over the deck.
  - **P-98 Flashveil** (`src/threats/p98-flashveil.ts`): standoff precursor triggering 3 intense flashes and metallic dust clouds that degrade radar and blind optical/CIWS tracking prior to follow-on strikes.
  - **P-105 Sidestep** (`src/threats/p105-sidestep.ts`): aerospace RCS side-thrust maneuvering anti-ship missile (28G lateral bursts).
  - **RIM-165** (`src/interceptor-data.ts`): hit-to-kill RCS lateral-divert anti-air interceptor (`52°/s` turn rate, `hasRcsDivert: true`, `hitToKill: true`).
- **Independent High-Precision Warship CAD Models & 4-Tier LOD** (`src/models/ships/long-beach/`, `src/models/ships/ticonderoga/`, `src/models/ships/moskva/`): ground-up per-ship modeling (`standard / high / ultra / epic`, `256 → 2048px` PBR textures), realistic low freeboard, true-scale Mk 10, authentic 4-face SPY-1B placement, solid pyramidal Soviet foremast, white-capped 16× P-500 Bazalt, and tilted circular-lens 3R41 Top Dome.
- **3D Physical Ship Battle Damage & Cell-by-Cell VLS Destruction** (`src/visual/ship-damage-system.ts`): 4-tier damage LOD (`256→1024px` scorch/fracture, `6→14` armor petals, hanging wires on Ultra/EPIC), dual hull+superstructure charring, flush `+Z` sensor-face overlays, cluster micro-breaches, real cell-by-cell Mk 41 lid destruction, and circular rotary-drum S-300F VLS pit destruction.
- **Launcher-Family Launch VFX & Ship Animations** (`src/visual/launch-effects.ts`): distinct VFX for Mk 41 VLS (vertical core + 360° deck ring), Mk 10 rail (rail-tail booster jet), Harpoon canister (muzzle + rear backblast), and Moskva P-500 Bazalt (double-ended blast + physics-tumbling white nose cap), plus soft funnel exhaust (zero smoke on nuclear CGN-9), hoist-pinned flag wave, and spinning Moskva radars.
- **Immersive Mission Lobby, Streamlined Masthead & Camera/Scenic Controls**:
  - Replaced the stacked opening form wall with a compact left-docked glass Mission Lobby (4 quick-start mode cards, ship/graphics segmented selectors, featured homepage **Scenario Editor** button, quick option chips, collapsible 4-tab Advanced Sandbox drawer preserving all `#sb*` IDs) and top-right utility pill (`TOOLS ▾`, `SCENIC`, `EN/中文`, `⚙`, `?`).
  - Streamlined in-game masthead to `PAUSE`, `TIME: 1X`, `FREE CAM`, `HIDE UI`, and `MORE ▾` dropdown.
  - Added RMB free-look, MMB/`Shift+RMB` pan, `V` Free-Cam (`WASD/QE/Shift`), one-click Scenic Hide-UI (`H`), and `P` Photo Studio shortcut.
- **Visual Scenario Editor Integration** (`scenario-editor.html`, `src/editor/editor-app.ts`): integrated `P-95 Hailstorm`, `P-98 Flashveil`, `P-105 Sidestep` (with auto-altitude and weapon notes), `RIM-165` ship loadout + flagship ammo sync, 8 time-of-day presets + `startHour` + `timeFlowRate` + `coastBackdropId`, and end-to-end `?scenarioDraft=...` launch round-trip.
- Earlier post-1.21.1 additions included in this release: RBS-15 Mk. II, Exocet MM38, R-360 Neptune, baseline 3M24 Uran, and Type 80 ASM-1 as in-flight threats; passive IRST/ESM & EMCON (#12); measurement-level CEC in `cec-enabled` era (#16); anti-radiation emitter tracking & era-gated SEAD (`MIG-29A-SEAD`, `Kh-31P-C`, #18); shared radar horizon, named RCS profiles, and look-down pulse-Doppler filtering (#36).

### Fixed

- Tagged every Ticonderoga (CG-57) Mk 41 VLS cell with `bank: "FWD" | "AFT"` so `vlsLoadOrder()` loads all 122 cells (`FWD 61/61 · AFT 61/61`, `MR 48 / ER 32 / RCS 16`) instead of `0/0` (`WAIT: MAG EMPTY`), restoring automatic and manual SAM launches.
- Restored `autoFire`, `ciwsEnabled`, and default salvo parameters when switching back from Pure Air / Polar Blackout modes; honored `simulation.autoFire` in compiled scenarios.
- Fixed `Number(todSearchParams.get("timeOfDayHour"))` evaluating `null` as `0`, which inadvertently booted the default scene at midnight `0X` and ignored scenario `timeOfDay`.
- Fixed `#todBar` z-index stacking so the masthead `MORE ▾` dropdown always renders cleanly on top.
- Fixed Mk 10 reload arm clipping and forward stow azimuth (`0`).
- Earlier post-1.21.1 fixes included: return-fuel reserve (#17), setup-field hotkey guard (#19), scenario `worldUnitsPerKm` propagation (#20), seeker-specific defensive axes (#23, #24), emitter health/ceiling/admissibility fixes (#25, #27–#30), and air-missile engagement ledger settlement (#31).

### Documentation

- Comprehensive v1.22.0 bilingual documentation & Wiki encyclopedia refresh: updated `README.md`, `README_EN.md`, `docs/WEBGPU_ULTRA.md`, `docs/zh/OPERATIONS.md`, `docs/zh/SCENARIO_SYSTEM.md`, `docs/zh/VERIFICATION.md`, `docs/zh/ARCHITECTURE.md`, `wiki/` and `wiki/en/` indexes/weapons/platforms/mechanics, plus in-app About and Help modal.
- Added 6 new bilingual Wiki guides: `P95_HAILSTORM`, `P98_FLASHVEIL`, `P105_SIDESTEP`, `RIM165_SIDETHRUST`, `RENDERING_AND_ENVIRONMENT`, and `SCENARIO_EDITOR`.

### Verification

- `npm run verify:docs`, `npm run build` (`verify:seo:built`), `npm run verify:lobby-ui`, `npm run verify:scenario-editor`, `npm run verify:launch-effects`, `npm run verify:webgpu-epic-observatory`, `npm run verify:camera-scenic-ui`, `npm run verify:scenario-system`, `npm run verify:scenario-triggers`, `npm run verify:scenario-objectives`.

## 1.21.1 - 2026-08-12

### Fixed

- Reworked Full-Spectrum Blackout orchestration, strike-wave execution and command messages (#10, #11).
- Corrected launch/store management, mission and formation orders, objective outcomes including escaped threats, and scenario command/phase overrides.
- Added full-duration, simulation-rate and strike-corridor regression coverage.

### Documentation

- Music documentation (#8) and live-demo discovery/SEO updates (#9).

## 1.21.0 - 2026-08-05

### Added

- Versioned JSON scenario validation, normalization, migration, compilation, import/export and session/runtime boundaries, with legacy adapters (#7).
- Full-Spectrum Blackout joint scenario, opening briefing, guidance, objectives, deterministic weather/space-weather zones, Link 11/16 propagation degradation and lost-comms doctrine.
- Dynamic score/theme runtimes and Silent Meridian music assets; weather/network diagnostics and track-conflict fusion.

## 1.20.0 - 2026-08-02

### Changed

- Rebuilt the procedural USS Long Beach (CGN-9), USS Lake Champlain (CG-57), and Project 1164/Slava-class surface assets with more faithful hull proportions, superstructure massing, sensor silhouettes, weapon placement, and aviation-deck layouts.
- Corrected Long Beach to the declared real-world length-to-beam ratio and reduced the inherited vertical exaggeration without changing ship-local launcher and hardpoint ownership.
- Reworked CG-57's separated AEGIS blocks, SPY-1 faces, SPG-62 directors, lattice masts, uptakes, Mk 41 banks, guns, hangar, and deck equipment.
- Reworked Project 1164's stepped superstructure, paired P-500 canisters, S-300F field, radar set, close-in weapons, and aft aviation area.
- Enabled quality-aware ship LOD selection and preserved class-identifying features in Standard quality, including the Long Beach command island and both CG-57 Mk 41 banks.
- Updated multi-ship browser regressions to validate total SAM consumption and physical owner/launcher evidence without assuming a single interceptor subtype.

### Added

- A dedicated surface-platform gallery for CGN-9, CG-57, and Project 1164 with fixed bow-quarter, beam, top, and stern-quarter inspection views.
- A serial 18-image Chromium capture gate covering Ultra, High, and Standard tiers, visible dimensions, real/model length-to-beam ratios, mesh counts, and triangle counts.
- Display-only Standard-tier launcher and silhouette proxies that do not expose launcher metadata, ammunition, hardpoints, or weapon authority.

### Release Boundaries

- V1.20 is a surface-platform visual, proportion, LOD, and validation update. It does not retune ship sensors, weapon performance, seeker logic, or lethality.
- Real platform and equipment names remain paired with game-scaled performance values.
- Static gallery evidence verifies visible construction and LOD behavior; physical launch ownership remains covered by runtime browser regressions and AAR evidence.

### Verification Evidence

- `git diff --check`
- `npm run verify:docs`
- `npx tsc --noEmit`
- `npm run build`
- `npm run capture:surface-platform-lods`
- `npm run verify:cg57`
- `npm run verify:fleet-launch-cycle`
- `npm run verify:default-engagement`
- `npm run verify:bilateral-launch`
- `npm run verify:surface-salvo`
- `npm run verify:platform-defense-visual`
- `npm run verify:default-platform`
- `npm run verify:platform-arrival`

## 1.15.0 - 2026-07-29

### Changed

- Completed a second-pass visual rebuild of the procedural F-14A, A-6E, MiG-29A, Tu-16K, E-2C, and Tu-126 assets while preserving the shared 2 metres-per-unit display scale and independent Ultra, High, and Low geometry.
- Corrected the shared loft-fuselage triangle winding so exterior normals face outward across all rebuilt aircraft.
- Refined common jet nozzles with circumferential petals, a positive rim, and a recessed hot-section face; corrected the A-6E stowed arresting hook and made the Tu-16K tail cannon readable without changing the reference-length envelope.
- Replaced F-14-specific runtime and gallery sweep constants with a model-declared 20°–68° variable-geometry contract.
- Made MiG-29A and Tu-16K gameplay hardpoints consume the same platform-owned station definitions as their visual models, reducing duplicated attachment coordinates.
- Recalibrated mounted stores, markings, lights, engine details, propellers, and rotodomes across the six aircraft and all three LOD tiers.

### Added

- A 63-image serial visual gate covering five Ultra inspection angles, High/Low silhouette views, F-14 sweep states, and armed underside/rear-quarter views. The gallery uses dedicated underside fill so pylon contact and lower-surface normals remain inspectable.
- Stronger structural checks for outward normals, model-declared sweep limits, fixed-station ownership, mount contact, tier dimensions, and AEW animation assemblies.
- Versioned V1.15 Ultra rear-quarter views on every Chinese and English aircraft platform page, generated by a dedicated six-image serial capture script.

### Release Boundaries

- V1.15 remains a procedural aircraft asset, LOD, hardpoint-alignment, and validation update; it does not replace the flight AI, missile guidance, lethality, or ship-defense architecture.
- Historical platform and weapon names remain in use while performance values stay game-scaled.
- Static gallery evidence demonstrates asset construction and attachment quality, not air-combat probability or complete joint-scenario outcomes.

### Verification Evidence

- `git diff --check`
- `npm run verify:docs`
- `npx tsc --noEmit`
- `npm run build`
- `npm run verify:air-models`
- `npm run verify:aew`
- `npm run verify:air-weapon-models`
- `npm run verify:asset-detail-lod`
- `npm run verify:air-hardpoints`
- `npm run verify:air-visuals`
- `npm run capture:wiki-aircraft-ultra`
- `npm run verify:ultra-aurora`
- `npm run verify:aew-runtime`
- `npm run verify:air-camera`
- `npm run verify:aircraft-sam-damage`
- `npm run verify:joint-air`
- `npm run verify:mig29-combat`
- `npm run verify:soviet-maritime-runtime`
- `npm run capture:aircraft-lod-gallery`

## 1.1.0 - 2026-07-26

### Changed

- Rebuilt the procedural F-14A, A-6E, MiG-29A, Tu-16K, E-2C, and Tu-126 visual assets in modular `src/air/model-assets/` and `src/air/aew/model-assets/` paths.
- Applied one 2 metres-per-unit display scale to all six aircraft so their relative dimensions remain consistent; this display convention does not change game-scaled flight or weapon parameters.
- Replaced shared-detail aircraft rendering with separately constructed Ultra, High, and Low geometry and quality-aware distance selection.
- Added reference-dimension metadata and model-specific silhouettes: F-14 variable-sweep wings and fixed glove/pallet mounts; A-6 TRAM and five visible pylons; MiG-29 LERX, engine channels, IRST, and three pylon classes; Tu-16 glazed nose, integrated wing-root nacelles, tail turret, and KSR carrier beams.
- Rebuilt E-2C and Tu-126 AEW geometry with animated rotodomes and propellers. The E-2C uses the NTU-era four-blade/four-fin configuration; the Tu-126 uses the larger Liana installation and paired contra-rotating rotor sets on each of four NK-12 engines.
- Aligned mounted AIM-54A/AIM-7F/AIM-9L, AGM-84A, R-27R/R-73, and KSR-5 visuals with platform-owned attachment anchors while preserving entity, ammunition, and release ownership.
- Allowed AEW controllers to issue degraded, cue-only intercept vectors against measured unidentified airborne contacts. Classified aircraft remain preferred; unknown contacts receive lower command quality and higher uncertainty, and no target truth or weapon authority is exposed.

### Added

- An isolated aircraft asset gallery and a serial capture workflow for Ultra, High, Low, variable-wing, and armed hardpoint inspection.
- Structural verification for strict triangle-count reduction, independent geometry ownership, per-tier dimension tolerances, F-14 fixed-mount parentage, surface-marking tier ownership, and AEW propeller/rotodome animation.

### Release Boundaries

- The new assets improve visual proportions, silhouettes, LOD behavior, and store attachment. They do not change the rule that real-world names use game-scaled performance values.
- Static gallery screenshots and model-structure tests do not by themselves validate flight AI, missile lethality, seeker behavior, or the complete joint-combat loop; those require the existing runtime and browser regressions.
- Carrier operations, aerial refueling, CEC, towed decoys, passive sensor/EMCON chains, and anti-radiation warfare remain outside this release.

### Model Verification Evidence

- `npx tsc --noEmit`
- `npm run verify:asset-detail-lod`
- `npm run verify:air-models`
- `npm run verify:aew`
- `npm run verify:air-weapon-models`
- `npm run verify:air-hardpoints`
- `npm run verify:joint-air`
- `npm run verify:aew-runtime`
- `npm run verify:mig29-combat`
- `npm run verify:soviet-maritime-runtime`
- `npm run verify:air-camera` against the production preview
- `npm run build`
- `npm run capture:aircraft-lod-gallery`

## 1.0.0 - 2026-07-26

### Added

- Independent ship, aircraft, missile, and decoy combat entities.
- NTU-era fleet operations with CGN-9 Long Beach and CG-57 Lake Champlain.
- Link 11 era networking, optional Link 16 era configuration, and separate Soviet C2 models.
- Initial runtime/catalog support for F-14A, A-6E, Tu-16K, MiG-29A, E-2C, and Tu-126 air platforms. The refined scale-consistent Ultra/High/Low assets belong to v1.1.0.
- Three-dimensional flight dynamics, advanced flight AI, throttle regimes, fuel, damage, and formations.
- Radar tracks with horizon, RCS, error, aging, ECM, seeker FOV, and burn-through behavior.
- AIM-54A, AIM-7F, AIM-9L, R-27R, R-73, KSR-5, AGM-84A, P-15, P-500, P-700, Kh-22, Harpoon, RIM-67, SM-2MR, and SM-2ER catalog paths.
- Physical Mk 10 and Mk 41 launcher state machines, independent magazines, fire-control channels, and organic launch events.
- Fleet AAWC/OTC tasking, CIWS, ECM, SRBOC, subsystem damage, AAR, and Tacview ACMI export.
- WebGL high-quality environment and capability-gated WebGPU Ultra rendering path.
- Linked Chinese and English entry documentation with automated local-link verification.

### Release Boundaries

- Parameters are game-scaled despite real-world names.
- CEC, carrier operations, aerial refueling, towed decoys, and anti-radiation missiles are not included.
- Link 11/16 cues do not grant weapon authority; CEC is not simulated.
- WebGPU Ultra remains capability- and driver-dependent and must expose fallback status.

### Verification Evidence

- `npm run build`
- `npm run verify:docs`
- `npm run verify:default-platform`
- `npm run verify:default-engagement`
- `npm run verify:fleet-launch-cycle`
- `npm run verify:joint-air`
- `npm run verify:acmi-export`
- `npm run verify:webgpu-ultra`
- `npm run verify:webgpu-ultra-active`
