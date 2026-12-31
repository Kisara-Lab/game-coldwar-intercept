import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { extractAarBdaEntries, exportAarAsJson, exportAarAsMarkdown } from "../dist-test-issues/ui/aar-ui.js";
import { CecFusionRuntime } from "../dist-test-issues/cec/fusion-runtime.js";
import { createCecMeasurement } from "../dist-test-issues/cec/measurement-runtime.js";
import { airScenarioSpawns, AIR_SCENARIO_PRESETS } from "../dist-test-issues/air-scenarios-bundle.mjs";
import { createNavalForceRuntime } from "../dist-test-issues/fleet/force-runtime.js";
import { FleetSurfaceWarfareCoordinator } from "../dist-test-issues/fleet/surface-warfare-coordinator.js";
import { FleetSceneIntegration } from "../dist-test-issues/fleet/scene-integration.js";
import { FleetAirDefenseCoordinator } from "../dist-test-issues/fleet/air-defense-coordinator.js";
import { NAVAL_FORCE_SCENARIOS } from "../dist-test-issues/fleet/scenarios.js";
import { executeShipDefenseAssignment } from "../dist-test-issues/ships/weapon-runtime.js";
import {
  attachInterceptorLaunchMetadata,
  recordEngagement,
  settleInterceptorEngagement,
} from "../dist-test-issues/defense/engagement.js";

// #146: Ignore system/TRIGGER cues across ALL BDA branches (HIT/SOFT KILL/DAMAGE/MISS) & exports
{
  const events = [
    { time: 10, category: "damage", text: "AIR-LAUNCHED MISSILE IMPACT / 34% DAMAGE / PRIMARY / HULL 66%" },
    { time: 11, category: "damage", text: "P-500 IMPACT / 42% DAMAGE / SAM 2.1s" },
    { time: 12, category: "fire", text: "POINT DEFENSE / HARPOON MISS / SHOT 1" },
    { time: 13, category: "system", text: "TRIGGER [t1] / WARNING: MISSILE IMPACT EXPECTED" },
    { time: 14, category: "kill", text: "TRIGGER [t2] / MISSILE IMPACT EXPECTED SOON" },
    { time: 15, category: "system", text: "TRIGGER [t3] / HARPOON MISS DETECTED" },
    { time: 16, category: "system", text: "TRIGGER [t4] / INTERCEPT ADVISED" },
    { time: 17, category: "system", text: "TRIGGER [t5] / SOFT KILL EXPECTED" },
    { time: 18, category: "fire", text: "MISSILE LAUNCHED" },
  ];
  const bda = extractAarBdaEntries(events);
  assert.equal(bda.length, 3, `Expected exactly 3 BDA entries (2 DAMAGE + 1 MISS), got ${JSON.stringify(bda)}`);
  assert.equal(bda[0].outcome, "DAMAGE", "Air-launched missile impact must classify as DAMAGE");
  assert.equal(bda[1].outcome, "DAMAGE", "Surface threat missile impact must classify as DAMAGE");
  assert.equal(bda[2].outcome, "MISS", "Actual missile miss must classify as MISS");

  const jsonOut = JSON.parse(exportAarAsJson("test", "ACTIVE", 0, events, bda));
  assert.equal(jsonOut.bdaSummary.length, 3, "JSON export must exclude trigger/system pseudo-BDA entries");
  const mdOut = exportAarAsMarkdown("test", "ACTIVE", 0, events, bda);
  assert.ok(!mdOut.includes("HARPOON MISS DETECTED |"), "Markdown BDA table must exclude trigger pseudo-misses");
  assert.ok(!mdOut.includes("INTERCEPT ADVISED |"), "Markdown BDA table must exclude trigger pseudo-hits");
}

// #145: CecFusionRuntime quality must stay weighted average, never ratcheting to 1.0
{
  const fusion = new CecFusionRuntime();
  let lastQ = 0;
  for (let i = 1; i <= 4; i++) {
    const m = createCecMeasurement({
      sourcePlatformId: "blue-cg-57",
      sourceSensorId: "SPY-1",
      targetId: "t-low",
      position: new THREE.Vector3(200, 30, 0),
      velocity: new THREE.Vector3(0, 0, 0),
      classification: "aircraft",
      observedAt: i,
      sourceMode: "surface-radar",
      quality: 0.15,
    });
    lastQ = fusion.ingest([m], i)[0].quality;
  }
  assert.ok(Math.abs(lastQ - 0.15) < 0.02, `Low-quality CEC track ratcheted to ${lastQ}`);

  const fusionHi = new CecFusionRuntime();
  let hiQ = 0;
  for (let i = 1; i <= 3; i++) {
    const m = createCecMeasurement({
      sourcePlatformId: "blue-cg-57",
      sourceSensorId: "SPY-1",
      targetId: "t-hi",
      position: new THREE.Vector3(200, 30, 0),
      velocity: new THREE.Vector3(0, 0, 0),
      classification: "aircraft",
      observedAt: i,
      sourceMode: "surface-radar",
      quality: 0.8,
    });
    hiQ = fusionHi.ingest([m], i)[0].quality;
  }
  assert.ok(hiQ < 0.85, `High-quality CEC track saturated to ${hiQ}`);
}

// #143: SEAD preset A-6E must zero AGM-84A and mount AGM-45A + AGM-88A
{
  assert.ok(AIR_SCENARIO_PRESETS.sead, "SEAD preset missing");
  const seadSpawns = airScenarioSpawns("sead");
  assert.ok(seadSpawns.length >= 1, "SEAD spawns missing");
  for (const spawn of seadSpawns) {
    assert.equal(spawn.initialLoadout?.["AGM-84A"], 0, "SEAD preset must zero default AGM-84A");
    const def = spawn.definition;
    const configured = { ...def.loadout, ...spawn.initialLoadout };
    const remaining = new Map(Object.entries(configured));
    const mounted = [];
    for (const hp of def.hardpoints) {
      const w = hp.compatibleWeapons.find((c) => (remaining.get(c) ?? 0) > 0) ?? null;
      if (w) {
        remaining.set(w, (remaining.get(w) ?? 0) - 1);
        mounted.push(w);
      }
    }
    assert.deepEqual(mounted, ["AGM-45A", "AGM-88A"], `Expected both ARMs mounted, got ${JSON.stringify(mounted)}`);
  }
}

// #144: Strict numeric confirmed-launch contract for executeSurfaceStrike + accepted dedup/expiry
{
  const def = (id) => ({
    id, name: id, hullNumber: id, era: "test", role: "test",
    platform: { maxSpeedKnots: 30, cruiseSpeedKnots: 18, patrolSpeedKnots: 12, accelerationKnotsPerSecond: 1, decelerationKnotsPerSecond: 1, turnRateDeg: 2, decisionInterval: 1, standoffRange: 100, standoffTolerance: 10, significantHeightMeters: 20, radarRcs: 10 },
    launcher: { kind: "mk10", displayName: "Mk 10", compatibleWeapons: ["RIM-67"], azimuthRateDeg: 50, elevationRateDeg: 25, reloadSeconds: 1 },
    sensors: [], subsystemLabels: {}, subsystemPositions: {}, damageModel: { longitudinalLimit: 20, zones: [] },
    ammo: { rim67: 0, sm2mr: 0, sm2er: 0, ciws: 100, channels: 1, illuminators: 1 },
    surfaceStrike: { weapon: "RGM-84 Harpoon", displayName: "Harpoon", magazine: 8, minimumInterval: 1, minRange: 10, maxRange: 500, requiredTrackQuality: 0.6, maximumTrackAge: 4, minimumTrackAge: 1, fireControlDelay: 1, datalinkUpdateInterval: 1, datalinkLatency: 0.5, datalinkMinimumQuality: 0.2, routeLateralOffset: 1, routeJoinRange: 10, arrivalWindow: 1, maximumSpeedCompensation: 0.2, damage: 34, fuseDelay: 0.2, salvoSize: 4, minimumSalvoSize: 2, maximumWeaponsInFlight: 4, assessmentDelay: 2, expectedLeakProbability: 0.4, targetHullEstimate: 100 },
    build: () => new THREE.Group(),
  });
  const scenario = {
    id: "asuw-test", label: "asuw-test", side: "blue", doctrineId: "us-ntu-link11",
    datalinkEra: "ntu-baseline", formation: "screen",
    ships: [{ instanceId: "asuwc", definitionId: "test", position: [0, 0, 0], heading: 0, formationRole: "picket", commandRoles: ["otc", "asuwc"] }],
  };
  const makeTrack = () => ({
    targetId: "red-cruiser", position: new THREE.Vector3(120, 0, 0), velocity: new THREE.Vector3(),
    quality: 0.9, uncertainty: 10, classification: "ship", source: "local-radar", updatedAt: 1, weaponQuality: true,
  });

  // Coordinator suppresses accepted duplicates and expires them after ASSIGNMENT_LIFE
  const force = createNavalForceRuntime(scenario, new Map([["test", def("test")]]));
  const ship = force.ships.get("asuwc");
  ship.localTracks.set("red-cruiser", makeTrack());
  force.picture.set("red-cruiser", makeTrack());
  const coord = new FleetSurfaceWarfareCoordinator();
  coord.update(force, 2);
  const a1 = [...force.surfaceAssignments.values()][0];
  assert.ok(a1, "Expected initial ASUW assignment");
  a1.status = "accepted";
  coord.update(force, 3);
  assert.equal(force.surfaceAssignments.size, 1, "Accepted assignment must suppress duplicate assignment");
  coord.update(force, 25);
  assert.equal(force.surfaceAssignments.has(a1.id), false, "Accepted assignment must expire after ASSIGNMENT_LIFE");

  const makeIntegration = (executeSurfaceStrike, logs = []) => new FleetSceneIntegration({
    scene: new THREE.Scene(),
    scenario,
    definitions: new Map([["test", def("test")]]),
    flagshipModel: new THREE.Group(),
    flagshipSnapshot: () => ({
      position: new THREE.Vector3(), velocity: new THREE.Vector3(), heading: 0,
      speedKnots: 12, commandedSpeedKnots: 12, hullIntegrity: 100,
      subsystemHealth: new Map([["primaryRadar", 100], ["fireControl", 100]]),
      magazines: new Map(),
    }),
    applyFlagshipDamage: () => {},
    executeSurfaceStrike,
    log: (m) => logs.push(m),
  });

  // Case A: unwired callback -> 0 consumed, no strike log
  {
    const logs = [];
    const it = makeIntegration(undefined, logs);
    const s = it.force.ships.get("asuwc");
    s.localTracks.set("red-cruiser", makeTrack());
    it.force.picture.set("red-cruiser", makeTrack());
    it.update(2, 0.05);
    assert.equal(s.magazines.surfaceStrike, 8, "Unwired callback must not consume ammo");
    assert.equal(logs.filter((l) => l.includes("ASUW STRIKE")).length, 0);
  }
  // Case B: callback returning 0 or undefined -> 0 consumed, stays assigned, no strike log
  for (const ret of [0, undefined]) {
    const logs = [];
    const it = makeIntegration(() => ret, logs);
    const s = it.force.ships.get("asuwc");
    s.localTracks.set("red-cruiser", makeTrack());
    it.force.picture.set("red-cruiser", makeTrack());
    it.update(2, 0.05);
    assert.equal(s.magazines.surfaceStrike, 8, `Callback returning ${String(ret)} must not consume ammo`);
    assert.equal([...it.force.surfaceAssignments.values()][0].status, "assigned");
    assert.equal(logs.filter((l) => l.includes("ASUW STRIKE")).length, 0);
  }
  // Case C: callback confirms 2 of 3 launched -> deducts exactly 2, marks accepted, logs 2x
  {
    const logs = [];
    const it = makeIntegration(() => 2, logs);
    const s = it.force.ships.get("asuwc");
    s.localTracks.set("red-cruiser", makeTrack());
    it.force.picture.set("red-cruiser", makeTrack());
    it.update(2, 0.05);
    assert.equal(s.magazines.surfaceStrike, 6, "Must deduct only confirmed launched rounds (2 of 3)");
    assert.equal([...it.force.surfaceAssignments.values()][0].status, "accepted");
    assert.ok(logs.some((l) => l.includes("2x RGM-84")), "Strike log must report confirmed launched count");
  }
}

// #147: Behavioral end-to-end test: string localTrackId != numeric defense target ID
{
  const shipDef = (id, launcher) => ({
    id, name: id, hullNumber: id, era: "test", role: "test",
    platform: { maxSpeedKnots: 30, cruiseSpeedKnots: 18, patrolSpeedKnots: 10, accelerationKnotsPerSecond: 1, decelerationKnotsPerSecond: 1, turnRateDeg: 2, decisionInterval: 1, standoffRange: 1, standoffTolerance: 1, significantHeightMeters: 20, radarRcs: 10 },
    launcher: { kind: launcher, displayName: launcher, compatibleWeapons: launcher === "mk10" ? ["RIM-67"] : ["SM-2MR", "SM-2ER"], ...(launcher === "mk10" ? { azimuthRateDeg: 20, elevationRateDeg: 10, reloadSeconds: 8 } : { columns: 8, sequenceInterval: 0.5, exhaustClearance: 1, isolationStartsAt: 1, maximumIsolationFraction: 0.2, loadingPermutation: 1, gridSize: 8 }) },
    sensors: [], ammo: { rim67: 8, sm2mr: 12, sm2er: 8, ciws: 1000, channels: 3, illuminators: 2 },
    subsystemLabels: {}, subsystemPositions: {}, damageModel: { longitudinalLimit: 1, zones: [] },
    build: () => new THREE.Group(),
  });
  const force = createNavalForceRuntime(NAVAL_FORCE_SCENARIOS["blue-ntu-screen"], new Map([
    ["long-beach", shipDef("long-beach", "mk10")],
    ["ticonderoga", shipDef("ticonderoga", "mk41")],
  ]));
  const picket = force.ships.get("blue-cg-57");
  assert.ok(picket);
  const track = {
    targetId: "LOCAL-M1", position: new THREE.Vector3(-170, 12, -190), velocity: new THREE.Vector3(0, 0, 2.2),
    quality: 0.78, uncertainty: 260, classification: "missile", source: "local-radar", updatedAt: 2, weaponQuality: true,
  };
  picket.localTracks.set("LOCAL-M1", track);
  force.picture.set("FJ-THREAT", track);
  const aawc = new FleetAirDefenseCoordinator();
  aawc.update(force, 2);
  const assignment = [...force.assignments.values()][0];
  assert.equal(assignment.localTrackId, "LOCAL-M1");

  const exec = executeShipDefenseAssignment({
    force, ship: picket, now: 2,
    reserveLauncher: () => ({ accepted: true }),
    targetAvailable: () => true,
  }, assignment);
  assert.equal(exec.accepted, true);
  assert.equal(exec.orders.length, 2);
  assert.equal(picket.engagements.get("LOCAL-M1")?.pending, 2);

  // Route both interceptors through real launch metadata attachment + settlement helper
  const intUserData1 = {};
  const intUserData2 = {};
  attachInterceptorLaunchMetadata(intUserData1, { launchShipId: exec.orders[0].shooterId, launchLocalTrackId: exec.orders[0].localTrackId });
  attachInterceptorLaunchMetadata(intUserData2, { launchShipId: exec.orders[1].shooterId, launchLocalTrackId: exec.orders[1].localTrackId });

  // Throwing fallback proves resolveFallbackTargetId is NOT evaluated when launchLocalTrackId is present
  const s1 = settleInterceptorEngagement({
    userData: intUserData1,
    resolveOwner: (shipId) => force.ships.get(shipId),
    resolveFallbackTargetId: () => { throw new Error("Fallback target lookup must stay lazy when launchLocalTrackId exists"); },
    settleFlagship: () => undefined,
    result: "miss",
    time: 5,
  });
  assert.equal(s1?.pending, 1, "First settlement must decrement pending 2 -> 1 without touching target registry");

  // Re-settling interceptor 1 while interceptor 2 is still pending must be a no-op
  const s1Dup = settleInterceptorEngagement({
    userData: intUserData1,
    resolveOwner: (shipId) => force.ships.get(shipId),
    resolveFallbackTargetId: () => { throw new Error("Fallback must not run on duplicate settle"); },
    settleFlagship: () => undefined,
    result: "miss",
    time: 5.5,
  });
  assert.equal(s1Dup, undefined, "Duplicate settlement must return undefined");
  assert.equal(picket.engagements.get("LOCAL-M1")?.pending, 1, "Duplicate settlement must NOT decrement pending again");

  // Settling interceptor 2 decrements 1 -> 0
  const s2 = settleInterceptorEngagement({
    userData: intUserData2,
    resolveOwner: (shipId) => force.ships.get(shipId),
    resolveFallbackTargetId: () => { throw new Error("Fallback target lookup must stay lazy"); },
    settleFlagship: () => undefined,
    result: "hit",
    time: 6,
  });
  assert.equal(s2?.pending, 0, "Second settlement must decrement pending 1 -> 0");
  assert.equal(picket.engagements.has(3), false);

  // Fallback path (no launchLocalTrackId) evaluates resolveFallbackTargetId lazily and decrements "3"
  recordEngagement(picket.engagements, "3");
  const fallbackUserData = {};
  attachInterceptorLaunchMetadata(fallbackUserData, { launchShipId: picket.id });
  const sFallback = settleInterceptorEngagement({
    userData: fallbackUserData,
    resolveOwner: (shipId) => force.ships.get(shipId),
    resolveFallbackTargetId: () => 3,
    settleFlagship: () => undefined,
    result: "hit",
    time: 7,
  });
  assert.equal(sFallback?.pending, 0, "Fallback path must resolve numeric ID lazily as string key");
}

// #142 & #147: source-level invariant verifying production wiring in src/main.ts
{
  const mainSrc = readFileSync("src/main.ts", "utf8");
  assert.ok(!/log\(text\);\s*aarEvents\.push\(/.test(mainSrc), "Duplicate aarEvents.push after log(text) must be removed (#142)");
  assert.ok(!/SCENARIO OBJECTIVE \$\{transition\.state/.test(mainSrc), "Duplicate SCENARIO OBJECTIVE push must be removed (#142)");
  assert.ok(mainSrc.includes("attachInterceptorLaunchMetadata("), "launchInterceptor must attach launch metadata via helper (#147)");
  assert.ok(mainSrc.includes("settleInterceptorEngagement("), "settleEngagement must route through settleInterceptorEngagement (#147)");
}

console.log(JSON.stringify({ ok: true, issuesVerified: [142, 143, 144, 145, 146, 147] }));
