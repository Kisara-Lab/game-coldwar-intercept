# Damage, Launch VFX & AAR

> Data stamp: v1.22.0 · 2026-12-27 | [Mechanics](README.md) | [中文](../../MECHANICS/DAMAGE_AND_AAR.md)

Ships and aircraft retain persistent structure and subsystem state. Aircraft track engines, radar, flight controls, and weapon systems; ships expose hull, sensors, fire control, launchers, ECM, countermeasures, CIWS, fire/flooding, and damage control. A damaged entity may continue, disengage, lose capability, become uncontrolled, break up, or crash/sink.

## 3D Physical Ship Battle Damage (v1.22.0)

Sources: `src/visual/ship-damage-system.ts`, `src/models/naval-detail-kit.ts`.

- **4-tier damage LOD**: `256 → 1024px` scorch/fracture maps, `6 → 14` peeled armor petals, and hanging cables on Ultra/EPIC.
- **Dual hull + superstructure charring & flush sensor damage**: overlays both `hullMat` and `superMat`, renders flush `+Z` damage decals on SPY-1B faces, and uses shared mast `foldPivot` nodes for realistic tilting collapse.
- **Cell-by-cell VLS & canister destruction**:
  - **CG-57 Mk 41 VLS**: blows off individual cell lids and guards damaged cells in the launcher runtime.
  - **Moskva S-300F VLS**: circular rotary-drum pit destruction (replacing legacy flat dark boxes).
  - **Moskva P-500 Bazalt**: canisters parented inside `pairCradle` with blow-off nose caps.
- **Cluster micro-breaches**: supports `isMicro` topside breaches inflicted by `P-95 Hailstorm` submunitions.

## Launcher-Family Launch VFX (v1.22.0)

Source: `src/visual/launch-effects.ts`.

- `mk41-vls`: vertical core plume + 360° deck pressure ring.
- `mk10-rail`: rail-tail booster jet with non-clipping reload stroke.
- `harpoon-canister`: muzzle flame + rear backblast.
- `bazalt-canister`: double-ended blast + physics-tumbling white nose cap.

## AAR & Tacview

AAR combines fixed-step snapshots with categorized sensor, fire, guidance, effect, maneuver, network, and system events. Tacview export preserves object identity, shooter/parent, target, trajectory, state, network estimate points, and C2 cues. Event text alone is not proof: launch verification also checks magazine change, independent weapon object, initial coordinates, and physical-launch record.

Verification: `npm run verify:ship-damage-visuals`, `npm run verify:launch-effects`.
