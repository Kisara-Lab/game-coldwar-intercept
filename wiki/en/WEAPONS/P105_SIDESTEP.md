# P-105 Sidestep (Aerospace RCS Evasive ASM)

> [!WARNING]
> **FICTIONAL / SPECULATIVE CONCEPT WEAPON**
> `P-105 Sidestep` is not a historical or publicly fielded anti-ship missile. It is a fictional concept weapon that transplants spacecraft reaction-control thrusters (RCS) onto a sea-skimming anti-ship airframe, created exclusively for this sandbox and scenario JSON `in-flight` waves.

> Data stamp: v1.22.0 · 2026-12-27 · **Speculative / concept weapon**, available for sandbox and scenario JSON `in-flight` waves.

[Weapons index](README.md) · [Missile parameter catalog](MISSILE_PARAMETERS.md) · [RIM-165 Counter](RIM165_SIDETHRUST.md) · [中文](../../WEAPONS/P105_SIDESTEP.md)

## 3D Asset Showcase

![P-105 Sidestep Ultra 3D model render](../../assets/weapons/p105-sidestep-model.png)

*In-engine Ultra-tier procedural render highlighting the circumferential RCS divert ring, spherical pressurant tanks, blue bell nozzles, and swept orange tail fins.*

## Flight & Engagement Envelope

![P-105 Sidestep flight and engagement envelope](../../assets/weapons/p105-sidestep-envelope.svg)

## Concept & Full-Sequence Animation

`P-105 Sidestep` is an anti-ship missile equipped with **aerospace RCS lateral-divert thrusters**. Against approaching SAMs, it fires sharp cyan side-thrust plumes to execute **28G terminal lateral evasions**, heavily penalizing conventional aerodynamic interceptors. Its dedicated counter is the RCS-equipped [RIM-165](RIM165_SIDETHRUST.md).

- Triggers RCS maneuvering inside range `185`, jinking sharply whenever an interceptor closes within `55`.
- Burst duration `0.55 s`, cooldown `0.45 s`, cyan RCS plume (`0x4ae0ff`).
- Inflicts a `0.38` PK penalty against aerodynamic SAMs and caps CIWS PK at `0.38`.
- Shipboard auto-fire prioritizes `RIM-165` against `P-105 Sidestep` whenever rounds remain.

## Game Parameters (source: `src/threats/p105-sidestep.ts`)

| Field | Value |
|---|---|
| Stable ID | `P-105 Sidestep` |
| Trajectory / Source | `sea-skimmer` / `in-flight` only |
| Cruise / Terminal altitude | `2.2` / `1.6` |
| Cruise / Terminal speed | `12.2` / `13.8` |
| Terminal start / Turn rate | `195` / `26°/s` |
| Default spawn range / RCS / Burn-through | `520` / `0.52` / `34` |
| Damage | `36` |
| RCS trigger / Evade interceptor range | `185` / `55` |
| Lateral accel / Burst / Cooldown | `28 G` / `0.55 s` / `0.45 s` |
| Aero SAM PK penalty / CIWS cap | `0.38` / `0.38` |

## Assets & Verification

- Multi-tier procedural body with circumferential RCS thruster ring and side-thrust plumes.
- Integrated in the Visual Scenario Editor with auto-filled altitude `2.2` and `in-flight` source lock.
- Verification: `npm run verify:speculative-weapons`.

---

## Declassified Skunkworks Dossier: Design Lore (Fictional)

> **File Ref**: `NPO-KINETIKA-90/BLINK` · **Classification**: `TOP SECRET (File Separately From Orbital Division)`
> **Project Codename**: *Bokovoy Shag* ("Side-Step") / NATO Reporting Name: `SS-N-X-105 "Sidestep"`
> **Signed**: V. I. Morozov, Chief Designer, Joint Spacecraft Attitude & Naval Kinetics Lab

### Origin: When Tail Fins Lost an Argument With Newton

Aerodynamic steering suffers from an embarrassingly polite delay: to jump sideways, a missile must deflect its fins → pitch into an angle of attack → wait for the hull to generate lift → and *only then* begin translating laterally. In a Mach 3 head-on intercept, that aerodynamic pause is enough time for a very expensive surface-to-air missile to rearrange your postal code.

In winter 1987, a spacecraft docking engineer seconded to the Navy stared at wind-tunnel polars all night. The next morning he shoved a coffee mug straight sideways across the conference table:

> *"In orbit, spacecraft translate sideways with side-mounted thrusters. Why does an anti-ship missile insist on bowing like a Victorian gentleman before stepping out of the way?"*

The Navy liaison sighed: **"Because this is sea level, comrade, not low Earth orbit."**
The engineer shrugged: **"Give it bigger bell nozzles and swap the nitrogen bottles for hypergolics. It will believe it's in space."**

### What Does a 28G Sideways Hop Feel Like?

- **Direct Force Control**: Arranged right around the center of mass, the blue bell-shaped divert nozzles deliver instant transverse impulse without waiting for body lift. Within a `0.55 s` burst, the airframe snaps sideways at `28 G` — which, to an incoming aerodynamic SM-2, looks like throwing a haymaker at a punching bag only to watch it teleport two lanes left while venting luminous cyan exhaust (`0x4ae0ff`).
- **A Cadence Engineered to Annoy Kalman Filters**: Burst `0.55 s`, cool down `0.45 s`. Originally chosen so the titanium thrust collar wouldn't melt itself into interpretive sculpture, the rhythm happened to land right inside the phase-lag blind spot of proportional-navigation estimators — earning conventional SAMs a flat **`0.38` PK penalty** and clamping CIWS at `0.38`.
- **Aerospace Plumbing, Naval Aesthetics**: Assembly inspectors relentlessly teased the four gleaming spherical pressurant tanks bolted behind the collar, claiming the missile resembled an escaped prop espresso boiler from a sci-fi studio lot. Everyone stopped laughing the moment they saw the cyan lateral plumes light up the telemetry feed.

### The Inevitable Duel With [RIM-165](RIM165_SIDETHRUST.md)

Across the Atlantic, Naval Sea Systems Command needed barely six months to arrive at the exact same physics memo: [RIM-165](RIM165_SIDETHRUST.md). Thus naval air defense over the North Atlantic formally became a high-speed **ballet choreographed by orbital-mechanics nerds**: `28 G` lateral jinks answered by `52°/s` hit-to-kill divert burns. Both finance ministries issued identical verdicts: *"Fine — just stop asking us for more titanium gas bottles."*

*(Disclaimer: Purely fictional Cold War design-bureau humor. No real propellant formulations or aerospace secrets were harmed.)*
