# NTU Intercept

**A 3D Cold War naval and joint-air combat sandbox.** The observable chain runs from radar measurements, track quality, datalinks, and fire-control authorization through physical launchers, phased guidance, electronic warfare, damage, and AAR.

> Current version: **`v1.22.0`** · reviewed 2026-12-27.<br>
> `package.json` and the web HUD report `V1.22.0`. See [CHANGELOG](CHANGELOG.md) for full release notes.

**v1.22.0 highlights**: Native WebGPU Ultra + opt-in **`EPIC • North Atlantic Observatory`** tier, **24-hour dynamic time-of-day & real-astronomical 4K Milky Way night sky**, **independent per-ship CAD warship rebuilds (4-tier LOD)** with **3D physical battle damage & cell-by-cell Mk 41 / rotary-drum S-300F VLS destruction**, **launcher-family launch VFX**, **4 new speculative weapons** (`P-95 Hailstorm`, `P-98 Flashveil`, `P-105 Sidestep`, `RIM-165`), an **immersive left-docked Mission Lobby & streamlined masthead (`MORE ▾`)**, **Free-Cam (`V`) / RMB Free-Look / Scenic Hide-UI (`H`) / Photo Studio (`P`)**, and the live **Visual Scenario Editor** (`scenario-editor.html`). See [Scenario Editor](wiki/en/SCENARIOS/SCENARIO_EDITOR.md) and [Scenario Platform](wiki/en/SCENARIOS/SCENARIO_PLATFORM.md).

## Live Demo

### [▶ Run NTU Intercept](https://cwi.kisara.info)

No installation is required. Desktop Edge or Chrome is recommended. Initial asset and shader compilation may take several seconds. Use High quality on limited hardware; WebGPU Ultra, compute clouds, and the FFT ocean are experimental high-load features.

[中文](README.md) · [English Wiki](wiki/en/README.md) · [Chinese Wiki](wiki/README.md) · [Latest Release](https://github.com/Sekai6/game-coldwar-intercept/releases/latest) · [Changelog](CHANGELOG.md)

![USS Lake Champlain CG-57 Ultra aurora combat validation](readme-cg57-ultra-aurora.png)

*USS Lake Champlain (CG-57) combat validation under the WebGPU Ultra aurora environment. This is project evidence, not real-world performance data.*

NTU Intercept is a Cold War naval and joint-air combat sandbox built with TypeScript, Three.js, and Vite. Real platform, radar, and weapon names establish the historical setting; all performance values are game-scaled and must not be treated as engineering, training, or real-world capability data.

### What to watch in the demo

1. Wait for search radar to build uncertain incoming tracks and watch quality, age, and uncertainty change.
2. Enable `NAVAL FORCE` to observe shared cues while each ship still requires its own fire-control authorization.
3. Use number keys, `L`, and `C` to follow ships, aircraft, missiles, the firing ship, and cinematic views; verify physical Mk 10/Mk 41 departure.
4. End the exercise to inspect the AAR timeline, object tracks, launch ownership, and optional Tacview ACMI export.

## Why it is different

The project does not treat “inside a range circle” as a launch or a hit. A target is first measured with sensor error, track age, horizon and electronic-warfare effects; fire control then decides whether the observation is weapon-quality; the owning ship finally performs a real launcher transaction. A mission assignment, HUD label, or export record cannot substitute for that chain.

Its three main strengths are observable sensor uncertainty, non-bypassable per-ship launch ownership, and an AAR/Tacview timeline that lets you audit who actually fired from which launcher. Start with the [Wiki](wiki/README.md), especially [fleet air defense](wiki/MECHANICS/FLEET_AAW.md) and the [joint-air scenario](wiki/SCENARIOS/JOINT_AIR.md).

[Simulation manual](docs/zh/SIMULATION.md) | [Architecture](ARCHITECTURE.md) | [Operations](docs/zh/OPERATIONS.md) | [Verification](docs/zh/VERIFICATION.md) | [English Wiki](wiki/en/README.md)

## v1.20.0 Surface-Combatant Asset Upgrade

v1.20.0 gives USS Long Beach (CGN-9), USS Lake Champlain (CG-57), and the Project 1164/Slava-class procedural assets a second modelling and LOD pass. Real hull dimensions, superstructure arrangement, and the relative placement of weapons and sensors guide the visual work, while gameplay-scaled performance and the existing ship-owned launcher/fire-control chain remain unchanged.

- Long Beach now preserves the real approximately `9.86:1` length-to-beam ratio, uses a corrected vertical scale, and carries a rebuilt NTU bow battery, aft flight deck, Mk 143 ABL, SPS-48/SPS-49, and SPG-55 silhouette.
- CG-57 separates the forward and aft AEGIS blocks, hangar, and equipment decks, with rebuilt SPY-1 faces, SPG-62 directors, lattice masts, rectangular uptakes, and corrected Mk 41/Mk 45 proportions.
- Project 1164 gains a stepped bridge, four paired P-500 launch groups per side, the S-300F field, Top Dome, Top Steer/Top Pair, AK-130, Osa, RBU, AK-630, and the aft aviation area.
- All three ships use quality-aware LOD. Standard quality retains class-defining silhouettes: the Long Beach command island keeps its crown and window bands, while CG-57 retains both Mk 41 banks through visual proxies placed at the operational launch-bank coordinates.

A dedicated surface-asset gallery captures 18 fixed Ultra/High/Standard views serially through one Chromium renderer and reports visible dimensions and triangle counts. Low-detail proxies are display-only and own no magazine, cell, hardpoint, or firing authority; runtime verification still requires CG-57 to complete physical departure from its own operational Mk 41 cells.

## Kh-22 Three-Tier Refined Model

Kh-22 now uses a dedicated procedural asset instead of the generic Soviet-missile silhouette. A long ogival radome, swept main wings, root fairings, cruciform tail fins, and an engine nozzle define its identity across every tier; Ultra adds access hatches, latches, and flush rivets. Repeated parts are batched by material so additional detail does not add an equal number of draw calls.

- Ultra: 10,000 triangles and 14 visible meshes; High: 5,000 triangles and 13 visible meshes; Standard: 1,852 triangles and 11 visible meshes.
- All tiers share the same overall dimensions and `-Z` forward axis. Low always uses Standard, High uses the medium tier before switching to Standard at distance, and Ultra steps through all three tiers by camera distance.
- This is a visual-only replacement. Flight, damage, RCS, terminal maneuver, particle trail, sea mist, seeker cone, and shock-cone parameters remain unchanged.

## Validation Evidence

![Fleet physical-launch verification](verification-fleet-launch-cycle.png)

*Multi-ship physical-launch verification: a companion ship must use its own track, magazine, launcher cell, and departure cycle; neither the flagship nor the fleet coordinator may spawn its missile.*

## Current Capabilities

| Status | Capability |
|---|---|
| **Stable** | Core simulation loop, radar tracks, shipboard AAW, physical launchers, ECM/decoys, AAR/ACMI, Visual Scenario Editor, immersive Mission Lobby |
| **Optional** | Multi-ship force, joint-air combat, AEW/GCI, Link 11/16, era-gated CEC, ARM/SEAD, 4 speculative weapons (`P-95 / P-98 / P-105 / RIM-165`) |
| **Experimental** | Native WebGPU Ultra, `EPIC • North Atlantic Observatory`, SSGI / 4K-8K TileShadow, planar water reflections, 4K Milky Way sky, 3-cascade FFT ocean, Froxel, indirect GPU particles, Photo Studio (`P`) |

- Independent ship entities: USS Long Beach (CGN-9), USS Lake Champlain (CG-57), and Moskva.
- Independent air entities: F-14A, A-6E, Tu-16K, MiG-29A, E-2C, and Tu-126.
- Six procedural air assets with a common 2 m/unit visual scale and independent Ultra/High/Low geometry.
- Three-dimensional ship, aircraft, missile, and decoy motion.
- Radar horizon, RCS range scaling, scan intervals, measurement error, track aging, and weapon-quality authorization.
- NTU-era Link 11, optional later Link 16 era settings, and separate Soviet C2 models.
- ECM, burn-through, chaff, flares, SRBOC, CIWS, and system-level damage.
- Multi-ship formations with independent magazines, sensors, launchers, and damage state.
- Advanced flight AI, aerodynamic envelopes, throttle regimes, fuel, and damage management.
- WebGL high-quality rendering and an experimental WebGPU Ultra path.
- After Action Review and Tacview ACMI export.
- Later main capabilities: IRST/ESM and EMCON, separately era-gated CEC, ARM/SEAD and catalog-controlled look-down Doppler filtering for air search. See [version boundaries](wiki/en/VERSIONING.md) and the [radar specification](docs/zh/RADAR-MODEL.md).

## Telemetry and Analysis

The project exposes **428 runtime diagnostic fields** plus fixed-step AAR snapshots, seven event categories, Link 11/16 delivery diagnostics, fleet/C2 observations, and Tacview objects. These support monitoring, regression verification, track/energy analysis, and external plotting. See [Telemetry and analysis](docs/zh/TELEMETRY.md) and the [English telemetry overview](wiki/en/MECHANICS/TELEMETRY.md).

## Simulation Invariants

1. Weapons use observed tracks until their own seekers acquire; they do not read target truth directly.
2. Link 11/16 cues do not automatically grant shipboard weapon authority.
3. Fleet coordinators assign tasks but cannot consume ammunition or spawn weapons.
4. Shipboard SAMs must pass through the firing ship's track, fire control, magazine, channels, and Mk 10/Mk 41 state machine.
5. `weapons-away`, AAR, and ACMI launch records are created only after physical departure.
6. Every ship, aircraft, missile, and decoy is an independently owned entity.

## Quick Start

Node.js 20.19+ or 22.12+ is required.

```bash
npm install
npm run dev
```

Open `http://127.0.0.1:5173/`.

Production build:

```bash
npm run build
```

## Documentation Map

| Topic | Document |
|---|---|
| Run the demo and learn controls, cameras, AAR, and Tacview | [Live demo](https://cwi.kisara.info) · [Operations guide](docs/zh/OPERATIONS.md) |
| Build scenarios visually and edit JSON | [Scenario Editor Wiki](wiki/en/SCENARIOS/SCENARIO_EDITOR.md) · [Scenario platform](wiki/en/SCENARIOS/SCENARIO_PLATFORM.md) |
| Rendering tiers, 24h time-of-day, water reflections & Milky Way | [Rendering & Environment Wiki](wiki/en/MECHANICS/RENDERING_AND_ENVIRONMENT.md) · [WebGPU Ultra](docs/WEBGPU_ULTRA.md) |
| Understand sensors, guidance, EW, flight, and damage | [English mechanics Wiki](wiki/en/MECHANICS/README.md) · [Simulation manual](docs/zh/SIMULATION.md) |
| Inspect platforms and missile parameters (incl. 4 speculative weapons) | [Platform catalog](wiki/en/PLATFORMS/README.md) · [Missile parameter catalog](wiki/en/WEAPONS/MISSILE_PARAMETERS.md) |
| Study telemetry, AAR, and data analysis | [English telemetry overview](wiki/en/MECHANICS/TELEMETRY.md) · [Detailed inventory](docs/zh/TELEMETRY.md) |
| Extend platforms and understand ownership boundaries | [Architecture](ARCHITECTURE.md) · [Architecture guide](docs/zh/ARCHITECTURE.md) |
| Run regression tests or prepare a release | [Verification guide](docs/zh/VERIFICATION.md) · [CHANGELOG](CHANGELOG.md) |

The complete English Wiki mirrors all current Chinese Wiki paths. Some source-level operator and verification manuals remain Chinese-first; the English Wiki provides the maintained English mechanism, platform, weapon, and scenario reference.

## Source Map

```text
src/air/          air platforms, flight, AI, sensors, weapons, AEW, and model assets
src/fleet/        force runtime, formations, Link 11, command, and tasking
src/ships/        independent ship execution, EW, CIWS, and damage control
src/ship-defense/ shared ship-defense target, engagement, launcher, and visual runtimes
src/datalink/     Link 11/16 protocols, era configuration, and observability
src/cec/          measurement/covariance fusion, networking and engagement support
src/defense/      shared target sources, observed selection and engagement settlement
src/sensors/      passive IRST/ESM
src/arm/          emitters, seeker lifecycle and SEAD
src/radar/        horizon, RCS, unit conversions and air-search Doppler filtering
src/tracks/       track-conflict fusion
src/soviet-c2/    Soviet GCI, maritime targeting, and salvo coordination
src/threats/      incoming-weapon catalog and models
src/scenarios/    scenario-owned initial state and settings
src/scenario-system/ versioned JSON, compilation, session, objectives and commands
src/space-weather/ timeline, spatial effects and propagation
src/environment/  weather fronts
src/lost-comms/   loss/recovery doctrine
src/audio/        dynamic score and theme-track lifecycle
src/platforms/    enemy platform catalog, models and execution
src/surface/      surface-asset gallery
src/aar/          AAR and ACMI recording/export
src/editor/       visual scenario editor (canvas, history, storage, inspector, triggers)
src/visual/       ocean & planar reflections, Bruneton sky, 4K Milky Way, 24h time-of-day, WebGPU Ultra/EPIC, battle damage & launch VFX
src/models/       procedural ship (models/ships/* independent CAD + 4-tier LOD), aircraft, and weapon models
src/main.ts       composition root, frame scheduling, UI, and compatibility bridges
src/input.ts      typing-target checks and hotkey guards
scripts/          logic, browser, screenshot, and regression verification
docs/             architecture, simulation, scenario, radar and verification guides
wiki/             bilingual mechanics, platform, weapon and scenario index
.github/workflows/ Review CI
```

## Project Status

The package version is `1.22.0`, displayed as `V1.22.0` in the web HUD. See [CHANGELOG.md](CHANGELOG.md) for full release notes and verification evidence.

## License

Licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE). Learning, research, and noncommercial use are allowed; commercial use requires separate permission.
