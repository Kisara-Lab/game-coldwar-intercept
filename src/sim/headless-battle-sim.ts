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
  AcommanderUnitOrder,
  AcommanderZoneConstraint,
} from "../acommander/types.js";
import { DATALINK_ERAS, type DatalinkEra } from "../datalink/era.js";
import type {
  ScenarioAirFormationDefinition,
  ScenarioDocument,
  ScenarioShipDefinition,
  ScenarioThreatWaveDefinition,
} from "../scenario-system/types.js";
import { resolveWorldUnitsPerKm } from "../scenario-system/world-scale.js";
import { SOVIET_COMMAND_ERAS, type SovietCommandEra } from "../soviet-c2/era.js";
import { SPACE_WEATHER_PRESETS } from "../space-weather/catalog.js";
import { retimeSpaceWeatherKeyframes } from "../space-weather/timeline-runtime.js";
import type { SpaceWeatherPhase, SpaceWeatherPreset, SpaceWeatherPresetId } from "../space-weather/types.js";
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

// Pure-TS mirror of src/air/catalog.ts weapon ranges & speeds (10 worldUnitsPerKm nominal scale)
// Verified against catalog.ts in scripts/verify-audit-172-184.mjs so this kernel stays zero-Three.js.
const WEAPON_SPECS = {
  "KSR-5": { minRange: 180, maxRange: 3000, speed: 10.4, damage: 48 },
  "Kh-31P-C": { minRange: 24, maxRange: 420, speed: 10.8, damage: 26 },
  "AGM-84A": { minRange: 25, maxRange: 430, speed: 6.2, damage: 22 },
  "AGM-88A": { minRange: 20, maxRange: 520, speed: 9.2, damage: 28 },
  "AGM-45A": { minRange: 18, maxRange: 260, speed: 8.5, damage: 18 },
  "P-500": { minRange: 40, maxRange: 1200, speed: 9.2, damage: 38 },
  "Kh-22": { minRange: 40, maxRange: 1400, speed: 11.5, damage: 44 },
  "AIM-54A": { minRange: 12, maxRange: 1380, speed: 19.0, damage: 72 },
  "AIM-54X-CEC": { minRange: 12, maxRange: 1450, speed: 19.0, damage: 72 },
  "AIM-7F": { minRange: 5, maxRange: 460, speed: 15.0, damage: 64 },
  "AIM-9L": { minRange: 2, maxRange: 115, speed: 12.0, damage: 58 },
  "AIM-9E": { minRange: 2, maxRange: 98, speed: 11.2, damage: 50 },
  "AIM-9B": { minRange: 2, maxRange: 80, speed: 10.5, damage: 44 },
  "R-27R": { minRange: 6, maxRange: 590, speed: 14.5, damage: 66 },
  "R-73": { minRange: 1.5, maxRange: 135, speed: 11.5, damage: 56 },
} as const;

const DEFAULT_AIR_LOADOUTS: Record<string, Readonly<Record<string, number>>> = {
  "F-14A": { "AIM-54A": 4, "AIM-7F": 2, "AIM-9L": 2 },
  "TU-16K": { "KSR-5": 1 },
  "A-6E": { "AGM-84A": 2 },
  "MIG-29A": { "R-27R": 4, "R-73": 2 },
  "MIG-29A-SEAD": { "Kh-31P-C": 2, "R-73": 2 },
  "E-2C": {},
  "TU-126": {},
};

const KNOWN_BLUE_SHIP_LOADOUT_KEYS = new Set([
  "SM-2ER",
  "SM-2MR",
  "RIM-67",
  "RIM-165",
  "ciws",
  "surfaceStrike",
]);

const KNOTS_TO_WORLD_SPEED_AT_10_UPKM = 0.005144;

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

function hashSeedStr(seed: number, value: string): number {
  let hash = (seed ^ 0x9e3779b9) >>> 0;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x85ebca6b) >>> 0;
    hash ^= hash >>> 13;
  }
  return hash >>> 0;
}

function seededDeploymentOffset(
  seed: number,
  groupId: string,
  center: readonly [number, number, number],
  radius: number,
  minFactor = 0.25,
  maxFactor = 0.9,
): [number, number, number] {
  const rng = makeRng(hashSeedStr(seed, `deployment:${groupId}`));
  const inner = Math.max(0, Math.min(1, minFactor));
  const outer = Math.max(inner, Math.min(1, maxFactor));
  const radialFactor = Math.sqrt(inner * inner + rng() * (outer * outer - inner * inner));
  const angle = rng() * Math.PI * 2;
  return [
    center[0] + Math.cos(angle) * radius * radialFactor,
    center[1],
    center[2] + Math.sin(angle) * radius * radialFactor,
  ];
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

interface SimShip {
  id: string;
  stableSlot: number;
  side: "blue" | "red";
  platformId: string;
  hasCecCapability: boolean;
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
  samAmmoByType: { sm2er: number; sm2mr: number; rim67: number; rim165: number };
  samChannels: number;
  samBusyUntil: number[];
  lastSlewAngleRad: number | null;
  samRange: number;
  samSpeed: number;
  samPkBase: number;
  ciwsAmmo: number;
  ciwsBurstRounds: number;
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
  failedRadar: boolean;
  failedFireControl: boolean;
}

interface SimAir {
  id: string;
  stableSlot: number;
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
  headingRad: number;
  speed: number;
  health: number;
  alive: boolean;
  antiShipAmmo: number;
  antiShipPerAc: number;
  maxAntiShipAmmo: number;
  armAmmo: number;
  armPerAc: number;
  maxArmAmmo: number;
  aaAmmo: number;
  aaPerAc: number;
  maxAaAmmo: number;
  weaponMinRange: number;
  weaponRange: number;
  aaMinRange: number;
  aaMaxRange: number;
  missileSpeed: number;
  missileDamage: number;
  launchCooldown: number;
  radarSilent: boolean;
  weaponsHoldUntil: number;
  launchZone?: { center: readonly [number, number, number]; radius: number };
  strikeWaveWindow?: readonly [number, number];
  aiControl: AcommanderAiControl;
  lockedRole: "none" | "aew" | "egress" | "return";
  roleCap: { antiShip: number; sead: number; escort: number; aew: number };
}

interface SimMissile {
  id: number;
  side: "blue" | "red";
  kind: "ashm" | "arm" | "sam" | "aam";
  shooterId: string;
  salvoKey: string;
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
  detectedByShipIds: Set<string>;
  engagedByShipId: string | null;
  interceptAt: number;
}

interface ScheduledWaveMissile {
  waveId: string;
  launchAt: number;
  threatId: string;
  side: "blue" | "red";
  source: "in-flight" | "surface-platform";
  sourcePlatformId?: string;
  origin: readonly [number, number, number];
  spread: number;
  index: number;
  launched: boolean;
}

function buildEffectiveSpaceWeather(doc: ScenarioDocument): SpaceWeatherPreset {
  const presetId = (doc.environment.spaceWeatherPresetId && doc.environment.spaceWeatherPresetId in SPACE_WEATHER_PRESETS
    ? doc.environment.spaceWeatherPresetId
    : "scenario-quiet") as SpaceWeatherPresetId;
  const base = SPACE_WEATHER_PRESETS[presetId];
  const phaseEvents = doc.timeline.filter((e) => e.type === "space-weather-phase");
  const windowEvents = doc.timeline.filter((e) => e.type === "comms-window");

  let keyframes = base.keyframes.map((k) => ({ ...k }));
  if (phaseEvents.length > 0) {
    try {
      keyframes = retimeSpaceWeatherKeyframes(
        base,
        phaseEvents.map((e) => ({ at: e.at, phase: e.value as SpaceWeatherPhase })),
        Math.max(1, doc.simulation.durationSeconds ?? base.durationSeconds),
      );
    } catch {
      // Unvalidated direct call with phase absent from preset: keep preset keyframes safely.
      keyframes = base.keyframes.map((k) => ({ ...k }));
    }
  }
  const communicationWindows =
    windowEvents.length > 0
      ? windowEvents.map((e) => ({
          start: e.at,
          end: e.at + (e.duration ?? 0),
          strength: Number(e.value),
        }))
      : (base.communicationWindows ?? []).map((w) => ({ ...w }));

  return {
    ...base,
    keyframes,
    communicationWindows,
    durationSeconds: Math.max(1, doc.simulation.durationSeconds ?? base.durationSeconds),
  };
}

function sampleEffectiveWeather(preset: SpaceWeatherPreset, time: number): { reliability: number; attenuation: number } {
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
  if (time < frames[0].at) {
    k0 = frames[0];
    k1 = frames[0];
  } else if (time > frames[frames.length - 1].at) {
    k0 = frames[frames.length - 1];
    k1 = frames[frames.length - 1];
  }
  const span = Math.max(1e-3, k1.at - k0.at);
  const t = clamp((time - k0.at) / span, 0, 1);
  let reliability =
    (k0.vhfUhfReliability + (k1.vhfUhfReliability - k0.vhfUhfReliability) * t) * 0.6 +
    (k0.satelliteReliability + (k1.satelliteReliability - k0.satelliteReliability) * t) * 0.4;
  const attenuation = k0.intensity + (k1.intensity - k0.intensity) * t;
  for (const win of preset.communicationWindows ?? []) {
    if (time >= win.start && time < win.end) {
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
    const r = Math.max(1e-3, f.radius);
    const t = lenSq > 1e-9 ? clamp(((f.center[0] - ax) * dx + (f.center[2] - az) * dz) / lenSq, 0, 1) : 0;
    const dist = Math.hypot(ax + t * dx - f.center[0], az + t * dz - f.center[2]);
    if (dist < r) {
      maxA = Math.max(maxA, (1 - dist / r) * (f.radarAttenuation ?? 0.45));
    }
  }
  return clamp(maxA, 0, 1);
}

/**
 * Exact quadratic closing-intercept solver (Q30):
 * Solves |(mPos + mVel*t) - sPos| = samSpeed * t for smallest positive t > 0.
 * Returns null if SAM cannot overtake or intercept before the missile reaches target.
 */
function solveInterceptTime(
  sx: number,
  sz: number,
  samSpeed: number,
  mx: number,
  mz: number,
  mvx: number,
  mvz: number,
  maxT: number,
): number | null {
  const rx = mx - sx;
  const rz = mz - sz;
  const a = mvx * mvx + mvz * mvz - samSpeed * samSpeed;
  const b = 2 * (rx * mvx + rz * mvz);
  const c = rx * rx + rz * rz;
  if (Math.abs(a) < 1e-9) {
    if (Math.abs(b) < 1e-9) return null;
    const t = -c / b;
    return t > 0 && t <= maxT ? t : null;
  }
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const sqrtD = Math.sqrt(disc);
  const t1 = (-b - sqrtD) / (2 * a);
  const t2 = (-b + sqrtD) / (2 * a);
  let best = Infinity;
  if (t1 > 0 && t1 <= maxT) best = Math.min(best, t1);
  if (t2 > 0 && t2 <= maxT) best = Math.min(best, t2);
  return Number.isFinite(best) ? best : null;
}

function defaultLoadoutNumber(loadout: Readonly<Record<string, number>> | undefined, key: string, fallback: number): number {
  if (!loadout || !(key in loadout)) return fallback;
  const val = Number(loadout[key]);
  return Number.isFinite(val) ? Math.max(0, val) : fallback;
}

function normalizeForcesOrder(forces: ScenarioDocument["forces"]): ScenarioDocument["forces"] {
  // E14: Always sort deterministically so JSON export/import round-trips never change simulation outcome.
  return [...forces].sort((a, b) => a.id.localeCompare(b.id));
}

function buildScheduledThreatMissiles(waves: readonly ScenarioThreatWaveDefinition[] | undefined): ScheduledWaveMissile[] {
  const list: ScheduledWaveMissile[] = [];
  if (!waves?.length) return list;
  for (const wave of waves) {
    if (wave.deferred) continue; // Deferred waves require an explicit activate-threat-wave trigger
    const count = Math.max(0, Math.floor(wave.count));
    for (let i = 0; i < count; i++) {
      list.push({
        waveId: wave.id,
        launchAt: Math.max(0, wave.firstLaunchAt) + i * Math.max(0, wave.intervalSeconds),
        threatId: wave.threatId,
        side: wave.side,
        source: wave.source,
        sourcePlatformId: wave.sourcePlatformId,
        origin: wave.origin,
        spread: wave.spread,
        index: i,
        launched: false,
      });
    }
  }
  return list.sort((a, b) => a.launchAt - b.launchAt || a.waveId.localeCompare(b.waveId) || a.index - b.index);
}

/**
 * Unified, pure-TS, zero-Three.js battle simulation kernel shared by:
 * - Acommander dataset collection & online RL (Colab multi-core Node workers)
 * - Scenario Editor "Quick Sim" panel (Web Worker in-browser comparison)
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
  // Q12: Respect document durationSeconds directly unless caller explicitly passes maxDurationSeconds.
  const docDuration = Number.isFinite(doc.simulation.durationSeconds) && doc.simulation.durationSeconds > 0
    ? doc.simulation.durationSeconds
    : 720;
  const maxDuration = options.maxDurationSeconds ?? docDuration;
  const mode: AcommanderMode = options.acommanderMode ?? "off";
  const blueProfile: BlueDefenseProfile = options.blueDefenseProfile ?? "standard";
  const unitsPerKm = resolveWorldUnitsPerKm(doc.simulation.worldUnitsPerKm);
  const scale = unitsPerKm / 10;
  const effectiveBlueAutoFire = doc.simulation.autoFire !== false;
  const failureRate = clamp(doc.simulation.failureRate ?? 0, 0, 1);

  const sovietEraKey = (doc.simulation.sovietCommandEra in SOVIET_COMMAND_ERAS
    ? doc.simulation.sovietCommandEra
    : "ntu-1980s") as SovietCommandEra;
  const sovietEra = SOVIET_COMMAND_ERAS[sovietEraKey];
  const datalinkEraKey = (doc.simulation.datalinkEra in DATALINK_ERAS
    ? doc.simulation.datalinkEra
    : "ntu-baseline") as DatalinkEra;
  const datalinkEra = DATALINK_ERAS[datalinkEraKey];
  const blueHasCec = datalinkEra.cecAvailable || blueProfile === "cec-enabled";
  const effectiveSpaceWeather = buildEffectiveSpaceWeather(doc);

  const exclusionZones: AcommanderZoneConstraint[] = doc.zones
    .filter((z) => z.kind === "exclusion")
    .map((z) => ({ id: z.id, center: z.center, radius: z.radius, kind: "exclusion" }));
  const weatherFrontsBase = doc.zones.filter((z) => z.kind === "weather-front");

  const getWeatherFrontsAt = (time: number): AcommanderZoneConstraint[] =>
    weatherFrontsBase.map((z) => {
      let cx = z.center[0];
      let cy = z.center[1];
      let cz = z.center[2];
      if (z.motion) {
        cx += z.motion.velocity[0] * time;
        cy += z.motion.velocity[1] * time;
        cz += z.motion.velocity[2] * time;
        if (z.motion.oscillation && z.motion.oscillation.periodSeconds > 0) {
          const osc = Math.sin((2 * Math.PI * time) / z.motion.oscillation.periodSeconds) * z.motion.oscillation.amplitude;
          cx += z.motion.oscillation.axis[0] * osc;
          cy += z.motion.oscillation.axis[1] * osc;
          cz += z.motion.oscillation.axis[2] * osc;
        }
      }
      return {
        id: z.id,
        center: [cx, cy, cz] as const,
        radius: z.radius,
        kind: "weather-front" as const,
        radarAttenuation: z.weather?.radarAttenuation ?? 0.45,
      };
    });

  // Build entities from canonically sorted ScenarioDocument forces (Q11: ignore neutral; E14: stable order)
  const ships: SimShip[] = [];
  const airs: SimAir[] = [];
  const unsupportedWeaponsSet = new Set<string>();
  const notes: string[] = [];
  let blueOffensiveNotSimulated = false;

  const sortedForces = normalizeForcesOrder(doc.forces);
  let shipSlot = 0;
  let airSlot = 0;

  for (const force of sortedForces) {
    // Q11: Filter out neutral entities identically to compiler.ts
    if (force.side === "neutral") continue;
    const side: "blue" | "red" = force.side === "red" ? "red" : "blue";

    if (force.kind === "ship") {
      const f = force as ScenarioShipDefinition;
      const isTico = f.platformId === "ticonderoga";
      const isSlava = f.platformId === "slava-moskva";
      const hRad = (f.headingDeg * Math.PI) / 180;
      // Q15: Respect speedKnots === 0 and align knot->world speed with live platforms/runtime.ts
      const rawKnots = Number.isFinite(f.speedKnots) ? Math.max(0, f.speedKnots) : 14;
      const spd = rawKnots * KNOTS_TO_WORLD_SPEED_AT_10_UPKM * scale;

      // Q27: Support ALL four Blue SAM types and report unsupported weapon keys
      if (f.loadout && side === "blue") {
        for (const key of Object.keys(f.loadout)) {
          if (!KNOWN_BLUE_SHIP_LOADOUT_KEYS.has(key) && (f.loadout[key] ?? 0) > 0) {
            unsupportedWeaponsSet.add(key);
          }
        }
      }
      const sm2er = defaultLoadoutNumber(f.loadout, "SM-2ER", isTico ? 0 : isSlava ? 0 : 8);
      const sm2mr = defaultLoadoutNumber(f.loadout, "SM-2MR", isTico ? 48 : isSlava ? 0 : 12);
      const rim67 = defaultLoadoutNumber(f.loadout, "RIM-67", isTico ? 0 : isSlava ? 32 : 6);
      const rim165 = defaultLoadoutNumber(f.loadout, "RIM-165", isTico ? 16 : isSlava ? 0 : 8);
      const samMax = sm2er + sm2mr + rim67 + rim165;
      const ciwsAmmo = defaultLoadoutNumber(f.loadout, "ciws", isTico ? 1500 : isSlava ? 1000 : 1200);
      const samChannels = isTico
        ? (blueProfile === "aggressive" ? 6 : 4)
        : isSlava
          ? 2
          : (blueProfile === "conservative" ? 2 : 3);
      const samReload = isTico ? 4.5 : 8.5;
      const surfAmmo = isSlava ? defaultLoadoutNumber(f.loadout, "surfaceStrike", 12) : 0;
      const hasBlueOffensive = side === "blue" && defaultLoadoutNumber(f.loadout, "surfaceStrike", 0) > 0;
      if (hasBlueOffensive) blueOffensiveNotSimulated = true;

      // Q17: Deterministic failure rolls when failureRate > 0
      const shipFailRng = makeRng(hashSeedStr(seed, `fail:${shipSlot}`));
      const failedRadar = side === "blue" && failureRate > 0 && shipFailRng() < failureRate * 0.45;
      const failedFireControl = side === "blue" && failureRate > 0 && shipFailRng() < failureRate * 0.45;

      ships.push({
        id: f.id,
        stableSlot: shipSlot++,
        side,
        platformId: f.platformId,
        // R21: Capability-based CEC check (by platformId/role, never regex on instance ID)
        hasCecCapability: isTico || f.commandRoles.includes("otc"),
        x: f.position[0],
        z: f.position[2],
        vx: Math.sin(hRad) * spd,
        vz: -Math.cos(hRad) * spd,
        headingRad: hRad,
        speed: spd,
        hull: isSlava ? 115 : isTico ? 105 : 100,
        maxHull: isSlava ? 115 : isTico ? 105 : 100,
        alive: true,
        radarHealth: failedRadar ? 0.1 : 1,
        fireControlHealth: failedFireControl ? 0.15 : 1,
        radarSilent: f.radarState === "silent" || (side === "blue" && blueProfile === "radar-cautious" && !f.commandRoles.includes("otc")),
        ecmEnabled: f.ecmEnabled !== false,
        samAmmo: samMax,
        samAmmoByType: { sm2er, sm2mr, rim67, rim165 },
        samChannels,
        samBusyUntil: new Array(samChannels).fill(0),
        lastSlewAngleRad: null,
        samRange: (isTico ? 540 : isSlava ? 410 : 610) * scale,
        samSpeed: (isTico ? 14.5 : 12.8) * scale,
        samPkBase: (isTico ? 0.64 : isSlava ? 0.45 : 0.58) * (blueHasCec ? 1.15 : 1.0) / Math.max(0.95, samReload * 0.22),
        ciwsAmmo,
        ciwsBurstRounds: 60,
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
        failedRadar,
        failedFireControl,
      });
    } else {
      const f = force as ScenarioAirFormationDefinition;
      const count = Math.max(1, f.count || 1);
      const isTu16 = f.platformId === "TU-16K";
      const isSead = f.platformId === "MIG-29A-SEAD";
      const isEscort = f.platformId === "MIG-29A" || f.platformId === "F-14A";
      const isAew = f.platformId === "E-2C" || f.platformId === "TU-126";
      const isA6 = f.platformId === "A-6E";

      if (side === "blue" && (f.mission === "anti-ship" || f.mission === "sead" || isA6)) {
        blueOffensiveNotSimulated = true;
      }

      // Q09: Deterministic deployment-zone placement matching compiler.ts
      let posX = f.position[0];
      let posY = f.position[1] || f.altitude || 65;
      let posZ = f.position[2];
      if (f.deployment) {
        const dz = doc.zones.find((z) => z.id === f.deployment!.zoneId);
        if (dz) {
          const placed = seededDeploymentOffset(
            seed,
            f.deployment.groupId ?? f.id,
            dz.center,
            dz.radius,
            f.deployment.minRadiusFactor,
            f.deployment.maxRadiusFactor,
          );
          posX = placed[0] + (f.deployment.offset?.[0] ?? 0);
          posY = f.altitude || placed[1] + (f.deployment.offset?.[1] ?? 0);
          posZ = placed[2] + (f.deployment.offset?.[2] ?? 0);
        }
      }

      // Q14: Share platform default loadouts with src/air/catalog.ts
      const defLoadout = DEFAULT_AIR_LOADOUTS[f.platformId] ?? {};
      const antiShipPerAc = isTu16
        ? defaultLoadoutNumber(f.loadout, "KSR-5", defLoadout["KSR-5"] ?? 1)
        : isA6
          ? defaultLoadoutNumber(f.loadout, "AGM-84A", defLoadout["AGM-84A"] ?? 2)
          : 0;
      const armPerAc = isSead
        ? defaultLoadoutNumber(f.loadout, "Kh-31P-C", defLoadout["Kh-31P-C"] ?? 2)
        : 0;
      // Q10: Respect explicit AA loadout (AIM-54A/AIM-54X-CEC/AIM-7F/AIM-9L/E/B or R-27R/R-73)
      const aaPerAc = isEscort
        ? f.platformId === "F-14A"
          ? defaultLoadoutNumber(f.loadout, "AIM-54A", defLoadout["AIM-54A"] ?? 0) +
            defaultLoadoutNumber(f.loadout, "AIM-54X-CEC", defLoadout["AIM-54X-CEC"] ?? 0) +
            defaultLoadoutNumber(f.loadout, "AIM-7F", defLoadout["AIM-7F"] ?? 0) +
            defaultLoadoutNumber(f.loadout, "AIM-9L", defLoadout["AIM-9L"] ?? 0) +
            defaultLoadoutNumber(f.loadout, "AIM-9E", defLoadout["AIM-9E"] ?? 0) +
            defaultLoadoutNumber(f.loadout, "AIM-9B", defLoadout["AIM-9B"] ?? 0)
          : defaultLoadoutNumber(f.loadout, "R-27R", defLoadout["R-27R"] ?? 0) +
            defaultLoadoutNumber(f.loadout, "R-73", defLoadout["R-73"] ?? 0)
        : 0;

      // Q28: Exact catalog weapon minRange/maxRange/speed
      const primaryWep = isTu16
        ? WEAPON_SPECS["KSR-5"]
        : isSead
          ? WEAPON_SPECS["Kh-31P-C"]
          : isA6
            ? WEAPON_SPECS["AGM-84A"]
            : f.platformId === "F-14A"
              ? WEAPON_SPECS["AIM-54A"]
              : f.platformId === "MIG-29A"
                ? WEAPON_SPECS["R-27R"]
                : null;
      const aaRangeMax = f.platformId === "F-14A"
        ? (defaultLoadoutNumber(f.loadout, "AIM-54X-CEC", defLoadout["AIM-54X-CEC"] ?? 0) > 0
            ? WEAPON_SPECS["AIM-54X-CEC"].maxRange
            : defaultLoadoutNumber(f.loadout, "AIM-54A", defLoadout["AIM-54A"] ?? 0) > 0
              ? WEAPON_SPECS["AIM-54A"].maxRange
              : defaultLoadoutNumber(f.loadout, "AIM-7F", defLoadout["AIM-7F"] ?? 0) > 0
                ? WEAPON_SPECS["AIM-7F"].maxRange
                : WEAPON_SPECS["AIM-9L"].maxRange) * scale
        : (isEscort ? WEAPON_SPECS["R-27R"].maxRange : 0) * scale;
      const aaRangeMin = (f.platformId === "F-14A" ? 2 : 1.5) * scale;

      // Q08: Wire launchZoneId & strikeWaveId constraints
      const launchZoneDef = f.launchZoneId
        ? doc.zones.find((z) => z.id === f.launchZoneId)
        : (f.mission === "anti-ship" || f.mission === "sead")
          ? doc.zones.find((z) => z.kind === "launch-corridor" && (!z.side || z.side === side))
          : undefined;
      const strikeWaveDef = f.strikeWaveId
        ? doc.strikeWaves?.find((w) => w.id === f.strikeWaveId)
        : undefined;

      const lockedRole = f.mission === "aew" ? "aew" : f.mission === "egress" ? "egress" : f.mission === "return" ? "return" : "none";
      const speed = (isTu16 ? 2.4 : isAew ? 1.65 : isA6 ? 2.2 : 3.25) * scale;
      const airHeadingRad = ((Number.isFinite(f.headingDeg) ? f.headingDeg : 0) * Math.PI) / 180;

      airs.push({
        id: f.id,
        stableSlot: airSlot++,
        side,
        platformId: f.platformId,
        mission: f.mission,
        count,
        initialCount: count,
        x: posX,
        y: posY,
        z: posZ,
        vx: 0,
        vz: 0,
        headingRad: airHeadingRad,
        speed,
        health: count * 100,
        alive: true,
        antiShipAmmo: antiShipPerAc * count,
        antiShipPerAc,
        maxAntiShipAmmo: Math.max(1, antiShipPerAc * count),
        armAmmo: armPerAc * count,
        armPerAc,
        maxArmAmmo: Math.max(1, armPerAc * count),
        aaAmmo: aaPerAc * count,
        aaPerAc,
        maxAaAmmo: Math.max(1, aaPerAc * count),
        weaponMinRange: (primaryWep?.minRange ?? 0) * scale,
        weaponRange: (primaryWep?.maxRange ?? 0) * scale,
        aaMinRange: aaRangeMin,
        aaMaxRange: aaRangeMax,
        missileSpeed: (primaryWep?.speed ?? 10) * scale,
        missileDamage: primaryWep?.damage ?? 24,
        launchCooldown: 0,
        radarSilent: f.radarState === "silent",
        weaponsHoldUntil: f.weaponsHoldUntil ?? 0,
        launchZone: launchZoneDef ? { center: launchZoneDef.center, radius: launchZoneDef.radius } : undefined,
        strikeWaveWindow: strikeWaveDef?.plannedLaunchWindow,
        aiControl: f.aiControl ?? "acommander",
        lockedRole,
        roleCap: {
          antiShip: isTu16 || isA6 ? 1 : 0,
          sead: isSead ? 1 : 0,
          escort: isEscort ? 1 : 0,
          aew: isAew ? 1 : 0,
        },
      });
    }
  }

  // Q01: Build scheduled threat-wave missiles so scenarios with threatWaves (e.g. default 3-missile defense) simulate properly.
  const scheduledThreatMissiles = buildScheduledThreatMissiles(doc.threatWaves);
  const unhandledThreatWaves = (doc.threatWaves ?? []).filter((w) => w.deferred).length;
  if (blueOffensiveNotSimulated) {
    notes.push("Blue offensive anti-ship/SEAD strikes are not simulated in Quick Sim.");
  }
  if (!effectiveBlueAutoFire) {
    notes.push("Blue autoFire is disabled: Blue ships hold SAM/CIWS fire.");
  }
  if (unsupportedWeaponsSet.size > 0) {
    notes.push(`Unsupported Blue loadout keys ignored: ${[...unsupportedWeaponsSet].join(", ")}`);
  }

  const blueShipsInitial = ships.filter((s) => s.side === "blue").length;
  const redShipsInitial = ships.filter((s) => s.side === "red").length;
  const blueAewInitial = airs.filter((a) => a.side === "blue" && a.roleCap.aew > 0).reduce((s, a) => s + a.count, 0);
  const blueCapInitial = airs.filter((a) => a.side === "blue" && a.roleCap.escort > 0).reduce((s, a) => s + a.count, 0);
  const redAirInitial = airs.filter((a) => a.side === "red").reduce((s, a) => s + a.count, 0);
  const redInitialTotal = redShipsInitial + redAirInitial;
  const blueInitialHull = ships.filter((s) => s.side === "blue").reduce((s, sh) => s + sh.maxHull, 0);

  if (blueShipsInitial === 0) {
    notes.push("No Blue ships present: hull-damage win criteria not applicable.");
  }

  const missiles: SimMissile[] = [];
  let missileSerial = 0;

  let antiShipLaunched = 0;
  let antiShipHits = 0;
  let seadLaunched = 0;
  let seadHits = 0;
  let samFired = 0;
  let samIntercepts = 0;
  let ciwsIntercepts = 0;
  let peakSimultaneousIncoming = 0;
  let peakInFlightIncoming = 0;
  let fireControlSaturationSeconds = 0;
  let commanderDegradedSteps = 0;
  let commanderFogViolations = 0;
  let commanderConstraintViolations = 0;
  const impactTimes: number[] = [];
  const salvoImpactTimes = new Map<string, number[]>();
  const salvoLaunchTimes = new Map<string, number[]>();
  const trajectory: HeadlessTrajectoryStep[] = [];

  const acommander = new AcommanderRuntime(mode, options.acommanderWeights ?? null);
  // Q19: Respect Soviet command era capability (early-cold-war lacks fleetCommandAvailable -> degraded)
  const eraBaseReliability = !sovietEra.fleetCommandAvailable
    ? 0.08
    : sovietEraKey === "ocean-navy"
      ? 0.80
      : sovietEraKey === "ntu-1980s"
        ? 0.88
        : 0.92;
  const eraBaseDelay = sovietEraKey === "early-cold-war" ? 8.5 : sovietEraKey === "ocean-navy" ? 4.8 : sovietEraKey === "ntu-1980s" ? 2.8 : 1.9;
  const blueHasAewAlive = () => airs.some((a) => a.side === "blue" && a.alive && a.roleCap.aew > 0 && !a.radarSilent);
  const redHasAewAlive = () => airs.some((a) => a.side === "red" && a.alive && a.roleCap.aew > 0);
  const redCommandShip = ships.find((s) => s.side === "red" && s.isCommand) ?? ships.find((s) => s.side === "red") ?? null;

  let classicTargetCursor = 0;
  const redTrackMemory = new Map<string, { x: number; y: number; z: number; time: number }>();

  // T02/T03: Persistent override order queue respecting comms delay & degradation (no interleaving with default Acommander)
  const overridePending: Array<{ order: AcommanderUnitOrder; deliverAt: number; seq: number }> = [];
  const overrideActive = new Map<string, { order: AcommanderUnitOrder; seq: number }>();
  let overrideSeq = 0;
  let overrideDecisions = 0;

  const recordSalvoLaunch = (salvoKey: string, t: number) => {
    const arr = salvoLaunchTimes.get(salvoKey);
    if (arr) arr.push(t);
    else salvoLaunchTimes.set(salvoKey, [t]);
  };
  const recordSalvoImpact = (salvoKey: string, t: number) => {
    impactTimes.push(t);
    const arr = salvoImpactTimes.get(salvoKey);
    if (arr) arr.push(t);
    else salvoImpactTimes.set(salvoKey, [t]);
  };

  const buildFogOfWarState = (
    time: number,
    commsReliability: number,
    commsDelaySeconds: number,
    swAtten: number,
    weatherFronts: readonly AcommanderZoneConstraint[],
  ): AcommanderFogOfWarState => {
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
      const quality = clamp((1 - nearest / Math.max(1e-3, effectiveRange * 1.35)) * (emitting ? 0.95 : 0.65) * (1 - swAtten * 0.3), 0.2, 0.98);
      const uncertainty = (1 - quality) * 45 * scale;
      const trackId = `TRK-${bShip.id}`;
      // Q33: Use stable slot index & seed instead of entity ID string length
      const errBucket = Math.floor(time / 6);
      const errX = Math.sin((seed % 997) * 0.01 + bShip.stableSlot * 13.7 + errBucket) * uncertainty * 0.45;
      const errZ = Math.cos((seed % 997) * 0.01 + bShip.stableSlot * 7.3 + errBucket) * uncertainty * 0.45;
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
      const detRange = (bAir.roleCap.aew > 0 && !bAir.radarSilent ? 1150 : 760) * scale;
      if (nearest > detRange) continue;
      const quality = clamp(1 - nearest / Math.max(1e-3, detRange * 1.3), 0.2, 0.92);
      const uncertainty = (1 - quality) * 32 * scale;
      const trackId = `TRK-${bAir.id}`;
      // Q33: Stable slot index instead of entity ID string length
      const bucket = Math.floor(time / 4);
      const obsX = bAir.x + Math.sin((seed % 997) * 0.01 + bAir.stableSlot * 19.3 + bucket) * uncertainty * 0.45;
      const obsY = Math.max(10 * scale, bAir.y + Math.sin((seed % 997) * 0.01 + bAir.stableSlot * 5.7 + bucket) * Math.min(18 * scale, uncertainty * 0.25));
      const obsZ = bAir.z + Math.cos((seed % 997) * 0.01 + bAir.stableSlot * 11.1 + bucket) * uncertainty * 0.45;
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
        // Q32: Respect radarSilent on AEW as well as fighters
        esmStrength: bAir.radarSilent ? 0.08 : bAir.roleCap.aew > 0 ? 0.95 : 0.55,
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
  const trackIdToEntityId = (trackId: string | null): string | null =>
    trackId && trackId.startsWith("TRK-") ? trackId.slice(4) : null;

  const isInsideLaunchZone = (ac: SimAir): boolean => {
    if (!ac.launchZone) return true;
    const d = Math.hypot(ac.x - ac.launchZone.center[0], ac.z - ac.launchZone.center[2]);
    return d <= ac.launchZone.radius;
  };

  const isInsideStrikeWaveWindow = (ac: SimAir, time: number): boolean => {
    if (!ac.strikeWaveWindow) return true;
    return time >= ac.strikeWaveWindow[0] && time <= ac.strikeWaveWindow[1];
  };

  const damageAirFormation = (target: SimAir, dmg: number) => {
    target.health -= dmg;
    const newCount = target.health <= 0 ? 0 : Math.ceil(target.health / 100);
    if (newCount < target.count) {
      // Q16: Remove lost aircraft ammo immediately when formation takes attrition
      target.count = Math.max(0, newCount);
      target.antiShipAmmo = Math.min(target.antiShipAmmo, target.count * target.antiShipPerAc);
      target.armAmmo = Math.min(target.armAmmo, target.count * target.armPerAc);
      target.aaAmmo = Math.min(target.aaAmmo, target.count * target.aaPerAc);
      if (target.count === 0) target.alive = false;
    }
  };

  let lastExecutedTime = 0;
  for (simTime = 0; simTime <= maxDuration; simTime += dt) {
    lastExecutedTime = simTime;
    const sw = sampleEffectiveWeather(effectiveSpaceWeather, simTime);
    const weatherFronts = getWeatherFrontsAt(simTime);
    const commsReliability = clamp(eraBaseReliability * sw.reliability, 0.04, 0.98);
    const commsDelay = eraBaseDelay * (1 + sw.attenuation * 1.4);

    // Decay observed SAM density
    for (const sh of ships) sh.observedSamDensity = Math.max(0, sh.observedSamDensity - 0.03 * dt);

    // Q01: Spawn due threat-wave missiles
    const blueShipsAliveNow = ships.filter((s) => s.side === "blue" && s.alive);
    for (const wm of scheduledThreatMissiles) {
      if (wm.launched || wm.launchAt > simTime) continue;
      wm.launched = true;
      if (wm.side !== "red" || blueShipsAliveNow.length === 0) continue;
      let ox = wm.origin[0];
      let oz = wm.origin[2];
      if (wm.source === "surface-platform") {
        const srcShip = wm.sourcePlatformId
          ? ships.find((s) => s.id === wm.sourcePlatformId && s.alive)
          : ships.find((s) => s.side === "red" && s.alive);
        if (!srcShip) continue;
        ox = srcShip.x;
        oz = srcShip.z;
      } else {
        const spreadOffset = (wm.index - 0.5) * wm.spread * 0.25;
        ox += spreadOffset;
      }
      const target = blueShipsAliveNow[wm.index % blueShipsAliveNow.length];
      const spec = wm.threatId in WEAPON_SPECS
        ? WEAPON_SPECS[wm.threatId as keyof typeof WEAPON_SPECS]
        : WEAPON_SPECS["P-500"];
      const dist = Math.hypot(target.x - ox, target.z - oz);
      const salvoKey = `wave:${wm.waveId}`;
      antiShipLaunched++;
      recordSalvoLaunch(salvoKey, simTime);
      missiles.push({
        id: ++missileSerial,
        side: "red",
        kind: "ashm",
        shooterId: wm.sourcePlatformId ?? wm.waveId,
        salvoKey,
        targetId: target.id,
        x: ox,
        z: oz,
        speed: spec.speed * scale,
        damage: spec.damage,
        pk: 0.78,
        alive: true,
        targetIsShip: true,
        launchedAt: simTime,
        eta: simTime + dist / Math.max(1e-4, spec.speed * scale),
        axisAngleRad: Math.atan2(oz - target.z, ox - target.x),
        detectedByBlue: false,
        detectedByShipIds: new Set(),
        engagedByShipId: null,
        interceptAt: Infinity,
      });
    }

    // Q15: Integrate Blue ship kinematics
    for (const bShip of blueShipsAliveNow) {
      if (bShip.speed > 0) {
        bShip.x += bShip.vx * dt;
        bShip.z += bShip.vz * dt;
      }
    }

    // Check termination
    const blueShipsNow = ships.filter((s) => s.side === "blue" && s.alive);
    const redShipsNow = ships.filter((s) => s.side === "red" && s.alive);
    const redAirNow = airs.filter((a) => a.side === "red" && a.alive);
    const pendingWaves = scheduledThreatMissiles.some((wm) => !wm.launched && wm.side === "red");
    const redHasAmmo =
      redShipsNow.some((s) => s.surfaceAmmo > 0) ||
      redAirNow.some((a) => a.antiShipAmmo > 0 || a.armAmmo > 0 || a.aaAmmo > 0);
    const missilesInFlight = missiles.some((m) => m.alive && m.side === "red" && (m.kind === "ashm" || m.kind === "arm"));
    if (blueShipsNow.length === 0) break;
    if (redShipsNow.length === 0 && redAirNow.length === 0 && !missilesInFlight && !pendingWaves) break;
    if (!redHasAmmo && !missilesInFlight && !pendingWaves && simTime > 60) break;

    // 1. Red Command Layer: strict controller ownership (T02) + C2 queue/blackout (T03)
    const fogState = buildFogOfWarState(simTime, commsReliability, commsDelay, sw.attenuation, weatherFronts);
    const observedTrackById = new Map(fogState.blueTracks.map((t) => [t.trackId, t]));
    const isC2Degraded = !fogState.context.commandNodeAlive || fogState.context.commandNodeHealth <= 0.05 || commsReliability < 0.15;

    if (options.overrideDirective) {
      // Deliver queued override orders matching AcommanderRuntime queue semantics
      const aliveRedIds = new Set(fogState.redUnits.map((u) => u.id));
      for (const [uid, entry] of overrideActive) {
        if (!aliveRedIds.has(uid) || simTime > entry.order.expiresAt) overrideActive.delete(uid);
      }
      if (isC2Degraded) {
        commanderDegradedSteps++;
        overridePending.length = 0;
        overrideActive.clear();
      } else {
        const due = overridePending.filter((p) => p.deliverAt <= simTime).sort((a, b) => a.seq - b.seq);
        for (let i = overridePending.length - 1; i >= 0; i--) {
          if (overridePending[i].deliverAt <= simTime) overridePending.splice(i, 1);
        }
        for (const entry of due) {
          if (!aliveRedIds.has(entry.order.unitId) || simTime > entry.order.expiresAt) continue;
          const prev = overrideActive.get(entry.order.unitId);
          if (prev && prev.seq > entry.seq) continue;
          overrideActive.set(entry.order.unitId, { order: { ...entry.order, deliveredAt: simTime }, seq: entry.seq });
        }

        if (simTime - lastDecisionAt >= 2.0) {
          lastDecisionAt = simTime;
          const raw = options.overrideDirective(fogState);
          if (raw) {
            const constrained = applyScenarioConstraints(raw, fogState);
            const audit = auditAcommanderInvariants(fogState, constrained.directive);
            commanderFogViolations += audit.fogViolations;
            commanderConstraintViolations += audit.constraintViolations;
            overrideDecisions++;
            for (const ord of constrained.directive.orders) {
              const deliverAt = simTime + Math.max(0, commsDelay);
              overridePending.push({ order: ord, deliverAt, seq: ++overrideSeq });
            }
            if (options.recordTrajectory && constrained.directive.orders.length > 0) {
              const curBlueHull = blueShipsNow.reduce((s, sh) => s + sh.hull, 0);
              const stepReward = (prevBlueHull - curBlueHull) * 0.6;
              prevBlueHull = curBlueHull;
              trajectory.push({ time: simTime, state: fogState, directive: constrained.directive, reward: stepReward, returnToGo: 0 });
            }
          }
        }
      }
    } else if (mode !== "off") {
      acommander.update(fogState);
      const obs = acommander.observation(simTime);
      if (obs.degraded) commanderDegradedSteps++;
      // Q26: Always audit invariants whenever Acommander issues a new directive, regardless of recordTrajectory
      const issued = acommander.lastDirective();
      if (issued && Math.abs(issued.time - simTime) < 1e-3 && issued.orders.length > 0) {
        const audit = auditAcommanderInvariants(fogState, issued);
        commanderFogViolations += audit.fogViolations;
        commanderConstraintViolations += audit.constraintViolations;
        if (options.recordTrajectory) {
          const curBlueHull = blueShipsNow.reduce((s, sh) => s + sh.hull, 0);
          const stepReward = (prevBlueHull - curBlueHull) * 0.6;
          prevBlueHull = curBlueHull;
          trajectory.push({ time: simTime, state: fogState, directive: issued, reward: stepReward, returnToGo: 0 });
        }
      }
    }

    const getRedOrder = (unitId: string): AcommanderUnitOrder | undefined => {
      if (options.overrideDirective) {
        const entry = overrideActive.get(unitId);
        return entry && simTime <= entry.order.expiresAt ? entry.order : undefined;
      }
      if (mode !== "off") return acommander.orderFor(unitId, simTime);
      return undefined;
    };

    // Helper: pick an observed Blue ship track strictly from fogState (Q06: zero omniscience leak).
    // Returns estimated track position for maneuvering/range/aiming; physical SimShip is used only by ID at impact settlement.
    const observedBlueShipTracks = fogState.blueTracks.filter((t) => t.classification === "ship");
    type ObservedShipRef = { ship: SimShip; estX: number; estZ: number; trackId: string };
    const resolveObservedShip = (order: AcommanderUnitOrder | undefined, useCursor: boolean): ObservedShipRef | undefined => {
      if (order?.targetTrackId && observedTrackById.has(order.targetTrackId)) {
        const track = observedTrackById.get(order.targetTrackId)!;
        if (track.classification === "ship") {
          const id = trackIdToEntityId(track.trackId);
          const match = id ? blueShipsNow.find((s) => s.id === id) : undefined;
          if (match) {
            return { ship: match, estX: track.estimatedPosition[0], estZ: track.estimatedPosition[2], trackId: track.trackId };
          }
        }
      }
      if (observedBlueShipTracks.length === 0) return undefined;
      const pickTrack = useCursor
        ? observedBlueShipTracks[classicTargetCursor % observedBlueShipTracks.length]
        : observedBlueShipTracks[0];
      const pickId = trackIdToEntityId(pickTrack.trackId);
      const match = pickId ? blueShipsNow.find((s) => s.id === pickId) : undefined;
      return match
        ? { ship: match, estX: pickTrack.estimatedPosition[0], estZ: pickTrack.estimatedPosition[2], trackId: pickTrack.trackId }
        : undefined;
    };

    // 2. Red Air movement & weapon release
    for (const ac of airs) {
      if (ac.side !== "red" || !ac.alive) continue;
      ac.launchCooldown = Math.max(0, ac.launchCooldown - dt);
      if (ac.lockedRole === "aew" || ac.lockedRole === "egress" || ac.lockedRole === "return") {
        continue;
      }

      // Q03: Scripted units strictly follow baseline (off) rules — no global mode boosts!
      const isScripted = ac.aiControl === "scripted";
      const unitMode: AcommanderMode = isScripted ? "off" : mode;
      const order = isScripted ? undefined : getRedOrder(ac.id);
      const blueShipTarget = resolveObservedShip(order, unitMode === "off");

      // Q06: When no Blue ship track is observed yet, ingress along initial heading instead of stalling or peeking truth.
      if (!blueShipTarget && (ac.roleCap.antiShip > 0 || ac.roleCap.sead > 0) && ac.speed > 0 && (ac.antiShipAmmo > 0 || ac.armAmmo > 0)) {
        const dest = order?.approachPoint;
        if (dest) {
          const dx = dest[0] - ac.x;
          const dz = dest[2] - ac.z;
          const d = Math.hypot(dx, dz);
          if (d > Math.max(1e-3, 0.5 * unitsPerKm)) {
            ac.vx = (dx / d) * ac.speed;
            ac.vz = (dz / d) * ac.speed;
            ac.x += ac.vx * dt;
            ac.z += ac.vz * dt;
          }
        } else {
          ac.vx = Math.sin(ac.headingRad) * ac.speed;
          ac.vz = -Math.cos(ac.headingRad) * ac.speed;
          ac.x += ac.vx * dt;
          ac.z += ac.vz * dt;
        }
        continue;
      }

      if (ac.roleCap.antiShip > 0 && ac.antiShipAmmo > 0 && blueShipTarget) {
        const destX = order?.approachPoint ? order.approachPoint[0] : blueShipTarget.estX;
        const destZ = order?.approachPoint ? order.approachPoint[2] : blueShipTarget.estZ;
        const dx = destX - ac.x;
        const dz = destZ - ac.z;
        const distDest = Math.hypot(dx, dz);
        const holdForTot = Boolean(order?.holdFire) || simTime < ac.weaponsHoldUntil;
        const moveScale = holdForTot && distDest < 45 * scale ? 0.25 : 1.0;
        if (distDest > Math.max(1e-3, 0.5 * unitsPerKm)) {
          ac.vx = (dx / distDest) * ac.speed * moveScale;
          ac.vz = (dz / distDest) * ac.speed * moveScale;
          ac.x += ac.vx * dt;
          ac.z += ac.vz * dt;
        }

        const distTarget = Math.hypot(blueShipTarget.estX - ac.x, blueShipTarget.estZ - ac.z);
        const tof = distTarget / Math.max(1e-4, ac.missileSpeed);
        const totReady = !order?.jointTotAt || simTime + tof >= order.jointTotAt - 2.5 || distTarget < ac.weaponRange * 0.45;
        // Q04: Strictly honor holdFire without +60 bypass; Q08: launchZone & strikeWave window; Q28: minRange..maxRange
        const canFire =
          simTime >= ac.weaponsHoldUntil &&
          !order?.holdFire &&
          isInsideLaunchZone(ac) &&
          isInsideStrikeWaveWindow(ac, simTime) &&
          distTarget >= ac.weaponMinRange &&
          distTarget <= ac.weaponRange &&
          ac.launchCooldown <= 0 &&
          (unitMode === "off" || totReady);

        if (canFire) {
          const salvoSize = unitMode === "off"
            ? 1
            : unitMode === "tactical"
              ? Math.min(ac.antiShipAmmo, Math.max(2, Math.ceil(ac.count * 0.75)))
              : Math.min(ac.antiShipAmmo, ac.count);
          const salvoKey = `${ac.id}:${Math.floor(simTime / 4)}`;
          for (let s = 0; s < salvoSize; s++) {
            const target = unitMode === "off"
              ? (resolveObservedShip(undefined, true) ?? blueShipTarget)
              : blueShipTarget;
            if (unitMode === "off") classicTargetCursor++;
            if (!observedTrackById.has(target.trackId)) commanderFogViolations++;
            ac.antiShipAmmo--;
            antiShipLaunched++;
            recordSalvoLaunch(salvoKey, simTime);
            const dT = Math.hypot(target.estX - ac.x, target.estZ - ac.z);
            const axisAngle = Math.atan2(ac.z - target.estZ, ac.x - target.estX);
            const pkPenalty = estimateWeatherAttenuation(ac.x, ac.z, target.estX, target.estZ, weatherFronts) * 0.12;
            missiles.push({
              id: ++missileSerial,
              side: "red",
              kind: "ashm",
              shooterId: ac.id,
              salvoKey,
              targetId: target.ship.id,
              x: ac.x,
              z: ac.z,
              speed: ac.missileSpeed,
              damage: Math.min(ac.missileDamage, 24),
              pk: clamp(0.76 - pkPenalty, 0.35, 0.9),
              alive: true,
              targetIsShip: true,
              launchedAt: simTime,
              eta: simTime + dT / Math.max(1e-4, ac.missileSpeed),
              axisAngleRad: axisAngle,
              detectedByBlue: false,
              detectedByShipIds: new Set(),
              engagedByShipId: null,
              interceptAt: Infinity,
            });
          }
          ac.launchCooldown = unitMode === "off" ? 14 : unitMode === "ruthless" ? 7 : 9;
        }
      } else if (ac.roleCap.sead > 0 && ac.armAmmo > 0) {
        // Q29: SEAD strictly requires an observed emitting Blue ship track — NO fallback to silent ships!
        const emittingTarget: ObservedShipRef | undefined = (() => {
          if (blueShipTarget && !blueShipTarget.ship.radarSilent && blueShipTarget.ship.radarHealth > 0.25) return blueShipTarget;
          for (const t of observedBlueShipTracks) {
            if (t.esmStrength <= 0.15) continue;
            const id = trackIdToEntityId(t.trackId);
            const s = id ? blueShipsNow.find((b) => b.id === id) : undefined;
            if (s && !s.radarSilent && s.radarHealth > 0.25) {
              return { ship: s, estX: t.estimatedPosition[0], estZ: t.estimatedPosition[2], trackId: t.trackId };
            }
          }
          return undefined;
        })();
        if (!emittingTarget) continue;
        const dx = emittingTarget.estX - ac.x;
        const dz = emittingTarget.estZ - ac.z;
        const dist = Math.hypot(dx, dz);
        if (dist > ac.weaponRange * 0.72) {
          ac.vx = (dx / dist) * ac.speed;
          ac.vz = (dz / dist) * ac.speed;
          ac.x += ac.vx * dt;
          ac.z += ac.vz * dt;
        }
        const tof = dist / Math.max(1e-4, ac.missileSpeed);
        const seadTotReady = !order?.jointTotAt || simTime + tof >= order.jointTotAt - 2.0;
        // Q04: honor holdFire; Q08: launchZone & strikeWave window; Q28: exact catalog range
        if (
          simTime >= ac.weaponsHoldUntil &&
          !order?.holdFire &&
          isInsideLaunchZone(ac) &&
          isInsideStrikeWaveWindow(ac, simTime) &&
          dist >= ac.weaponMinRange &&
          dist <= ac.weaponRange &&
          ac.launchCooldown <= 0 &&
          (unitMode === "off" || seadTotReady)
        ) {
          ac.armAmmo--;
          seadLaunched++;
          const salvoKey = `${ac.id}:${Math.floor(simTime / 4)}`;
          recordSalvoLaunch(salvoKey, simTime);
          const axisAngle = Math.atan2(ac.z - emittingTarget.estZ, ac.x - emittingTarget.estX);
          missiles.push({
            id: ++missileSerial,
            side: "red",
            kind: "arm",
            shooterId: ac.id,
            salvoKey,
            targetId: emittingTarget.ship.id,
            x: ac.x,
            z: ac.z,
            speed: ac.missileSpeed,
            damage: 14,
            pk: 0.72,
            alive: true,
            targetIsShip: true,
            launchedAt: simTime,
            eta: simTime + dist / Math.max(1e-4, ac.missileSpeed),
            axisAngleRad: axisAngle,
            detectedByBlue: false,
            detectedByShipIds: new Set(),
            engagedByShipId: null,
            interceptAt: Infinity,
          });
          ac.launchCooldown = unitMode === "off" ? 18 : 8;
        }
      } else if (ac.roleCap.escort > 0 && ac.aaAmmo > 0) {
        const observedAirTracks = fogState.blueTracks.filter((t) => t.classification === "aew" || t.classification === "aircraft");
        const orderAir = order?.targetTrackId && observedTrackById.get(order.targetTrackId);
        const targetTrack =
          (orderAir && (orderAir.classification === "aew" || orderAir.classification === "aircraft") ? orderAir : undefined) ??
          (order?.tactic === "aew-hunt" ? observedAirTracks.find((t) => t.classification === "aew") : undefined) ??
          observedAirTracks[0];
        const targetId = targetTrack ? trackIdToEntityId(targetTrack.trackId) : null;
        const target = targetId ? airs.find((a) => a.side === "blue" && a.alive && a.id === targetId) : undefined;
        if (target) {
          const dx = target.x - ac.x;
          const dz = target.z - ac.z;
          const dist = Math.hypot(dx, dz);
          if (dist > ac.aaMaxRange * 0.65) {
            ac.vx = (dx / dist) * ac.speed;
            ac.vz = (dz / dist) * ac.speed;
            ac.x += ac.vx * dt;
            ac.z += ac.vz * dt;
          }
          // Q04: honor holdFire on escort too
          if (
            simTime >= ac.weaponsHoldUntil &&
            !order?.holdFire &&
            dist >= ac.aaMinRange &&
            dist <= ac.aaMaxRange &&
            ac.launchCooldown <= 0
          ) {
            ac.aaAmmo--;
            ac.launchCooldown = 12;
            const hitProb = target.roleCap.aew > 0 ? 0.42 : 0.34;
            if (rng() < hitProb) damageAirFormation(target, 55);
          }
        }
      }
    }

    // 3. Red Surface ships launch anti-ship salvos (Q03 scripted baseline, Q04 holdFire, Q06 fog-of-war)
    for (const rShip of ships) {
      if (rShip.side !== "red" || !rShip.alive) continue;
      rShip.surfaceCooldown = Math.max(0, rShip.surfaceCooldown - dt);
      const isScripted = rShip.aiControl === "scripted";
      const unitMode: AcommanderMode = isScripted ? "off" : mode;
      const order = isScripted ? undefined : getRedOrder(rShip.id);
      const target = resolveObservedShip(order, unitMode === "off");
      if (!target) {
        // Q06: Advance along initial heading while blind (never steering toward unobserved Blue ships).
        if (rShip.speed > 0) {
          rShip.vx = Math.sin(rShip.headingRad) * rShip.speed;
          rShip.vz = -Math.cos(rShip.headingRad) * rShip.speed;
          rShip.x += rShip.vx * dt;
          rShip.z += rShip.vz * dt;
        }
        continue;
      }
      if (rShip.surfaceAmmo <= 0) continue;

      const dist = Math.hypot(target.estX - rShip.x, target.estZ - rShip.z);
      if (dist > rShip.surfaceRange * 0.85 && rShip.speed > 0) {
        rShip.vx = ((target.estX - rShip.x) / dist) * rShip.speed;
        rShip.vz = ((target.estZ - rShip.z) / dist) * rShip.speed;
        rShip.x += rShip.vx * dt;
        rShip.z += rShip.vz * dt;
      }

      const tof = dist / Math.max(1e-4, rShip.surfaceSpeed);
      const totReady = !order?.jointTotAt || simTime + tof >= order.jointTotAt - 2.5 || dist < rShip.surfaceRange * 0.55;
      if (dist <= rShip.surfaceRange && rShip.surfaceCooldown <= 0 && !order?.holdFire && (unitMode === "off" || totReady)) {
        const salvo = unitMode === "off" ? 1 : Math.min(rShip.surfaceAmmo, unitMode === "ruthless" ? 4 : 3);
        const salvoKey = `${rShip.id}:${Math.floor(simTime / 4)}`;
        for (let k = 0; k < salvo; k++) {
          const tShip = unitMode === "off" ? (resolveObservedShip(undefined, true) ?? target) : target;
          if (unitMode === "off") classicTargetCursor++;
          rShip.surfaceAmmo--;
          antiShipLaunched++;
          recordSalvoLaunch(salvoKey, simTime);
          const axisAngle = Math.atan2(rShip.z - tShip.estZ, rShip.x - tShip.estX);
          missiles.push({
            id: ++missileSerial,
            side: "red",
            kind: "ashm",
            shooterId: rShip.id,
            salvoKey,
            targetId: tShip.ship.id,
            x: rShip.x,
            z: rShip.z,
            speed: rShip.surfaceSpeed,
            damage: rShip.surfaceDamage,
            pk: 0.78,
            alive: true,
            targetIsShip: true,
            launchedAt: simTime,
            eta: simTime + dist / Math.max(1e-4, rShip.surfaceSpeed),
            axisAngleRad: axisAngle,
            detectedByBlue: false,
            detectedByShipIds: new Set(),
            engagedByShipId: null,
            interceptAt: Infinity,
          });
        }
        rShip.surfaceCooldown = unitMode === "off" ? 22 : rShip.surfaceReload * 2.2;
      }
    }

    // 4. Blue CAP intercepting Red Air (Q10: check mission, weaponsHoldUntil, actual ammo)
    const blueAewMult = blueHasAewAlive() ? 1.28 : 1.0;
    for (const cap of airs) {
      if (cap.side !== "blue" || !cap.alive || cap.roleCap.escort <= 0 || cap.aaAmmo <= 0) continue;
      if (cap.lockedRole === "return" || cap.lockedRole === "egress" || cap.lockedRole === "aew") continue;
      if (cap.mission !== "cap" && cap.mission !== "intercept" && cap.mission !== "escort") continue;
      cap.launchCooldown = Math.max(0, cap.launchCooldown - dt);
      const redStrike = airs
        .filter((a) => a.side === "red" && a.alive && a.roleCap.aew <= 0)
        .sort((a, b) => Math.hypot(a.x - cap.x, a.z - cap.z) - Math.hypot(b.x - cap.x, b.z - cap.z))[0];
      if (!redStrike) continue;
      const dist = Math.hypot(redStrike.x - cap.x, redStrike.z - cap.z);
      if (dist > cap.aaMaxRange * 0.75) {
        cap.vx = ((redStrike.x - cap.x) / dist) * cap.speed;
        cap.vz = ((redStrike.z - cap.z) / dist) * cap.speed;
        cap.x += cap.vx * dt;
        cap.z += cap.vz * dt;
      }
      if (simTime >= cap.weaponsHoldUntil && dist >= cap.aaMinRange && dist <= cap.aaMaxRange * blueAewMult && cap.launchCooldown <= 0) {
        cap.aaAmmo--;
        cap.launchCooldown = blueProfile === "aggressive" ? 8 : 12;
        if (rng() < (blueHasCec ? 0.42 : 0.34)) damageAirFormation(redStrike, 60);
      }
    }

    // 5. Blue Ship SAM Fire Control (Q02, Q13, Q17, Q22, Q24, Q30, Q31, R21)
    const activeRedMissiles = missiles.filter((m) => m.alive && m.side === "red");
    const detectRangeBase = (blueHasAewAlive() ? 580 : 390) * scale;
    let blueChannelsTotal = 0;
    let blueChannelsBusy = 0;
    let incomingDetected = 0;
    const inFlightIncoming = activeRedMissiles.length;
    if (inFlightIncoming > peakInFlightIncoming) peakInFlightIncoming = inFlightIncoming;

    for (const sh of ships) {
      if (sh.side !== "blue" || !sh.alive) continue;
      blueChannelsTotal += sh.samChannels;
      for (const busy of sh.samBusyUntil) if (busy > simTime) blueChannelsBusy++;
    }

    for (const m of activeRedMissiles) {
      const targetShip = ships.find((s) => s.id === m.targetId && s.alive);
      if (!targetShip) { m.alive = false; continue; }
      const d = Math.hypot(targetShip.x - m.x, targetShip.z - m.z);
      const stepDist = m.speed * dt;

      // Q02: Evaluate pending SAM intercept FIRST before declaring missile arrival/impact!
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

      if (d <= stepDist) {
        m.alive = false;
        // Q13/Q17: Respect autoFire and CIWS ammo, separate ciwsIntercepts from samIntercepts
        const canCiws = effectiveBlueAutoFire && targetShip.ciwsAmmo >= targetShip.ciwsBurstRounds;
        if (canCiws) {
          targetShip.ciwsAmmo -= targetShip.ciwsBurstRounds;
          if (rng() < targetShip.ciwsRate) {
            ciwsIntercepts++;
            continue;
          }
        }
        // Q17: ECM reduces hit probability
        const ecmMult = targetShip.ecmEnabled ? 0.82 : 1.0;
        if (rng() < m.pk * ecmMult) {
          recordSalvoImpact(m.salvoKey, simTime);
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
        continue;
      }

      // Advance missile
      const mvx = ((targetShip.x - m.x) / d) * m.speed;
      const mvz = ((targetShip.z - m.z) / d) * m.speed;
      m.x += mvx * dt;
      m.z += mvz * dt;

      // Per-ship current-tick detection (Q17: silent radar limits self-detection; clear stale detections every tick)
      const dAfter = Math.hypot(targetShip.x - m.x, targetShip.z - m.z);
      m.detectedByShipIds.clear();
      for (const bShip of blueShipsNow) {
        if (!bShip.alive) continue;
        const shipWeatherAtten = estimateWeatherAttenuation(bShip.x, bShip.z, m.x, m.z, weatherFronts);
        const shipActiveFactor = bShip.radarSilent ? 0.14 : bShip.radarHealth;
        const shipEffectiveDetect = detectRangeBase * shipActiveFactor * (1 - shipWeatherAtten * 0.45);
        const dShip = Math.hypot(bShip.x - m.x, bShip.z - m.z);
        if (dShip <= shipEffectiveDetect) {
          m.detectedByShipIds.add(bShip.id);
        }
      }
      m.detectedByBlue = m.detectedByShipIds.size > 0;
      if (m.detectedByBlue) incomingDetected++;

      // Assign available Blue SAM channel (Q17 autoFire, Q22 multi-axis slew penalty, Q30 real intercept solver, Q31 re-check alive)
      if (effectiveBlueAutoFire && m.detectedByBlue && !m.engagedByShipId) {
        // Require a live, actively emitting, CEC-capable ship holding a current-tick detection AND working space-weather link (independent of Soviet C2 era).
        const hasQualifyingCecTrack =
          blueHasCec &&
          sw.reliability >= 0.15 &&
          [...m.detectedByShipIds].some((detId) => {
            const det = ships.find((s) => s.id === detId);
            return Boolean(det && det.alive && det.hasCecCapability && !det.radarSilent && det.radarHealth > 0.2);
          });
        const eligibleShooters = ships
          .filter((s) =>
            s.side === "blue" &&
            s.alive &&
            (m.detectedByShipIds.has(s.id) || (hasQualifyingCecTrack && s.hasCecCapability)) &&
            s.samAmmo > 0 &&
            !s.radarSilent &&
            s.fireControlHealth > 0.15,
          )
          .sort((a, b) => Math.hypot(a.x - m.x, a.z - m.z) - Math.hypot(b.x - m.x, b.z - m.z));

        const timeToImpact = dAfter / Math.max(1e-4, m.speed);
        for (const shooter of eligibleShooters) {
          const freeSlot = shooter.samBusyUntil.findIndex((u) => u <= simTime);
          if (freeSlot === -1) continue;
          const tIntercept = solveInterceptTime(
            shooter.x,
            shooter.z,
            shooter.samSpeed,
            m.x,
            m.z,
            mvx,
            mvz,
            timeToImpact,
          );
          if (tIntercept === null) continue;
          // Verify intercept point is actually inside shooter SAM range (Q30)
          const ix = m.x + mvx * tIntercept;
          const iz = m.z + mvz * tIntercept;
          if (Math.hypot(ix - shooter.x, iz - shooter.z) > shooter.samRange) continue;

          // Q22: Multi-axis bearing slew penalty when switching between wide arrival axes
          const bearingRad = Math.atan2(iz - shooter.z, ix - shooter.x);
          let slewPenalty = 0;
          if (shooter.lastSlewAngleRad !== null) {
            let delta = Math.abs(bearingRad - shooter.lastSlewAngleRad);
            if (delta > Math.PI) delta = 2 * Math.PI - delta;
            slewPenalty = (delta / Math.PI) * 3.5;
          }
          shooter.lastSlewAngleRad = bearingRad;

          const channelBusyBase = shooter.platformId === "ticonderoga" ? 4.5 : 8.5;
          shooter.samBusyUntil[freeSlot] = simTime + (channelBusyBase + slewPenalty) / Math.max(0.4, shooter.fireControlHealth);
          // Decrement specific SAM magazine counter
          if (shooter.samAmmoByType.sm2er > 0) shooter.samAmmoByType.sm2er--;
          else if (shooter.samAmmoByType.sm2mr > 0) shooter.samAmmoByType.sm2mr--;
          else if (shooter.samAmmoByType.rim67 > 0) shooter.samAmmoByType.rim67--;
          else if (shooter.samAmmoByType.rim165 > 0) shooter.samAmmoByType.rim165--;
          shooter.samAmmo--;
          shooter.observedSamDensity = clamp(shooter.observedSamDensity + 0.22, 0, 1);
          samFired++;
          m.engagedByShipId = shooter.id;
          m.interceptAt = simTime + tIntercept;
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

  // Q23: Compute intra-salvo spread separately for launches and impacts
  const meanSpreadOf = (groups: Map<string, number[]>): number => {
    const spreads: number[] = [];
    for (const times of groups.values()) {
      if (times.length >= 2) {
        const mn = Math.min(...times);
        const mx = Math.max(...times);
        spreads.push(mx - mn);
      }
    }
    return spreads.length ? spreads.reduce((a, b) => a + b, 0) / spreads.length : 0;
  };
  const meanLaunchSpreadSeconds = meanSpreadOf(salvoLaunchTimes);
  const meanImpactSpreadSeconds = meanSpreadOf(salvoImpactTimes);

  // Final metrics (Q01/Q05: strictly mutually exclusive 3-state physical hull-damage outcome)
  const blueShipsAlive = ships.filter((s) => s.side === "blue" && s.alive).length;
  const blueHullNow = ships.filter((s) => s.side === "blue").reduce((s, sh) => s + Math.max(0, sh.hull), 0);
  const blueHullRemainingPct = blueInitialHull > 0 ? (blueHullNow / blueInitialHull) * 100 : 100;
  const blueDamageInflicted = Math.max(0, blueInitialHull - blueHullNow);
  const blueAewAlive = airs.filter((a) => a.side === "blue" && a.alive && a.roleCap.aew > 0).reduce((s, a) => s + a.count, 0);
  const blueCapAlive = airs.filter((a) => a.side === "blue" && a.alive && a.roleCap.escort > 0).reduce((s, a) => s + a.count, 0);
  const redShipsAlive = ships.filter((s) => s.side === "red" && s.alive).length;
  const redAirAlive = airs.filter((a) => a.side === "red" && a.alive).reduce((s, a) => s + a.count, 0);
  const redLosses = Math.max(0, redInitialTotal - (redShipsAlive + redAirAlive));

  let redWin = false;
  let blueWin = false;
  let draw = false;
  if (blueShipsInitial > 0) {
    redWin = blueShipsAlive < blueShipsInitial || blueHullRemainingPct < 50;
    blueWin = !redWin && blueShipsAlive > 0 && blueHullRemainingPct >= 65;
    draw = !redWin && !blueWin;
  }

  const effectivePeakIncoming = Math.max(peakSimultaneousIncoming, peakInFlightIncoming);
  const compositeRedScore =
    (blueDamageInflicted * 1.0) +
    ((blueShipsInitial - blueShipsAlive) * 65) +
    ((blueAewInitial - blueAewAlive) * 35) +
    (antiShipHits * 18) +
    (seadHits * 14) +
    (fireControlSaturationSeconds * 2.5) +
    (effectivePeakIncoming * 6.0) -
    (redLosses * 9.0);

  if (trajectory.length > 0) {
    const gamma = 0.98;
    let g = compositeRedScore;
    for (let i = trajectory.length - 1; i >= 0; i--) {
      trajectory[i].returnToGo = g;
      g = trajectory[i].reward + gamma * g;
    }
  }

  const simTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - tStart;
  const commanderDecisions = options.overrideDirective
    ? overrideDecisions
    : acommander.observation(lastExecutedTime).decisionCount;

  return {
    metrics: {
      seed,
      scenarioId: doc.id,
      acommanderMode: mode,
      blueDefenseProfile: blueProfile,
      durationSeconds: lastExecutedTime,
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
      ciwsIntercepts,
      peakSimultaneousIncoming,
      peakInFlightIncoming,
      peakArrivalBurst3s,
      fireControlSaturationSeconds,
      meanSalvoSpreadSeconds: meanImpactSpreadSeconds,
      meanLaunchSpreadSeconds,
      meanImpactSpreadSeconds,
      commanderDecisions,
      commanderDegradedSteps,
      commanderFogViolations,
      commanderConstraintViolations,
      blueWin,
      redWin,
      draw,
      compositeRedScore,
      outcomeCriteriaLabel: "Blue hull damage (Red Win: >=1 sunk or hull <50%; Blue Win: hull >=65%)",
      effectiveBlueAutoFire,
      blueOffensiveNotSimulated,
      unhandledThreatWaves,
      unsupportedWeapons: [...unsupportedWeaponsSet],
      notes,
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
    const allNotes = [...new Set(runs.flatMap((r) => r.metrics.notes ?? []))];
    summaries.push({
      mode,
      runs: runs.length,
      blueSurvivalRatePct: avg((r) => (r.metrics.blueShipsInitial > 0 ? (r.metrics.blueShipsAlive / r.metrics.blueShipsInitial) * 100 : 0)),
      blueHullRemainingPct: avg((r) => r.metrics.blueHullRemainingPct),
      redWinRatePct: avg((r) => (r.metrics.redWin ? 100 : 0)),
      blueWinRatePct: avg((r) => (r.metrics.blueWin ? 100 : 0)),
      drawRatePct: avg((r) => (r.metrics.draw ? 100 : 0)),
      avgAntiShipHits: avg((r) => r.metrics.antiShipHits),
      avgSeadHits: avg((r) => r.metrics.seadHits),
      avgCiwsIntercepts: avg((r) => r.metrics.ciwsIntercepts),
      avgPeakIncoming: avg((r) => r.metrics.peakSimultaneousIncoming),
      avgPeakInFlightIncoming: avg((r) => r.metrics.peakInFlightIncoming),
      avgPeakBurst3s: avg((r) => r.metrics.peakArrivalBurst3s),
      avgSaturationSeconds: avg((r) => r.metrics.fireControlSaturationSeconds),
      avgSalvoSpreadSeconds: avg((r) => r.metrics.meanSalvoSpreadSeconds),
      avgRedLosses: avg((r) => r.metrics.redLosses),
      avgCompositeRedScore: avg((r) => r.metrics.compositeRedScore),
      avgSimTimeMs: avg((r) => r.simTimeMs),
      totalFogViolations: runs.reduce((s, r) => s + r.metrics.commanderFogViolations, 0),
      totalConstraintViolations: runs.reduce((s, r) => s + r.metrics.commanderConstraintViolations, 0),
      outcomeCriteriaLabel: runs[0]?.metrics.outcomeCriteriaLabel,
      notes: allNotes,
    });
  }
  return summaries;
}
