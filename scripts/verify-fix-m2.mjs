import assert from "node:assert/strict";
import * as THREE from "three";
import { updateAntiShipGuidance } from "../dist-test/anti-ship-guidance.js";
import { CombatPicture } from "../dist-test/sim.js";
import { observePassive, fusePassiveTracks } from "../dist-test/sensors/passive-runtime.js";
import { ShipSensorRuntime } from "../dist-test/ships/sensor-runtime.js";
import { createShipCombatant } from "../dist-test/ships/ship-runtime.js";
import { CecNetworkRuntime } from "../dist-test/cec/network-runtime.js";
import { CecFusionRuntime } from "../dist-test/cec/fusion-runtime.js";
import { createCecMeasurement } from "../dist-test/cec/measurement-runtime.js";
import { assignCecShooters } from "../dist-test/cec/engagement-support.js";
import { Link11Network } from "../dist-test/datalink/link11-network.js";
import { ShipDamageControlRuntime } from "../dist-test/ships/damage-control-runtime.js";
import { ShipElectronicWarfareRuntime } from "../dist-test/ships/electronic-warfare-runtime.js";
import { FleetElectronicWarfareVisuals } from "../dist-test/fleet/electronic-warfare-visuals.js";
import { updateForceEngagements } from "../dist-test/fleet/engagement-runtime.js";
import { fleetVisualCommands } from "../dist-test/fleet/visuals.js";
import { build as esbuild } from "esbuild";

// 1B-03: anti-ship-guidance terminal latching & zero-vector guard
{
  const config = {
    boostSeconds: 1,
    terminalRange: 50,
    seekerRange: 50,
    seekerFovDeg: 50,
    boostAltitude: 4.5,
    cruiseAltitude: 0.9,
    terminalAltitude: 0.12,
    boostSpeed: 5,
    cruiseSpeed: 6,
    terminalSpeed: 6.4,
    midcourseTurnRateDeg: 12,
    terminalTurnRateDeg: 32,
  };
  const state = { age: 2, phase: "midcourse", seekerAcquired: false };
  const pos = new THREE.Vector3(0, 0.12, 0);
  const vel = new THREE.Vector3(0, 0, -6);
  const cmd = new THREE.Vector3(0, 0, -20);
  const tgt = new THREE.Vector3(0, 0, -20);
  updateAntiShipGuidance({
    state,
    config,
    position: pos,
    velocity: vel,
    commandPoint: cmd,
    commandVelocity: new THREE.Vector3(),
    targetPosition: tgt,
    targetVelocity: new THREE.Vector3(),
    dt: 0.1,
  });
  assert.equal(state.phase, "terminal");
  // Move commandPoint outside terminalRange; phase must stay terminal
  cmd.set(0, 0, -200);
  updateAntiShipGuidance({
    state,
    config,
    position: pos,
    velocity: vel,
    commandPoint: cmd,
    commandVelocity: new THREE.Vector3(),
    targetPosition: tgt,
    targetVelocity: new THREE.Vector3(),
    dt: 0.1,
  });
  assert.equal(state.phase, "terminal", "1B-03: terminal phase must latch");

  // Collocated aimPoint at desiredAltitude must not zero out direction
  const zeroOut = updateAntiShipGuidance({
    state: { age: 2, phase: "terminal", seekerAcquired: false },
    config,
    position: new THREE.Vector3(10, 0.12, 10),
    velocity: new THREE.Vector3(0, 0, -6),
    commandPoint: new THREE.Vector3(10, 0.12, 10),
    commandVelocity: new THREE.Vector3(),
    targetPosition: new THREE.Vector3(10, 0.12, 10),
    targetVelocity: new THREE.Vector3(),
    dt: 1.0,
  });
  assert.ok(zeroOut.direction.lengthSq() > 0.9, "1B-03: direction must remain unit length on collocated aim");
}

// 1B-04: CombatPicture rangeFactor=0 collocated NaN guard & lastTrackForSource pruning
{
  const pic = new CombatPicture();
  pic.update(
    1,
    0.1,
    [{ id: "t1", position: new THREE.Vector3(0, 0, 0), velocity: new THREE.Vector3(), altitude: 0, rcs: 10, domain: "air" }],
    1,
    new THREE.Vector3(0, 0, 0),
    {},
    { rangeFactor: 0, probabilityFactor: 1, measurementNoiseFactor: 1 },
  );
  assert.equal(pic.tracks.size, 0, "1B-04: rangeFactor=0 must not produce NaN tracks");

  // Acquire a track, then let it expire past 160s and verify no NaN and clean expiry
  pic.update(
    2,
    0.1,
    [{ id: "t2", position: new THREE.Vector3(10, 10, 0), velocity: new THREE.Vector3(), altitude: 1000, rcs: 10, domain: "air" }],
    1,
    new THREE.Vector3(0, 0, 0),
    {},
    { rangeFactor: 1, probabilityFactor: 1, measurementNoiseFactor: 1 },
  );
  pic.update(200, 198, [], 1, new THREE.Vector3(0, 0, 0));
  assert.equal(pic.tracks.size, 0, "1B-04: expired tracks must be deleted");
}

// 1B-05: observePassive horizontal projection & fusePassiveTracks quality/emitterType
{
  const observer = { id: "s1", side: "blue", kind: "ship", position: new THREE.Vector3(0, 0, 0), velocity: new THREE.Vector3(), radarCrossSection: 100, infraredSignature: 1, alive: true };
  const target = { id: "a1", side: "red", kind: "aircraft", position: new THREE.Vector3(0, 60, -80), velocity: new THREE.Vector3(), radarCrossSection: 10, infraredSignature: 2, alive: true };
  const irst = { id: "irst", kind: "irst", range: 500, fieldOfViewDeg: 360, updateInterval: 1, bearingPrecisionDeg: 0, rangeEstimateError: 0, minimumSignal: 0.01, detects: ["aircraft"] };
  const esm = { id: "esm", kind: "esm", range: 500, fieldOfViewDeg: 360, updateInterval: 1, bearingPrecisionDeg: 0, rangeEstimateError: 0, minimumSignal: 0.01, detects: ["aircraft"] };
  const ir = observePassive({ sensor: irst, observer, target, time: 0, noise: [0.5, 0.5, 0.5] });
  assert.ok(ir);
  assert.ok(Math.abs(ir.position.z - (-80)) < 1e-4, "1B-05: horizontal range must be projected onto XZ plane");
  assert.ok(Math.abs(ir.position.y - 60) < 1e-4);

  const es = observePassive({
    sensor: esm,
    observer,
    target,
    time: 0,
    noise: [0.5, 0.5, 0.5],
    emission: { radarEmitting: false, communicationEmitting: false, jammerEmitting: true, emissionStrength: 1 },
  });
  assert.ok(es);
  assert.equal(es.emitterType, "jammer");
  const singleFused = fusePassiveTracks(undefined, es);
  assert.equal(singleFused.quality, es.quality, "1B-05: single-sensor fusion must not penalize quality");
  const bothFused = fusePassiveTracks(ir, es);
  assert.equal(bothFused.emitterType, "jammer", "1B-05: fused track must preserve esm.emitterType");
}

// 1B-06: createShipCombatant defaultEmconMode & ShipSensorRuntime EMCON aging
{
  const def = {
    id: "ddg", name: "DDG", hullNumber: "DDG-1", era: "1980s", role: "escort",
    defaultEmconMode: "emcon",
    platform: { maxSpeedKnots: 30, cruiseSpeedKnots: 18, patrolSpeedKnots: 12, accelerationKnotsPerSecond: 1, decelerationKnotsPerSecond: 1, turnRateDeg: 2, decisionInterval: 1, standoffRange: 100, standoffTolerance: 10, significantHeightMeters: 20, radarRcs: 100 },
    launcher: { kind: "mk41", displayName: "Mk 41", compatibleWeapons: ["SM-2MR"], columns: 2, sequenceInterval: 0.2, exhaustClearance: 2, isolationStartsAt: 0.5, maximumIsolationFraction: 0.5, loadingPermutation: 1, gridSize: 2 },
    sensors: [{ name: "SPY-1", maxRange: 300, baseInterval: 1, precision: 0.9, radarHeight: 20, threeDimensional: true, scanMode: "phased-array" }],
    subsystemLabels: {}, subsystemPositions: {},
    damageModel: { longitudinalLimit: 20, zones: [] },
    ammo: { rim67: 0, sm2mr: 8, sm2er: 0, ciws: 1000, channels: 2, illuminators: 2 },
    build: () => new THREE.Group(),
  };
  const ship = createShipCombatant({ id: "ship-emcon", forceId: "f1", side: "blue", definition: def, position: new THREE.Vector3(), heading: 0 });
  assert.equal(ship.emconMode, "emcon");
  assert.equal(ship.emissionState.radarEmitting, false, "1B-06: emcon ship must not emit radar at spawn");

  const sensorRuntime = new ShipSensorRuntime();
  const target = { id: "red-1", side: "red", kind: "aircraft", position: new THREE.Vector3(50, 20, 0), velocity: new THREE.Vector3(), radarCrossSection: 20, infraredSignature: 1, alive: true };
  ship.emconMode = "active";
  sensorRuntime.update(ship, 0, 0.1, [{ entity: target, altitudeMeters: 5000 }]);
  assert.ok(ship.localTracks.has("red-1"), "active ship must detect target");
  ship.emconMode = "emcon";
  sensorRuntime.update(ship, 200, 200, [{ entity: target, altitudeMeters: 5000 }]);
  assert.equal(ship.localTracks.size, 0);
  ship.emconMode = "active";
  // With empty observations on return to active, expired pre-EMCON track must NOT resurface
  sensorRuntime.update(ship, 201, 1, []);
  assert.equal(ship.localTracks.has("red-1"), false, "1B-06: pre-EMCON tracks must age out during EMCON");
}

// 1B-07: CecNetworkRuntime >3 participants & alive checks
{
  const net = new CecNetworkRuntime({ enabled: true, reliability: 1 }, 1);
  for (const id of ["s1", "s2", "s3", "s4"]) {
    assert.equal(net.register({ id, side: "blue", position: new THREE.Vector3(), cecCapable: true, alive: true, receiveEnabled: true, transmitEnabled: true, timeSyncQuality: 1 }), true);
  }
  assert.equal(net.roster.length, 4, "1B-07: default maxParticipants must allow >= 4 blue units");
  const deadSender = net.roster.find((p) => p.id === "s4");
  deadSender.alive = false;
  const m = createCecMeasurement({ sourcePlatformId: "s4", sourceSensorId: "r", targetId: "t", position: new THREE.Vector3(10, 10, 0), velocity: new THREE.Vector3(), classification: "missile", observedAt: 1, sourceMode: "ship-radar" });
  assert.equal(net.enqueue("s4", m, 1), 0, "1B-07: dead sender must not enqueue");
}

// 1B-08 & 3A-01: CecFusionRuntime cross-tick fusion, expiry deletion, and classification
{
  const fusion = new CecFusionRuntime({ maxAge: 10 });
  const m1 = createCecMeasurement({ sourcePlatformId: "s1", sourceSensorId: "r", targetId: "asm-1", position: new THREE.Vector3(100, 1, 0), velocity: new THREE.Vector3(-5, 0, 0), classification: "missile", observedAt: 1, sourceMode: "ship-radar", quality: 0.8 });
  const m2 = createCecMeasurement({ sourcePlatformId: "s2", sourceSensorId: "r", targetId: "asm-1", position: new THREE.Vector3(105, 1, 0), velocity: new THREE.Vector3(-5, 0, 0), classification: "aircraft", observedAt: 2, sourceMode: "airborne-radar", quality: 0.85 });
  fusion.ingest([m1], 1);
  const fused = fusion.ingest([m2], 2);
  assert.equal(fused.length, 1);
  assert.deepEqual(fused[0].contributors.sort(), ["s1", "s2"], "1B-08: cross-tick measurements must fuse");
  assert.equal(fused[0].classification, "missile", "3A-01: missile classification must be preserved");
  fusion.tick(15);
  assert.equal(fusion.tracks.size, 0, "1B-08: expired tracks must be deleted in tick()");
}

// 1B-09: assignCecShooters checks now & localFireControlConfirmed
{
  const track = {
    id: "CEC-t1", targetId: "t1", contributors: ["s1"], position: new THREE.Vector3(50, 5, 0),
    velocity: new THREE.Vector3(), altitude: 5, covariance: { positionVariance: 10, velocityVariance: 2 },
    quality: 0.9, lastMeasurementAt: 1, fusionAge: 0, engagementQuality: "weapon",
    weaponSupport: { allowed: true, supportingPlatforms: ["s1"], requiredLocalChecks: [] },
  };
  const unconfirmed = { id: "s1", side: "blue", position: new THREE.Vector3(), alive: true, fireControlChannels: 1, availableInterceptors: 2, localFireControlConfirmed: false };
  const confirmed = { ...unconfirmed, id: "s2", localFireControlConfirmed: true };
  assert.equal(assignCecShooters([track], [unconfirmed], 2).length, 0, "1B-09: unconfirmed shooter must be excluded");
  assert.equal(assignCecShooters([track], [confirmed], 30).length, 0, "1B-09: stale track must be excluded");
  assert.equal(assignCecShooters([track], [confirmed], 5).length, 1);
}

// 1B-10: Link11Network rollCall excludes non-transmitting/damaged nodes and logs deliveryDelay
{
  const net = new Link11Network();
  net.upsertParticipant({ id: "ncs", side: "blue", position: new THREE.Vector3(), alive: true, terminalHealth: 1, timeSyncQuality: 1, transmitEnabled: true, receiveEnabled: true, netControlCapable: true });
  net.upsertParticipant({ id: "rx-only", side: "blue", position: new THREE.Vector3(100, 0, 0), alive: true, terminalHealth: 1, timeSyncQuality: 1, transmitEnabled: false, receiveEnabled: true, netControlCapable: false });
  net.setPropagationSnapshot({
    presetId: "EXTREME_SPACE_WEATHER",
    phase: "degrading",
    time: 0,
    intensity: 0.7,
    hfAvailability: 0.65,
    vhfUhfReliability: 0.7,
    satelliteReliability: 0.5,
    gnssQuality: 0.7,
    radarNoise: 0.4,
    ionosphericScintillation: 0.6,
    magneticDisturbance: 0.5,
    communicationWindowOpen: false,
    communicationWindowStrength: 0,
    nextTransitionAt: null,
  });
  net.publishTrack("ncs", { trackId: "T-1", originSensorId: "s", observationId: "o1", relayChain: [], observedAt: 0, position: new THREE.Vector3(200, 10, 0), velocity: new THREE.Vector3(), classification: "aircraft", quality: 0.8, uncertainty: 10, priority: "routine" }, 0);
  net.update(0);
  assert.equal(net.diagnostics().cycleSeconds, 2, "1B-10: rx-only node must not consume a 2s poll slot");
  const txActivity = net.recentActivities(1).find((a) => a.kind === "transmit" && a.recipientId === "rx-only");
  assert.ok(txActivity && txActivity.delay > 1.1, "1B-10: activity delay must reflect propagation delay");
}

// 1B-11: damageControl downward crossing & EW decoy pruning
{
  const dc = new ShipDamageControlRuntime();
  const def = {
    id: "t", name: "t", hullNumber: "t", era: "t", role: "t",
    platform: { maxSpeedKnots: 30, cruiseSpeedKnots: 18, patrolSpeedKnots: 12, accelerationKnotsPerSecond: 1, decelerationKnotsPerSecond: 1, turnRateDeg: 2, decisionInterval: 1, standoffRange: 100, standoffTolerance: 10, significantHeightMeters: 20, radarRcs: 100 },
    launcher: { kind: "mk41", displayName: "Mk 41", compatibleWeapons: ["SM-2MR"], columns: 2, sequenceInterval: 0.2, exhaustClearance: 2, isolationStartsAt: 0.5, maximumIsolationFraction: 0.5, loadingPermutation: 1, gridSize: 2 },
    sensors: [], subsystemLabels: {}, subsystemPositions: {}, damageModel: { longitudinalLimit: 20, zones: [] },
    ammo: { rim67: 0, sm2mr: 8, sm2er: 0, ciws: 1000, channels: 2, illuminators: 2 },
    electronicWarfare: { ecmStrength: 0.5, burnThroughRange: 50, decoyRounds: 2, decoyCooldownSeconds: 1, decoyDeployRange: 100, decoyRcs: 8, decoyLifeSeconds: 2 },
    build: () => new THREE.Group(),
  };
  const ship = createShipCombatant({ id: "s", forceId: "f", side: "blue", definition: def, position: new THREE.Vector3(), heading: 0 });
  ship.damageControl.fireIntensity = 20.1;
  dc.update(ship, 1, 1);
  assert.equal(dc.diagnostics().filter((e) => e.kind === "fire").length, 0, "1B-11: extinguishing below 20 must not emit fire event");

  const ew = new ShipElectronicWarfareRuntime();
  ew.deploy(ship, new THREE.Vector3(20, 0, 0), 0);
  assert.equal(ship.electronicWarfare.decoys.length, 1);
  ew.update(ship, 3);
  assert.equal(ship.electronicWarfare.decoys.length, 0, "1B-11: expired decoys must be pruned");
}

// 3A-03 & 3A-04: FleetElectronicWarfareVisuals disposal & fleetVisualCommands filtering
{
  const scene = new THREE.Scene();
  const visuals = new FleetElectronicWarfareVisuals(scene);
  const decoy = { id: "d1", sourceShipId: "s1", position: new THREE.Vector3(), velocity: new THREE.Vector3(), age: 0, lifeSeconds: 5, radarCrossSection: 8, alive: true };
  visuals.update([decoy]);
  assert.equal(scene.children.length, 1);
  decoy.alive = false;
  visuals.update([]);
  assert.equal(scene.children.length, 0, "3A-03: dead decoys must be removed from scene");

  const commands = fleetVisualCommands({
    members: [
      { id: "otc", x: 0, y: 0, z: 0, commandRoles: ["otc"], formationRole: "command", stationError: 0 },
      { id: "p1", x: 10, y: 0, z: 0, commandRoles: [], formationRole: "picket", stationError: 0 },
    ],
    tracks: [{ id: "T1", x: 50, y: 0, z: 0 }],
    assignments: [
      { shooterId: "p1", targetId: "T1", status: "expired", weaponsAway: 0 },
      { shooterId: "p1", targetId: "T1", status: "rejected", weaponsAway: 0 },
    ],
  });
  assert.equal(commands.filter((c) => c.kind === "task-line").length, 0, "3A-04: expired/rejected assignments must not render task lines");
}

// M2-2: CecFusionRuntime extrapolates moving existing track before gating
{
  const fusion = new CecFusionRuntime({ gateDistance: 180, maxAge: 10 });
  const m0 = createCecMeasurement({
    sourcePlatformId: "s1",
    sourceSensorId: "r",
    targetId: "fast-asm",
    position: new THREE.Vector3(0, 20, -1000),
    velocity: new THREE.Vector3(0, 0, -200),
    classification: "missile",
    observedAt: 0,
    sourceMode: "ship-radar",
    quality: 0.9,
  });
  const m2 = createCecMeasurement({
    sourcePlatformId: "s2",
    sourceSensorId: "r",
    targetId: "fast-asm",
    position: new THREE.Vector3(0, 20, -1400),
    velocity: new THREE.Vector3(0, 0, -200),
    classification: "missile",
    observedAt: 2,
    sourceMode: "airborne-radar",
    quality: 0.9,
  });
  // Make measurements deterministic without noise
  m0.position.set(0, 20, -1000);
  m0.velocity.set(0, 0, -200);
  m2.position.set(0, 20, -1400);
  m2.velocity.set(0, 0, -200);
  fusion.ingest([m0], 0);
  const fused = fusion.ingest([m2], 2);
  assert.equal(fusion.conflicts.length, 0, "M2-2: moving target measurement at t=2 must not trigger conflict");
  assert.equal(fused.length, 1);
  assert.ok(Math.abs(fused[0].position.z - (-1400)) < 1e-3, `M2-2: expected z=-1400 after extrapolation, got ${fused[0].position.z}`);
  assert.deepEqual(fused[0].contributors.sort(), ["s1", "s2"]);
}

// M2-1: updateSurfaceStrikeMissile preserves both seeker-search and seeker-acquired on same tick
{
  await esbuild({
    stdin: {
      contents: `export { createSurfaceStrikeMissile, updateSurfaceStrikeMissile } from "./src/surface-combat.ts";
export { MOSKVA } from "./src/platforms/models/moskva.ts";`,
      resolveDir: process.cwd(),
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "esm",
    external: ["three"],
    outfile: "dist-test/surface-combat-bundle.mjs",
  });
  const { createSurfaceStrikeMissile, updateSurfaceStrikeMissile, MOSKVA } = await import(
    "../dist-test/surface-combat-bundle.mjs"
  );
  globalThis.window ??= { devicePixelRatio: 1 };
  const targetModel = new THREE.Group();
  targetModel.position.set(0, 0, -200);
  const target = {
    definition: MOSKVA,
    model: targetModel,
    velocity: new THREE.Vector3(),
    hullIntegrity: 100,
    destroyed: false,
    subsystemHealth: new Map([["electronic-warfare", 100], ["point-defense", 100], ["surface-radar", 100]]),
    incomingTracks: new Map(),
    defenseEngagements: new Map(),
    pointDefenseMounts: [],
    pointDefenseChannelReady: [0],
    pointDefenseEngagementsRemaining: 0,
    pointDefenseOfflineLogged: true,
    pointDefenseDepletedLogged: true,
    casualties: [],
  };
  const mount = new THREE.Group();
  mount.position.set(0, 2, -100);
  const missile = createSurfaceStrikeMissile(
    99,
    { id: "hp-1", mount, localDirection: new THREE.Vector3(0, 0, -1) },
    target,
    { damage: 25, fuseDelay: 0.1 },
    new THREE.Vector3(0, 0, -200),
    new THREE.Vector3(),
    new THREE.Vector3(),
    50,
    10,
    10,
  );
  const events = [];
  for (let i = 1; i <= 5; i++) {
    const ev = updateSurfaceStrikeMissile(missile, 0.1, i * 0.1, false, false, []);
    if (ev) events.push(ev.kind);
  }
  assert.ok(events.includes("seeker-search"), `M2-1: seeker-search must not be dropped (got ${events.join(",")})`);
  assert.ok(events.includes("seeker-acquired"), `M2-1: seeker-acquired must be emitted (got ${events.join(",")})`);
}

console.log("ALL M2 FIX VERIFICATIONS PASSED");
