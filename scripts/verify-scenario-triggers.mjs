import assert from "node:assert/strict";
import { ScenarioTriggerRuntime } from "../dist-test-scenario/scenario-system/trigger-runtime.js";
import { validateScenarioDocument } from "../dist-test-scenario/scenario-system/validator.js";
import { importScenarioJson, exportScenarioJson } from "../dist-test-scenario/scenario-system/import-export.js";

const baseDoc = {
  schemaVersion: 1,
  id: "trigger-test",
  metadata: {
    title: "Trigger Test",
    description: "Verify declarative DCS-style triggers.",
    year: 1986,
    region: "Test Sea",
    tags: ["test"],
    builtIn: false,
  },
  simulation: {
    seed: 1,
    durationSeconds: 600,
    worldUnitsPerKm: 10,
    datalinkEra: "ntu-baseline",
    sovietCommandEra: "ocean-navy",
    advancedAirAi: true,
    autoFire: true,
  },
  environment: { presetId: "open-ocean-afternoon" },
  forces: [
    {
      kind: "ship",
      id: "blue-1",
      platformId: "ticonderoga",
      side: "blue",
      forceId: "tf-1",
      position: [0, 0, 0],
      headingDeg: 0,
      speedKnots: 18,
      formationRole: "command",
      commandRoles: ["otc"],
    },
  ],
  threatWaves: [
    {
      id: "wave-deferred",
      threatId: "Kh-22",
      side: "red",
      source: "in-flight",
      count: 2,
      firstLaunchAt: 0,
      intervalSeconds: 2,
      origin: [0, 4000, -500],
      altitude: 4000,
      spread: 50,
      deferred: true,
    },
  ],
  routes: [],
  zones: [
    {
      id: "alpha-zone",
      kind: "rendezvous",
      center: [100, 0, 0],
      radius: 50,
    },
  ],
  timeline: [],
  objectives: [
    {
      id: "obj-1",
      side: "blue",
      title: "Hold",
      description: "Hold the line.",
      kind: "protect",
      targetIds: ["blue-1"],
    },
  ],
  triggers: [
    {
      id: "trg-z-start",
      kind: "mission-start",
      conditions: [],
      actions: [{ type: "flag", flag: "mission_active", op: "set", value: 1 }],
    },
    {
      id: "trg-a-zone",
      kind: "once",
      conditions: [
        { type: "flag", flag: "mission_active", op: "equals", value: 1 },
        { type: "unit-in-zone", unitId: "blue-1", zoneId: "alpha-zone", mode: "inside" },
      ],
      actions: [
        { type: "activate-threat-wave", waveId: "wave-deferred" },
        { type: "objective-state", objectiveId: "obj-1", state: "complete" },
        { type: "flag", flag: "wave_sent", op: "inc", value: 1 },
      ],
    },
    {
      id: "trg-rep",
      kind: "repetitive",
      cooldownSeconds: 10,
      conditions: [{ type: "time", at: 20 }],
      actions: [{ type: "flag", flag: "ticks", op: "inc", value: 1 }],
    },
  ],
  guidance: {
    briefing: {
      strategicBackground: ["Test"],
      blueMission: ["Test"],
      intelligenceEstimate: ["Test"],
      features: ["Test"],
      controls: ["Test"],
    },
    cues: [],
  },
};

// 1. Validate & round-trip through normalizer/import/export
const valid = validateScenarioDocument(baseDoc);
assert.equal(valid.valid, true, JSON.stringify(valid.issues));
const roundTripped = importScenarioJson(exportScenarioJson(baseDoc));
assert.deepEqual(
  roundTripped.triggers.map((t) => t.id),
  ["trg-a-zone", "trg-rep", "trg-z-start"],
  "Triggers must be deterministically sorted by id",
);
assert.equal(roundTripped.threatWaves[0].deferred, true, "Deferred flag must round-trip");

// 2. Reject invalid trigger references
const invalid = validateScenarioDocument({
  ...baseDoc,
  triggers: [
    {
      id: "bad-trg",
      kind: "once",
      conditions: [{ type: "unit-in-zone", unitId: "ghost", zoneId: "missing", mode: "inside" }],
      actions: [{ type: "activate-threat-wave", waveId: "nope" }],
    },
  ],
});
assert.equal(invalid.valid, false);
assert.ok(invalid.issues.some((i) => i.path.includes("unitId")));
assert.ok(invalid.issues.some((i) => i.path.includes("zoneId")));
assert.ok(invalid.issues.some((i) => i.path.includes("waveId")));

// 3. Execute runtime
const zones = new Map(roundTripped.zones.map((z) => [z.id, z]));
const rt = new ScenarioTriggerRuntime(roundTripped);

let out = rt.update({ time: 0, zones, unitPositions: new Map([["blue-1", [0, 0, 0]]]) });
assert.equal(rt.getFlag("mission_active"), 1, "mission-start should set flag");
assert.equal(out.length, 1);

out = rt.update({ time: 5, zones, unitPositions: new Map([["blue-1", [10, 0, 0]]]) });
assert.equal(out.length, 0, "unit outside zone should not trigger trg-a-zone");

out = rt.update({ time: 10, zones, unitPositions: new Map([["blue-1", [110, 0, 0]]]) });
assert.equal(rt.getFlag("wave_sent"), 1, "unit inside zone + flag should fire once");
assert.ok(out.some((d) => d.action.type === "activate-threat-wave" && d.action.waveId === "wave-deferred"));

out = rt.update({ time: 15, zones, unitPositions: new Map([["blue-1", [110, 0, 0]]]) });
assert.equal(rt.getFlag("wave_sent"), 1, "once trigger must not fire again");

rt.update({ time: 20, zones });
assert.equal(rt.getFlag("ticks"), 1);
rt.update({ time: 25, zones });
assert.equal(rt.getFlag("ticks"), 1, "cooldown should suppress repetitive trigger");
rt.update({ time: 30, zones });
assert.equal(rt.getFlag("ticks"), 2, "repetitive trigger fires again after cooldown");

console.log("PASS verify-scenario-triggers");
