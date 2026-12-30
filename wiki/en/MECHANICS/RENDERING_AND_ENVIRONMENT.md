# Rendering Pipeline, 24h Dynamic Time & Environment

> Data stamp: `v1.23.0` · 2026-12-31 · Full technical reference: [docs/WEBGPU_ULTRA.md](../../../docs/WEBGPU_ULTRA.md) · Neural SR/RR/MFG deep dive: [CDI-nDLSS 2.2](CDI_NDLSS.md).

[Mechanics index](README.md) · [CDI-nDLSS 2.2](CDI_NDLSS.md) · [Operations guide](../../../docs/zh/OPERATIONS.md) · [中文](../../MECHANICS/RENDERING_AND_ENVIRONMENT.md)

## Four Graphics Tiers

| Tier | Backend | Highlights |
| --- | --- | --- |
| `standard` (`STD`) | WebGL2 | Baseline lighting, ocean, and lightweight silhouettes |
| `high-quality` (`HIGH`) | **WebGPU (`High-WebGPU Base`)** / WebGL2 fallback | Automatically activates lightweight `High-WebGPU Base` on hardware WebGPU (`metalRough` MRT + `0.35×` mirror SSR + **`CDI-nDLSS 2.2` / `MFG`**, bypassing heavy `EPIC`-only passes); safely falls back to WebGL2 High Quality on unsupported/SwiftShader environments |
| `webgpu-ultra` (`ULTRA`) | Native WebGPU + TSL | Zero-readback pipeline: `ClusteredLighting`, Bruneton 3-LUT, 16×64 FFT ocean, 0.5× planar water reflections, 0.5× SSGI, 4K `2×2` TileShadow, Froxel, 131K indirect particles |
| `webgpu-epic` (`EPIC`) | Native WebGPU + TSL | **North Atlantic Observatory**: opt-in risk confirmation gate; **EPIC Physical Optics** (Stochastic GGX SSR, 2-bounce SSGI, 3D shadow Godrays, Weighted Blended OIT, Soft Particles), dual-track super-resolution (up to `2.0× SSAA` or **`CDI-nDLSS 2.2`**), 4K HDR Milky Way sky, 8K `4×4` shadows, 128² 3-cascade FFT, 0.75× 5-tap planar water reflections, 24×40 clouds, 160×90×64 Froxel, 262K particles, 2048px ship PBR |

Unsupported browsers or initialization failures automatically fall back to WebGL2 High Quality with explicit telemetry reporting.

## EPIC Physical Optics & Dual-Track Super-Resolution (`v1.23.0`)

- **Stochastic GGX SSR**: wired to per-pixel `metalRough` MRT so wet decks, matte naval-gray bridges, and polished radomes produce physically distinct glossy/rough reflections.
- **2-Bounce SSGI (`ReprojectedBeautyNode`)**: feeds the previous frame's reprojected beauty buffer back into `SSGINode` for genuine multi-bounce indirect lighting.
- **3D Shadow Ray-Marched Godrays**: native `GodraysNode` + `BilateralBlurNode` + `depthAwareBlend` sampling the 8K shadow map so volumetric shafts cut through radar trusses even when the sun is off-screen.
- **Weighted Blended OIT & Soft Particles**: `OITPassNode` + depth `SoftParticles` remove missile-plume/dust sorting flicker and hard hull/sea intersection seams.
- **Dual-Track Super-Resolution**: reference track reaches **`2.0× SSAA`** for quality ground truth; performance track runs in-house **[CDI-nDLSS 2.2](CDI_NDLSS.md)** (Ray Reconstruction + FP16 Neural TAAU `0.33×–0.62×` + `NFG1 v1` Neural MFG `2×/3×/4×`).
- **Phase 1 Optimizations**: fixed `F-14A` silhouette border NaNs (`safeNormalizeNormal`, depth-jump guard), converted `CG-57` `Mk 41` VLS lids to dirty-checked `InstancedMesh`, and added dynamic planar reflection culling (skipping high-altitude aircraft `y > 35`, missiles `y > 40`, and distant ship `highDetail` `> 220 m`).

## 24-Hour Dynamic Time-of-Day & Nocturnal Lighting

Sources: `src/visual/time-of-day-system.ts`, `src/visual/ship-nocturnal-lighting.ts`.

- Continuously interpolates North Atlantic (`~62°N`) sun/moon elevation, color temperature, sky, sea scatter, fog density, exposure, and ship nocturnal lights across `00:00–24:00`.
- **6 Quick Presets**: `05:30` Dawn, `12:00` Noon, `16:00` Golden (default start), `18:45` Dusk, `19:45` Blue Hour / Polar Twilight, `00:30` Midnight.
- **Flow Rates**: `0X / 1X / 60X / 360X` (default `60X`).
- **Ship Lighting**: navigation lights, bridge glow, and flight-deck markers adapt automatically; **searchlights default to off** (`BEAM: OFF/ON`).
- **Astronomical Milky Way Sky**: procedural starfield and galactic band upgraded to `4096×2048` HDR on EPIC.

## Planar Water Reflections & Ocean

- WebGPU Ultra/EPIC blend **real-time planar reflections** with sky LUT reflections to mirror hulls, explosions, aurora, and the Milky Way directly on the sea surface.
- EPIC runs 3-cascade `16×128` radix-2 FFT spectra with 5-tap reflection filtering, Kelvin stern wakes, splash rings, and 3-layer volumetric cloud shadows.

## Free-Cam, Scenic Mode & Photo Studio

- **RMB free-look / MMB pan / LMB orbit** (supports low-angle sky gazing).
- **`V` Free-Cam** (`WASD` + `Q/E` + `Shift`).
- **`H` Hide UI scenic mode** (hover top edge to reveal `#todBar`).
- **`P` Photo Studio** (native `WebGPUPathTracer` on WebGPU; also toggles the GPU Timestamp Profiler).

## Verification

`verify:webgpu-ultra`, `verify:webgpu-ultra-active`, `verify:webgpu-ssgi-tileshadow`, `verify:webgpu-water-reflections`, `verify:night-sky-milkyway`, `verify:time-of-day`, `verify:webgpu-epic-observatory`, `verify:epic-superres`, `verify:epic-round1`, `verify:cdi-ndlss`, `verify:camera-scenic-ui`.
