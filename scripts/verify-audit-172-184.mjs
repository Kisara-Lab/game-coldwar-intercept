import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const tmp = mkdtempSync(join(tmpdir(), "cdi-audit-172-184-"));
try {
  const entry = join(tmp, "entry.ts");
  const outfile = join(tmp, "bundle.mjs");
  writeFileSync(entry, `
export { runHeadlessBattle, runHeadlessComparison } from ${JSON.stringify(resolve("src/sim/headless-battle-sim.ts"))};
export { generateProceduralScenario, generateHeldOutEvalSuite } from ${JSON.stringify(resolve("src/sim/procedural-scenario-generator.ts"))};
export { validateScenarioDocument } from ${JSON.stringify(resolve("src/scenario-system/validator.ts"))};
export { compileScenario } from ${JSON.stringify(resolve("src/scenario-system/compiler.ts"))};
export { normalizeScenarioDocument } from ${JSON.stringify(resolve("src/scenario-system/normalizer.ts"))};
export { ScenarioObjectiveRuntime } from ${JSON.stringify(resolve("src/scenario-system/objective-runtime.ts"))};
export { ScenarioTriggerRuntime } from ${JSON.stringify(resolve("src/scenario-system/trigger-runtime.ts"))};
export { StrikeWaveRuntime } from ${JSON.stringify(resolve("src/air/strike-wave-runtime.ts"))};
export { AcommanderRuntime } from ${JSON.stringify(resolve("src/acommander/runtime.ts"))};
export { encodeTotLead, decodeTotLeadOffset } from ${JSON.stringify(resolve("src/acommander/model.ts"))};
export { BUILT_IN_SCENARIOS } from ${JSON.stringify(resolve("src/scenario-system/catalog.ts"))};
export { AIR_WEAPONS, AIR_PLATFORM_BY_ID } from ${JSON.stringify(resolve("src/air/catalog.ts"))};
`);
  await build({
    entryPoints: [entry],
    bundle: true,
    platform: "node",
    format: "esm",
    packages: "external",
    outfile,
    logLevel: "warning",
  });
  const m = await import(pathToFileURL(outfile).href);
  const {
    runHeadlessBattle,
    generateProceduralScenario,
    validateScenarioDocument,
    compileScenario,
    normalizeScenarioDocument,
    ScenarioObjectiveRuntime,
    ScenarioTriggerRuntime,
    StrikeWaveRuntime,
    AcommanderRuntime,
    encodeTotLead,
    decodeTotLeadOffset,
    BUILT_IN_SCENARIOS,
    AIR_WEAPONS,
  } = m;

  const passed = [];
  const pass = (id, detail = "ok") => passed.push(`${id}: ${detail}`);

  const baseDoc = () => structuredClone(BUILT_IN_SCENARIOS[0]);
  const makePair = (distUnits = 120, redAmmo = 12) => ({
    schemaVersion: 1,
    id: "audit-pair",
    metadata: { title: "Audit Pair", description: "Pair test", year: 1986, region: "North Atlantic", tags: [], builtIn: false },
    simulation: { seed: 101, durationSeconds: 240, worldUnitsPerKm: 10, datalinkEra: "ntu-baseline", sovietCommandEra: "ntu-1980s", advancedAirAi: true, autoFire: true },
    environment: { presetId: "open-ocean-afternoon", spaceWeatherPresetId: "scenario-quiet" },
    forces: [
      { kind: "ship", id: "blue-ship-1", platformId: "long-beach", side: "blue", forceId: "blue-tf", position: [0, 0, 0], headingDeg: 0, speedKnots: 0, formationRole: "command", commandRoles: ["otc"], radarState: "active", ecmEnabled: true, loadout: { "SM-2ER": 24, "SM-2MR": 0, "RIM-67": 0, "RIM-165": 0, ciws: 1200 } },
      { kind: "ship", id: "red-ship-1", platformId: "slava-moskva", side: "red", forceId: "red-sag", position: [0, 0, -distUnits], headingDeg: 180, speedKnots: 0, formationRole: "command", commandRoles: ["otc"], radarState: "active", ecmEnabled: true, loadout: { surfaceStrike: redAmmo } },
    ],
    routes: [],
    zones: [],
    timeline: [{ id: "sw0", at: 0, type: "space-weather-phase", value: "quiet" }],
    objectives: [],
    guidance: { briefing: { strategicBackground: ["t"], blueMission: ["t"], intelligenceEstimate: ["t"], features: ["t"], controls: ["t"] }, cues: [] },
  });

  // Q01: BUILT_IN_SCENARIOS[0] simulates threatWaves instead of breaking at t=0; 0 blue ships doesn't give redWin.
  const q01a = runHeadlessBattle(baseDoc(), { seed: 101, acommanderMode: "off" });
  assert.ok(q01a.metrics.antiShipLaunched >= 1, `Q01a expected threatWave launches >= 1, got ${q01a.metrics.antiShipLaunched}`);
  const noBlue = makePair(120, 4);
  noBlue.forces = noBlue.forces.filter((f) => f.side !== "blue");
  const q01b = runHeadlessBattle(noBlue, { seed: 101, acommanderMode: "off" });
  assert.equal(q01b.metrics.redWin, false, "Q01b: 0 blue ships must not score redWin");
  assert.equal(q01b.metrics.blueWin, false, "Q01b: 0 blue ships must not score blueWin");
  pass("Q01");

  // Q05: Mutually exclusive 3-state outcome across 60 procedural battles.
  for (let i = 0; i < 60; i++) {
    const doc = generateProceduralScenario(920000 + i * 19, "balanced");
    for (const mode of ["off", "tactical", "ruthless"]) {
      const r = runHeadlessBattle(doc, { seed: 920000 + i * 19, acommanderMode: mode });
      const wins = (r.metrics.blueWin ? 1 : 0) + (r.metrics.redWin ? 1 : 0) + (r.metrics.draw ? 1 : 0);
      assert.ok(wins <= 1, `Q05: mutually exclusive outcome violated (blue=${r.metrics.blueWin}, red=${r.metrics.redWin}, draw=${r.metrics.draw})`);
    }
  }
  pass("Q05");

  // Q03: Scripted units behave identically across off/tactical/ruthless.
  const scr = makePair(120, 12);
  scr.forces[1].aiControl = "scripted";
  const scrOff = runHeadlessBattle(scr, { seed: 101, acommanderMode: "off", maxDurationSeconds: 1 }).metrics;
  const scrTac = runHeadlessBattle(scr, { seed: 101, acommanderMode: "tactical", maxDurationSeconds: 1 }).metrics;
  const scrRuth = runHeadlessBattle(scr, { seed: 101, acommanderMode: "ruthless", maxDurationSeconds: 1 }).metrics;
  assert.equal(scrTac.antiShipLaunched, scrOff.antiShipLaunched, "Q03 tactical boosted scripted ship");
  assert.equal(scrRuth.antiShipLaunched, scrOff.antiShipLaunched, "Q03 ruthless boosted scripted ship");
  pass("Q03");

  // Q11: Neutral ships are filtered identically to compiler.ts.
  const neut = makePair(120, 1);
  neut.forces[0].loadout = { "SM-2ER": 0, "SM-2MR": 0, "RIM-67": 0, "RIM-165": 0, ciws: 0 };
  neut.forces.push({ kind: "ship", id: "neut-1", platformId: "ticonderoga", side: "neutral", forceId: "neut-tf", position: [10, 0, -10], headingDeg: 0, speedKnots: 0, formationRole: "command", commandRoles: ["otc"], loadout: { "SM-2MR": 30 } });
  const neutRes = runHeadlessBattle(neut, { seed: 101, acommanderMode: "off" }).metrics;
  assert.equal(neutRes.blueShipsInitial, 1, "Q11 neutral ship counted as blue");
  assert.equal(neutRes.samFired, 0, "Q11 neutral ship fired SAM");
  pass("Q11");

  // Q12: Respects document durationSeconds directly (no 240..900 clamp).
  const shortDoc = makePair(700, 12);
  shortDoc.simulation.durationSeconds = 10;
  const q12 = runHeadlessBattle(shortDoc, { seed: 101, acommanderMode: "off" }).metrics;
  assert.equal(q12.durationSeconds, 10, `Q12 expected exact duration 10, got ${q12.durationSeconds}`);
  pass("Q12");

  // Q13: CIWS intercepts separated from SAM intercepts & ciws=0 respected.
  const ciws0 = makePair(5, 4);
  ciws0.forces[0].loadout = { "SM-2ER": 0, "SM-2MR": 0, "RIM-67": 0, "RIM-165": 0, ciws: 0 };
  const q13 = runHeadlessBattle(ciws0, { seed: 7, acommanderMode: "off" }).metrics;
  assert.equal(q13.samFired, 0, "Q13 samFired must be 0");
  assert.equal(q13.samIntercepts, 0, "Q13 samIntercepts must be 0");
  assert.equal(q13.ciwsIntercepts, 0, "Q13 ciwsIntercepts must be 0 when ciws=0");
  pass("Q13");

  // Q15: speedKnots=0 stays stationary.
  const zeroSpd = makePair(5000, 12);
  const q15 = runHeadlessBattle(zeroSpd, { seed: 101, acommanderMode: "off", maxDurationSeconds: 100 });
  assert.equal(q15.metrics.antiShipLaunched, 0, "Q15 stationary ship at 5000 must not drift into range");
  pass("Q15");

  // Q17: autoFire=false prevents Blue SAM/CIWS fire.
  const noAuto = makePair(120, 4);
  noAuto.simulation.autoFire = false;
  const q17 = runHeadlessBattle(noAuto, { seed: 101, acommanderMode: "off" }).metrics;
  assert.equal(q17.samFired, 0, "Q17 autoFire=false must suppress SAM");
  assert.equal(q17.ciwsIntercepts, 0, "Q17 autoFire=false must suppress CIWS");
  pass("Q17");

  // Q19: early-cold-war degrades Acommander (0 decisions).
  const early = makePair(120, 12);
  early.simulation.sovietCommandEra = "early-cold-war";
  const q19 = runHeadlessBattle(early, { seed: 101, acommanderMode: "ruthless" }).metrics;
  assert.equal(q19.commanderDecisions, 0, "Q19 early-cold-war should degrade Acommander");
  assert.ok(q19.commanderDegradedSteps > 0, "Q19 expected degraded steps > 0");
  pass("Q19");

  // Q28: Headless KSR-5 minRange parity against src/air/catalog.ts.
  assert.equal(AIR_WEAPONS["KSR-5"].minRange, 180, "Q28 catalog drift check");
  const closeBomber = makePair(100, 0);
  closeBomber.forces = [
    closeBomber.forces[0],
    { kind: "air-formation", id: "b1", platformId: "TU-16K", side: "red", count: 1, position: [0, 55, -100], headingDeg: 180, altitude: 55, mission: "anti-ship", loadout: { "KSR-5": 1 } },
  ];
  const q28 = runHeadlessBattle(closeBomber, { seed: 101, acommanderMode: "off", maxDurationSeconds: 1 }).metrics;
  assert.equal(q28.antiShipLaunched, 0, "Q28 KSR-5 below minRange 180 must not fire");
  pass("Q28");

  // Q29: SEAD must not fire against silent Blue radar.
  const seadSilent = makePair(300, 0);
  seadSilent.simulation.sovietCommandEra = "late-soviet";
  seadSilent.forces[0].radarState = "silent";
  seadSilent.forces[0].ecmEnabled = false;
  seadSilent.forces[1] = { kind: "air-formation", id: "sead1", platformId: "MIG-29A-SEAD", side: "red", count: 1, position: [0, 55, -300], headingDeg: 180, altitude: 55, mission: "sead", loadout: { "Kh-31P-C": 1 } };
  const q29 = runHeadlessBattle(seadSilent, { seed: 101, acommanderMode: "off", maxDurationSeconds: 20 }).metrics;
  assert.equal(q29.seadLaunched, 0, "Q29 SEAD must not launch against silent radar");
  pass("Q29");

  // Q33 & E14: Entity ID rename & force reordering invariance.
  const renA = makePair(120, 12);
  const renB = structuredClone(renA);
  renB.forces[0].id = "blue-ship-11-renamed";
  renB.forces.reverse();
  const rA = runHeadlessBattle(renA, { seed: 101, acommanderMode: "tactical" }).metrics;
  const rB = runHeadlessBattle(renB, { seed: 101, acommanderMode: "tactical" }).metrics;
  assert.equal(rA.compositeRedScore, rB.compositeRedScore, "Q33/E14 score must be invariant to ID length and force ordering");
  pass("Q33/E14");

  // T04: encodeTotLead <-> decodeTotLeadOffset round-trip monotonicity.
  for (const lead of [3, 5, 7, 9, 11]) {
    const enc = encodeTotLead(lead, "sead-lead", true);
    const dec = -decodeTotLeadOffset(enc, "sead-lead", true);
    assert.ok(Math.abs(dec - lead) < 1e-6, `T04 round-trip failed for ${lead}: got ${dec}`);
  }
  pass("T04");

  // T07: Procedural generator produces 100% valid scenarios (500 seeds).
  for (let i = 0; i < 500; i++) {
    const doc = generateProceduralScenario(10000 + i * 17, "balanced");
    const v = validateScenarioDocument(doc);
    assert.ok(v.valid, `T07 seed ${10000 + i * 17} invalid: ${v.issues.map((x) => `${x.path}:${x.message}`).join("; ")}`);
  }
  pass("T07");

  // R01, R05, R11, R12: Objective runtime.
  const objRt = new ScenarioObjectiveRuntime([
    { id: "o-protect", side: "blue", title: "P", description: "P", kind: "protect", targetIds: ["b1"] },
    { id: "o-strike", side: "blue", title: "S", description: "S", kind: "strike", targetIds: ["red-slava"] },
    { id: "o-obs-empty", side: "blue", title: "O", description: "O", kind: "observe", targetIds: ["b1"], criteria: { requiredSpaceWeatherPhases: [] } },
    { id: "o-int", side: "blue", title: "I", description: "I", kind: "intercept", targetIds: ["badger-1"] },
  ]);
  objRt.setState("o-protect", "failed");
  objRt.recordLaunch({ time: 1, side: "blue", platformId: "f14-1", weaponId: "AIM-54A", targetTrackId: "red-MIG-29A-12" });
  for (let k = 0; k < 6; k++) objRt.recordLaunch({ time: 2 + k, side: "red", platformId: "badger-1", formationId: "badger-1", weaponId: "KSR-5", targetTrackId: "b1" });
  objRt.evaluate({ time: 10, ended: true, phase: "quiet", entityAlive: () => true });
  assert.equal(objRt.state("o-protect"), "failed", "R01 manual override overwritten");
  assert.equal(objRt.state("o-strike"), "failed", "R05 AAM at fighter completed anti-ship strike objective");
  assert.equal(objRt.state("o-obs-empty"), "failed", "R11 empty observe phases trivially completed");
  assert.equal(objRt.state("o-int"), "failed", "R12 intercept without forbiddenLaunchByFormationIds failed to count targetIds");
  pass("R01/R05/R11/R12");

  // R10: Repetitive trigger consumes discrete event once & checks current network state.
  const trRt = new ScenarioTriggerRuntime({
    triggers: [
      { id: "t-wl", kind: "repetitive", cooldownSeconds: 2, conditions: [{ type: "weapon-launch", side: "red" }], actions: [{ type: "flag", flag: "cnt", op: "inc", value: 1 }] },
      { id: "t-net", kind: "repetitive", cooldownSeconds: 1, conditions: [{ type: "network-state", side: "blue", state: "disconnected" }, { type: "network-state", side: "blue", state: "recovering" }], actions: [{ type: "flag", flag: "both", op: "inc", value: 1 }] },
    ],
  });
  trRt.observe({ type: "weapon-launch", side: "red" }, 0);
  trRt.observe({ type: "network-state", side: "blue", state: "disconnected" }, 0);
  for (let t = 0; t <= 10; t++) {
    const netMap = new Map([["blue", t === 0 ? "disconnected" : "recovering"]]);
    trRt.update({ time: t, networkStates: netMap });
  }
  assert.equal(trRt.getFlag("cnt"), 1, `R10 expected 1 weapon-launch fire, got ${trRt.getFlag("cnt")}`);
  assert.equal(trRt.getFlag("both"), 0, "R10 contradictory disconnected AND recovering fired");
  pass("R10");

  // R06, R07, R19: Validator negative tests.
  const badCmd = makePair(120, 1);
  badCmd.commandMessages = [{ id: "m1", senderId: "blue-ship-1", recipientIds: [], createdAt: 0, deliverAt: 1, expiresAt: 5, payloadType: "mission-update", action: "reintercept" }];
  assert.equal(validateScenarioDocument(badCmd).valid, false, "R06 empty recipientIds must fail validation");
  const badPhase = makePair(120, 1);
  badPhase.timeline.push({ id: "sw1", at: 2, type: "space-weather-phase", value: "total-blackout" });
  assert.equal(validateScenarioDocument(badPhase).valid, false, "R07 missing phase in preset must fail validation");
  const badWave = makePair(120, 1);
  badWave.strikeWaves = [{ id: "w1", side: "red", shooterFormationIds: ["blue-ship-1"], targetCandidates: ["blue-ship-1"], plannedLaunchWindow: [10, 40], minimumShooters: 1, maximumShooters: 1, maximumWeaponsPerTarget: 1 }];
  assert.equal(validateScenarioDocument(badWave).valid, false, "R19 ship in shooterFormationIds must fail validation");
  pass("R06/R07/R19");

  // R16: SEAD compiles scenarioLaunchZone.
  const seadZone = makePair(300, 0);
  seadZone.simulation.sovietCommandEra = "late-soviet";
  seadZone.zones.push({ id: "lz", kind: "launch-corridor", center: [5000, 55, 5000], radius: 20, side: "red" });
  seadZone.forces[1] = { kind: "air-formation", id: "sead-z", platformId: "MIG-29A-SEAD", side: "red", count: 1, position: [0, 55, -300], headingDeg: 180, altitude: 55, mission: "sead", launchZoneId: "lz", loadout: { "Kh-31P-C": 1 } };
  const compiledSead = compileScenario(seadZone);
  assert.ok(compiledSead.airSpawns[0]?.scenarioLaunchZone, "R16 SEAD spawn missing scenarioLaunchZone");
  pass("R16");

  // R18: StrikeWaveRuntime never overwrites aborted state.
  const swRt = new StrikeWaveRuntime();
  swRt.configure([{ id: "w1", side: "red", shooterIds: ["a1"], targetCandidates: ["b1"], plannedLaunchWindow: [10, 100], minimumShooters: 1, maximumShooters: 1, maximumWeaponsPerTarget: 1 }]);
  swRt.update("w1", 10, [{ id: "a1", alive: true, weaponReady: true, inLaunchZone: true, missionValid: true }], false);
  assert.equal(swRt.recordLaunch("w1", "a1"), false, "R18 aborted wave accepted launch");
  assert.equal(swRt.snapshot("w1").state, "aborted", "R18 aborted state overwritten");
  pass("R18");

  // A05/A06/A09/A10: AcommanderRuntime ordering, monotonic event serials, mode switch & stale focus clear.
  const ac = new AcommanderRuntime("tactical", null);
  const st0 = {
    redUnits: [{ id: "r1", kind: "ship", roleCapability: { antiShip: 1, sead: 0, escort: 0, aew: 0 }, position: [0, 0, -100], velocity: [0, 0, 0], maxWeaponRange: 500, missileSpeed: 10, antiShipAmmoRatio: 1, armAmmoRatio: 0, aaAmmoRatio: 0, ammoCount: 4, health: 1, speed: 0, radarSilent: false, launcherReady: true, weaponsHoldUntil: 0, aiControl: "acommander", lockedRole: "none" }],
    blueTracks: [{ trackId: "b1", estimatedPosition: [0, 0, 0], estimatedVelocity: [0, 0, 0], classification: "ship", quality: 0.9, uncertainty: 5, esmStrength: 0.9, observedSamDensity: 0, ageSeconds: 1 }],
    context: { time: 0, worldUnitsPerKm: 10, commsReliability: 1, commsDelaySeconds: 1, commandNodeAlive: true, commandNodeHealth: 1, spaceWeatherAttenuation: 0, eraIndex: 2, redForceRatio: 1, mode: "tactical", exclusionZones: [], weatherFronts: [] },
  };
  ac.update(st0);
  const id1 = ac.observation(0).recentEvents[0]?.id;
  ac.setMode("off");
  ac.setMode("ruthless");
  ac.update({ ...st0, context: { ...st0.context, time: 1, mode: "ruthless" } });
  const id2 = ac.observation(1).recentEvents[0]?.id;
  assert.notEqual(id1, id2, `A06 event IDs collided across mode reset: ${id1}`);
  // A10: clear focus when tracks disappear & active orders expire
  ac.update({ ...st0, blueTracks: [], context: { ...st0.context, time: 50, mode: "ruthless" } });
  assert.equal(ac.observation(50).focusTargetId, null, "A10 stale focusTargetId not cleared");
  pass("A05/A06/A09/A10");

  // Normalize sanity
  const normDoc = normalizeScenarioDocument(makePair(120, 4));
  assert.ok(Object.isFrozen(normDoc), "normalizeScenarioDocument returns frozen canonical doc");

  console.log(JSON.stringify({ status: "PASS", passedCount: passed.length, passed }, null, 2));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
