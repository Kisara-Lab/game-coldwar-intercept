# NTU Intercept Wiki

[Chinese Wiki](../README.md) | [Repository](../../README_EN.md)

This Wiki documents the implemented 3D Cold War naval and air-intercept simulation. Historical names provide context; all performance values are game-scaled.

## Contents

- [Mechanics](MECHANICS/README.md)
- [Platforms](PLATFORMS/README.md)
- [Weapons](WEAPONS/README.md)
- [Scenarios](SCENARIOS/README.md)
- [Music and atmosphere](MUSIC.md)
- [Versioning](VERSIONING.md)

## Implemented capability map

**Passive sensing / emission-control chain**: implemented through IRST, ESM, passive tracks and platform-level ACTIVE/EMCON/PASSIVE_ONLY states. See [Passive sensors and EMCON](MECHANICS/PASSIVE_SENSORS_EMCON.md).

**CEC (Cooperative Engagement Capability)**: implemented as a separate measurement-fusion layer. Only the explicit `cec-enabled` era registers Long Beach, CG-57 and E-2C. See [CEC](MECHANICS/CEC.md).

**Anti-radiation operations and missiles**: implemented emitter tracks, ARM seeker lifecycle and era-gated SEAD integration. The `MIG-29A-SEAD` / `Kh-31P-C` pair is a fictional late-Soviet capability. See [version boundaries](VERSIONING.md) and [architecture](../../ARCHITECTURE.md).

## Newly documented systems (v1.22.0–v1.23.0)

- [Acommander v1: Neural Red-Side Coordinator & Headless Battle Sim](MECHANICS/ACOMMANDER.md) — `129,309` FP16 params (`264 KB`), strict fog-of-war Joint TOT & pincer coordination (`+44.7% / +89.5%` on Held-Out 100), and Scenario Editor `⚡ Quick Sim`.
- [CDI-nDLSS 2.2: Neural SR, Ray Reconstruction & MFG](MECHANICS/CDI_NDLSS.md) — `NDS2 v5` (`4,896` params), albedo-demodulated RR, `Extreme 0.33×` Neural TAAU, `NFG1 v1` (`1,600` params) Neural MFG `2×/3×/4×`, and `40 CU RDNA 3.5` benchmarks.
- [Rendering, 24h dynamic time & environment](MECHANICS/RENDERING_AND_ENVIRONMENT.md) — `High-WebGPU Base`, WebGPU Ultra, `EPIC • North Atlantic Observatory` physical optics, dual-track `2.0× SSAA`, planar water reflections, 4K Milky Way sky, and nocturnal lighting.
- [Visual Scenario Editor](SCENARIOS/SCENARIO_EDITOR.md) — interactive tactical chart, 13 threats, `RIM-165` loadout sync, 8 time-of-day presets, triggers, and Play in Sim round-trip.
- Speculative weapons: [P-95 Hailstorm](WEAPONS/P95_HAILSTORM.md), [P-98 Flashveil](WEAPONS/P98_FLASHVEIL.md), [P-105 Sidestep](WEAPONS/P105_SIDESTEP.md), and [RIM-165](WEAPONS/RIM165_SIDETHRUST.md).
- [Scenario platform](SCENARIOS/SCENARIO_PLATFORM.md) — JSON schema, validation, compilation and legacy adapters.
- [Telemetry and Tacview](MECHANICS/TELEMETRY_PIPELINE.md) — shared event model for HUD, AAR, analytics and ACMI.
- [AIM-54X CEC](WEAPONS/AIM54X_CEC.md) — future-only network-native Phoenix variant.
