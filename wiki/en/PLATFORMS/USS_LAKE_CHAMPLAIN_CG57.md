# USS Lake Champlain (CG-57)

> v1.22.0 · 2026-12-27 | [Platforms](README.md) | [中文](../../PLATFORMS/USS_LAKE_CHAMPLAIN_CG57.md)

An independent Ticonderoga-class fleet member rebuilt in v1.22.0 with dedicated CAD geometry (`src/models/ships/ticonderoga/`) and 4-tier LOD (`256→2048px` PBR), realistic low freeboard, authentic 4-face SPY-1B placement (Fwd: bow+stbd; Aft: port+stern), and operational 122-cell Mk 41 VLS (`FWD 61 + AFT 61`).

Fleet AAW may assign the ship a target, but CG-57 validates its own organic track and launcher availability. Each launch identifies ship, bank, cell, weapon, time, and physical departure point.

## Game definition

| Field | Value |
|---|---|
| Mobility | 32.5 kn max, 22 cruise, 12 patrol; 1.8 deg/s turn |
| Radar | AN/SPY-1B phased array: range 820, 0.42 s refresh; AN/SPS-49: range 1100, 1.05 s refresh |
| Fire control | AN/SPG-62; 6 SAM channels and 4 illuminators |
| SAM inventory | 48 SM-2MR, 32 SM-2ER, 16 [RIM-165](../WEAPONS/RIM165_SIDETHRUST.md); forward/aft Mk 41 banks (`FWD 61 + AFT 61 = 122` tagged cells, hot-launch deck ring VFX, cell-by-cell lid destruction), 0.5 s interval |
| Surface strike | 8 RGM-84; range 35-720, quality 0.58, 2-4 round salvo |
| CIWS/EW | Two Phalanx mounts, 1800 rounds, PK 0.46/0.72; SLQ-32 0.64, burn-through 70, 12 SRBOC |

Each Mk 41 cell transitions through ready, opening, launching, closing, spent, or disabled and retains bank/cell, isolation, interval, and trapped-round diagnostics. Four SPY-1B faces take flush `+Z` bearing-specific damage. Source: `src/models/ships/ticonderoga/`, `src/fleet/`, `src/ship-defense/`, `src/visual/ship-damage-system.ts`.
