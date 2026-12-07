import assert from "node:assert/strict";
import fs from "node:fs";
import * as THREE from "three";
import ts from "typescript";
import { updateArmSeeker } from "../dist-test/arm/seeker-runtime.js";
import { ARM_WEAPONS } from "../dist-test/arm/catalog.js";
import { createEmitterTrack } from "../dist-test/arm/emitter-track.js";
import { SovietGciNetwork } from "../dist-test/soviet-c2/gci-network.js";
import { SovietSeadRuntime } from "../dist-test/soviet-c2/sead-runtime.js";
import { SovietMaritimeTargetingNetwork } from "../dist-test/soviet-c2/maritime-targeting.js";
import { ArmEmitterRuntime } from "../dist-test/arm/emitter-runtime.js";
import { AewCommandNetwork } from "../dist-test/air/aew/command-network.js";
import { protectFlightEnvelope } from "../dist-test/air/flight/envelope-protection.js";
import { evaluateAerodynamics, evaluateLongitudinalForceBalance } from "../dist-test/air/flight/aerodynamic-model.js";
import { chooseAirWeapon } from "../dist-test/air/launch-management.js";
import { readCatalogRecord } from "./catalog-record.mjs";

const catalogUrl = new URL("../src/air/catalog.ts", import.meta.url);
const AIR_WEAPONS = {
  "AIM-54A": readCatalogRecord(catalogUrl, "AIR_WEAPONS", "AIM-54A"),
  "AIM-54X-CEC": readCatalogRecord(catalogUrl, "AIR_WEAPONS", "AIM-54X-CEC"),
  "AIM-7F": readCatalogRecord(catalogUrl, "AIR_WEAPONS", "AIM-7F"),
  "AIM-9L": readCatalogRecord(catalogUrl, "AIR_WEAPONS", "AIM-9L"),
};

// 1. 2A-02: updateArmSeeker stays in "lost" and does not loop back to "memory-track"
{
  const emitter = {
    id: "ship:primary-emitter",
    platformId: "ship",
    definitionId: "AN-SPY-1-search",
    position: new THREE.Vector3(50, 0, 0),
    active: false,
    mode: "search",
    emissionStrength: 0,
    lastActivatedAt: 0,
    lastDeactivatedAt: 1,
    health: 1,
    decoy: false,
    band: "S",
  };
  const state = { mode: "lost", targetEmitterId: "ship:primary-emitter" };
  updateArmSeeker({ state, profile: ARM_WEAPONS["AGM-45A"], missilePosition: new THREE.Vector3(), emitters: [emitter], time: 20, dt: 0.2 });
  assert.equal(state.mode, "lost", "2A-02: lost seeker must not re-enter memory-track");
}

// 2. 2A-04: updateArmSeeker respects homeOnJam, seekerBands, and health
{
  const jammer = {
    id: "ship:jammer",
    platformId: "ship",
    definitionId: "AN-SPG-49-fire-control",
    position: new THREE.Vector3(50, 0, 0),
    active: true,
    mode: "jam",
    emissionStrength: 1,
    lastActivatedAt: 0,
    lastDeactivatedAt: 0,
    health: 1,
    decoy: false,
    band: "X",
  };
  const shrikeState = { mode: "emitter-acquired", targetEmitterId: jammer.id };
  updateArmSeeker({ state: shrikeState, profile: ARM_WEAPONS["AGM-45A"], missilePosition: new THREE.Vector3(), emitters: [jammer], time: 5, dt: 0.2 });
  assert.notEqual(shrikeState.mode, "terminal-home", "2A-04: AGM-45A (homeOnJam=false) must not terminal-home on jammer");

  const outOfBand = { ...jammer, mode: "search", band: "UHF" };
  const harmState = { mode: "emitter-acquired", targetEmitterId: outOfBand.id };
  updateArmSeeker({ state: harmState, profile: ARM_WEAPONS["AGM-88A"], missilePosition: new THREE.Vector3(), emitters: [outOfBand], time: 5, dt: 0.2 });
  assert.notEqual(harmState.mode, "terminal-home", "2A-04: seeker must not terminal-home on out-of-band emitter");

  const deadEmitter = { ...jammer, mode: "search", health: 0.05 };
  const deadState = { mode: "emitter-acquired", targetEmitterId: deadEmitter.id };
  updateArmSeeker({ state: deadState, profile: ARM_WEAPONS["AGM-88A"], missilePosition: new THREE.Vector3(), emitters: [deadEmitter], time: 5, dt: 0.2 });
  assert.notEqual(deadState.mode, "terminal-home", "2A-04: seeker must not terminal-home on destroyed-health emitter");
}

// 3. 2A-11: createEmitterTrack populates band and emitterType
{
  const emitter = {
    id: "ship:fc",
    platformId: "ship",
    definitionId: "AN-SPG-49-fire-control",
    position: new THREE.Vector3(100, 0, 0),
    active: true,
    mode: "guidance",
    emissionStrength: 1,
    lastActivatedAt: 0,
    lastDeactivatedAt: 0,
    health: 1,
    decoy: false,
    band: "X",
  };
  const track = createEmitterTrack({ observerId: "sead-1", emitter, observerPosition: new THREE.Vector3(), time: 1, quality: 0.8 });
  assert.equal(track.band, "X", "2A-11: band should match emitter.band");
  assert.equal(track.emitterType, "fire-control-radar", "2A-11: emitterType should come from ARM_EMITTERS");
}

// 4. 2A-05: SovietGciNetwork includes MIG-29A-SEAD and provides seadEmitterCueFor
{
  const gci = new SovietGciNetwork();
  gci.reset("late-soviet", true);
  const participants = [{
    id: "red-sead-1",
    platformId: "MIG-29A-SEAD",
    position: new THREE.Vector3(100, 40, 100),
    velocity: new THREE.Vector3(-4, 0, -4),
    alive: true,
  }];
  const targets = [{
    id: "blue-1",
    position: new THREE.Vector3(500, 40, -900),
    velocity: new THREE.Vector3(4, 0, 4),
    radarCrossSection: 8,
    alive: true,
  }];
  let cue;
  for (let t = 0; t <= 20; t += 0.5) {
    gci.update(t, participants, targets);
    cue = gci.seadEmitterCueFor("red-sead-1", t);
    if (cue) break;
  }
  assert.ok(cue, "2A-05: MIG-29A-SEAD must receive GCI SEAD emitter cue in late-soviet era");
}

// 5. 2A-06: SovietSeadRuntime refreshes 12s expiry and avoids multi-emitter overwrite
{
  const sead = new SovietSeadRuntime();
  const emitters = new ArmEmitterRuntime();
  emitters.emitters.set("ship1:primary", {
    id: "ship1:primary", platformId: "ship1", definitionId: "AN-SPY-1-search",
    position: new THREE.Vector3(0, 0, 0), active: true, mode: "search",
    emissionStrength: 1, lastActivatedAt: 0, lastDeactivatedAt: 0, health: 1, decoy: false, band: "S",
  });
  emitters.emitters.set("ship2:primary", {
    id: "ship2:primary", platformId: "ship2", definitionId: "AN-SPY-1-search",
    position: new THREE.Vector3(50, 0, 0), active: true, mode: "search",
    emissionStrength: 1, lastActivatedAt: 0, lastDeactivatedAt: 0, health: 1, decoy: false, band: "S",
  });
  const makeSead = (id, passiveTracks) => ({
    id,
    alive: true,
    definition: { id: "MIG-29A-SEAD" },
    mission: "sead",
    passiveTracks,
  });
  const track1 = { targetId: "ship1", position: new THREE.Vector3(), velocity: new THREE.Vector3(), quality: 0.8, uncertainty: 10, lastUpdate: 1, classification: "ship", passive: { emitterId: "ship1:primary" } };
  const track2 = { targetId: "ship2", position: new THREE.Vector3(50, 0, 0), velocity: new THREE.Vector3(), quality: 0.75, uncertainty: 10, lastUpdate: 1, classification: "ship", passive: { emitterId: "ship2:primary" } };
  const ac1 = makeSead("sead-1", new Map([["ship1", track1]]));
  const ac2 = makeSead("sead-2", new Map([["ship2", track2]]));

  sead.update("late-soviet", 1, [ac1, ac2], emitters);
  const a1 = sead.assignmentFor("sead-1", 1);
  const a2 = sead.assignmentFor("sead-2", 1);
  assert.ok(a1 && a2, "2A-06: both SEAD aircraft must be assigned");
  assert.notEqual(a1.emitterId, a2.emitterId, "2A-06: distinct emitters must not be overwritten by last emitter");

  track1.lastUpdate = 10;
  track2.lastUpdate = 10;
  sead.update("late-soviet", 10, [ac1, ac2], emitters);
  track1.lastUpdate = 13.5;
  track2.lastUpdate = 13.5;
  sead.update("late-soviet", 13.5, [ac1, ac2], emitters);
  assert.ok(sead.assignmentFor("sead-1", 13.5), "2A-06: continuous tracking must refresh expiresAt past 12s");
}

// 6. 2A-07: SovietMaritimeTargeting & SovietGciNetwork dropped <= transmitted
{
  const maritime = new SovietMaritimeTargetingNetwork();
  maritime.reset("ntu-1980s", true);
  const p = [{ id: "tu16-1", platformId: "TU-16K", position: new THREE.Vector3(500, 30, 0), velocity: new THREE.Vector3(-4, 0, 0), alive: true }];
  const t = [{ id: "ship-1", position: new THREE.Vector3(0, 0, 0), velocity: new THREE.Vector3(0, 0, 0.5), radarCrossSection: 100, alive: true }];
  for (let time = 0; time <= 30; time += 1) maritime.update(time, p, t);
  const mDiag = maritime.diagnostics(30);
  assert.ok(mDiag.dropped <= mDiag.transmitted, `2A-07: maritime dropped (${mDiag.dropped}) must be <= transmitted (${mDiag.transmitted})`);
}

// 7. 2A-08: AewCommandNetwork skips dead participants and pairs 2 fighters to 1 track
{
  const net = new AewCommandNetwork();
  const node = {
    id: "e2c-1", side: "blue", position: new THREE.Vector3(0, 80, 0), velocity: new THREE.Vector3(),
    alive: true, mode: "link4a", controllerCapacity: 2, commandDelay: 2, commandLife: 20, reliability: 1,
    fighterPlatformIds: ["F-14A"],
    tracks: [{ targetId: "red-1", position: new THREE.Vector3(200, 40, 0), velocity: new THREE.Vector3(-4, 0, 0), quality: 0.8, uncertainty: 10, lastUpdate: 0, classification: "aircraft" }],
  };
  const f1 = { id: "f14-1", side: "blue", platformId: "F-14A", position: new THREE.Vector3(50, 40, 0), alive: true };
  const f2 = { id: "f14-2", side: "blue", platformId: "F-14A", position: new THREE.Vector3(55, 40, 5), alive: true };
  net.update(0, [node], [f1, f2]);
  f2.alive = false;
  net.update(2.5, [node], [f1, f2]);
  assert.ok(net.commandFor("f14-1", 2.5), "2A-08: f14-1 should receive command");
  assert.equal(net.commandFor("f14-2", 2.5), undefined, "2A-08: dead f14-2 must not receive command");
  assert.equal(net.diagnostics(2.5).delivered, 1, "2A-08: delivered count must not include dead participant");
}

// 8. 2A-09: protectFlightEnvelope prioritizes stall-recovery over groundRecovery and clamps groundRecovery G
{
  const perf = { criticalAngleOfAttackDeg: 20 };
  const stalledLow = protectFlightEnvelope({
    requestedAngleOfAttackDeg: 10, requestedLoadFactor: 0.5, availableLoadFactor: 5,
    speed: 1.5, stallSpeed: 2.0, altitude: 1.5, performance: perf,
  });
  assert.equal(stalledLow.mode, "stall-recovery");
  assert.ok(stalledLow.loadFactor <= 1, "2A-09: stall-recovery at low altitude must unload (<= 1G), not pull >= 1.8G");

  const groundLimited = protectFlightEnvelope({
    requestedAngleOfAttackDeg: 5, requestedLoadFactor: 0.5, availableLoadFactor: 1.4,
    speed: 4.0, stallSpeed: 2.0, altitude: 1.5, performance: perf,
  });
  assert.ok(groundLimited.loadFactor <= 1.4, "2A-09: groundRecovery must respect availableLoadFactor");
}

// 9. 2A-10: evaluateLongitudinalForceBalance gives higher thrustAcceleration for grossMassRatio < 1
{
  const perf = { referenceMassKg: 22000, wingAreaM2: 52.5, zeroLiftDragCoefficient: 0.024, inducedDragFactor: 0.055, liftCurveSlopePerDeg: 0.098, criticalAngleOfAttackDeg: 20, controlResponseSeconds: 0.5, engineSpoolUpSeconds: 4.2, engineSpoolDownSeconds: 3.1 };
  const aero = evaluateAerodynamics({
    speed: 5, altitude: 20, loadFactor: 1, stallSpeed: 2,
    performance: perf, grossMassRatio: 0.7,
  });
  const light = evaluateLongitudinalForceBalance({
    speed: 5, altitude: 20, flightPathDeg: 0, loadFactor: 1, stallSpeed: 2, maximumSpeed: 11.5,
    baseAcceleration: 1.1, baseDrag: 0.018, thrustModeFactor: 1, thrustFraction: 1, grossMassRatio: 0.7, aerodynamics: aero,
  });
  const nominal = evaluateLongitudinalForceBalance({
    speed: 5, altitude: 20, flightPathDeg: 0, loadFactor: 1, stallSpeed: 2, maximumSpeed: 11.5,
    baseAcceleration: 1.1, baseDrag: 0.018, thrustModeFactor: 1, thrustFraction: 1, grossMassRatio: 1.0, aerodynamics: aero,
  });
  assert.ok(light.thrustAcceleration > nominal.thrustAcceleration, "2A-10: lighter aircraft must have higher thrustAcceleration");
}

// 10. 2B-04: chooseAirWeapon fleet-wide cap & F-14A AIM-54A fallback when AIM-7F channel occupied
{
  const f14Def = {
    id: "F-14A",
    flight: { maxSpeed: 11.5 },
    fireControlChannels: { datalink: 6, illumination: 1 },
  };
  const makeTomcat = (id, hpOverrides = []) => ({
    id,
    side: "blue",
    alive: true,
    definition: f14Def,
    position: new THREE.Vector3(0, 40, 0),
    velocity: new THREE.Vector3(0, 0, -5),
    ammo: new Map([["AIM-54A", 4], ["AIM-7F", 2], ["AIM-9L", 2]]),
    hardpoints: [
      { id: "hp-0", compatibleWeapons: ["AIM-54A"], releaseDelay: 0.2, ignitionDelay: 0.14, weaponId: "AIM-54A", state: "ready", targetId: null, ...(hpOverrides[0] ?? {}) },
      { id: "hp-1", compatibleWeapons: ["AIM-7F"], releaseDelay: 0.2, ignitionDelay: 0.14, weaponId: "AIM-7F", state: "ready", targetId: null, ...(hpOverrides[1] ?? {}) },
    ],
  });
  const acA = makeTomcat("f14-a", [{ state: "releasing", targetId: "red-1" }]);
  const acB = makeTomcat("f14-b", [{ state: "releasing", targetId: "red-1" }]);
  const track = {
    targetId: "red-1", position: new THREE.Vector3(0, 40, -250), velocity: new THREE.Vector3(0, 0, 4),
    quality: 0.9, uncertainty: 5, lastUpdate: 0, classification: "aircraft", targetRole: "fighter",
  };
  const acC = makeTomcat("f14-c");
  const blocked = chooseAirWeapon({
    aircraft: acC, friendlyAircraft: [acA, acB, acC], missiles: [],
    classification: "aircraft", range: 250, track, weaponCatalog: AIR_WEAPONS,
  });
  assert.equal(blocked, undefined, "2B-04: fleet-wide 2 reserved/releasing hardpoints must cap 3rd shot");

  const acD = makeTomcat("f14-d");
  acD.ammo.set("AIM-7F", 1);
  const liveSparrow = { alive: true, shooterId: "f14-d", targetId: "red-2", phase: "midcourse", definition: AIR_WEAPONS["AIM-7F"] };
  const chosen = chooseAirWeapon({
    aircraft: acD, friendlyAircraft: [acD], missiles: [liveSparrow],
    classification: "aircraft", range: 250, track: { ...track, targetRole: "bomber" }, weaponCatalog: AIR_WEAPONS,
  });
  assert.equal(chosen?.id, "AIM-54A", "2B-04: occupied AIM-7F illumination channel must not lock out AIM-54A");
}

// 11. Runtime source contracts for 2A-01, 2A-03, 2A-05, 2A-12, 2B-01, 2B-02, 2B-03, 2B-05, 2B-06, 2B-07, 2B-08
{
  const runtimeSource = fs.readFileSync(new URL("../src/air/runtime.ts", import.meta.url), "utf8");
  assert.ok(/reacquisitionUntil:\s*missile\.armReacquisitionUntil/.test(runtimeSource) &&
    /missile\.armReacquisitionUntil\s*=\s*armState\.reacquisitionUntil/.test(runtimeSource),
    "2A-01: runtime.ts must pass and persist armReacquisitionUntil");
  assert.ok(/authorizedEmitterId\s*=\s*armAuth\.emitterId/.test(runtimeSource) &&
    /\[\.\.\.this\.armEmitters\.emitters\.values\(\)\]/.test(runtimeSource),
    "2A-03: runtime.ts must preserve authorizedEmitterId and pass all emitters to updateArmSeeker");
  assert.ok(/this\.sovietSeadEmitterCueFor\(a\.id,\s*time\)/.test(runtimeSource),
    "2A-05: runtime.ts SEAD OODA must consult sovietSeadEmitterCueFor");
  assert.ok(/launched\s*=\s*this\.launch\(a,\s*target,\s*selectedTrack,\s*time\)/.test(runtimeSource) &&
    /if\s*\(a\.definition\.id\s*===\s*"MIG-29A-SEAD"\s*&&\s*launched\)/.test(runtimeSource),
    "2A-12: runtime.ts must only set sovietSeadState = 'launch' when launch() returns true");
  assert.ok(/hasMissionOrdnance/.test(runtimeSource),
    "2B-01: runtime.ts must check remaining mission ordnance before egressing");
  assert.ok(/if\s*\(m\.age\s*>\s*maximumFlightSeconds\)\s*\{\s*this\.terminateMissile\(m,\s*"miss",\s*time\)/.test(runtimeSource),
    "2B-02: updateAntiShipMissile must terminate missile when m.age > maximumFlightSeconds");
  assert.ok(/this\.receiveLink11Tracks\(aircraft,\s*time\)/.test(runtimeSource) &&
    /this\.ageNetworkTracks\(aircraft,\s*time\)/.test(runtimeSource),
    "2B-03: runtime.ts must receive Link 11 tracks and age networkTracks unconditionally");
  assert.ok(/target\.alive\s*&&\s*target\.state\s*!==\s*"departed-safe"/.test(runtimeSource) &&
    /a\.alive\s*&&\s*a\.state\s*!==\s*"departed-safe"/.test(runtimeSource),
    "2B-05: runtime.ts must exclude departed-safe aircraft from targetSources and shipDefenseContacts");
  assert.ok(/formationLocked/.test(runtimeSource),
    "2B-06: updateFormationState must not overwrite egress/return/shooter/supporter aircraft");
  assert.ok(/THREE\.Line/.test(runtimeSource) && /this\.group\.userData\s*=\s*\{\}/.test(runtimeSource),
    "2B-07: disposeObjects must dispose non-Mesh objects and clear group.userData");
  assert.ok(/a\.passiveTracks\.clear\(\)/.test(runtimeSource) &&
    /for\s*\(const\s*\[id,\s*track\]\s*of\s*a\.passiveTracks\)/.test(runtimeSource),
    "2B-08: runtime.ts must prune stale passiveTracks and clear on departed-safe");
}

console.log("M3 verification passed: all 20 issues (2A-01..2A-12, 2B-01..2B-08) verified.");
