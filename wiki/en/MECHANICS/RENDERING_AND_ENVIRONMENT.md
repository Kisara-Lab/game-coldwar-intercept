# Rendering Pipeline, 24h Dynamic Time & Environment

> Data stamp: v1.22.0 · 2026-12-27 · Full technical reference & benchmarks: [docs/WEBGPU_ULTRA.md](../../../docs/WEBGPU_ULTRA.md).

[Mechanics index](README.md) · [Operations guide](../../../docs/zh/OPERATIONS.md) · [中文](../../MECHANICS/RENDERING_AND_ENVIRONMENT.md)

## Four Graphics Tiers

| Tier | Backend | Highlights |
|---|---|---|
| `standard` (`STD`) | WebGL2 | Baseline lighting, ocean, and lightweight silhouettes |
| `high-quality` (`HIGH`) | WebGL2 | Enhanced sky, volumetric clouds/fog, and post-processing |
| `webgpu-ultra` (`ULTRA`) | Native WebGPU + TSL | Zero-readback pipeline: `ClusteredLighting`, Bruneton 3-LUT, 16×64 FFT ocean, 0.5× planar water reflections, 0.5× SSGI, 4K `2×2` TileShadow, Froxel, 131K indirect particles |
| `webgpu-epic` (`EPIC`) | Native WebGPU + TSL | **North Atlantic Observatory**: opt-in risk confirmation gate; 4K HDR Milky Way sky, 8K `4×4` shadows, 128² 3-cascade FFT, 0.75× 5-tap planar water reflections, 0.75× 4×16 SSGI+SSR, 24×40 clouds, 160×90×64 Froxel, 262K particles, 2048px ship PBR |

Unsupported browsers or initialization failures automatically fall back to WebGL2 High Quality with explicit telemetry reporting.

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

`verify:webgpu-ultra`, `verify:webgpu-ultra-active`, `verify:webgpu-ssgi-tileshadow`, `verify:webgpu-water-reflections`, `verify:night-sky-milkyway`, `verify:time-of-day`, `verify:webgpu-epic-observatory`, `verify:camera-scenic-ui`.
