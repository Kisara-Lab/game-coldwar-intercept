# P-95 Hailstorm (Anti-Ship Cluster Missile)

> [!WARNING]
> **FICTIONAL / SPECULATIVE CONCEPT WEAPON**
> `P-95 Hailstorm` is not a historical or publicly fielded anti-ship missile. It is a fictional concept weapon created exclusively for this sandbox and scenario JSON `in-flight` waves. Do not confuse it with historical Soviet heavy anti-ship missiles.

> Data stamp: v1.22.0 · 2026-12-27 · **Speculative / concept weapon**, available for sandbox and scenario JSON `in-flight` waves.

[Weapons index](README.md) · [Missile parameter catalog](MISSILE_PARAMETERS.md) · [中文](../../WEAPONS/P95_HAILSTORM.md)

## 3D Asset Showcase

![P-95 Hailstorm Ultra 3D model render](../../assets/weapons/p95-hailstorm-model.png)

*In-engine Ultra-tier procedural render highlighting the multi-bay dispenser rails, hazard bands, and terminal radome geometry (detail scales automatically across quality presets).*

## Flight & Engagement Envelope

![P-95 Hailstorm flight and engagement envelope](../../assets/weapons/p95-hailstorm-envelope.svg)

## Concept & Full-Sequence Animation

`P-95 Hailstorm` is a **topside-killing anti-ship cluster missile** designed to neutralize exposed ship radars, fire-control directors, and superstructure systems across a wide footprint rather than relying on a single waterline hit.

1. **Sea-skimming weave**: approaches at low altitude (`1.4`, cruise speed `9.4`, terminal `10.2`) with lateral and longitudinal weave.
2. **Terminal pop-up**: climbs at range `132` to peak altitude `30`.
3. **3-wave dispense**: splits open at range `84` to release **42 submunitions** (`28` EFP + `14` anti-radar) across `3` waves (`0.42 s` interval).
4. **Jet detonation & damage**: submunitions trigger shaped-charge jets at altitude `18`, inflicting micro-breaches (`isMicro`) and topside subsystem damage tracked via `clusterTotalImpacts`, `clusterCiwsKills`, and `clusterSubsystemsHit`.

## Game Parameters (source: `src/threats/p95-hailstorm.ts`)

| Field | Value |
|---|---|
| Stable ID | `P-95 Hailstorm` |
| Trajectory / Source | `sea-skimmer` / `in-flight` only |
| Cruise / Terminal altitude | `1.4` / `1.1` |
| Cruise / Terminal speed | `9.4` / `10.2` |
| Terminal start / Turn rate | `185` / `9.5°/s` |
| Default spawn range / RCS / Burn-through | `520` / `0.68` / `38` |
| Direct hit / Per-cluster damage | `16` / `16` |
| Pop-up start / Peak altitude | `132` / `30` |
| Submunitions | `42` (`28` EFP + `14` anti-radar, `3` waves, `0.42 s` interval) |
| Dispense range / Jet trigger altitude | `84` / `18` |
| CIWS penalty | `0.20` |

## Assets & Verification

- Multi-tier procedural missile and submunition geometry scaled across quality tiers.
- Integrated in the Visual Scenario Editor with auto-filled altitude `1.4` and `in-flight` source lock.
- Verification: `npm run verify:p95-hailstorm`.

---

## Declassified Skunkworks Dossier: Design Lore (Fictional)

> **File Ref**: `OKB-427/GRAU-84-B` · **Classification**: `TOP SECRET (Read After Strong Tea)`
> **Project Codename**: *Grad-Morskoy* ("Sea Hail") / NATO Tentative Reporting Name: `SS-N-X-42 "Hailstorm"`
> **Signed**: A. K. Volkov, Deputy Chief Designer, Special Mechanical Design Bureau No. 427

### Origin: When One Big Warhead Stops Being Polite

In autumn 1983, the Naval Damage Control Committee circulated a memo that made the entire design hall go dead quiet. The Americans' newest Aegis cruisers had bolted phased-array radar faces across every flat wall of the superstructure, yet somehow built their watertight bulkheads like central-bank vaults. Unless a 1-ton semi-armor-piercing missile scored a lucky magazine hit, the target would swear softly, switch to the opposite deckhouse array, and keep launching SAMs out of the remaining 80 VLS cells.

The Committee's conclusion had admirable peasant clarity: **"If you cannot drown him, break his spectacles first and prune his antenna farm into modern art."**

So we scrapped the unitary high-explosive warhead and carved a bright-orange-striped **three-wave dispenser bay** straight down the midbody. Upon seeing the blueprints, the final-assembly foreman asked two deeply philosophical questions:

1. *"Are we building an anti-ship missile, or a sea-skimming crop duster?"*
2. *"42 submunitions in three waves spaced 0.42 seconds apart — is that an aerodynamic optimum?"*

We answered honestly: first, that depends on whether you classify an `SPY-1` array as "arable topsoil"; second, 0.42 seconds neatly splits the slew-and-reacquire cadence of a Phalanx mount — and happens to match the blow-off valve interval on the bureau canteen's espresso boiler.

### Engineering Highlights & "Intended Side Effects"

- **28 EFP + 14 Anti-Radar Mix**: Explosively Formed Penetrators administer involuntary acupuncture to radomes, directors, and aluminum deckhouses. Meanwhile, the 14 passive anti-radiation submunitions operate on the noble biological principle of **supersonic metallic moths** — see a glowing illuminator, fly straight into it.
- **The Polite `132`-Unit Pop-Up**: On radar, the missile climbs abruptly to altitude `30` as if it suddenly remembered leaving the stove on. The moment sea-clutter logic finishes adjusting, the fairing peels open at range `84` and dumps a localized hailstorm across the ship's crown jewels.
- **Micro-Breach (`isMicro`) Aesthetics**: At `16` damage apiece, no single submunition will crack a cruiser's keel. However, when thirty-odd shaped-charge jets arrive on the weather decks simultaneously, damage-control petty officers report back with a long pause before saying: *"Captain, it would save time if you asked which compartment is still airtight."*

### Budget Committee Red-Ink Annotation

The Comptroller circled one sentence in red pencil: **"What if the defender shoots the bus down outside range `84`?"**
Volkov's handwritten reply: **"Then we rebrand the event as 'Premature High-Altitude Fireworks Mode' and congratulate the air-defense crew on giving our missile a dignified send-off."**

*(Disclaimer: Purely fictional Cold War OKB humor. Does not represent any real weapon program, historical record, or naval doctrine.)*
