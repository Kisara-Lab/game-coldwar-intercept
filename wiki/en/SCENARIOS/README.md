# Scenario Index

| Scenario | Purpose | Page |
|---|---|---|
| Default NTU air defense | Surface radar, fleet AAW and legal SAM launches | [BLUE_NTU_SCREEN](BLUE_NTU_SCREEN.md) |
| Joint air combat | Fighter interception, air-to-ship weapons and ship defense | [JOINT_AIR](JOINT_AIR.md) |
| Full-spectrum blackout | Polar night, progressive network denial and coordinated strike waves | [FULL_SPECTRUM_BLACKOUT](FULL_SPECTRUM_BLACKOUT.md) |
| Visual Scenario Editor | Tactical chart authoring, 13 threats, `RIM-165`, 24h time & Play in Sim | [SCENARIO_EDITOR](SCENARIO_EDITOR.md) |

Scenario definitions belong in `src/scenarios/`; each should document ID, forces, stores, era/data-link settings, ROE, acceptance events and expected ACMI objects.

The reusable format and import/validation lifecycle are documented in [Scenario platform](../../SCENARIOS/SCENARIO_PLATFORM.md). The current special scenario is described in [Full-spectrum blackout](../../../src/scenarios/full-spectrum-blackout/scenario.json).

