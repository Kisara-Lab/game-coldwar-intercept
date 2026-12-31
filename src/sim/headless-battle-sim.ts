import { applyScenarioConstraints, auditAcommanderInvariants } from "../acommander/constraints.js";
import { decideWithAcommander, type AcommanderWeights } from "../acommander/model.js";
import { AcommanderRuntime } from "../acommander/runtime.js";
import type {
  AcommanderAiControl,
  AcommanderBlueTrackInput,
  AcommanderDirective,
  AcommanderFogOfWarState,
  AcommanderMode,
  AcommanderRedUnitInput,
  AcommanderZoneConstraint,
} from "../acommander/types.js";
import { DATALINK_ERAS, type DatalinkEra } from "../datalink/era.js";
import type {
  ScenarioAirFormationDefinition,
  ScenarioDocument,
  ScenarioShipDefinition,
} from "../scenario-system/types.js";
import { resolveWorldUnitsPerKm } from "../scenario-system/world-scale.js";
import { SOVIET_COMMAND_ERAS, type SovietCommandEra } from "../soviet-c2/era.js";
import { SPACE_WEATHER_PRESETS } from "../space-weather/catalog.js";
import type { SpaceWeatherPresetId } from "../space-weather/types.js";
import type { HeadlessBattleMetrics, HeadlessComparisonSummary } from "./battle-metrics.js";

export type BlueDefenseProfile =
  | "standard"
  | "conservative"
  | "aggressive"
  | "cec-enabled"
  | "radar-cautious";

export interface HeadlessTrajectoryStep {
  time: number;
  state: AcommanderFogOfWarState;
  directive: AcommanderDirective;
  reward: number;
  returnToGo: number;
}

export interface HeadlessBattleOptions {
  seed?: number;
  acommanderMode?: AcommanderMode;
  acommanderWeights?: AcommanderWeights | null;
  blueDefenseProfile?: BlueDefenseProfile;
  dtSeconds?: number;
  maxDurationSeconds?: number;
  recordTrajectory?: boolean;
  /** Optional custom macro-policy hook used by Monte-Carlo search in Stage 1 data collection. */
  overrideDirective?: (state: AcommanderFogOfWarState) => AcommanderDirective | null;
}

export interface HeadlessBattleResult {
  metrics: HeadlessBattleMetrics;
  trajectory: HeadlessTrajectoryStep[];
  simTimeMs: number;
}

function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

interface SimShip {
  id: string;
  side: "blue" | "red";
  platformId: string;
  x: number;
  z: number;
  vx: number;
  vz: number;
  headingRad: number;
  speed: number;
  hull: number;
  maxHull: number;
  alive: boolean;
  radarHealth: number;
  fireControlHealth: number;
  radarSilent: boolean;
  ecmEnabled: boolean;
  samAmmo: number;
  samChannels: number;
  samBusyUntil: number[];
  samRange: number;
  samSpeed: number;
  samPkBase: number;
  ciwsRate: number;
  surfaceAmmo: number;
  surfaceRange: number;
  surfaceSpeed: number;
  surfaceReload: number;
  surfaceCooldown: number;
  surfaceDamage: number;
  aiControl: AcommanderAiControl;
  observedSamDensity: number;
  isCommand: boolean;
  lastEmittedAt: number;
}

interface SimAir {
  id: string;
  side: "blue" | "red";
  platformId: string;
  mission: string;
  count: number;
  initialCount: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  speed: number;
  health: number;
  alive: boolean;
  antiShipAmmo: number;
  maxAntiShipAmmo: number;
  armAmmo: number;
  maxArmAmmo: number;
  aaAmmo: number;
  maxAaAmmo: number;
  weaponRange: number;
  missileSpeed: number;
  launchCooldown: number;
  radarSilent: boolean;
  weaponsHoldUntil: number;
  aiControl: AcommanderAiControl;
  lockedRole: "none" | "aew" | "egress" | "return";
  roleCap: { antiShip: number; sead: number; escort: number; aew: number };
  assignedTargetId: string | null;
  approachPoint: readonly [number, number, number] | null;
  holdUntilTot: number | null;
  tactic: string;
  pendingSalvoTargetId: string | null;
  pendingSalvoRemaining: number;
}

interface SimMissile {
  id: number;
  side: "blue" | "red";
  kind: "ashm" | "arm" | "sam" | "aam";
  shooterId: string;
  targetId: string;
  x: number;
  z: number;
  speed: number;
  damage: number;
  pk: number;
  alive: boolean;
  targetIsShip: boolean;
  launchedAt: number;
  eta: number;
  axisAngleRad: number;
  detectedByBlue: boolean;
  engagedByShipId: string | null;
  interceptAt: number;
}

function sampleSpaceWeather(presetId: string | undefined, time: number): { reliability: number; attenuation: number } {
  const id = (presetId && presetId in SPACE_WEATHER_PRESETS ? presetId : "scenario-quiet") as SpaceWeatherPresetId;
  const preset = SPACE_WEATHER_PRESETS[id];
  const frames = preset.keyframes;
  if (!frames.length) return { reliability: 1, attenuation: 0 };
  let k0 = frames[0];
  let k1 = frames[frames.length - 1];
  for (let i = 0; i < frames.length - 1; i++) {
    if (time >= frames[i].at && time <= frames[i + 1].at) {
      k0 = frames[i];
      k1 = frames[i + 1];
      break;
    }
  }
  const span = Math.max(1e-3, k1.at - k0.at);
  const t = clamp((time - k0.at) / span, 0, 1);
  let reliability = (k0.vhfUhfReliability + (k1.vhfUhfReliability - k0.vhfUhfReliability) * t) * 0.6 +
    (k0.satelliteReliability + (k1.satelliteReliability - k0.satelliteReliability) * t) * 0.4;
  const attenuation = k0.intensity + (k1.intensity - k0.intensity) * t;
  for (const win of preset.communicationWindows ?? []) {
    if (time >= win.start && time <= win.end) {
      reliability = Math.max(reliability, win.strength);
    }
  }
  return { reliability: clamp(reliability, 0.05, 1), attenuation: clamp(attenuation, 0, 1) };
}

function estimateWeatherAttenuation(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  fronts: readonly AcommanderZoneConstraint[],
): number {
  let maxA = 0;
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  for (const f of fronts) {
    const t = lenSq > 1e-6 ? clamp(((f.center[0] - ax) * dx + (f.center[2] - az) * dz) / lenSq, 0, 1) : 0;
    const dist = Math.hypot(ax + t * dx - f.center[0], az + t * dz - f.center[2]);
    if (dist < f.radius) {
      maxA = Math.max(maxA, (1 - dist / f.radius) * (f.radarAttenuation ?? 0.45));
    }
  }
  return clamp(maxA, 0, 1);
}

/**
 * Unified, pure-TS, zero-Three.js battle simulation kernel shared by:
 * - Acommander dataset collection & online RL (Colab multi-core Node workers)
 * - Scenario Editor "Quick Sim" panel (in-browser comparison)
 * - CI regression verification scripts
 */
export function runHeadlessBattle(
  doc: ScenarioDocument,
  options: HeadlessBattleOptions = {},
): HeadlessBattleResult {
  const tStart = typeof performance !== "undefined" ? performance.now() : Date.now();
  const seed = options.seed ?? doc.simulation.seed ?? 1337;
  const rng = makeRng(seed);
  const dt = Math.max(0.5, options.dtSeconds ?? 1.0);
  const maxDuration = options.maxDurationSeconds ?? Math.min(900, Math.max(240, doc.simulation.durationSeconds ?? 720));
  const mode: AcommanderMode = options.acommanderMode ?? "off";
  const blueProfile: BlueDefenseProfile = options.blueDefenseProfile ?? "standard";
  const unitsPerKm = resolveWorldUnitsPerKm(doc.simulation.worldUnitsPerKm);
  const scale = unitsPerKm / 10;

  const sovietEraKey = (doc.simulation.sovietCommandEra in SOVIET_COMMAND_ERAS
    ? doc.simulation.sovietCommandEra
    : "ntu-1980s") as SovietCommandEra;
  const sovietEra = SOVIET_COMMAND_ERAS[sovietEraKey];
  const datalinkEraKey = (doc.simulation.datalinkEra in DATALINK_ERAS
    ? doc.simulation.datalinkEra
    : "ntu-baseline") as DatalinkEra;
  const datalinkEra = DATALINK_ERAS[datalinkEraKey];
  const blueHasCec = datalinkEra.cecAvailable || blueProfile === "cec-enabled";

  const exclusionZones: AcommanderZoneConstraint[] = doc.zones
    .filter((z) => z.kind === "exclusion")
    .map((z) => ({ id: z.id, center: z.center, radius: z.radius, kind: "exclusion" }));
  const weatherFronts: AcommanderZoneConstraint[] = doc.zones
    .filter((z) => z.kind === "weather-front")
    .map((z) => ({ id: z.id, center: z.center, radius: z.radius, kind: "weather-front", radarAttenuation: z.weather?.radarAttenuation ?? 0.45 }));

  // Build entities from ScenarioDocument
  const ships: SimShip[] = [];
  const airs: SimAir[] = [];

  for (const force of doc.forces) {
    if (force.kind === "ship") {
      const f = force as ScenarioShipDefinition;
      const isTico = f.platformId === "ticonderoga";
      const isSlava = f.platformId === "slava-moskva";
      const hRad = (f.headingDeg * Math.PI) / 180;
      const spd = Math.max(0.2, (f.speedKnots || 14) * 0.05 * scale);
      const samMax = isTico
        ? (f.loadout?.["SM-2MR"] ?? 64)
        : isSlava
          ? (f.loadout?.["RIM-67"] ?? 32)
          : (f.loadout?.["SM-2ER"] ?? 48);
      const samChannels = isTico
        ? (blueProfile === "aggressive" ? 6 : 4)
        : isSlava
          ? 2
          : (blueProfile === "conservative" ? 2 : 3);
      const samReload = isTico ? 4.5 : 8.5; // CG-57 VLS high rate vs CGN-9 Mk 10 rail rhythm
      const surfAmmo = isSlava ? (f.loadout?.["surfaceStrike"] ?? 12) : 0;
      ships.push({
        id: f.id,
        side: f.side === "red" ? "red" : "blue",
        platformId: f.platformId,
        x: f.position[0],
        z: f.position[2],
        vx: Math.sin(hRad) * spd,
        vz: -Math.cos(hRad) * spd,
        headingRad: hRad,
        speed: spd,
        hull: isSlava ? 115 : isTico ? 105 : 100,
        maxHull: isSlava ? 115 : isTico ? 105 : 100,
        alive: true,
        radarHealth: 1,
        fireControlHealth: 1,
        radarSilent: f.radarState === "silent" || (f.side === "blue" && blueProfile === "radar-cautious" && !f.commandRoles.includes("otc")),
        ecmEnabled: Boolean(f.ecmEnabled),
        samAmmo: samMax,
        samChannels,
        samBusyUntil: new Array(samChannels).fill(0),
        samRange: (isTico ? 540 : isSlava ? 410 : 610) * scale,
        samSpeed: (isTico ? 14.5 : 12.8) * scale,
        samPkBase: (isTico ? 0.64 : isSlava ? 0.45 : 0.58) * (blueHasCec ? 1.15 : 1.0) / Math.max(0.95, samReload * 0.22),
        ciwsRate: isTico ? 0.24 : 0.16,
        surfaceAmmo: surfAmmo,
        surfaceRange: 760 * scale,
        surfaceSpeed: 9.2 * scale,
        surfaceReload: 6.5,
        surfaceCooldown: 0,
        surfaceDamage: 38,
        aiControl: f.aiControl ?? "acommander",
        observedSamDensity: 0,
        isCommand: f.formationRole === "command" || f.commandRoles.includes("otc"),
        lastEmittedAt: -999,
      });
    } else {
      const f = force as ScenarioAirFormationDefinition;
      const count = Math.max(1, f.count || 1);
      const isTu16 = f.platformId === "TU-16K";
      const isSead = f.platformId === "MIG-29A-SEAD";
      const isEscort = f.platformId === "MIG-29A" || f.platformId === "F-14A";
      const isAew = f.platformId === "E-2C" || f.platformId === "TU-126";
      const isA6 = f.platformId === "A-6E";
      const antiShipPerAc = isTu16 ? (f.loadout?.["KSR-5"] ?? 2) : isA6 ? (f.loadout?.["AGM-84A"] ?? 2) : 0;
      const armPerAc = isSead ? (f.loadout?.["Kh-31P-C"] ?? 2) : 0;
      const aaPerAc = isEscort ? 4 : 0;
      const lockedRole = f.mission === "aew" ? "aew" : f.mission === "egress" ? "egress" : f.mission === "return" ? "return" : "none";
      const speed = (isTu16 ? 2.4 : isAew ? 1.65 : isA6 ? 2.2 : 3.25) * scale;
      const weaponRange = (isTu16 ? 680 : isSead ? 520 : isA6 ? 420 : isEscort ? 320 : 0) * scale;
      const missileSpeed = (isTu16 ? 10.4 : isSead ? 14.2 : isA6 ? 7.8 : 13.0) * scale;
      airs.push({
        id: f.id,
        side: f.side === "red" ? "red" : "blue",
        platformId: f.platformId,
        mission: f.mission,
        count,
        initialCount: count,
        x: f.position[0],
        y: f.position[1] || f.altitude || 65,
        z: f.position[2],
        vx: 0,
        vz: 0,
        speed,
        health: count * 100,
        alive: true,
        antiShipAmmo: antiShipPerAc * count,
        maxAntiShipAmmo: Math.max(1, antiShipPerAc * count),
        armAmmo: armPerAc * count,
        maxArmAmmo: Math.max(1, armPerAc * count),
        aaAmmo: aaPerAc * count,
        maxAaAmmo: Math.max(1, aaPerAc * count),
        weaponRange,
        missileSpeed,
        launchCooldown: 0,
        radarSilent: f.radarState === "silent",
        weaponsHoldUntil: f.weaponsHoldUntil ?? 0,
        aiControl: f.aiControl ?? "acommander",
        lockedRole,
        roleCap: {
          antiShip: isTu16 || isA6 ? 1 : 0,
          sead: isSead ? 1 : 0,
          escort: isEscort ? 1 : 0,
          aew: isAew ? 1 : 0,
        },
        assignedTargetId: null,
        approachPoint: null,
        holdUntilTot: null,
        tactic: "commit",
        pendingSalvoTargetId: null,
        pendingSalvoRemaining: 0,
      });
    }
  }

  const blueShipsInitial = ships.filter((s) => s.side === "blue").length;
  const redShipsInitial = ships.filter((s) => s.side === "red").length;
  const blueAewInitial = airs.filter((a) => a.side === "blue" && a.roleCap.aew > 0).reduce((s, a) => s + a.count, 0);
  const blueCapInitial = airs.filter((a) => a.side === "blue" && a.roleCap.escort > 0).reduce((s, a) => s + a.count, 0);
  const redAirInitial = airs.filter((a) => a.side === "red").reduce((s, a) => s + a.count, 0);
  const redInitialTotal = redShipsInitial + redAirInitial;
  const blueInitialHull = ships.filter((s) => s.side === "blue").reduce((s, sh) => s + sh.maxHull, 0);

  const missiles: SimMissile[] = [];
  let missileSerial = 0;

  let antiShipLaunched = 0;
  let antiShipHits = 0;
  let seadLaunched = 0;
  let seadHits = 0;
  let samFired = 0;
  let samIntercepts = 0;
  let peakSimultaneousIncoming = 0;
  let fireControlSaturationSeconds = 0;
  let commanderDegradedSteps = 0;
  let commanderFogViolations = 0;
  let commanderConstraintViolations = 0;
  const impactTimes: number[] = [];
  const arrivalSpreadSamples: number[] = [];
  const trajectory: HeadlessTrajectoryStep[] = [];

  const acommander = new AcommanderRuntime(mode, options.acommanderWeights ?? null);
  const eraBaseReliability = sovietEraKey === "early-cold-war" ? 0.64 : sovietEraKey === "ocean-navy" ? 0.80 : sovietEraKey === "ntu-1980s" ? 0.88 : 0.92;
  const eraBaseDelay = sovietEraKey === "early-cold-war" ? 8.5 : sovietEraKey === "ocean-navy" ? 4.8 : sovietEraKey === "ntu-1980s" ? 2.8 : 1.9;
  const blueHasAewAlive = () => airs.some((a) => a.side === "blue" && a.alive && a.roleCap.aew > 0);
  const redHasAewAlive = () => airs.some((a) => a.side === "red" && a.alive && a.roleCap.aew > 0);
  const redCommandShip = ships.find((s) => s.side === "red" && s.isCommand) ?? ships.find((s) => s.side === "red") ?? null;

  // Classic C2 target selection cache (rotates/scatters instead of coordinated Joint TOT)
  let classicTargetCursor = 0;
  // Red-only track memory for finite-difference velocity estimation (never reads Blue entity vx/vz truth)
  const redTrackMemory = new Map<string, { x: number; y: number; z: number; time: number }>();

  const buildFogOfWarState = (time: number, commsReliability: number, commsDelaySeconds: number, swAtten: number): AcommanderFogOfWarState => {
    const redUnits: AcommanderRedUnitInput[] = [];
    for (const sh of ships) {
      if (sh.side !== "red" || !sh.alive) continue;
      redUnits.push({
        id: sh.id,
        kind: "ship",
        roleCapability: { antiShip: sh.surfaceAmmo > 0 ? 1 : 0, sead: 0, escort: 0, aew: 0 },
        position: [sh.x, 0, sh.z],
        velocity: [sh.vx, 0, sh.vz],
        maxWeaponRange: sh.surfaceRange,
        missileSpeed: sh.surfaceSpeed,
        antiShipAmmoRatio: sh.surfaceAmmo / 12,
        armAmmoRatio: 0,
        aaAmmoRatio: sh.samAmmo / 32,
        ammoCount: sh.surfaceAmmo,
        health: sh.hull / sh.maxHull,
        speed: sh.speed,
        radarSilent: sh.radarSilent,
        launcherReady: sh.surfaceCooldown <= 0 && sh.surfaceAmmo > 0,
        weaponsHoldUntil: 0,
        aiControl: sh.aiControl,
        lockedRole: "none",
      });
    }
    for (const ac of airs) {
      if (ac.side !== "red" || !ac.alive) continue;
      redUnits.push({
        id: ac.id,
        kind: "air",
        roleCapability: ac.roleCap,
        position: [ac.x, ac.y, ac.z],
        velocity: [ac.vx, 0, ac.vz],
        maxWeaponRange: ac.weaponRange,
        missileSpeed: ac.missileSpeed,
        antiShipAmmoRatio: ac.antiShipAmmo / ac.maxAntiShipAmmo,
        armAmmoRatio: ac.armAmmo / ac.maxArmAmmo,
        aaAmmoRatio: ac.aaAmmo / ac.maxAaAmmo,
        ammoCount: ac.antiShipAmmo + ac.armAmmo + ac.aaAmmo,
        health: ac.health / (ac.initialCount * 100),
        speed: ac.speed,
        radarSilent: ac.radarSilent,
        launcherReady: ac.launchCooldown <= 0 && (ac.antiShipAmmo > 0 || ac.armAmmo > 0 || ac.aaAmmo > 0),
        weaponsHoldUntil: ac.weaponsHoldUntil,
        aiControl: ac.aiControl,
        lockedRole: ac.lockedRole,
        formationId: ac.id,
      });
    }

    // STRICTLY Red-observed fog-of-war tracks (NO unemitted / hidden Blue truth!)
    const blueTracks: AcommanderBlueTrackInput[] = [];
    const hasRedAew = redHasAewAlive();
    const hasSat = sovietEra.uspekhAvailable || sovietEra.legendaAvailable;
    const redAliveShips = ships.filter((s) => s.side === "red" && s.alive);
    const redAliveAirs = airs.filter((a) => a.side === "red" && a.alive);
    const obsRange = (hasSat ? 1450 : hasRedAew ? 1050 : 720) * scale;

    for (const bShip of ships) {
      if (bShip.side !== "blue" || !bShip.alive) continue;
      let nearest = Infinity;
      for (const r of redAliveShips) nearest = Math.min(nearest, Math.hypot(bShip.x - r.x, bShip.z - r.z));
      for (const r of redAliveAirs) nearest = Math.min(nearest, Math.hypot(bShip.x - r.x, bShip.z - r.z));
      const emitting = !bShip.radarSilent && bShip.radarHealth > 0.1;
      const effectiveRange = emitting ? obsRange * 1.25 : obsRange * 0.65;
      if (nearest > effectiveRange) continue;
      const quality = clamp((1 - nearest / (effectiveRange * 1.35)) * (emitting ? 0.95 : 0.65) * (1 - swAtten * 0.3), 0.2, 0.98);
      const uncertainty = (1 - quality) * 45 * scale;
      const trackId = `TRK-${bShip.id}`;
      // Deterministic quantized estimate so no exact truth leaks
      const errX = Math.sin(bShip.id.length * 13.7 + Math.floor(time / 6)) * uncertainty * 0.45;
      const errZ = Math.cos(bShip.id.length * 7.3 + Math.floor(time / 6)) * uncertainty * 0.45;
      const obsX = bShip.x + errX;
      const obsZ = bShip.z + errZ;
      const prev = redTrackMemory.get(trackId);
      let estVx = 0;
      let estVz = 0;
      if (prev && time > prev.time) {
        const dtObs = Math.max(1e-3, time - prev.time);
        estVx = (obsX - prev.x) / dtObs;
        estVz = (obsZ - prev.z) / dtObs;
      }
      redTrackMemory.set(trackId, { x: obsX, y: 0, z: obsZ, time });
      blueTracks.push({
        trackId,
        estimatedPosition: [obsX, 0, obsZ],
        estimatedVelocity: [estVx, 0, estVz],
        classification: "ship",
        quality,
        uncertainty,
        esmStrength: emitting ? clamp(bShip.radarHealth * (bShip.platformId === "ticonderoga" ? 0.95 : 0.85), 0, 1) : 0.08,
        observedSamDensity: clamp(bShip.observedSamDensity, 0, 1),
        ageSeconds: emitting ? 1.5 : 8.0,
      });
    }

    for (const bAir of airs) {
      if (bAir.side !== "blue" || !bAir.alive) continue;
      let nearest = Infinity;
      for (const r of redAliveShips) nearest = Math.min(nearest, Math.hypot(bAir.x - r.x, bAir.z - r.z));
      for (const r of redAliveAirs) nearest = Math.min(nearest, Math.hypot(bAir.x - r.x, bAir.z - r.z));
      const detRange = (bAir.roleCap.aew > 0 ? 1150 : 760) * scale;
      if (nearest > detRange) continue;
      const quality = clamp(1 - nearest / (detRange * 1.3), 0.2, 0.92);
      const uncertainty = (1 - quality) * 32 * scale;
      const trackId = `TRK-${bAir.id}`;
      const bucket = Math.floor(time / 4);
      const obsX = bAir.x + Math.sin(bAir.id.length * 19.3 + bucket) * uncertainty * 0.45;
      const obsY = Math.max(10, bAir.y + Math.sin(bAir.id.length * 5.7 + bucket) * Math.min(18, uncertainty * 0.25));
      const obsZ = bAir.z + Math.cos(bAir.id.length * 11.1 + bucket) * uncertainty * 0.45;
      const prev = redTrackMemory.get(trackId);
      let estVx = 0;
      let estVz = 0;
      if (prev && time > prev.time) {
        const dtObs = Math.max(1e-3, time - prev.time);
        estVx = (obsX - prev.x) / dtObs;
        estVz = (obsZ - prev.z) / dtObs;
      }
      redTrackMemory.set(trackId, { x: obsX, y: obsY, z: obsZ, time });
      blueTracks.push({
        trackId,
        estimatedPosition: [obsX, obsY, obsZ],
        estimatedVelocity: [estVx, 0, estVz],
        classification: bAir.roleCap.aew > 0 ? "aew" : "aircraft",
        quality,
        uncertainty,
        esmStrength: bAir.roleCap.aew > 0 ? 0.95 : bAir.radarSilent ? 0.05 : 0.55,
        observedSamDensity: 0,
        ageSeconds: 2.0,
      });
    }

    const redAliveNow = ships.filter((s) => s.side === "red" && s.alive).length +
      airs.filter((a) => a.side === "red" && a.alive).reduce((s, a) => s + a.count, 0);
    const commandNodeAlive = redCommandShip ? redCommandShip.alive : redHasAewAlive() || redAliveShips.length > 0 || redAliveAirs.length > 0;
    const commandNodeHealth = redCommandShip ? redCommandShip.hull / redCommandShip.maxHull : 1.0;

    return {
      redUnits,
      blueTracks,
      context: {
        time,
        worldUnitsPerKm: unitsPerKm,
        commsReliability,
        commsDelaySeconds,
        commandNodeAlive,
        commandNodeHealth,
        spaceWeatherAttenuation: swAtten,
        eraIndex: sovietEra.rank,
        redForceRatio: redInitialTotal > 0 ? redAliveNow / redInitialTotal : 1,
        mode,
        exclusionZones,
        weatherFronts,
      },
    };
  };

  let simTime = 0;
  let lastDecisionAt = -10;
  let prevBlueHull = blueInitialHull;
  let prevRedAlive = redInitialTotal;
  const trackIdToEntityId = (trackId: string | null): string | null =>
    trackId && trackId.startsWith("TRK-") ? trackId.slice(4) : null;

  for (simTime = 0; simTime <= maxDuration; simTime += dt) {
    const sw = sampleSpaceWeather(doc.environment.spaceWeatherPresetId, simTime);
    const commsReliability = clamp(eraBaseReliability * sw.reliability, 0.04, 0.98);
    const commsDelay = eraBaseDelay * (1 + sw.attenuation * 1.4);

    // Decay observed SAM density
    for (const sh of ships) sh.observedSamDensity = Math.max(0, sh.observedSamDensity - 0.03 * dt);

    // Check termination
    const blueShipsNow = ships.filter((s) => s.side === "blue" && s.alive);
    const redShipsNow = ships.filter((s) => s.side === "red" && s.alive);
    const redAirNow = airs.filter((a) => a.side === "red" && a.alive);
    const redHasAmmo =
      redShipsNow.some((s) => s.surfaceAmmo > 0) ||
      redAirNow.some((a) => a.antiShipAmmo > 0 || a.armAmmo > 0 || a.aaAmmo > 0);
    const missilesInFlight = missiles.some((m) => m.alive && m.side === "red" && (m.kind === "ashm" || m.kind === "arm"));
    if (blueShipsNow.length === 0) break;
    if (redShipsNow.length === 0 && redAirNow.length === 0 && !missilesInFlight) break;
    if (!redHasAmmo && !missilesInFlight && simTime > 60) break;

    // 1. Red Command Layer: either Acommander (or MC override) OR Classic static C2
    const fogState = buildFogOfWarState(simTime, commsReliability, commsDelay, sw.attenuation);
    let activeOverride: AcommanderDirective | null = null;
    if (options.overrideDirective && simTime - lastDecisionAt >= 2.0) {
      lastDecisionAt = simTime;
      const raw = options.overrideDirective(fogState);
      if (raw) {
        const constrained = applyScenarioConstraints(raw, fogState);
        const audit = auditAcommanderInvariants(fogState, constrained.directive);
        commanderFogViolations += audit.fogViolations;
        commanderConstraintViolations += audit.constraintViolations;
        activeOverride = constrained.directive;
        if (options.recordTrajectory) {
          const curBlueHull = blueShipsNow.reduce((s, sh) => s + sh.hull, 0);
          const curRedAlive = redShipsNow.length + redAirNow.reduce((s, a) => s + a.count, 0);
          const stepReward = ((prevBlueHull - curBlueHull) * 0.6) - ((prevRedAlive - curRedAlive) * 0.0);
          prevBlueHull = curBlueHull;
          prevRedAlive = curRedAlive;
          trajectory.push({ time: simTime, state: fogState, directive: constrained.directive, reward: stepReward, returnToGo: 0 });
        }
      }
    } else if (mode !== "off") {
      acommander.update(fogState);
      const obs = acommander.observation(simTime);
      if (obs.degraded) commanderDegradedSteps++;
      if (options.recordTrajectory) {
        const issued = acommander.lastDirective();
        if (issued && Math.abs(issued.time - simTime) < 1e-3 && issued.orders.length > 0) {
          const audit = auditAcommanderInvariants(fogState, issued);
          commanderFogViolations += audit.fogViolations;
          commanderConstraintViolations += audit.constraintViolations;
          trajectory.push({ time: simTime, state: fogState, directive: issued, reward: 0, returnToGo: 0 });
        }
      }
    }

    // Helper: fetch effective order for a Red unit
    const getRedOrder = (unitId: string) => {
      if (activeOverride) return activeOverride.orders.find((o) => o.unitId === unitId);
      if (mode !== "off") return acommander.orderFor(unitId, simTime);
      return undefined;
    };

    // 2. Red Air movement & weapon release
    for (const ac of airs) {
      if (ac.side !== "red" || !ac.alive) continue;
      ac.launchCooldown = Math.max(0, ac.launchCooldown - dt);
      const order = ac.aiControl === "scripted" || ac.lockedRole !== "none" ? undefined : getRedOrder(ac.id);
      const targetEntityId = order ? trackIdToEntityId(order.targetTrackId) : null;
      const blueShipTarget = (targetEntityId ? blueShipsNow.find((s) => s.id === targetEntityId) : undefined)
        ?? (blueShipsNow.length > 0 ? blueShipsNow[mode === "off" ? (classicTargetCursor % blueShipsNow.length) : 0] : undefined);

      if (ac.lockedRole === "aew" || ac.lockedRole === "egress" || ac.lockedRole === "return") {
        // Patrol / non-offensive role untouched by Acommander
        continue;
      }

      if (ac.roleCap.antiShip > 0 && ac.antiShipAmmo > 0 && blueShipTarget) {
        const destX = order?.approachPoint ? order.approachPoint[0] : blueShipTarget.x;
        const destZ = order?.approachPoint ? order.approachPoint[2] : blueShipTarget.z;
        const dx = destX - ac.x;
        const dz = destZ - ac.z;
        const distDest = Math.hypot(dx, dz);
        const holdForTot = order?.holdFire || simTime < ac.weaponsHoldUntil;
        const moveScale = holdForTot && distDest < 45 * scale ? 0.25 : 1.0;
        if (distDest > 5) {
          ac.vx = (dx / distDest) * ac.speed * moveScale;
          ac.vz = (dz / distDest) * ac.speed * moveScale;
          ac.x += ac.vx * dt;
          ac.z += ac.vz * dt;
        }

        const distTarget = Math.hypot(blueShipTarget.x - ac.x, blueShipTarget.z - ac.z);
        const tof = distTarget / Math.max(1, ac.missileSpeed);
        const totReady = !order?.jointTotAt || simTime + tof >= order.jointTotAt - 2.0 || distTarget < ac.weaponRange * 0.45;
        const canFire =
          simTime >= ac.weaponsHoldUntil &&
          distTarget <= ac.weaponRange &&
          ac.launchCooldown <= 0 &&
          (!order?.holdFire || simTime >= ac.weaponsHoldUntil + 60) &&
          (mode === "off" || totReady);

        if (canFire) {
          const salvoSize = mode === "off"
            ? 1
            : mode === "tactical"
              ? Math.min(ac.antiShipAmmo, Math.max(2, Math.ceil(ac.count * 0.75)))
              : Math.min(ac.antiShipAmmo, ac.count);
          for (let s = 0; s < salvoSize; s++) {
            const target = mode === "off"
              ? blueShipsNow[(classicTargetCursor++) % blueShipsNow.length]
              : blueShipTarget;
            ac.antiShipAmmo--;
            antiShipLaunched++;
            const dT = Math.hypot(target.x - ac.x, target.z - ac.z);
            const axisAngle = Math.atan2(ac.z - target.z, ac.x - target.x);
            const pkPenalty = estimateWeatherAttenuation(ac.x, ac.z, target.x, target.z, weatherFronts) * 0.12;
            missiles.push({
              id: ++missileSerial,
              side: "red",
              kind: "ashm",
              shooterId: ac.id,
              targetId: target.id,
              x: ac.x,
              z: ac.z,
              speed: ac.missileSpeed,
              damage: 24,
              pk: clamp(0.76 - pkPenalty, 0.35, 0.9),
              alive: true,
              targetIsShip: true,
              launchedAt: simTime,
              eta: simTime + dT / Math.max(1, ac.missileSpeed),
              axisAngleRad: axisAngle,
              detectedByBlue: false,
              engagedByShipId: null,
              interceptAt: Infinity,
            });
          }
          ac.launchCooldown = mode === "off" ? 14 : mode === "ruthless" ? 7 : 9;
        }
      } else if (ac.roleCap.sead > 0 && ac.armAmmo > 0 && blueShipTarget) {
        const emTarget = blueShipsNow.find((s) => !s.radarSilent && s.radarHealth > 0.25) ?? blueShipTarget;
        const dx = emTarget.x - ac.x;
        const dz = emTarget.z - ac.z;
        const dist = Math.hypot(dx, dz);
        if (dist > ac.weaponRange * 0.72) {
          ac.vx = (dx / dist) * ac.speed;
          ac.vz = (dz / dist) * ac.speed;
          ac.x += ac.vx * dt;
          ac.z += ac.vz * dt;
        }
        const tof = dist / Math.max(1, ac.missileSpeed);
        const seadTotReady = !order?.jointTotAt || simTime + tof >= order.jointTotAt - 2.0;
        if (simTime >= ac.weaponsHoldUntil && dist <= ac.weaponRange && ac.launchCooldown <= 0 && (mode === "off" || seadTotReady)) {
          ac.armAmmo--;
          seadLaunched++;
          const axisAngle = Math.atan2(ac.z - emTarget.z, ac.x - emTarget.x);
          missiles.push({
            id: ++missileSerial,
            side: "red",
            kind: "arm",
            shooterId: ac.id,
            targetId: emTarget.id,
            x: ac.x,
            z: ac.z,
            speed: ac.missileSpeed,
            damage: 14,
            pk: emTarget.radarSilent ? 0.35 : 0.72,
            alive: true,
            targetIsShip: true,
            launchedAt: simTime,
            eta: simTime + dist / Math.max(1, ac.missileSpeed),
            axisAngleRad: axisAngle,
            detectedByBlue: false,
            engagedByShipId: null,
            interceptAt: Infinity,
          });
          ac.launchCooldown = mode === "off" ? 18 : 8;
        }
      } else if (ac.roleCap.escort > 0 && ac.aaAmmo > 0) {
        const blueAew = airs.find((a) => a.side === "blue" && a.alive && a.roleCap.aew > 0);
        const blueCap = airs.find((a) => a.side === "blue" && a.alive && a.roleCap.escort > 0);
        const target = (order?.tactic === "aew-hunt" && blueAew) ? blueAew : blueCap ?? blueAew;
        if (target) {
          const dx = target.x - ac.x;
          const dz = target.z - ac.z;
          const dist = Math.hypot(dx, dz);
          if (dist > ac.weaponRange * 0.65) {
            ac.vx = (dx / dist) * ac.speed;
            ac.vz = (dz / dist) * ac.speed;
            ac.x += ac.vx * dt;
            ac.z += ac.vz * dt;
          }
          if (simTime >= ac.weaponsHoldUntil && dist <= ac.weaponRange && ac.launchCooldown <= 0) {
            ac.aaAmmo--;
            ac.launchCooldown = 12;
            const hitProb = target.roleCap.aew > 0 ? 0.42 : 0.34;
            if (rng() < hitProb) {
              target.health -= 55;
              if (target.health <= (target.count - 1) * 100) {
                target.count = Math.max(0, target.count - 1);
                if (target.count === 0) target.alive = false;
              }
            }
          }
        }
      }
    }

    // 3. Red Surface ships launch anti-ship salvos (aligned to Joint TOT when Acommander active)
    for (const rShip of ships) {
      if (rShip.side !== "red" || !rShip.alive) continue;
      rShip.surfaceCooldown = Math.max(0, rShip.surfaceCooldown - dt);
      const order = rShip.aiControl === "scripted" ? undefined : getRedOrder(rShip.id);
      const targetEntityId = order ? trackIdToEntityId(order.targetTrackId) : null;
      const target = (targetEntityId ? blueShipsNow.find((s) => s.id === targetEntityId) : undefined)
        ?? blueShipsNow[mode === "off" ? (classicTargetCursor % Math.max(1, blueShipsNow.length)) : 0];
      if (!target || rShip.surfaceAmmo <= 0) continue;

      const dist = Math.hypot(target.x - rShip.x, target.z - rShip.z);
      if (dist > rShip.surfaceRange * 0.85) {
        rShip.vx = ((target.x - rShip.x) / dist) * rShip.speed;
        rShip.vz = ((target.z - rShip.z) / dist) * rShip.speed;
        rShip.x += rShip.vx * dt;
        rShip.z += rShip.vz * dt;
      }

      const tof = dist / Math.max(1, rShip.surfaceSpeed);
      const totReady = !order?.jointTotAt || simTime + tof >= order.jointTotAt - 2.0;
      if (dist <= rShip.surfaceRange && rShip.surfaceCooldown <= 0 && (mode === "off" || totReady)) {
        const salvo = mode === "off" ? 1 : Math.min(rShip.surfaceAmmo, mode === "ruthless" ? 4 : 3);
        for (let k = 0; k < salvo; k++) {
          rShip.surfaceAmmo--;
          antiShipLaunched++;
          const axisAngle = Math.atan2(rShip.z - target.z, rShip.x - target.x);
          missiles.push({
            id: ++missileSerial,
            side: "red",
            kind: "ashm",
            shooterId: rShip.id,
            targetId: target.id,
            x: rShip.x,
            z: rShip.z,
            speed: rShip.surfaceSpeed,
            damage: rShip.surfaceDamage,
            pk: 0.78,
            alive: true,
            targetIsShip: true,
            launchedAt: simTime,
            eta: simTime + dist / Math.max(1, rShip.surfaceSpeed),
            axisAngleRad: axisAngle,
            detectedByBlue: false,
            engagedByShipId: null,
            interceptAt: Infinity,
          });
        }
        rShip.surfaceCooldown = mode === "off" ? 22 : rShip.surfaceReload * 2.2;
      }
    }

    // 4. Blue CAP intercepting Red Air
    const blueAewMult = blueHasAewAlive() ? 1.28 : 1.0;
    for (const cap of airs) {
      if (cap.side !== "blue" || !cap.alive || cap.roleCap.escort <= 0 || cap.aaAmmo <= 0) continue;
      cap.launchCooldown = Math.max(0, cap.launchCooldown - dt);
      const redStrike = airs
        .filter((a) => a.side === "red" && a.alive && a.roleCap.aew <= 0)
        .sort((a, b) => Math.hypot(a.x - cap.x, a.z - cap.z) - Math.hypot(b.x - cap.x, b.z - cap.z))[0];
      if (!redStrike) continue;
      const dist = Math.hypot(redStrike.x - cap.x, redStrike.z - cap.z);
      if (dist > cap.weaponRange * 0.75) {
        cap.vx = ((redStrike.x - cap.x) / dist) * cap.speed;
        cap.vz = ((redStrike.z - cap.z) / dist) * cap.speed;
        cap.x += cap.vx * dt;
        cap.z += cap.vz * dt;
      }
      if (dist <= cap.weaponRange * blueAewMult && cap.launchCooldown <= 0) {
        cap.aaAmmo--;
        cap.launchCooldown = blueProfile === "aggressive" ? 8 : 12;
        if (rng() < (blueHasCec ? 0.42 : 0.34)) {
          redStrike.health -= 60;
          if (redStrike.health <= (redStrike.count - 1) * 100) {
            redStrike.count = Math.max(0, redStrike.count - 1);
            if (redStrike.count === 0) redStrike.alive = false;
          }
        }
      }
    }

    // 5. Blue Ship SAM Fire Control (models channel saturation & multi-axis overload!)
    const activeRedMissiles = missiles.filter((m) => m.alive && m.side === "red");
    const detectRangeBase = (blueHasAewAlive() ? 580 : 390) * scale;
    let blueChannelsTotal = 0;
    let blueChannelsBusy = 0;
    let incomingDetected = 0;

    for (const sh of blueShipsNow) {
      blueChannelsTotal += sh.samChannels;
      for (const busy of sh.samBusyUntil) if (busy > simTime) blueChannelsBusy++;
    }

    for (const m of activeRedMissiles) {
      const targetShip = ships.find((s) => s.id === m.targetId && s.alive);
      if (!targetShip) { m.alive = false; continue; }
      const d = Math.hypot(targetShip.x - m.x, targetShip.z - m.z);
      const stepDist = m.speed * dt;
      if (d <= stepDist) {
        // Missile reaches target!
        m.alive = false;
        if (m.engagedByShipId && simTime >= m.interceptAt) {
          // already handled below
        } else {
          // Terminal CIWS defense
          if (rng() < targetShip.ciwsRate) {
            samIntercepts++;
          } else if (rng() < m.pk) {
            impactTimes.push(simTime);
            if (m.kind === "arm") {
              seadHits++;
              targetShip.radarHealth = Math.max(0.1, targetShip.radarHealth - 0.42);
              targetShip.fireControlHealth = Math.max(0.2, targetShip.fireControlHealth - 0.28);
              targetShip.hull = Math.max(0, targetShip.hull - m.damage * 0.45);
            } else {
              antiShipHits++;
              targetShip.hull = Math.max(0, targetShip.hull - m.damage);
            }
            if (targetShip.hull <= 0) targetShip.alive = false;
          }
        }
        continue;
      }

      // Advance missile
      m.x += ((targetShip.x - m.x) / d) * stepDist;
      m.z += ((targetShip.z - m.z) / d) * stepDist;

      // Detection
      const weatherAtten = estimateWeatherAttenuation(targetShip.x, targetShip.z, m.x, m.z, weatherFronts);
      const effectiveDetect = detectRangeBase * targetShip.radarHealth * (1 - weatherAtten * 0.45);
      if (!m.detectedByBlue && d <= effectiveDetect) m.detectedByBlue = true;
      if (m.detectedByBlue) incomingDetected++;

      // Check existing SAM intercept
      if (m.engagedByShipId && simTime >= m.interceptAt) {
        const engShip = ships.find((s) => s.id === m.engagedByShipId);
        const pkMult = engShip ? engShip.fireControlHealth : 0.6;
        if (rng() < clamp((engShip?.samPkBase ?? 0.52) * pkMult, 0.2, 0.85)) {
          m.alive = false;
          samIntercepts++;
          continue;
        }
        m.engagedByShipId = null;
      }

      // Assign available Blue SAM channel (multi-axis arrivals reduce slew efficiency!)
      if (m.detectedByBlue && !m.engagedByShipId) {
        const eligibleShooters = blueShipsNow
          .filter((s) => (s.id === targetShip.id || blueHasCec || s.platformId === "ticonderoga") && s.samAmmo > 0 && s.fireControlHealth > 0.15)
          .sort((a, b) => Math.hypot(a.x - m.x, a.z - m.z) - Math.hypot(b.x - m.x, b.z - m.z));
        for (const shooter of eligibleShooters) {
          const distM = Math.hypot(shooter.x - m.x, shooter.z - m.z);
          if (distM > shooter.samRange) continue;
          const freeSlot = shooter.samBusyUntil.findIndex((u) => u <= simTime);
          if (freeSlot === -1) continue;
          const channelBusyBonus = shooter.platformId === "ticonderoga" ? 4.5 : 8.5;
          shooter.samBusyUntil[freeSlot] = simTime + channelBusyBonus / Math.max(0.4, shooter.fireControlHealth);
          shooter.samAmmo--;
          shooter.observedSamDensity = clamp(shooter.observedSamDensity + 0.22, 0, 1);
          samFired++;
          m.engagedByShipId = shooter.id;
          m.interceptAt = simTime + distM / Math.max(1, shooter.samSpeed + m.speed);
          blueChannelsBusy++;
          break;
        }
      }
    }

    if (incomingDetected > peakSimultaneousIncoming) peakSimultaneousIncoming = incomingDetected;
    if (blueChannelsTotal > 0 && blueChannelsBusy >= blueChannelsTotal) {
      fireControlSaturationSeconds += dt;
    }
  }

  // Compute burst density (max hits within any 3s sliding window)
  impactTimes.sort((a, b) => a - b);
  let peakArrivalBurst3s = 0;
  for (let i = 0; i < impactTimes.length; i++) {
    let cnt = 0;
    for (let j = i; j < impactTimes.length && impactTimes[j] - impactTimes[i] <= 3.0; j++) cnt++;
    if (cnt > peakArrivalBurst3s) peakArrivalBurst3s = cnt;
  }
  if (impactTimes.length >= 2) {
    arrivalSpreadSamples.push(impactTimes[impactTimes.length - 1] - impactTimes[0]);
  }

  // Final metrics
  const blueShipsAlive = ships.filter((s) => s.side === "blue" && s.alive).length;
  const blueHullNow = ships.filter((s) => s.side === "blue").reduce((s, sh) => s + Math.max(0, sh.hull), 0);
  const blueHullRemainingPct = blueInitialHull > 0 ? (blueHullNow / blueInitialHull) * 100 : 0;
  const blueDamageInflicted = Math.max(0, blueInitialHull - blueHullNow);
  const blueAewAlive = airs.filter((a) => a.side === "blue" && a.alive && a.roleCap.aew > 0).reduce((s, a) => s + a.count, 0);
  const blueCapAlive = airs.filter((a) => a.side === "blue" && a.alive && a.roleCap.escort > 0).reduce((s, a) => s + a.count, 0);
  const redShipsAlive = ships.filter((s) => s.side === "red" && s.alive).length;
  const redAirAlive = airs.filter((a) => a.side === "red" && a.alive).reduce((s, a) => s + a.count, 0);
  const redLosses = Math.max(0, redInitialTotal - (redShipsAlive + redAirAlive));
  const blueWin = blueShipsAlive > 0 && blueHullRemainingPct >= 65;
  const redWin = blueShipsAlive < blueShipsInitial || blueHullRemainingPct < 50;

  const compositeRedScore =
    (blueDamageInflicted * 1.0) +
    ((blueShipsInitial - blueShipsAlive) * 65) +
    ((blueAewInitial - blueAewAlive) * 35) +
    (antiShipHits * 18) +
    (seadHits * 14) +
    (fireControlSaturationSeconds * 2.5) +
    (peakSimultaneousIncoming * 6.0) -
    (redLosses * 9.0);

  // Backfill return-to-go on trajectory steps
  if (trajectory.length > 0) {
    const gamma = 0.98;
    let g = compositeRedScore;
    for (let i = trajectory.length - 1; i >= 0; i--) {
      trajectory[i].returnToGo = g;
      g = trajectory[i].reward + gamma * g;
    }
  }

  const simTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - tStart;
  return {
    metrics: {
      seed,
      scenarioId: doc.id,
      acommanderMode: mode,
      blueDefenseProfile: blueProfile,
      durationSeconds: simTime,
      blueShipsInitial,
      blueShipsAlive,
      blueHullRemainingPct,
      blueDamageInflicted,
      blueAewInitial,
      blueAewAlive,
      blueCapInitial,
      blueCapAlive,
      redShipsInitial,
      redShipsAlive,
      redAirInitial,
      redAirAlive,
      redLosses,
      antiShipLaunched,
      antiShipHits,
      seadLaunched,
      seadHits,
      samFired,
      samIntercepts,
      peakSimultaneousIncoming,
      peakArrivalBurst3s,
      fireControlSaturationSeconds,
      meanSalvoSpreadSeconds: arrivalSpreadSamples.length ? arrivalSpreadSamples[0] : 0,
      commanderDecisions: acommander.observation(simTime).decisionCount,
      commanderDegradedSteps,
      commanderFogViolations,
      commanderConstraintViolations,
      blueWin,
      redWin,
      compositeRedScore,
    },
    trajectory,
    simTimeMs,
  };
}

/**
 * Multi-seed comparison helper shared by the Scenario Editor Quick Sim panel
 * and CLI evaluation scripts.
 */
export function runHeadlessComparison(
  doc: ScenarioDocument,
  options: {
    seeds?: readonly number[];
    modes?: readonly AcommanderMode[];
    weights?: AcommanderWeights | null;
  } = {},
): HeadlessComparisonSummary[] {
  const seeds = options.seeds ?? [101, 202, 303, 404, 505];
  const modes = options.modes ?? (["off", "tactical", "ruthless"] as const);
  const summaries: HeadlessComparisonSummary[] = [];

  for (const mode of modes) {
    const runs = seeds.map((seed) =>
      runHeadlessBattle(doc, {
        seed,
        acommanderMode: mode,
        acommanderWeights: options.weights ?? null,
      }),
    );
    const n = Math.max(1, runs.length);
    const avg = (fn: (r: HeadlessBattleResult) => number) => runs.reduce((s, r) => s + fn(r), 0) / n;
    summaries.push({
      mode,
      runs: runs.length,
      blueSurvivalRatePct: avg((r) => (r.metrics.blueShipsInitial > 0 ? (r.metrics.blueShipsAlive / r.metrics.blueShipsInitial) * 100 : 0)),
      blueHullRemainingPct: avg((r) => r.metrics.blueHullRemainingPct),
      redWinRatePct: avg((r) => (r.metrics.redWin ? 100 : 0)),
      avgAntiShipHits: avg((r) => r.metrics.antiShipHits),
      avgSeadHits: avg((r) => r.metrics.seadHits),
      avgPeakIncoming: avg((r) => r.metrics.peakSimultaneousIncoming),
      avgPeakBurst3s: avg((r) => r.metrics.peakArrivalBurst3s),
      avgSaturationSeconds: avg((r) => r.metrics.fireControlSaturationSeconds),
      avgSalvoSpreadSeconds: avg((r) => r.metrics.meanSalvoSpreadSeconds),
      avgRedLosses: avg((r) => r.metrics.redLosses),
      avgCompositeRedScore: avg((r) => r.metrics.compositeRedScore),
      avgSimTimeMs: avg((r) => r.simTimeMs),
      totalFogViolations: runs.reduce((s, r) => s + r.metrics.commanderFogViolations, 0),
      totalConstraintViolations: runs.reduce((s, r) => s + r.metrics.commanderConstraintViolations, 0),
    });
  }
  return summaries;
}
