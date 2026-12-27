# Visual Scenario Editor

> Data stamp: v1.22.0 · 2026-12-27 · Entry: `scenario-editor.html` (featured **`SCENARIO EDITOR`** button on the opening Mission Lobby card).

[Scenarios index](README.md) · [Scenario platform](SCENARIO_PLATFORM.md) · [中文](../../SCENARIOS/SCENARIO_EDITOR.md)

## Capabilities

The visual scenario editor maps versioned scenario JSON directly onto an interactive tactical chart and inspector with **live validation, undo/redo, JSON import/export, local draft slots**, and **one-click Play in Sim**.

1. **Tactical Chart**: place/drag ships, air formations, and threat waves; draw routes, weather fronts, launch corridors, and deployment zones; snap grid and measuring ruler.
2. **Forces & Loadouts (incl. `RIM-165`)**:
   - Supports `long-beach`, `ticonderoga`, `slava-moskva`, and all 7 air platforms.
   - Ship loadout editor includes **`RIM-165 (RCS)`** (highlighted cyan) alongside `RIM-67 / SM-2MR / SM-2ER / ciws / surfaceStrike`; flagship custom ammo syncs directly into the simulator magazine on launch.
3. **13 Threat Weapons (incl. 3 Speculative ASMs)**:
   - Integrates **`P-95 Hailstorm`**, **`P-98 Flashveil`**, and **`P-105 Sidestep`** with auto-filled cruise altitudes (`1.4 / 4.5 / 2.2`), feature notes, and `in-flight` source enforcement.
4. **24h Dynamic Time & Environment**:
   - 8 `Time of Day` presets (`afternoon / polar-twilight / dawn / noon / golden / dusk / blue-hour / midnight`), **`Start Hour (0-24)`**, **`Time Flow` (`0 / 1 / 60 / 360`)**, **`Coast Backdrop`**, space weather, and aurora control.
5. **Triggers, Objectives & Briefings**: deferred wave activation, weather transitions, comms windows, radar/ECM unit states, win/loss objectives, and briefing dossiers.
6. **Bilingual UI**: one-click EN / 简体中文 toggle in the editor top bar.

## Launching into the Simulator

Clicking **Play in Sim** saves a validated draft slot and opens `index.html?scenarioDraft=<slot>`, propagating:
- Flagship class, position, heading, and **`flagship.loadout` (incl. `RIM-165`)**
- Enemy surface combatants and threat waves (including deferred trigger waves)
- `simulation.autoFire`, `environment.timeOfDay`, `environment.startHour`, `environment.timeFlowRate`, and `environment.coastBackdropId`

## Sources & Verification

- Sources: `src/editor/editor-app.ts`, `src/editor/tactical-canvas.ts`, `src/editor/storage.ts`, `src/scenario-system/`.
- Verification: `npm run verify:scenario-editor`, `npm run verify:scenario-system`, `npm run verify:scenario-triggers`, `npm run verify:scenario-objectives`.
