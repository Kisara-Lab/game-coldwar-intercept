# Native WebGPU Renderer Migration

> Status: **Shipped for Ultra (`webgpu-ultra`) on `three@0.188.0` and `three-gpu-pathtracer@0.0.31`.**

Production Ultra (`?tier=webgpu-ultra` or `graphicsTier: "webgpu-ultra"`) now boots natively on `WebGPURenderer` + `ClusteredLighting` + TSL + `PostProcessing` with zero runtime CPU readback. Standard and High Quality remain on `THREE.WebGLRenderer` + `EffectComposer` (using `WebglScreenSpaceAoPass` in place of the removed `SSAOPass`/`GTAOPass` addons).

`/webgpu-lab.html` (`src/visual/webgpu-migration-lab.ts`) is retained as a lightweight single-module regression lab upgraded to `three@0.188.0`:
- `ClusteredLighting(1024, 32, 24, 64)` (replaces legacy `TiledLighting`)
- `traa(...)` from `three/addons/tsl/display/TRAANode.js` (replaces legacy `TRAAPassNode`)
- `ao(...)` half-resolution opaque-hull GTAO
- `ssr(...)` opt-in baseline (`?ssr=on|debug`)
- `createWebGpuHiZRuntime` (`rg32float` `StorageTexture` min/max pyramid)
- `createWebGpuFroxelVolume` (`120x68x48` `Storage3DTexture`)
- 2-argument `storage(attribute, type)` TSL bindings for zero-readback compute particles
- Experimental `?mdi=on&mdiCount=256` Hi-Z occlusion + frustum culling compute benchmark (probes `chromium-experimental-multi-draw-indirect`, falls back to standard indirect draw, reports `mdiCulledRatio` & `mdiCullMs`)

See [WEBGPU_ULTRA.md](WEBGPU_ULTRA.md) for the production Ultra architecture, diagnostics, and verification commands.
