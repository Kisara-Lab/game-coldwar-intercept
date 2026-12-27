# AIM-54X CEC Phoenix (Hypothetical)

> [!WARNING]
> **FICTIONAL / SPECULATIVE CONCEPT WEAPON**
> `AIM-54X-CEC` is a clearly marked hypothetical future/game-only variant. It is **not** a historical `AIM-54A` or `AIM-54C Phoenix` and never appears in `NTU`, `JTIDS`-transition, or standard `Link 16` eras. Measurement-level midcourse updates are strictly gated to the `cec-enabled` era.

> Data stamp: v1.22.0 · 2026-12-27 · **Speculative / future concept air-to-air missile**, restricted to the `cec-enabled` era.

[Weapons index](README.md) · [Missile parameter catalog](MISSILE_PARAMETERS.md) · [中文](../../WEAPONS/AIM54X_CEC.md)

## 3D Asset Showcase

![AIM-54X-CEC Ultra 3D model render](../../assets/weapons/aim54x-cec-model.png)

*In-engine Ultra-tier procedural render showing the classic heavy-body Phoenix airframe, dual cruciform wing/fin planform, and cyan CEC datalink identification bands.*

## Flight & Engagement Envelope

![AIM-54X-CEC flight and engagement envelope](../../assets/weapons/aim54x-cec-envelope.svg)

## Concept & Era Constraints

`AIM-54X-CEC` is a hypothetical **CEC-network-native long-range active-radar missile**. Compared with the historical `AIM-54A` (`1380` max range), it retains the classic `460 kg` airframe and `210`-unit high-altitude loft profile while extending max range to `1450` and upgrading midcourse guidance support from `launch-platform-only` to `cec-network-native`:

- **Strict era gating**: unlocked only in `cec-enabled` so historical `AIM-54A/C` formations and earlier datalink rules remain uncontaminated.
- **No fire-control shortcuts**: still requires a legal `F-14A` launch solution, an available tunnel or inner-pylon hardpoint, and real magazine inventory.
- **Terminal active seeker still mandatory**: CEC supplies measurement-level midcourse updates only; inside range `170` and `55°` FOV, the missile's own active-radar seeker must still acquire and track the target.

## Game Parameters (source: `src/air/catalog.ts`)

| Field | AIM-54X-CEC | Historical Baseline: AIM-54A |
|---|---|---|
| Stable ID | `AIM-54X-CEC` | `AIM-54A` |
| Guidance | `active-radar` | `active-radar` |
| Midcourse support | `cec-network-native` (`cecMidcourseUpdates: true`) | `launch-platform-only` (`false`) |
| Min / Max range | `12` / `1450` | `12` / `1380` |
| Speed | `19` | `19` |
| Boost / Sustain / Max flight | `6 s` / `24 s` / `110 s` | `6 s` / `24 s` / `110 s` |
| Loft altitude / Transition | `210` (above range `360`) | `210` (above range `360`) |
| Turn rate | `17°/s` | `17°/s` |
| Seeker range / FOV | `170` / `55°` | `170` / `55°` |
| Damage / Proximity / ECM resist | `72` / `5` / `0.72` | `72` / `5` / `0.72` |
| Mass / Drag index | `460 kg` / `0.035` | `460 kg` / `0.035` |

## Compatibility & Verification

- Compatible platform: `F-14A Tomcat` belly tunnel stations and inner heavy pylons.
- Verification: validated via `cec-enabled` era scenarios and `npm run verify:docs`.

---

## Declassified Skunkworks Dossier: Design Lore (Fictional)

> **File Ref**: `NAVAIR-PMA259/NET-X` · **Classification**: `SPECULATIVE SECRET (Reviewers Must Be >15 Years Off-Timeline)`
> **Project Codename**: *Phoenix-Partyline* ("Group-Chat Phoenix")
> **Signed**: M. G. Hendricks, Lead Network Architect, Fleet Air Defense Futures Office

### Origin: What If the F-14's `AWG-9` Borrowed Its Neighbor's Glasses?

The historical `AIM-54A` was already a glorious `460 kg` outlier — basically a flying compact refrigerator lofted to altitude `210` in thin air to conserve energy before diving down onto incoming bombers with its own active radar. Its one awkward social limitation was **midcourse dependence on the launch aircraft (`launch-platform-only`)**. If the launching Tomcat had to crank hard to dodge an `R-27R` or lost radar line-of-sight behind Earth curvature, the hefty Phoenix had to fly blind on inertial autopilot and pray the bomber hadn't changed its mind.

After three sleepless nights and half a crate of espresso, a network architect drew a bold marker arrow connecting the **shipboard CEC (Cooperative Engagement Capability) grid** straight into the missile's midcourse receiver:

> *"Why should surface ships have all the 'Engage on Remote' fun? Add this 460-kilo bird to the group chat. Let E-2Cs and Aegis ships send it live measurement-level coordinates — so even if the launching Tomcat ducks out for coffee, the Phoenix glides straight onto the bomber's nose!"*

### Three Polite Rules Pinned to the Lab Door

To stop anyone from exaggerating this into science-fiction wizardry, the team nailed three ground rules right above the coffee maker:

1. **No Timeline Cheating**: `NTU`, `JTIDS`, and baseline `Link 16` eras reject this round on sight — ask the timeline police if you want an exemption.
2. **No Bypassing Metal and Bolts**: Even with an entire carrier strike group cheering in the group chat, launching `AIM-54X-CEC` still demands a legal `F-14A` fire-control solution, a free belly-tunnel hardpoint, release delay, and ignition delay. Physics is great, but **the ordnanceman's wrench and pylon hook still hold absolute veto power.**
3. **Eyes Open at the Front Door**: CEC hands the missile off to range `170`, FOV `55°` — from there on out, its own active seeker must turn on and finish the job. Or as our chief engineer put it:

> **"The group chat can deliver dinner accurately to the lobby of your building, but for that final stairwell turn, you still have to flick on your own flashlight."**

### The Secret Behind Those Extra `70` Units of Range (`1380` → `1450`)

Test pilots keep guessing the `X` stands for a secret ramjet or exotic propellant. It doesn't. Same `6 s` boost, same `24 s` sustain, same `17°/s` turn rate. Those extra `70` units simply come from **smoother midcourse geometry** — the missile wastes less energy zig-zagging on stale guesses. Turns out, **driving straight is the cheapest range extension in aerospace engineering.**

*(Disclaimer: Purely fictional future-concept humor. Not a historical AIM-54A/C/ECCM variant or active U.S. Navy program.)*
