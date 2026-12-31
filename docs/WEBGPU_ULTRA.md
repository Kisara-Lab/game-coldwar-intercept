# WebGPU Ultra (Native WebGPURenderer + TSL)

> Updated for `three@0.188.0` and `three-gpu-pathtracer@0.0.31` native WebGPU Ultra migration.

`WEBGPU ULTRA` runs on the **native `WebGPURenderer` + TSL + `PostProcessing` pipeline**, with zero CPU readback during rendering. Standard (`standard`) and High Quality (`high-quality`) continue to use `THREE.WebGLRenderer` + `EffectComposer`.

## Boot-Time Backend Selection & Safe Fallback

- Launch Ultra directly via URL (`?tier=webgpu-ultra`, `?graphicsTier=webgpu-ultra`, or `?webgpuUltra=on`) or via persisted `userSettings.graphicsTier === "webgpu-ultra"`.
- `src/visual/render-backend.ts` probes `navigator.gpu` and `requestAdapter()` before binding a context to `#scene`.
- If WebGPU is unavailable or `WebGPURenderer.init()` fails, the app falls back immediately on the same page load to WebGL2 High Quality (replacing `#scene` in-place if needed) and reports `data-web-gpu-ultra-status="unsupported" | "failed"` with `data-web-gpu-ultra-error`.
- Switching across the WebGL2 <-> WebGPU Ultra boundary in the Settings modal or Sandbox saves the setting and presents a one-click reload confirmation banner.

## Native Zero-Readback Architecture

- **Forward+ Lighting**: `ClusteredLighting(1024, 32, 24, 64)` directly shades real scene `PointLight`s.
- **Ocean (`src/visual/ocean.ts`, `src/visual/webgpu-ocean-spectrum.ts`)**: 16-frame `64x64` Tessendorf/Phillips FFT displacement & Jacobian foam atlas stored in a renderer-owned `StorageTexture` (`zeroReadback = true`), blended with Gerstner residual, stern Kelvin wake, 8-slot impact splash rings, 3-layer volumetric cloud shadows, aurora reflection, and exponential fog in TSL.
- **Sky & Clouds (`src/visual/high-quality-environment.ts`, `src/visual/webgpu-atmosphere-luts.ts`)**: Bruneton 3-LUT atmosphere (`transmittance`, `singleScattering`, `multipleScattering`) in renderer-owned `StorageTexture`s, plus 16 ray-marched volumetric clouds sampling renderer-owned `128x128` FBM detail (`StorageTexture`) and `64x32x64` cloud volume (`Storage3DTexture`).
- **Aurora (`src/visual/aurora-environment.ts`)**: Three layered TSL aurora curtain domes.
- **Missile Trails (`src/visual/threat-particles.ts`)**: TSL `PointsNodeMaterial` exhaust/smoke/sea-mist trails.
- **Combat GPU Particles (`src/visual/webgpu-particles.ts`)**: 131,072-slot `StorageBufferAttribute` ring buffer integrated via TSL compute and rendered directly via `PointsNodeMaterial` (spray, debris, chaff, flare; shared scene depth; zero CPU readback bridge).
- **3D Froxel Scattering (`src/visual/webgpu-froxel-volume.ts`)**: `120x68x48` `Storage3DTexture` updated with active camera, `sunDirection`, and up to 24 live scene point lights.
- **Hi-Z Pyramid (`src/visual/webgpu-hiz.ts`)**: `rg32float` min/max depth `StorageTexture` mip chain built from opaque hull depth (layer 1) and sampled directly in TSL for conservative AO and short-range sun-direction contact shadows.
- **Post-Processing (`src/visual/webgpu-postprocessing.ts`)**: Native `PostProcessing` graph with switchable `TRAANode` (`1.0x`) / `TAAUNode` (`0.75x`) / `FSR1Node` (`0.75x`), half-resolution full-scene `SSGINode` (`0.5x`, `sliceCount=2`, `stepCount=8`, `giIntensity=6.5`, `radius=18`, `rg11b10ufloat-renderable` gated) paired with full-resolution Layer-1 opaque-hull `TemporalReprojectNode` + `RecurrentDenoiseNode` (`alphaSource="ao"`, `GTAONode` fallback via `?ssgi=off`), Hi-Z AO/contact shadows, opt-in `SSRNode` (`?ssr=on` only), 3D Froxel integration, `BloomNode`, 28-step radial God Rays, missile-chase chromatic aberration, 16³ ocean cinematic LUT, and vignette.
- **Tiled Directional Shadows (`src/visual/webgpu-tile-shadow.ts`)**: Native `TileShadowNode` (`2×2` tiles × `2048` = effective `4096×4096`) with a tightened `[-180, 180]` frustum (~`8.8 cm/texel` vs baseline `24.4 cm/texel`), light-space texel-snapped flagship tracking (`sun.target` added to scene), and `?tileShadow=off` fallback to baseline `2048×2048` (`[-250, 250]`). Includes a targeted `updateShadow` wrapper that temporarily hides `isBundleGroup` objects during layered `ArrayCamera` depth passes (workaround for `three@0.188.0` `WebGPUBackend.finishRender()` calling `currentPass.executeBundles()` when `currentPass` is `null`).
- **Photo Studio (`src/visual/cinematic-capture/pathtracer-engine.ts`)**: Uses native `WebGPUPathTracer` from `three-gpu-pathtracer/webgpu` when running on `WebGPURenderer`; WebGL2 tiers route Photo Studio to `CinematicCaptureEngine`.

## Removed Legacy Hybrid Bridge Modules

- `src/visual/webgpu-clustered-lighting.ts` (replaced by `ClusteredLighting`)
- `src/visual/temporal-reconstruction-pass.ts` (replaced by native `TRAANode`)
- `src/visual/hiz-screen-space-pass.ts` (replaced by `webgpu-hiz.ts` + TSL consumers)
- `src/visual/volumetric-light-samples.ts` (replaced by direct `PointLight` collection into `webgpu-froxel-volume.ts`)

## Runtime Diagnostics (`#scene` dataset)

- `data-web-gpu-ultra-status`: `idle`, `active`, `unsupported`, or `failed`
- `data-web-gpu-ultra-backend`: `WEBGL2` or `WEBGPU_NATIVE`
- `data-web-gpu-ultra-cloud-detail`: `OFF` or `STORAGE_FBM_128_ZERO_READBACK`
- `data-web-gpu-ultra-cloud-volume`: `OFF` or `STORAGE3D_64X32X64_ZERO_READBACK`
- `data-web-gpu-ultra-depth`: `OFF` or `OPAQUE_LAYER_DEPTH_NATIVE`
- `data-web-gpu-ultra-temporal`: `OFF` or `NATIVE_TRAA_1.0X`
- `data-web-gpu-ultra-lighting`: `WEBGL2_FORWARD` or `NATIVE_CLUSTERED_LIGHTING`
- `data-web-gpu-ultra-clustered`: `OFF` or `NATIVE_CLUSTERED_1024_32_24_64`
- `data-web-gpu-ultra-froxel`: `OFF` or `STORAGE3D_120X68X48_24_LIGHT`
- `data-web-gpu-ultra-ocean`: `GERSTNER` or `FFT_16X64_TSL_ZERO_READBACK`
- `data-web-gpu-ultra-ocean-compute`: `OFF` or `COMPUTE_RADIX2_ZERO_READBACK`
- `data-web-gpu-ultra-atmosphere`: `OFF` or `COMPUTE_BRUNETON_3_LUT_ZERO_READBACK`
- `data-web-gpu-particles`: `OFF` or `STORAGE_131072_ZERO_READBACK`
- `data-web-gpu-ultra-hi-z`: `OFF` or `MIN_MAX_DEPTH_STORAGE_ZERO_READBACK`
- `data-web-gpu-ultra-ssgi`: `OFF`, `GTAO_FALLBACK`, or `SSGI_RECURRENT_0.5X`
- `data-web-gpu-ultra-tile-shadow`: `OFF`, `SINGLE_2048`, or `TILE_2X2_4096_FOLLOW`
- `data-web-gpu-ultra-shadow-res`: `2048x2048` or `4096x4096`
- `data-web-gpu-rendered-frames`: frame counter for the native async `PostProcessing` loop

## GPU-Driven & Hardware Acceleration Features

- **Switchable Upscaler Stack (`src/visual/webgpu-postprocessing.ts`)**: Live-switchable `TRAA` (`1.0x`), `TAAU` (`0.75x` Lanczos2 + `SharpenNode` RCAS), and `FSR1` (`0.75x` EASU + RCAS) via Settings modal (`#cfgUpscaler`), Profiler HUD buttons, or `?upscaler=traa|taau|fsr1&scale=0.67~1.0`.
- **GPU-Driven Particle Compaction & Indirect Draw (`src/visual/webgpu-particles.ts`)**: Alive particles are compacted on the GPU (using `subgroupExclusiveAdd` + `subgroupAdd` when supported) into `compactIndices`, writing exact alive count into `IndirectStorageBufferAttribute` so `drawIndirect` draws zero dead vertices.
- **`BundleGroup` (`src/main.ts`)**: Static arctic coast backdrop geometry is wrapped in `BundleGroup` (`static = true`) for `GPURenderBundle` replay on WebGPU, invalidated via `needsUpdate = true` on visibility change.
- **Feature-Gated `shader-f16` & `subgroups` (`src/visual/webgpu-features.ts`)**: Automatically enabled where supported across Froxel volume (`f16`), Hi-Z pyramid reduction (`subgroups`), ocean FFT packing (`f16`), and particle compaction (`subgroups`), with `?f16=off` / `?subgroups=off` A/B controls and automatic `f32`/scalar fallbacks.
- **Real-Time GPU Profiler (`src/visual/webgpu-profiler.ts`)**: Combines `three@0.188.0` `GPUTimer` with 3-slot 256-byte-aligned `GPUQuerySet("timestamp")` readback rings for `frameMs`, `froxelMs`, `hizMs`, and `particlesMs`, plus live toggle buttons for Upscalers, `SSGI`, and `TILE SHADOW`. Press **`P`** or pass `?gpuStats=on` to toggle the overlay HUD.
- **Visual Quality Controls**: Persistent `ssgiEnabled` and `tileShadowEnabled` settings (both default `true`) exposed in the Settings modal (`#cfgSsgi`, `#cfgTileShadow`), `[P]` GPU Profiler HUD, and URL overrides (`?ssgi=on|off`, `?tileShadow=on|off`, `?ssgiGi=<n>`, `?ssgiScale=<n>`, `?tileShadowDebug=on`).

## Verification & Benchmark Commands

- `npm run verify:webgpu-ultra` (verifies native active or safe WebGL2 fallback under SwiftShader)
- `npm run verify:webgpu-ultra-active` (requires native WebGPU active path & zero errors)
- `npm run verify:webgpu-particles` (verifies zero-readback 131,072-slot GPU particle path)
- `npm run verify:webgpu-clustered` (verifies native `ClusteredLighting` with live explosion point lights)
- `npm run verify:webgpu-migration-lab` (lightweight `/webgpu-lab.html` regression gate, including `?hiz=on&mdi=on` Hi-Z culling benchmark)
- `npm run verify:webgpu-ssgi-tileshadow` (4-way A/B daylight flagship comparison + 2× crops, combat launch, aurora night, `TRAA`/`TAAU`/`FSR1` matrix, and runtime HUD/Settings toggle checks)
- `npm run verify:webgpu-water-reflections` (verifies planar water reflections + sky LUT reflections)
- `npm run verify:night-sky-milkyway` (verifies procedural astronomical starfield & Milky Way dome)
- `npm run verify:time-of-day` (verifies 24-hour dynamic lighting, nocturnal lights & searchlight toggle)
- `npm run verify:webgpu-epic-observatory` (verifies EPIC risk-gate persistence, 8K shadows, 128² 3-cascade FFT ocean, 4K sky, 262K particles)
- `npm run verify:cdi-ndlss3` (verifies **`CDI-nDLSS 3.0-SR` `NDS3 v1`** 4-layer Transformer across `High-WebGPU`, `Ultra`, `EPIC 0.25×/0.62×`, and `Generative / Faithful`)
- `npm run verify:cdi-ndlss` (verifies `v3` default + `v2` fallback + `NFG1 v1` MFG `2×/3×/4×` + `cutGuard` + `High-WebGPU`)
- `npm run bench:webgpu` (serial A/B benchmark across `TRAA 1.0x`, `TAAU 0.75x`, `FSR1 0.75x`, `f16`/`subgroups` off baseline, and `/webgpu-lab.html` Hi-Z culling)

## `EPIC • North Atlantic Observatory` Tier (v1.22.0)

`webgpu-epic` is an opt-in enthusiast preset on the native `WebGPURenderer` path. Selecting EPIC requires explicitly checking the GPU risk-warning confirmation box (`#sbWebGpuEpicRiskBox` / `#sbWebGpuEpicAcceptRisk`, or the force-override modal `#epicRiskGateModal` on reload).

| Subsystem | `webgpu-ultra` | `webgpu-epic` (Observatory) |
|---|---|---|
| Celestial Night Sky | Compute procedural starfield & Milky Way | `4096×2048` HDR Milky Way (`COMPUTE_CELESTIAL_4096X2048_EPIC_OBSERVATORY_ZERO_READBACK`) |
| Directional Shadows | `TileShadowNode` `2×2` = `4096×4096` | `TileShadowNode` `4×4` = `8192×8192` flagship-follow |
| FFT Ocean Surface | `16×64` radix-2 FFT `StorageTexture` | `16×128` 3-cascade FFT (`FFT_16X128_3CASCADE_TSL_ZERO_READBACK`) |
| Water Reflections | Planar `0.5×` + Sky LUT | Planar `0.75×` 5-tap + Sky LUT |
| SSGI & SSR | `0.5×` recurrent SSGI | `0.75×` `4×16` recurrent SSGI + SSR |
| Volumetric Clouds | `16` ray-marched clouds, `128×128` / `64×32×64` | `24×40` ray-marched clouds, `256×256` / `128×48×128` |
| 3D Froxel Fog | `120×68×48`, 24 lights | `160×90×64`, 32 lights |
| GPU Particles | `131,072` indirect slots | `262,144` indirect slots |
| Ship & Damage LOD | `1024px` PBR / `12` armor petals | `2048px` PBR / `14` armor petals + hanging wires |

### Additional v1.22.0 / v1.23.0 `#scene` Diagnostics

- `data-graphics-tier`: `standard`, `high-quality`, `webgpu-ultra`, or `webgpu-epic`
- `data-web-gpu-high-base`: `idle` or `active` (`High-WebGPU Base` automatic hardware WebGPU path for `high-quality`)
- `data-web-gpu-epic-observatory`: `off` or `active`
- `data-web-gpu-epic-oit`: `off` or `on` (Weighted Blended OIT + Soft Particles)
- `data-web-gpu-cdi-ndlss` / `data-web-gpu-cdi-ndlss-ver` (`v2`) / `data-web-gpu-cdi-ndlss-params` (`4896`) / `data-web-gpu-cdi-ndlss-weights` (`trained-f16-bin`)
- `data-web-gpu-cdi-ndlss-rr` (`on` / `off`) / `data-web-gpu-cdi-ndlss-taau` (`neural` / `fallback`) / `data-web-gpu-cdi-ndlss-style` (`neutral` / `enhanced`)
- `data-web-gpu-cdi-ndlss-fg-backend` (`neural-nfg1` / `classic` / `off`) / `data-web-gpu-cdi-ndlss-fg-mode` (`off` / `2x` / `3x` / `4x`)
- `data-gpu-ndlss-sr-ms` / `data-gpu-ndlss-fg-ms` (live timestamp profiler readback)
- `data-web-gpu-epic-risk-accepted` / `data-web-gpu-epic-risk-gate` / `data-web-gpu-epic-warnings`
- `data-web-gpu-ultra-water-refl`: `OFF`, `SKY_LUT_ONLY`, `PLANAR_0.5X_SKY_LUT`, or `PLANAR_0.75X_5TAP_SKY_LUT`
- `data-web-gpu-ultra-celestial-sky`: backend identifier for the astronomical Milky Way sky
- `data-time-of-day-hour` / `data-time-of-day-phase` / `data-time-of-day-flow-rate` / `data-sun-altitude-deg` / `data-moon-altitude-deg` / `data-shadow-caster`
- `data-launch-effects-spawned` / `data-enemy-damage-breaches`

## v1.23.0: `High-WebGPU Base`, EPIC Physical Optics & `CDI-nDLSS 2.2`

- **`High-WebGPU Base`**: when a non-fallback hardware WebGPU adapter is available, `high-quality` automatically activates native WebGPU (`metalRough` MRT + `0.35×` mirror SSR + `CDI-nDLSS 2.2` / `MFG`) while bypassing heavy `EPIC`-only passes (`oit`, `godrays3d`, `froxel`, `hizEffects`, `stochasticSsr`, full-res `ssgiPass` denoise). Unsupported/SwiftShader environments fall back transparently to WebGL2.
- **EPIC Round 1 Physical Optics** (`#160`): Stochastic GGX SSR (`metalRough` MRT), 2-bounce SSGI (`ReprojectedBeautyNode`), 3D shadow ray-marched `GodraysNode` + `BilateralBlurNode` + `depthAwareBlend`, and Weighted Blended OIT (`OITPassNode`) + depth Soft Particles.
- **Dual-Track Super-Resolution** (`#159`): reference track up to **`2.0× SSAA`** alongside real-time **`CDI-nDLSS 2.2`** (detailed architecture, training scripts, and full FPS matrix in [wiki/en/MECHANICS/CDI_NDLSS.md](../wiki/en/MECHANICS/CDI_NDLSS.md)).
- **Latest `40 CU RDNA 3.5` Budgets (`CDI-nDLSS 2.2`, 0 errors)**:
  - `gpuNdlssSrMs` (`NDS2 v5`, `4,896` params / `9,824 B`): `720p 0.69–0.89 ms` · `1080p 1.60–1.95 ms` (`≤ 2.5 ms`) · `1440p 3.03–3.16 ms` (`≤ 4.5 ms`)
  - `gpuNdlssFgMs` (`NFG1 v1`, `1,600` params / `3,232 B`): `720p 0.40–0.47 ms` · `1080p 0.93–1.22 ms` (`≤ 1.5 ms`) · `1440p 1.79–2.28 ms` (`≤ 2.5 ms`)
- **Additional Verification Commands**: `npm run verify:epic-superres`, `npm run verify:epic-round1`, `npm run verify:cdi-ndlss`.

### Latest Measured AMD RDNA-3 SSGI + TileShadow 4-Way A/B (1280×720, `TRAA 1.0x`, 0 errors)

| Case | SSGI | TileShadow | Shadow Res | Frame ms | FPS | Mean Luma | Diff ≥4 vs Base |
|---|---|---|---|---:|---:|---:|---:|
| `baseline` | `GTAO_FALLBACK` | `SINGLE_2048` | `2048x2048` | 23.34 | 38.8 | 78.64 | 0.00% |
| `tileShadow` | `GTAO_FALLBACK` | `TILE_2X2_4096_FOLLOW` | `4096x4096` | 20.21 | 50.8 | 78.63 | 9.93% |
| `ssgi` | `SSGI_RECURRENT_0.5X` | `SINGLE_2048` | `2048x2048` | 17.35 | 55.7 | 78.20 | 5.87% |
| `full` | `SSGI_RECURRENT_0.5X` | `TILE_2X2_4096_FOLLOW` | `4096x4096` | 20.24 | 54.0 | 78.27 | 10.17% |

Combat (`baseline` 19.99 ms / luma 79.29 vs `full` 24.17 ms / luma 81.54, `0%` clipped white), Aurora night (`baseline` 25.47 ms / luma 55.69 vs `full` 24.94 ms / luma 54.97, `0%` clipped white), upscaler matrix with `SSGI + TileShadow` (`traa` 25.24 ms, `taau` 28.38 ms, `fsr1` 28.37 ms) all passed with 0 errors.

### Latest Measured AMD RDNA-3 Benchmark (1280×720, 0 errors)

| Case | Upscaler | Scale | f16 | subgroups | Frame ms | Froxel ms | Hi-Z ms | FPS | Indirect | Bundle |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `traa-1.0-hw` | `traa` | `1.00` | `true` | `true` | 23.39 | 0.086 | 0.024 | 43.7 | `true` | `ON_V0` |
| `taau-0.75-hw` | `taau` | `0.75` | `true` | `true` | 23.45 | 0.051 | 0.034 | 40.3 | `true` | `ON_V0` |
| `fsr1-0.75-hw` | `fsr1` | `0.75` | `true` | `true` | 22.81 | 0.064 | 0.069 | 43.0 | `true` | `ON_V0` |
| `taau-0.75-sw` | `taau` | `0.75` | `false` | `false` | 20.73 | 0.042 | 0.037 | 42.8 | `true` | `ON_V0` |

Experimental `/webgpu-lab.html?hiz=on&mdi=on&mdiCount=256` on AMD RDNA-3 (`chromium-experimental-multi-draw-indirect` not exposed by default, automatic indirect fallback): **256 → 130 visible (49.2% culled)**, **0.0040 ms** GPU cull pass time (`subgroups: true`, 0 errors).
