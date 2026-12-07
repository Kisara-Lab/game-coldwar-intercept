import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import * as THREE from "three";

import { instantiateEnemyPlatform, disposeEnemyPlatform, reservePlatformLaunches, updateEnemyPlatform } from "../src/platforms/runtime.ts";
import { MOSKVA } from "../src/platforms/models/moskva.ts";
import { THREAT_DEFINITIONS } from "../src/threats/catalog.ts";
import { validateScenarioDocument } from "../src/scenario-system/validator.ts";
import { ScenarioObjectiveRuntime } from "../src/scenario-system/objective-runtime.ts";
import { ScenarioGuidanceRuntime } from "../src/scenario-system/guidance-runtime.ts";
import { applySpatialWeather } from "../src/space-weather/spatial-effects.ts";
import { LostCommsRuntime } from "../src/lost-comms/runtime.ts";
import { WeatherFrontRuntime } from "../src/environment/weather-front-runtime.ts";

globalThis.window = { devicePixelRatio: 1 };

// 1. 2C-01 (#68): Rotating sensors scale by dt and pause at dt=0
{
  const platform = instantiateEnemyPlatform(MOSKVA, new THREE.Vector3(0, 0, 0), 0);
  const initialY = platform.slots.rotatingSensors.map((s) => s.rotation.y);
  updateEnemyPlatform(platform, 0, 0, new THREE.Vector3(1000, 0, 0), new THREE.Vector3(), 20, 100, true, false);
  platform.slots.rotatingSensors.forEach((s, i) => {
    assert.equal(s.rotation.y, initialY[i], "rotating sensors must not spin when dt=0");
  });
  updateEnemyPlatform(platform, 0.1, 0.01, new THREE.Vector3(1000, 0, 0), new THREE.Vector3(), 20, 100, true, false);
  const delta1 = platform.slots.rotatingSensors[0].rotation.y - initialY[0];
  updateEnemyPlatform(platform, 0.2, 0.02, new THREE.Vector3(1000, 0, 0), new THREE.Vector3(), 20, 100, true, false);
  const delta2 = platform.slots.rotatingSensors[0].rotation.y - (initialY[0] + delta1);
  assert(delta1 > 0, "rotating sensor should advance when dt > 0");
  assert(Math.abs(delta2 - 2 * delta1) < 1e-6, "rotating sensor delta must scale linearly with dt");
  disposeEnemyPlatform(platform);
}

// 2. 2C-02 (#69): Radar detectionProbability is 0 when EMCON silent, sensors disabled, destroyed, or out of range
{
  const platform = instantiateEnemyPlatform(MOSKVA, new THREE.Vector3(0, 0, 0), 0);
  platform.emconMode = "passive-only";
  for (const state of platform.sensorState.values()) state.quality = 0.5;
  for (let t = 0; t < 30; t += 0.5) {
    updateEnemyPlatform(platform, t, 0.5, new THREE.Vector3(200, 0, 0), new THREE.Vector3(), 20, 100, true, false);
    assert.notEqual(platform.targetTrack.source, "radar", "passive-only platform must never acquire radar track");
  }
  const anySnappedToZero = [...platform.sensorState.values()].some((s) => s.quality === 0);
  assert.equal(anySnappedToZero, false, "sensor quality should decay smoothly rather than snap to 0 via false detection");
  disposeEnemyPlatform(platform);
}

// 3. 2C-03 (#70): passiveSensors and legacy esmTrack do not oscillate
{
  const platform = instantiateEnemyPlatform(MOSKVA, new THREE.Vector3(0, 0, 0), 0);
  platform.emconMode = "passive-only";
  updateEnemyPlatform(platform, 0, 0.1, new THREE.Vector3(400, 0, 0), new THREE.Vector3(), 20, 100, true, true);
  assert.equal(platform.targetTrack.source, "esm");
  const initialQuality = platform.targetTrack.quality;
  const initialUncertainty = platform.targetTrack.uncertainty;
  // Advance to t=1.2s (> 1.1s legacy threshold, < 1.4s spectrum-esm updateInterval)
  updateEnemyPlatform(platform, 1.2, 0.1, new THREE.Vector3(400, 0, 0), new THREE.Vector3(), 20, 100, true, true);
  assert.equal(platform.targetTrack.lastUpdate, 0, "passiveSensors track must not be overwritten by legacy esmTrack at t=1.2s");
  assert(Math.abs(platform.targetTrack.quality - initialQuality) < 1e-9, "passiveSensors track quality must remain stable instead of oscillating");
  assert(platform.targetTrack.uncertainty < initialUncertainty + 1, "passiveSensors uncertainty must not jump to legacy >=70 floor");
  disposeEnemyPlatform(platform);
}

// 4. 2C-04 (#71): disposeEnemyPlatform disposes Line/Points and clears passiveTracks/nextPassiveScan/userData
{
  const platform = instantiateEnemyPlatform(MOSKVA, new THREE.Vector3(0, 0, 0), 0);
  let lineDisposed = false;
  let pointsDisposed = false;
  const line = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial());
  const origLineDispose = line.geometry.dispose.bind(line.geometry);
  line.geometry.dispose = () => { lineDisposed = true; origLineDispose(); };
  const pts = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial());
  const origPtsDispose = pts.geometry.dispose.bind(pts.geometry);
  pts.geometry.dispose = () => { pointsDisposed = true; origPtsDispose(); };
  platform.model.add(line, pts);
  platform.passiveTracks.set("t1", {
    targetId: "t1", position: new THREE.Vector3(), velocity: new THREE.Vector3(),
    quality: 0.5, uncertainty: 10, lastUpdate: 0, bearingRad: 0, estimatedRange: 100, source: "esm",
  });
  platform.model.userData.pointDefenseMountReady = new Map([["m1", 1]]);
  platform.model.userData.pointDefenseMountHistory = ["m1"];
  disposeEnemyPlatform(platform);
  assert.equal(lineDisposed, true, "disposeEnemyPlatform must dispose Line geometry");
  assert.equal(pointsDisposed, true, "disposeEnemyPlatform must dispose Points geometry");
  assert.equal(platform.passiveTracks.size, 0, "passiveTracks must be cleared");
  assert.equal(platform.nextPassiveScan.size, 0, "nextPassiveScan must be cleared");
  assert.equal(platform.model.userData.platformSlots, undefined, "userData.platformSlots must be cleared");
  assert.equal(platform.model.userData.pointDefenseMountReady, undefined, "userData.pointDefenseMountReady must be cleared");
}

// 5. 2C-05 (#72): reservePlatformLaunches checks platform.destroyed
{
  const platform = instantiateEnemyPlatform(MOSKVA, new THREE.Vector3(0, 0, 0), 0);
  platform.destroyed = true;
  const threatId = MOSKVA.weaponSlots[0].compatibleThreats[0];
  const reservations = reservePlatformLaunches(platform, threatId, 2, 0, 1);
  assert.deepEqual(reservations, [], "destroyed platform must not reserve launches");
  disposeEnemyPlatform(platform);
}

// 6. 2C-06 (#73): P-15, P-500, P-700 wings use DoubleSide
{
  for (const id of ["P-15 Termit", "P-500", "P-700"]) {
    const def = THREAT_DEFINITIONS.find((d) => d.id === id);
    assert(def, `missing ${id}`);
    const model = def.createModel();
    const shapeMeshes = [];
    model.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry?.type === "ShapeGeometry") {
        shapeMeshes.push(obj);
      }
    });
    assert(shapeMeshes.length >= 2, `${id} should have ShapeGeometry wings`);
    for (const mesh of shapeMeshes) {
      // Dorsal fin on P-500/P-700 is also ShapeGeometry; wings specifically must be DoubleSide
      if (Math.abs(mesh.rotation.x - Math.PI / 2) < 1e-4) {
        assert.equal(mesh.material.side, THREE.DoubleSide, `${id} wing must use THREE.DoubleSide`);
      }
    }
  }
}

// 7. 3A-05 (#133): validator checks OTC/commandRoles, sourceFormationId, cue.trigger, zone.kind, sourcePlatformId ship
{
  const base = JSON.parse(await readFile(new URL("../src/scenarios/full-spectrum-blackout/scenario.json", import.meta.url), "utf8"));
  assert.equal(validateScenarioDocument(base).valid, true);

  // Missing OTC
  const noOtc = structuredClone(base);
  noOtc.forces.forEach((f) => { if (f.kind === "ship" && f.side === "blue") f.commandRoles = f.commandRoles.filter((r) => r !== "otc"); });
  assert.equal(validateScenarioDocument(noOtc).valid, false, "missing otc must fail validation");

  // Duplicate commandRole
  const dupRole = structuredClone(base);
  dupRole.forces.filter((f) => f.kind === "ship" && f.side === "blue")[1].commandRoles.push("otc");
  assert.equal(validateScenarioDocument(dupRole).valid, false, "duplicate commandRole must fail validation");

  // Bad commandMessages.sourceFormationId
  const badCmd = structuredClone(base);
  badCmd.commandMessages = [{ id: "m1", senderId: "blue-cgn-9", recipientIds: ["blue-f14-cap"], createdAt: 0, deliverAt: 1, expiresAt: 10, payloadType: "track-report", sourceFormationId: "nonexistent", action: "reintercept" }];
  assert.equal(validateScenarioDocument(badCmd).valid, false, "unknown sourceFormationId must fail validation");

  // Bad cue.trigger payloads
  const badTrigger = structuredClone(base);
  badTrigger.guidance.cues[0].trigger = { type: "network-state", side: "magenta", state: "bogus" };
  assert.equal(validateScenarioDocument(badTrigger).valid, false, "invalid network-state trigger must fail validation");

  const badTrackTrigger = structuredClone(base);
  badTrackTrigger.guidance.cues[0].trigger = { type: "confirmed-track", side: "blue", classification: "submarine" };
  assert.equal(validateScenarioDocument(badTrackTrigger).valid, false, "invalid confirmed-track trigger must fail validation");

  // Wrong zone.kind on launchZoneId
  const badZoneKind = structuredClone(base);
  badZoneKind.forces.find((f) => f.launchZoneId).launchZoneId = "arctic-weather-front";
  assert.equal(validateScenarioDocument(badZoneKind).valid, false, "weather-front as launchZoneId must fail validation");

  // Non-ship sourcePlatformId on surface-platform threatWave
  const badWave = structuredClone(base);
  badWave.threatWaves = [{ id: "w1", threatId: "P-500", side: "red", source: "surface-platform", sourcePlatformId: "blue-f14-cap", count: 1, firstLaunchAt: 0, intervalSeconds: 1, origin: [0, 0, 0], altitude: 1, spread: 0 }];
  assert.equal(validateScenarioDocument(badWave).valid, false, "air formation as surface-platform sourcePlatformId must fail validation");
}

// 8. 3A-06 (#134): intercept launchCount uses forbiddenLaunches with requiredWeaponIds, never own-side launches
{
  const runtime = new ScenarioObjectiveRuntime([
    { id: "intercept-no-weapon-filter", side: "blue", title: "Intercept", description: "", kind: "intercept", targetIds: ["raid"], criteria: { forbiddenLaunchByFormationIds: ["raid"] } },
  ]);
  for (let i = 0; i < 6; i++) {
    runtime.recordLaunch({ time: 10 + i, side: "blue", platformId: "blue-cg-57", formationId: "blue-screen", weaponId: "SM-2MR" });
  }
  const res = runtime.evaluate({ time: 100, phase: "quiet", ended: true, entityAlive: () => true });
  assert.equal(res[0].assessment, "complete-success", "Blue defensive launches must not count as Red forbidden launches");
  assert.equal(res[0].score, 100);
}

// 9. 3A-07 (#135): Guidance cue expiresAfter starts when promoted to current, not when enqueued
{
  const runtime = new ScenarioGuidanceRuntime({
    briefing: { strategicBackground: [], blueMission: [], intelligenceEstimate: [], features: [], controls: [] },
    cues: [
      { id: "c1", level: "full", trigger: { type: "time", at: 10 }, title: "C1", message: "1", category: "mission", expiresAfter: 5, once: true },
      { id: "c2", level: "full", trigger: { type: "time", at: 10 }, title: "C2", message: "2", category: "mission", expiresAfter: 5, once: true },
    ],
  }, "full");
  runtime.update(10);
  assert.equal(runtime.snapshot().activeCue?.cue.id, "c1");
  assert.equal(runtime.snapshot().pending[0]?.cue.id, "c2");
  runtime.update(15);
  assert.equal(runtime.snapshot().activeCue?.cue.id, "c2", "c2 must not silently expire while waiting in queue");
  assert.equal(runtime.snapshot().activeCue?.activatedAt, 15);
  assert.equal(runtime.snapshot().activeCue?.expiresAt, 20);
  runtime.update(20);
  assert.equal(runtime.snapshot().activeCue, undefined, "c2 expires after 5s of actual display");
}

// 10. 3A-08 (#136): applySpatialWeather excludes comms-window from activeZoneIds when window closed
{
  const closedSnapshot = {
    presetId: "TOTAL_BAND_DENIAL", phase: "total-blackout", time: 400, intensity: 1,
    hfAvailability: 0, vhfUhfReliability: 0, satelliteReliability: 0, gnssQuality: 0,
    radarNoise: 0.9, ionosphericScintillation: 0.9, magneticDisturbance: 0.9,
    communicationWindowOpen: false, communicationWindowStrength: 0, nextTransitionAt: 720,
  };
  const zones = [
    { id: "mag", kind: "magnetic-disturbance", center: [0, 0, 0], radius: 500 },
    { id: "win", kind: "comms-window", center: [0, 0, 0], radius: 500 },
  ];
  const res = applySpatialWeather(closedSnapshot, [[0, 0, 0]], zones);
  assert.deepEqual(res.activeZoneIds, ["mag"], "closed comms-window must not appear in activeZoneIds");
}

// 11. 3A-09 (#137): LostCommsRuntime.register clears belowSince and validates doctrineId
{
  const runtime = new LostCommsRuntime();
  assert.throws(() => runtime.register("p1", "nonexistent-doctrine", 0), /Unknown lost-comms doctrine/);
  runtime.register("p1", "us-ntu-picket", 0);
  runtime.update("p1", { time: 1, linkQuality: 0.1 }); // sets belowSince = 1
  runtime.register("p1", "us-ntu-picket", 6); // re-register must clear belowSince
  const transition = runtime.update("p1", { time: 7, linkQuality: 0.1 });
  assert.equal(transition, null, "stale belowSince must not cause premature entered transition");
}

// 12. 3A-10 (#138): WeatherFrontRuntime.effectAt calls snapshotsAt(time) once per query
{
  const zones = [
    { id: "f1", kind: "weather-front", center: [0, 20, 0], radius: 200, weather: { intensity: 0.8, visibilityKm: 5, radarAttenuation: 0.5, measurementNoise: 0.5, turbulence: 0.3, cloudBase: 5, cloudTop: 40 } },
    { id: "f2", kind: "weather-front", center: [50, 20, 0], radius: 200, weather: { intensity: 0.6, visibilityKm: 8, radarAttenuation: 0.3, measurementNoise: 0.3, turbulence: 0.2, cloudBase: 5, cloudTop: 40 } },
  ];
  const runtime = new WeatherFrontRuntime(zones, 42);
  let snapshotCalls = 0;
  const origSnapshotsAt = runtime.snapshotsAt.bind(runtime);
  runtime.snapshotsAt = (time) => {
    snapshotCalls++;
    return origSnapshotsAt(time);
  };
  const effect = runtime.effectAt(new THREE.Vector3(25, 20, 0), 10);
  assert.equal(snapshotCalls, 1, "effectAt must call snapshotsAt(time) only once regardless of front count");
  assert.deepEqual(effect.zoneIds, ["f1", "f2"]);
}

console.log("All 12 M4 fix verifications passed!");
