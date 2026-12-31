# CDI-nDLSS 2.2: Neural Super-Resolution, Ray Reconstruction & Multi-Frame Generation

> Data stamp: `v1.23.0` · 2026-12-31 · Benchmark GPU: **`40 CU RDNA 3.5`** · Full pipeline reference: [docs/WEBGPU_ULTRA.md](../../../docs/WEBGPU_ULTRA.md).

[Mechanics index](README.md) · [Rendering & Environment](RENDERING_AND_ENVIRONMENT.md) · [🤗 Weights (Hugging Face)](https://huggingface.co/Kisara-Lab/CDI-nDLSS-2.2) · [中文](../../MECHANICS/CDI_NDLSS.md)

**CDI-nDLSS** (Coldwar Intercept neural DLSS) is the project's in-house real-time neural rendering stack built on native WebGPU and WGSL `shader-f16`. It unifies **super-resolution (SR)**, **albedo-demodulated temporal Ray Reconstruction (RR)**, **FP16 Neural TAAU (down to `0.33× Extreme`)**, and **decoupled engine-guided Neural Multi-Frame Generation (`NFG1` MFG `2×/3×/4×`)**.

## Evolution: `1.0 → 2.2`

| Generation | Architecture | Params / Binary | Key Milestone |
| --- | --- | --- | --- |
| **1.0** (`#161`) | 3-layer residual FP16 CNN + OIT Reactive Mask | Lightweight v1 | Smart DRS, optical-flow FG `2×`, 5-tier scaling, `3×–5.5×` EPIC FPS uplift |
| **2.0 / 2.1** (`#163`) | `NDS2 v3` half-res 16ch DW-Sep U-Net | `2,692` / `5,416 B` | Native `enable f16;`, hardware-bilinear 8ch guide textures, **`7.6×–9.6×` faster SR** (`1080p`: `11.48 → 1.32–1.39 ms`) |
| **2.2-A** (`#163`) | `NDS2 v4` albedo-demodulated temporal RR | Iterative upgrade | Demodulates raw `SSGINode`/`SSRNode` probes; 5-tap Karis SSR firefly clamp removes dark-deck speckles |
| **2.2-B** (`#163`) | **`NDS2 v5` FP16 Neural TAAU + `Extreme 0.33×`** | **`4,896` / `9,824 B`** | 5-tap Catmull-Rom + `3×3` YCoCg variance clamp + `12→8→2` learned gate + Halton(2,3) jitter |
| **2.2-C** (`#163`) | **`NFG1 v1` Decoupled Neural MFG (`2×/3×/4×`)** | **`1,600` / `3,232 B`** | Half-res flow/occlusion refinement + full-res depth-guarded synthesis + luminance-dominated chroma-safe residual |

## End-to-End Compute Graph

```mermaid
flowchart LR
  G["G-Buffer / Velocity / Depth / metalRough MRT"] --> RR["2.2-A Ray Reconstruction (Albedo Demod + 5-tap Karis)"]
  P["Raw SSGI / SSR Probes"] --> RR
  RR --> TAAU["2.2-B Neural TAAU (NDS2 v5, FP16 Catmull-Rom + YCoCg)"]
  G --> TAAU
  OIT["OIT Revealage Reactive Mask"] --> TAAU
  TAAU --> REAL["Real Frame Output (0.33x-1.0x -> 100%)"]
  REAL --> NFG["2.2-C NFG1 v1 Neural MFG (Half-Res Flow + Depth Guard)"]
  G --> NFG
  NFG --> OUT["2x / 3x / 4x Frame Cadence (Cut-Guarded)"]
```

## Core Subsystems

### 2.2-A: Albedo-Demodulated Temporal Ray Reconstruction

- **Sources**: `src/visual/webgpu-cdi-ndlss2.ts`, `src/visual/webgpu-postprocessing.ts`
- **How it works**: Demodulates low-spp `SSGINode` and `SSRNode` probes by surface albedo on `EPIC` and `High-WebGPU Base`, bypassing expensive bilateral/recurrent denoiser chains and fusing lighting temporally inside `NDS2` while preserving crisp hull edges.
- **5-tap Karis/neighborhood SSR firefly clamp**: Mirrored identically in `UP_FUSE` and the PyTorch trainer, eliminating isolated 1-spp `stochasticSsrNode` white fireflies on dark steel decks.
- **Style presets**: `neutral` and `enhanced` (default), selectable via `#sbCdiNdlssStyle` or `?ndlssStyle=neutral|enhanced`.

![CDI-nDLSS 2.2-A Ray Reconstruction & firefly removal comparison](../../assets/rendering/cdi-ndlss22-rr-ab.png)

### 2.2-B: FP16 Neural TAAU & `Extreme 0.33×` (`NDS2 v5`)

- **Weights**: `public/models/cdi-ndlss2-f16.bin` (`9,824 B`, `4,896` params packed into `612 × vec4<u32>` FP16 uniform storage)
- **Key operators**:
  - `Halton(2,3)` sub-pixel jitter (`±0.375 px` via `camera.setViewOffset`) with internal-resolution `fgCaptureRT`.
  - **5-tap Catmull-Rom** current/history resampling in `NEURAL_TAAU` paired with `3×3` YCoCg neighborhood variance clamping.
  - Learned `12 → 8 → 2` temporal blending gate plus subtle hull/mast edge micro-sharpening.
- **Presets & Smart DRS**: `cdi-ndlss-balanced` (`0.62×`), `cdi-ndlss-performance` (`0.54×`), `cdi-ndlss-ultraperf` (`0.45×`), **`cdi-ndlss-extreme` (`0.33×`)**, and `cdi-ndlss-auto`.

![CDI-nDLSS 2.2-B Neural TAAU 0.33x / 0.45x / 0.62x comparison](../../assets/rendering/cdi-ndlss22-taau-scales.png)

### 2.2-C: Decoupled Engine-Guided Neural MFG (`NFG1 v1`)

- **Source**: `src/visual/webgpu-cdi-ndlss-fg.ts`
- **Weights**: `public/models/cdi-ndlss-fg-f16.bin` (`3,232 B`, `1,600` params packed into `200 × vec4<u32>` FP16 uniform storage)
- **Pipeline design**:
  - **Half-res flow/occlusion net** (`NFG_ENC` → `NFG_D1` → `NFG_D2` → `NFG_HEAD`): fuses previous/current color, depth, and exact engine velocity with residual flow tightly clamped to **`±0.012`** so fast-orbiting whip antennas and radomes remain single-imaged.
  - **Full-res depth-guarded synthesis** (`NFG_WARP_SYNTH`): uses exact `prevDepth`/`curDepth` disocclusion and out-of-bounds guards, luminance-dominated residual blending (`0.14` amplitude cap), and OIT reactive masking to prevent green/magenta chroma fringing.
  - **Cut guard & fallback**: Supports `2× / 3× / 4×` (`t ∈ {0.25, 0.50, 0.75}`), falls back directly to real frames on camera cuts (`fgCutGuard`), and supports `?mfgMode=classic` A/B switching.

![CDI-nDLSS 2.2-C NFG1 v1 vs Classic MFG 4x fast-orbit comparison](../../assets/rendering/cdi-ndlss22-nfg1-vs-classic.png)

## Offline Training Pipeline

| Component | Dataset Collector | Trainer | Loss & Schedule |
| --- | --- | --- | --- |
| **`NDS2 v5` (SR/RR/TAAU)** | `scripts/capture-cdi-ndlss22-dataset.mjs` (10 domains × 4 frames = 120 aligned sets) | `scripts/train-cdi-ndlss22-v5.py` | 4-frame BPTT, 720 steps warm-start, `Charbonnier L1 + 0.25 MS-SSIM + 0.35 Sobel + 0.15 Temporal` |
| **`NFG1 v1` (Neural MFG)** | `scripts/capture-cdi-ndlss-fg-dataset.mjs` (10 dynamic 5-frame quintuplets) | `scripts/train-cdi-ndlss-fg.py` | Differentiable `F.grid_sample`, 480 steps, `Charbonnier L1 + 0.25 MS-SSIM + 0.35 Sobel + 0.20 c_loss` |

## Quality & `40 CU RDNA 3.5` Benchmarks

### Training / Live Quality Metrics

| Model / Metric | Result | Reference |
| --- | ---: | --- |
| `NDS2 v5` held-out `0.62×` PSNR | **`30.329 dB`** | `+0.913 dB` vs Raw |
| `NDS2 v5` held-out `Extreme 0.33×` PSNR | **`30.108 dB`** | — |
| `NDS2 v5` `High → EPIC` generalization | **`23.877 dB`** | `+0.476 dB` vs Raw |
| Live `Extreme 0.33×` vs fallback TAAU `0.45×` | **`20.64 dB`** | **`+1.54 dB`** vs `19.10 dB` (~half rendered pixels) |
| `NFG1 v1` held-out `t = 0.25` PSNR | **`19.528 dB`** | `+0.378 dB` vs Classic `19.150 dB` |
| `NFG1 v1` held-out `t = 0.50` PSNR | **`19.773 dB`** | **`+1.243 dB`** vs Classic `18.530 dB` |
| `NFG1 v1` held-out `t = 0.75` PSNR | **`19.783 dB`** | `+0.969 dB` vs Classic `18.814 dB` |
| `NFG1 v1` 3-phase average gain | **`+0.864 dB`** | vs classic engine-velocity warp |

### Per-Pass GPU Timing Budgets (`40 CU RDNA 3.5`)

| Pass | Hard Budget | `720p` | `1080p` | `1440p` |
| --- | --- | ---: | ---: | ---: |
| `gpuNdlssSrMs` (`2.2-A/B`, `NDS2 v5`) | `1080p ≤ 2.5 ms` / `1440p ≤ 4.5 ms` | `0.69–0.89 ms` | **`1.60–1.95 ms`** | **`3.03–3.16 ms`** |
| `gpuNdlssFgMs` (`2.2-C`, `NFG1 v1`) | `1080p ≤ 1.5 ms` / `1440p ≤ 2.5 ms` | `0.40–0.47 ms` | **`0.93–1.22 ms`** | **`1.79–2.28 ms`** |

### `720p / 1080p / 1440p` Steady-State FPS (Avg / Med FPS, 0 errors)

| Mode | `720p` | `1080p` | `1440p` |
| --- | ---: | ---: | ---: |
| `High-WebGPU` Native (`1.00×`) | `47.0 / 50.0` | `54.9 / 50.0` | `45.3 / 50.0` |
| `High-WebGPU` + SR `0.62×` | `55.7 / 50.0` | `54.9 / 50.0` | `48.1 / 50.0` |
| `High-WebGPU` + SR + `MFG 2×` | `77.1 / 100.0` | `58.0 / 50.3` | `64.4 / 50.5` |
| `High-WebGPU` + SR + `MFG 3×` | `83.9 / 100.0` | `73.4 / 100.0` | `84.0 / 100.0` |
| `High-WebGPU` + SR + `MFG 4×` | `87.1 / 100.0` | `77.0 / 100.0` | `81.0 / 100.0` |
| `EPIC` Native (`1.00×`) | `35.0 / 33.3` | `23.3 / 25.0` | `26.5 / 25.0` |
| `EPIC` + SR Bal `0.62×` | `34.0 / 33.3` | `27.3 / 25.1` | `32.1 / 33.3` |
| `EPIC` + SR UltraPerf `0.45×` | `46.1 / 50.0` | `36.8 / 33.4` | `31.8 / 33.3` |
| `EPIC` + SR Extreme `0.33×` | `43.8 / 50.0` | `28.9 / 33.3` | `33.0 / 33.3` |
| `EPIC` + SR Extreme `0.33×` + `MFG 2×` | `61.0 / 99.0` | `56.6 / 50.3` | `55.3 / 50.3` |
| `EPIC` + SR Bal `0.62×` + `MFG 2×` | `60.3 / 50.3` | `46.5 / 98.0` | `45.2 / 49.8` |
| `EPIC` + SR Bal `0.62×` + `MFG 3×` | `69.1 / 100.0` | `62.7 / 99.0` | `57.3 / 99.0` |
| `EPIC` + SR Bal `0.62×` + `MFG 4×` | `72.3 / 100.0` | `69.1 / 100.0` | `63.5 / 99.0` |

> Measured via headless Chromium `bench-final.mjs` (discrete 25/33/50/100 FPS buckets and thermal variance across the full loop); in isolated `compare-mfg-22c.mjs` `MFG 4×` runs, `NFG1 v1` measured `0.42 ms @ 720p`, `0.93 ms @ 1080p`, and `1.92 ms @ 1440p`.

## URL A/B Flags, Telemetry & Verification

- **URL Flags**: `?upscaler=cdi-ndlss|traa|taau|fsr1`, `?scale=0.33~1.0`, `?ndlssFg=off|2x|3x|4x`, `?ndlssStyle=neutral|enhanced`, `?rrBypass=1`, `?taauFallback=1`, `?mfgMode=classic`, `?gpuStats=on`
- **Key `#scene` dataset keys**: `data-web-gpu-cdi-ndlss`, `data-web-gpu-cdi-ndlss-ver` (`v2`), `data-web-gpu-cdi-ndlss-params` (`4896`), `data-web-gpu-cdi-ndlss-weights` (`trained-f16-bin`), `data-web-gpu-cdi-ndlss-rr` (`on`), `data-web-gpu-cdi-ndlss-taau` (`neural`), `data-web-gpu-cdi-ndlss-style`, `data-web-gpu-cdi-ndlss-fg-backend` (`neural-nfg1 | classic | off`), `data-web-gpu-cdi-ndlss-fg-mode`, `data-gpu-ndlss-sr-ms`, `data-gpu-ndlss-fg-ms`
- **Verification**: `npm run verify:cdi-ndlss` (asserts `4896` params, `rr=on`, `taau=neural`, `fgBackend=neural-nfg1`, `srExtreme scale=0.33`, `fgCutGuardTriggered=true`, 0 errors).
