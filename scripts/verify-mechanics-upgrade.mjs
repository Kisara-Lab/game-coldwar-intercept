import assert from "node:assert/strict";
import { evaluateIrSunGlint, infraredSeekerCaptureProbability } from "../dist-test-mech/air/guidance.js";
import { ScenarioFailureRuntime, resolveFailureRate } from "../dist-test-mech/scenario-system/failure-runtime.js";
import { validateScenarioDocument } from "../dist-test-mech/scenario-system/validator.js";

// 1. Early AIM-9B/E sun-glint & rear-aspect tests
const sun = { x: -0.707, y: 0.469, z: -0.526 };
const nearSun = { x: -0.72, y: 0.46, z: -0.51 };
const awayFromSun = { x: 0.707, y: 0.0, z: 0.707 };

const aim9bSun = evaluateIrSunGlint({ seekerDirection: nearSun, sunDirection: sun, sunGlintHalfAngleDeg: 24 });
assert.equal(aim9bSun.seized, true, "AIM-9B looking near the sun must seize sun glint");
assert.equal(aim9bSun.penalty, 0);

const aim9eSun = evaluateIrSunGlint({ seekerDirection: nearSun, sunDirection: sun, sunGlintHalfAngleDeg: 15 });
assert.equal(aim9eSun.seized, true, "AIM-9E looking near the sun must seize sun glint");

const aim9lSun = evaluateIrSunGlint({ seekerDirection: nearSun, sunDirection: sun, sunGlintHalfAngleDeg: 5 });
assert.equal(aim9lSun.seized, false, "AIM-9L has tighter IR filter and must not seize sun glint automatically");

const aim9bAway = evaluateIrSunGlint({ seekerDirection: awayFromSun, sunDirection: sun, sunGlintHalfAngleDeg: 24 });
assert.equal(aim9bAway.seized, false);
assert.equal(aim9bAway.penalty, 1);

const headOnEarly = infraredSeekerCaptureProbability({
  range: 15, seekerRange: 32, offBoresightDeg: 4, fieldOfViewDeg: 30,
  infraredSignature: 1.0, rearAspect: 0.1, targetAltitude: 80, rearAspectOnly: true,
});
assert.equal(headOnEarly, 0, "Rear-aspect-only AIM-9B/E must reject head-on shots");

const tailOnEarly = infraredSeekerCaptureProbability({
  range: 15, seekerRange: 32, offBoresightDeg: 4, fieldOfViewDeg: 30,
  infraredSignature: 1.0, rearAspect: 0.9, targetAltitude: 80, rearAspectOnly: true,
});
assert.ok(tailOnEarly > 0.3, `Expected strong tail-on lock, got ${tailOnEarly}`);

const stormIrAtten = infraredSeekerCaptureProbability({
  range: 25, seekerRange: 40, offBoresightDeg: 4, fieldOfViewDeg: 38,
  infraredSignature: 1.0, rearAspect: 0.9, targetAltitude: 80, weatherAttenuation: 0.5,
});
assert.equal(stormIrAtten, 0, "Thunderstorm attenuation should shorten effective IR lock range");

// 2. Deterministic random failure runtime tests
assert.equal(resolveFailureRate("off"), 0);
assert.equal(resolveFailureRate("low"), 0.01);
assert.equal(resolveFailureRate("realistic"), 0.03);
assert.equal(resolveFailureRate("high"), 0.08);
assert.equal(resolveFailureRate("custom", 12.5), 0.125);

const frOff = new ScenarioFailureRuntime();
frOff.configure(0, 42);
assert.equal(frOff.rollInstantFailure("ship-1", "misfire", 10, "SM-2MR"), null, "OFF mode must never fail");

const frHigh = new ScenarioFailureRuntime();
frHigh.configure(1.0, 42);
const mf = frHigh.rollInstantFailure("ship-1", "misfire", 10, "SM-2MR");
assert.ok(mf && mf.kind === "misfire", "100% rate must deterministically misfire");
let faults = [];
for (const t of [15, 30, 45, 60]) {
  faults = faults.concat(frHigh.update(t, ["ship-1", "ship-2"]));
}
assert.ok(faults.length > 0, "100% rate across intervals must trigger transient subsystem faults");
const recovered = frHigh.update(120, ["ship-1", "ship-2"]);
assert.ok(recovered.some((e) => e.recovered), "Transient faults must recover over time");

// 3. Schema validation accepts failureRate & AIM-9B/E
const doc = {
  schemaVersion: 1,
  id: "mech-test",
  metadata: { title: "Mech", description: "Test", year: 1986, region: "Sea", tags: ["t"], builtIn: false },
  simulation: { seed: 1, durationSeconds: 600, worldUnitsPerKm: 10, datalinkEra: "ntu-baseline", sovietCommandEra: "ocean-navy", advancedAirAi: true, autoFire: true, failureRate: 0.03 },
  environment: { presetId: "open-ocean-afternoon" },
  forces: [{ kind: "air-formation", id: "f1", platformId: "F-14A", side: "blue", count: 2, position: [0, 88, 0], headingDeg: 0, altitude: 88, mission: "cap", loadout: { "AIM-9B": 2, "AIM-9E": 2 } }],
  routes: [], zones: [], timeline: [], objectives: [],
  guidance: { briefing: { strategicBackground: ["a"], blueMission: ["b"], intelligenceEstimate: ["c"], features: ["d"], controls: ["e"] }, cues: [] },
};
const v = validateScenarioDocument(doc);
assert.equal(v.valid, true, JSON.stringify(v.issues));

console.log("PASS verify-mechanics-upgrade");
