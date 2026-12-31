import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { extractAarBdaEntries } from "../dist-test-issues/ui/aar-ui.js";
import { CecFusionRuntime } from "../dist-test-issues/cec/fusion-runtime.js";
import { createCecMeasurement } from "../dist-test-issues/cec/measurement-runtime.js";
import { airScenarioSpawns, AIR_SCENARIO_PRESETS } from "../dist-test-issues/air-scenarios-bundle.mjs";
import { createNavalForceRuntime } from "../dist-test-issues/fleet/force-runtime.js";
import { FleetSurfaceWarfareCoordinator } from "../dist-test-issues/fleet/surface-warfare-coordinator.js";
import { FleetSceneIntegration } from "../dist-test-issues/fleet/scene-integration.js";

// #146: IMPACT must precede MISS and "MISSILE" must not trigger MISS
const bda = extractAarBdaEntries([
  { time: 10, category: "damage", text: "AIR-LAUNCHED MISSILE IMPACT / 34% DAMAGE / PRIMARY / HULL 66%" },
  { time: 12, category: "fire", text: "POINT DEFENSE / HARPOON MISS / SHOT 1" },
]);
assert.equal(bda.length, 2, "Expected 2 BDA entries");
assert.equal(bda[0].outcome, "DAMAGE", "Air-launched missile impact must classify as DAMAGE");
assert.equal(bda[1].outcome, "MISS", "Actual missile miss must classify as MISS");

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
    const tracks = fusion.ingest([m], i);
    lastQ = tracks[0].quality;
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

// #144: FleetSurfaceWarfareCoordinator suppresses & expires accepted assignments; FleetSceneIntegration skips unwired executor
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
  const force = createNavalForceRuntime(scenario, new Map([["test", def("test")]]));
  const ship = force.ships.get("asuwc");
  ship.localTracks.set("red-cruiser", {
    targetId: "red-cruiser", position: new THREE.Vector3(120, 0, 0), velocity: new THREE.Vector3(),
    quality: 0.86, uncertainty: 10, classification: "ship", source: "local-radar", updatedAt: 1, weaponQuality: true,
  });
  force.picture.set("red-cruiser", ship.localTracks.get("red-cruiser"));
  const coord = new FleetSurfaceWarfareCoordinator();
  coord.update(force, 2);
  const a1 = [...force.surfaceAssignments.values()][0];
  assert.ok(a1, "Expected initial ASUW assignment");
  a1.status = "accepted";
  coord.update(force, 3);
  assert.equal(force.surfaceAssignments.size, 1, "Accepted assignment must suppress duplicate assignment");
  coord.update(force, 25);
  assert.equal(force.surfaceAssignments.has(a1.id), false, "Accepted assignment must expire after ASSIGNMENT_LIFE");

  // FleetSceneIntegration without executeSurfaceStrike must not deduct ammo or mark accepted
  const integration = new FleetSceneIntegration({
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
  });
  const intShip = integration.force.ships.get("asuwc");
  const track = {
    targetId: "red-cruiser", position: new THREE.Vector3(120, 0, 0), velocity: new THREE.Vector3(),
    quality: 0.9, uncertainty: 10, classification: "ship", source: "local-radar", updatedAt: 1, weaponQuality: true,
  };
  intShip.localTracks.set("red-cruiser", track);
  integration.force.picture.set("red-cruiser", track);
  integration.update(2, 0.05);
  assert.equal(intShip.magazines.surfaceStrike, 8, "Unwired executeSurfaceStrike must not consume Harpoon ammo");
}

// #142 & #147: source-level invariants in src/main.ts
{
  const mainSrc = readFileSync("src/main.ts", "utf8");
  assert.ok(!/log\(text\);\s*aarEvents\.push\(/.test(mainSrc), "Duplicate aarEvents.push after log(text) must be removed (#142)");
  assert.ok(!/SCENARIO OBJECTIVE \$\{transition\.state/.test(mainSrc), "Duplicate SCENARIO OBJECTIVE push must be removed (#142)");
  assert.ok(mainSrc.includes("g.userData.launchLocalTrackId = launchLocalTrackId ?? launchTrack?.targetId;"), "Interceptor must persist launchLocalTrackId (#147)");
  assert.ok(mainSrc.includes("resolveEngagement(owner.engagements, ownerKey, result, elapsed)"), "settleEngagement must resolve owner.engagements by ownerKey (#147)");
}

console.log(JSON.stringify({ ok: true, issuesVerified: [142, 143, 144, 145, 146, 147] }));
