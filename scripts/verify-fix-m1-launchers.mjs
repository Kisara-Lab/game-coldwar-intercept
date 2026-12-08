import * as THREE from "three";
import { createNavalForceRuntime } from "../dist-test/fleet/force-runtime.js";
import { registerForceAssignment } from "../dist-test/fleet/engagement-runtime.js";
import { NAVAL_FORCE_SCENARIOS } from "../dist-test/fleet/scenarios.js";
import { ShipLauncherAdapter } from "../dist-test/ships/launcher-adapter.js";
import { updateMk10LauncherRuntime } from "../dist-test/ship-defense/launcher-runtime.js";

const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

function makeVlsShipModel() {
  const model = new THREE.Group();
  const vlsCells = [];
  for (const bank of ["FWD", "AFT"]) {
    for (let index = 0; index < 8; index++) {
      const lid = new THREE.Group();
      const origin = new THREE.Group();
      origin.position.set(index, 2, bank === "FWD" ? 1 : -1);
      model.add(lid, origin);
      vlsCells.push({ lid, origin, index, bank });
    }
  }
  model.userData.vlsCells = vlsCells;
  return model;
}

function makeMk10ShipModel() {
  const model = new THREE.Group();
  const makeLauncher = () => {
    const group = new THREE.Group();
    const arm = new THREE.Group();
    const round = new THREE.Group();
    round.name = "readyRound";
    round.userData.homePosition = new THREE.Vector3();
    round.userData.homeScale = new THREE.Vector3(1, 1, 1);
    arm.add(round);
    group.add(arm);
    group.userData.arms = [arm];
    return group;
  };
  const aft = makeLauncher();
  const forward = makeLauncher();
  model.add(aft, forward);
  model.userData.launcher = aft;
  model.userData.forwardLauncher = forward;
  return model;
}

const definition = (id, kind) => ({
  id,
  name: id,
  hullNumber: id,
  era: "test",
  role: "test",
  platform: {
    maxSpeedKnots: 30,
    cruiseSpeedKnots: 18,
    patrolSpeedKnots: 10,
    accelerationKnotsPerSecond: 1,
    decelerationKnotsPerSecond: 1,
    turnRateDeg: 2,
    decisionInterval: 1,
    standoffRange: 1,
    standoffTolerance: 1,
    significantHeightMeters: 20,
    radarRcs: 10,
  },
  launcher: {
    kind,
    displayName: kind === "mk10" ? "MK 10" : "MK 41",
    compatibleWeapons: kind === "mk10" ? ["RIM-67"] : ["SM-2MR", "SM-2ER"],
    ...(kind === "mk10"
      ? { azimuthRateDeg: 180, elevationRateDeg: 180, reloadSeconds: 8 }
      : {
          columns: 4,
          sequenceInterval: 0.5,
          exhaustClearance: 1,
          isolationStartsAt: 0.7,
          maximumIsolationFraction: 0.5,
          loadingPermutation: 3,
          gridSize: 8,
        }),
  },
  sensors: [],
  ammo: { rim67: 8, sm2mr: 8, sm2er: 8, ciws: 1000, channels: 3, illuminators: 2 },
  subsystemLabels: {},
  subsystemPositions: {},
  damageModel: { longitudinalLimit: 1, zones: [] },
  build: () => (kind === "mk10" ? makeMk10ShipModel() : makeVlsShipModel()),
});

const makeForce = () =>
  createNavalForceRuntime(
    NAVAL_FORCE_SCENARIOS["blue-ntu-screen"],
    new Map([
      ["long-beach", definition("long-beach", "mk10")],
      ["ticonderoga", definition("ticonderoga", "mk41")],
    ]),
  );

// 1. Test 1A-01: target adapter lost during VLS opening and Mk 10 slewing does not throw
{
  const force = makeForce();
  const ship = force.ships.get("blue-cg-57");
  assert(ship, "missing cg-57");
  let targetPresent = true;
  const target = {
    mesh: new THREE.Group(),
    velocity: new THREE.Vector3(),
    phase: "terminal",
    threatType: "P-500",
    rcs: 1,
  };
  target.mesh.position.set(100, 12, 0);
  ship.localTracks.set("T-1", {
    targetId: "T-1",
    position: target.mesh.position.clone(),
    velocity: new THREE.Vector3(),
    quality: 0.9,
    uncertainty: 50,
    classification: "missile",
    source: "local-radar",
    updatedAt: 1,
    weaponQuality: true,
  });
  registerForceAssignment(force, {
    id: "AAW-1A01-VLS",
    forceTrackId: "T-1",
    shooterId: ship.id,
    localTrackId: "T-1",
    weapon: "SM-2MR",
    requestedShots: 1,
    threatScore: 100,
    estimatedTimeToImpact: 20,
    assignedAt: 1,
    expiresAt: 10,
    status: "assigned",
    updatedAt: 1,
  });
  const adapter = new ShipLauncherAdapter({
    force,
    ship,
    resolveTarget: (id) => (targetPresent && id === "T-1" ? target : undefined),
    launch: () => ({ mesh: new THREE.Group() }),
    launchEffect: () => {},
    log: () => {},
  });
  const initialMr = ship.magazines.rounds.get("SM-2MR");
  adapter.executeAssignments(1.1);
  assert(ship.magazines.rounds.get("SM-2MR") === initialMr - 1, "expected 1 round reserved");
  targetPresent = false;
  for (let t = 1.2; t <= 3.0; t += 0.2) {
    adapter.update(t, 0.2);
  }
  assert(
    ship.magazines.rounds.get("SM-2MR") === initialMr &&
      ship.engagements.get("T-1")?.pending === 0 &&
      adapter.diagnostics().pending === 0,
    "1A-01 VLS target loss did not cleanly abort and refund retained round",
  );
}

{
  const force = makeForce();
  const ship = force.ships.get("blue-cgn-9");
  assert(ship, "missing cgn-9");
  let targetPresent = true;
  const target = {
    mesh: new THREE.Group(),
    velocity: new THREE.Vector3(),
    phase: "terminal",
    threatType: "P-500",
    rcs: 1,
  };
  target.mesh.position.set(100, 12, 0);
  ship.localTracks.set("T-2", {
    targetId: "T-2",
    position: target.mesh.position.clone(),
    velocity: new THREE.Vector3(),
    quality: 0.9,
    uncertainty: 50,
    classification: "missile",
    source: "local-radar",
    updatedAt: 1,
    weaponQuality: true,
  });
  registerForceAssignment(force, {
    id: "AAW-1A01-MK10",
    forceTrackId: "T-2",
    shooterId: ship.id,
    localTrackId: "T-2",
    weapon: "RIM-67",
    requestedShots: 1,
    threatScore: 100,
    estimatedTimeToImpact: 20,
    assignedAt: 1,
    expiresAt: 10,
    status: "assigned",
    updatedAt: 1,
  });
  const adapter = new ShipLauncherAdapter({
    force,
    ship,
    resolveTarget: (id) => (targetPresent && id === "T-2" ? target : undefined),
    launch: () => ({ mesh: new THREE.Group() }),
    launchEffect: () => {},
    log: () => {},
  });
  const initialRim = ship.magazines.rounds.get("RIM-67");
  adapter.executeAssignments(1.1);
  targetPresent = false;
  for (let t = 1.2; t <= 4.0; t += 0.2) {
    adapter.update(t, 0.2);
  }
  assert(
    ship.magazines.rounds.get("RIM-67") === initialRim &&
      ship.engagements.get("T-2")?.pending === 0 &&
      adapter.diagnostics().pending === 0,
    "1A-01 Mk 10 target loss did not cleanly abort without throwing",
  );
}

// 2. Test 1A-02: VLS damage isolation + casualty abort does NOT refund trapped round + vlsLoadOrder
{
  const force = makeForce();
  const ship = force.ships.get("blue-cg-57");
  const target = {
    mesh: new THREE.Group(),
    velocity: new THREE.Vector3(),
    phase: "terminal",
    threatType: "P-500",
    rcs: 1,
  };
  target.mesh.position.set(100, 12, 0);
  ship.localTracks.set("T-3", {
    targetId: "T-3",
    position: target.mesh.position.clone(),
    velocity: new THREE.Vector3(),
    quality: 0.9,
    uncertainty: 50,
    classification: "missile",
    source: "local-radar",
    updatedAt: 1,
    weaponQuality: true,
  });
  const adapter = new ShipLauncherAdapter({
    force,
    ship,
    resolveTarget: () => target,
    launch: () => ({ mesh: new THREE.Group() }),
    launchEffect: () => {},
    log: () => {},
  });
  // Drop forwardLauncher health to 30% -> should isolate cells in FWD and decrement magazine counts
  ship.subsystemHealth.set("forwardLauncher", 30);
  adapter.update(1.0, 0.1);
  const diag = adapter.diagnostics();
  assert(diag.vls.includes(":disabled"), "1A-02 damage isolation did not disable FWD cells");
  const totalMagAfterIso =
    (ship.magazines.rounds.get("SM-2MR") ?? 0) +
    (ship.magazines.rounds.get("SM-2ER") ?? 0);
  const readyCountAfterIso = diag.vls
    .split("|")
    .filter((entry) => entry.endsWith(":ready")).length;
  assert(
    totalMagAfterIso === readyCountAfterIso,
    `1A-02 magazine count (${totalMagAfterIso}) != ready VLS cells (${readyCountAfterIso})`,
  );

  // Reserve a shot from AFT, then destroy aftLauncher (<= 5%) mid-opening
  const mrBeforeShot = ship.magazines.rounds.get("SM-2MR") ?? 0;
  const erBeforeShot = ship.magazines.rounds.get("SM-2ER") ?? 0;
  const weaponToFire = mrBeforeShot > 0 ? "SM-2MR" : "SM-2ER";
  registerForceAssignment(force, {
    id: "AAW-1A02-CAS",
    forceTrackId: "T-3",
    shooterId: ship.id,
    localTrackId: "T-3",
    weapon: weaponToFire,
    requestedShots: 1,
    threatScore: 100,
    estimatedTimeToImpact: 20,
    assignedAt: 1,
    expiresAt: 10,
    status: "assigned",
    updatedAt: 1,
  });
  adapter.executeAssignments(1.1);
  ship.subsystemHealth.set("forwardLauncher", 0);
  adapter.update(1.2, 0.1);
  const diagAfterCas = adapter.diagnostics();
  const totalMagAfterCas =
    (ship.magazines.rounds.get("SM-2MR") ?? 0) +
    (ship.magazines.rounds.get("SM-2ER") ?? 0);
  const readyCountAfterCas = diagAfterCas.vls
    .split("|")
    .filter((entry) => entry.endsWith(":ready")).length;
  assert(
    totalMagAfterCas === readyCountAfterCas &&
      ship.engagements.get("T-3")?.pending === 0,
    `1A-02 magazine (${totalMagAfterCas}) != ready cells (${readyCountAfterCas}) after casualty`,
  );
}

// 3. Test 1A-04: Mk 10 loading pauses phaseSince when health <= 0.05
{
  const shipModel = makeMk10ShipModel();
  const mk10Model = shipModel.userData.forwardLauncher;
  const arm = mk10Model.userData.arms[0];
  const round = arm.children[0];
  const launcher = {
    name: "FORWARD",
    model: mk10Model,
    stowAzimuth: 0,
    phase: "loading",
    phaseSince: 10,
    pending: null,
    azimuth: 0,
    elevation: 0,
    railIndex: 0,
    reloadRail: 0,
    rounds: [round],
  };
  let health = 0;
  for (let t = 11; t <= 20; t++) {
    updateMk10LauncherRuntime({
      config: {
        kind: "mk10",
        displayName: "MK 10",
        compatibleWeapons: ["RIM-67"],
        azimuthRateDeg: 20,
        elevationRateDeg: 10,
        reloadSeconds: 8,
      },
      launchers: [launcher],
      elapsed: t,
      dt: 1,
      health: () => health,
      trackPosition: () => null,
      worldToLocal: (p) => p,
      returnAmmo: () => {},
      cancel: () => {},
      launch: () => null,
      log: () => {},
    });
  }
  assert(
    launcher.phase === "loading" && launcher.phaseSince === 20,
    `1A-04 expected phaseSince=20 after 10s disabled loading, got ${launcher.phaseSince}`,
  );
  health = 1;
  updateMk10LauncherRuntime({
    config: {
      kind: "mk10",
      displayName: "MK 10",
      compatibleWeapons: ["RIM-67"],
      azimuthRateDeg: 20,
      elevationRateDeg: 10,
      reloadSeconds: 8,
    },
    launchers: [launcher],
    elapsed: 21,
    dt: 1,
    health: () => health,
    trackPosition: () => null,
    worldToLocal: (p) => p,
    returnAmmo: () => {},
    cancel: () => {},
    launch: () => null,
    log: () => {},
  });
  assert(
    launcher.phase === "loading",
    "1A-04 reload jumped instantaneously to ready on recovery",
  );
}

// 4. Test M1-1: depart() returning null from options.launch refunds ammo and cancels engagement
{
  const force = makeForce();
  const ship = force.ships.get("blue-cg-57");
  assert(ship, "missing cg-57 for M1-1");
  const target = {
    mesh: new THREE.Group(),
    velocity: new THREE.Vector3(),
    phase: "terminal",
    threatType: "P-500",
    rcs: 1,
  };
  target.mesh.position.set(100, 12, 0);
  ship.localTracks.set("T-M1-1", {
    targetId: "T-M1-1",
    position: target.mesh.position.clone(),
    velocity: new THREE.Vector3(),
    quality: 0.9,
    uncertainty: 50,
    classification: "missile",
    source: "local-radar",
    updatedAt: 1,
    weaponQuality: true,
  });
  registerForceAssignment(force, {
    id: "AAW-M1-1-VLS",
    forceTrackId: "T-M1-1",
    shooterId: ship.id,
    localTrackId: "T-M1-1",
    weapon: "SM-2MR",
    requestedShots: 1,
    threatScore: 100,
    estimatedTimeToImpact: 20,
    assignedAt: 1,
    expiresAt: 10,
    status: "assigned",
    updatedAt: 1,
  });
  const adapter = new ShipLauncherAdapter({
    force,
    ship,
    resolveTarget: (id) => (id === "T-M1-1" ? target : undefined),
    launch: () => null,
    launchEffect: () => {},
    log: () => {},
  });
  const initialMr = ship.magazines.rounds.get("SM-2MR");
  adapter.executeAssignments(1.1);
  assert(ship.magazines.rounds.get("SM-2MR") === initialMr - 1, "M1-1 expected 1 round reserved");
  for (let t = 1.2; t <= 3.0; t += 0.1) {
    adapter.update(t, 0.1);
  }
  assert(
    ship.magazines.rounds.get("SM-2MR") === initialMr &&
      (ship.engagements.get("T-M1-1")?.pending ?? 0) === 0 &&
      adapter.diagnostics().pending === 0,
    `M1-1 launch() === null leaked ammo or engagement (mr=${ship.magazines.rounds.get("SM-2MR")}/${initialMr}, pending=${ship.engagements.get("T-M1-1")?.pending})`,
  );
  const assignment = force.assignments.get("AAW-M1-1-VLS");
  assert(
    (assignment?.weaponsAway ?? 0) === 0,
    `M1-1 launch() === null must not report weaponsAway (got ${assignment?.weaponsAway})`,
  );
}

console.log(
  JSON.stringify(
    {
      "1A-01_no_crash_on_lost_target": true,
      "1A-02_vls_isolation_and_trapped_ammo_sync": true,
      "1A-04_mk10_loading_pause": true,
      "M1-1_null_launch_refunds_ammo_and_cancels": true,
    },
    null,
    2,
  ),
);
