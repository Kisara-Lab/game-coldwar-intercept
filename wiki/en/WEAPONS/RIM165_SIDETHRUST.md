# RIM-165 (Aerospace RCS Divert Interceptor)

> [!WARNING]
> **FICTIONAL / SPECULATIVE CONCEPT WEAPON**
> `RIM-165` is not a historical or operational U.S. Navy surface-to-air missile designation. It is a fictional shipboard hit-to-kill interceptor combining aerospace RCS lateral-divert thrusters with pure kinetic defeat, built specifically to counter high-G evasive threats such as [P-105 Sidestep](P105_SIDESTEP.md).

> Data stamp: v1.22.0 · 2026-12-27 · **Speculative / concept shipboard SAM**.

[Weapons index](README.md) · [Missile parameter catalog](MISSILE_PARAMETERS.md) · [RIM-67 / SM-2](RIM67_SM2.md) · [P-105 Sidestep](P105_SIDESTEP.md) · [中文](../../WEAPONS/RIM165_SIDETHRUST.md)

## 3D Asset Showcase

![RIM-165 Ultra 3D model render](../../assets/weapons/rim165-sidethrust-model.png)

*In-engine Ultra-tier procedural render showing the needle-sharp kinetic nosecone, black forward RCS divert collar, cyan identification bands, and four-plane aerodynamic/tail fin layout.*

## Flight & Engagement Envelope

![RIM-165 flight and engagement envelope](../../assets/weapons/rim165-sidethrust-envelope.svg)

## Tactical Role

`RIM-165` is a high-agility **hit-to-kill interceptor** equipped with **aerospace RCS lateral-divert thrusters** (`hasRcsDivert: true`, `hitToKill: true`). It is built to defeat high-G laterally evading missiles such as [P-105 Sidestep](P105_SIDESTEP.md).

- **Ship compatibility & default magazines**:
  - USS Long Beach (CGN-9): Mk 10 launcher, default **`8` rounds**.
  - USS Lake Champlain (CG-57): Mk 41 VLS, default **`16` rounds** (allocated across the 122 operational cells alongside `SM-2MR` and `SM-2ER`).
- **Auto-fire priority**: automatically preferred against `P-105 Sidestep` when `rim165Ammo > 0`.
- **Scenario Editor support**: included in `SCENARIO_SHIP_LOADOUT_IDS` as `RIM-165 (RCS)` and synced directly into the flagship magazine when launching via **Play in Sim**.

## Game Parameters (source: `src/interceptor-data.ts`)

| Field | Value |
|---|---|
| Stable ID | `RIM-165` |
| Min / Max range | `10` / `620` |
| Max speed | `16.4` |
| Boost / Acceleration | `3.2 s` / `5.4` |
| Turn rate | `52°/s` |
| Terminal guidance range | `210` |
| Special flags | `hasRcsDivert: true`, `hitToKill: true` (damage base `100`) |

## Verification

- `npm run verify:speculative-weapons`
- `npm run verify:scenario-editor` (verifies `RIM-165` loadout round-trip into simulator magazine)
- `npm run verify:lobby-ui` (verifies CG-57 Mk 41 122-cell loadout `MR 48 / ER 32 / RCS 16`)

---

## Declassified Skunkworks Dossier: Design Lore (Fictional)

> **File Ref**: `NAVSEA-BUORD-91-SKUNK/HTK` · **Classification**: `SECRET // NOFORN (Breakroom Copy — Do Not Laminate)`
> **Program Nickname**: *Spike-DART* / Fictional Designation: `RIM-165A`
> **Signed**: R. T. Collins, Lead Systems Engineer, Shipboard Counter-Kinetic Black Box Office

### Origin: Defeating a Teleporting Missile With a Faster, Meaner Lawn Dart

The afternoon Naval Intelligence dropped a grainy North Atlantic test clip onto the conference table, the room went quiet staring at a missile that snapped 28G sideways off its predicted track in a crisp cyan flash. The Aegis fire-control lead scribbled continuous-rod fuze lead angles on the whiteboard for forty minutes, then gently set his marker in the trash:

> *"Forget it. Even if you turned a blast-frag warhead into a tennis net, that thing would hop right between the strings. If we want to hit it, our interceptor has to learn to strafe sideways too — and skip the refrigerator-weight warhead. Let kinetic energy turn it into confetti."*

That single napkin memo birthed `RIM-165`: **a needle-thin fuselage, a forward black RCS divert collar, and unapologetic `hit-to-kill` geometry.**

### The Deadpan Physics Behind the Numbers

- **`52°/s` Turn Rate & `16.4` Top Speed**: While a dependable `SM-2` finishes polite aerodynamic banking, `RIM-165`'s forward pulse thrusters are already nudging its velocity vector straight onto the collision triangle. Its entire engineering ethos fits on a bumper sticker: **"Every centimeter of miss distance is a personal insult to the taxpayer."**
- **Why `8` Rounds on CGN-9 Long Beach and `16` on CG-57 Lake Champlain?**
  Officially, the Bureau cites magazine volume inside the twin-arm Mk 10 versus flexible mixed packing inside the 122-cell Mk 41 VLS. Privately, the budget memo is much warmer: *"Each `RIM-165` costs roughly three hundred top-spec engineering workstations. Getting sixteen per cruiser cleared through the Armed Services Committee only happened because the decimal point slipped during lunch."*
- **The Elegant Thrift of `hitToKill: true` (Base Damage `100`)**: Deleting the HE warhead and fragmentation sleeve didn't just shed dead mass — it permanently erased the magazine safety officer's worst nightmare ("sympathetic deck detonation"). At speed `16.4`, pure mass colliding nose-first argues far more persuasively than TNT. After all, **½mv² has never once been seduced by chaff or ECM.**

### Unofficial Captain's Operating Notes

1. **Please do not shoot subsonic target drones with it.** It works magnificently, like slicing warm butter with a titanium scalpel, right up until the supply officer weeps quietly outside your cabin door holding an invoice.
2. **Default Auto-Fire Priority**: The instant radar smells `P-105 Sidestep`, combat direction holds back `SM-2` and unleashes `RIM-165` — because letting two rival aerospace-engineer fever dreams settle their own grudge match in mid-air is peak bridge etiquette.

*(Disclaimer: Purely fictional Cold War BuOrd satire. Not affiliated with any real U.S. Navy program or designation.)*
