# P-98 Flashveil (Flash & Metallic-Dust Precursor)

> [!WARNING]
> **FICTIONAL / SPECULATIVE CONCEPT WEAPON**
> `P-98 Flashveil` is not a historical or real-world electronic-warfare missile. It is a fictional concept weapon built exclusively for this sandbox and scenario JSON `in-flight` waves. All flash, dazzle, and metallic-dust parameters reflect game balance and visual demonstration design.

> Data stamp: v1.22.0 · 2026-12-27 · **Speculative / concept weapon**, available for sandbox and scenario JSON `in-flight` waves.

[Weapons index](README.md) · [Missile parameter catalog](MISSILE_PARAMETERS.md) · [P-105 Sidestep](P105_SIDESTEP.md) · [中文](../../WEAPONS/P98_FLASHVEIL.md)

## 3D Asset Showcase

![P-98 Flashveil Ultra 3D model render](../../assets/weapons/p98-flashveil-model.png)

*In-engine Ultra-tier procedural render showing the forward flash-cage lattice, yellow isolation ring, and broad chamfered tail fins.*

## Flight & Engagement Envelope

![P-98 Flashveil flight and engagement envelope](../../assets/weapons/p98-flashveil-envelope.svg)

## Concept & Full-Sequence Animation

`P-98 Flashveil` is a **non-impact precursor weapon** designed to blind shipboard optics/CIWS and saturate radar prior to a follow-on strike (e.g. `2× P-105 Sidestep`):

1. **Standoff ascent**: pitches up at range `76` to altitude `32`, holding `64` world units standoff while descending at `4.8`.
2. **Three intense flashes**: detonates **3 high-intensity flashes** at `[0.45, 1.45, 2.45] s` (radius `12.5`), blinding optical/CIWS tracking for `6.5 s` with screen dazzle feedback.
3. **Metallic dust veil**: each flash disperses `15` metallic dust puffs (total duration `20 s`, effective decoy RCS `24`, radar penalty `0.45`).
4. **Follow-on coordination**: triggers follow-up `2× P-105 Sidestep` missiles during the blinded window.

## Game Parameters (source: `src/threats/p98-flashveil.ts`)

| Field | Value |
|---|---|
| Stable ID | `P-98 Flashveil` |
| Trajectory / Source | `high-altitude` / `in-flight` only |
| Cruise / Terminal altitude | `4.5` / `3.2` |
| Cruise / Terminal speed | `10.6` / `9.2` |
| Terminal start / Turn rate | `195` / `10°/s` |
| Default spawn range / RCS / Burn-through | `480` / `0.78` / `28` |
| Direct hull damage | `0` (precursor does not strike the hull) |
| Trigger / Ascent / Standoff | `76` / `32` / `64` |
| Flash timings | `[0.45, 1.45, 2.45] s` (radius `12.5`) |
| Metallic dust | `15` puffs/flash · `20 s` · RCS `24` |
| CIWS blind / Radar penalty | `6.5 s` / `0.45` |
| Preset follow-up | `2× P-105 Sidestep` |

## Assets & Verification

- Multi-tier procedural weapon model paired with flash globes, dust veils, and dazzle overlay.
- Integrated in the Visual Scenario Editor with auto-filled altitude `4.5` and `in-flight` source lock.
- Verification: `npm run verify:speculative-weapons`.

---

## Declassified Skunkworks Dossier: Design Lore (Fictional)

> **File Ref**: `NII-OPTO-88/ZASLON` · **Classification**: `TOP SECRET (Don Welding Goggles Before Signing)`
> **Project Codename**: *Zavesa-S* ("Luminous Veil") / NATO Reporting Name: `SS-N-X-98 "Flashveil"`
> **Signed**: E. N. Sokolova, Chief Engineer, Institute of Electro-Optical Countermeasures

### Origin: "Blind the Audience First, Then Deliver the Business Card"

During a joint naval seminar so long the wall clock briefly lost will to live, a fleet planner stared at a table full of missile-riddled hull diagrams and asked a wonderfully theatrical question:

> *"We spend thirty million rubles trying to punch through an Aegis screen with a single missile. Could we spend a fraction of that to fly right outside his balcony, take three wildly overexposed flash photos, and toss a sack of aluminum confetti in the air?"*

There was one awkward heartbeat of silence — followed by thunderous applause. Only engineers appreciate that cramming a strobe rig and a flour sack of conductive chaff into a supersonic airframe is actually a very serious **multi-spectral EO/RF denial problem**.

### Why "Zero Hull Damage" and "Exactly Three Flashes"?

1. **Direct Hull Damage = `0`**: This is the first and only acceptance sheet in naval ordnance history where the line *"Kinetic/HE Hull Damage: ZERO"* was stamped **EXCEEDS SPECIFICATION**. Flashveil never intends to touch paint — it climbs politely at standoff range `64` to altitude `32`, then drifts down like a dedicated theatrical stage manager at `4.8` units/s.
2. **The `[0.45, 1.45, 2.45] s` Triple Pulse**: Why not one giant bang? Because human retinal recovery and electro-optical AGC (automatic gain control) loops suffer a predictable rebound lag. Flash #1 slams the gain floor; Flash #2 catches the optics right as they reopen their iris; Flash #3 exists partly for engineering OCD and partly to guarantee a full `6.5 s` CIWS blind window.
3. **45 Metallic Dust Puffs at RCS `24`**: Fifteen suspended puffs per flash hanging in the maritime air for `20` seconds turn a fire-control scope into clear broth after someone tipped in half a jar of silver glitter. The radar operator stares at a glowing white wall roughly the size of three aircraft carriers.
4. **The Real Punchline Arrives Behind It**: While the defender's CIC changes blown fuses, blinks away afterimages, and debates whether snow-blindness can happen at sea, the preset follow-on pair of **`2× P-105 Sidestep`** missiles glides cheerfully past the sparkling fog.

### Redacted Sea-Trial Safety Note

During the May 1986 Barents Sea test firing, a junior observer aboard the range instrumentation ship forgot his protective visor and stared directly at the third flash. In the medical debrief, he insisted that whenever he closed his eyes he could still read three crisp lines of an `OKB` copyright watermark on his retinas. The Institute formally clarified that no trademark projection optics were fitted, and recommended extra sleep.

*(Disclaimer: Purely fictional Cold War engineering satire. Please do not launch oversized magnesium flashcubes near actual destroyers.)*
