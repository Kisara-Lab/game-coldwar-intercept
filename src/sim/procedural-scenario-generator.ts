import type {
  ScenarioAirFormationDefinition,
  ScenarioDocument,
  ScenarioForceDefinition,
  ScenarioShipDefinition,
  ScenarioZoneDefinition,
} from "../scenario-system/types.js";

export type ProceduralScenarioProfile =
  | "balanced"
  | "joint-sea-air"
  | "heavy-screen"
  | "blackout-window"
  | "surface-heavy"
  | "air-heavy"
  | "constrained-editor";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length) % items.length];
}

function rot(x: number, z: number, angleRad: number, tx: number, tz: number): [number, number, number] {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  return [Math.round((x * c - z * s + tx) * 10) / 10, 0, Math.round((x * s + z * c + tz) * 10) / 10];
}

function normHeadingDeg(rawDeg: number): number {
  const rounded = Math.round(rawDeg);
  return ((rounded % 360) + 360) % 360;
}

const SOVIET_ERAS = ["early-cold-war", "ocean-navy", "ntu-1980s", "late-soviet"] as const;
const DATALINK_ERAS = ["ntu-baseline", "jtids-transition", "link16-modernized", "cec-enabled"] as const;
const SPACE_WEATHER_IDS = ["scenario-quiet", "EXTREME_SPACE_WEATHER", "TOTAL_BAND_DENIAL"] as const;

/**
 * Generates diverse, valid ScenarioDocuments covering arbitrary unit counts,
 * weapon loadouts (including speculative weapons), world scales, rotations,
 * approach geometries, weather fronts, blackout windows, exclusion zones, and
 * scripted-only units so Acommander generalizes to ANY Scenario Editor campaign.
 */
export function generateProceduralScenario(
  seed: number,
  profile: ProceduralScenarioProfile = "balanced",
): ScenarioDocument {
  const rng = mulberry32(seed);
  const resolvedProfile: ProceduralScenarioProfile =
    profile === "balanced"
      ? pick(rng, ["joint-sea-air", "heavy-screen", "blackout-window", "surface-heavy", "air-heavy", "constrained-editor"] as const)
      : profile;

  const worldUnitsPerKm = pick(rng, [5, 8, 10, 12, 16] as const);
  const scale = worldUnitsPerKm / 10;
  const rotRad = rng() * Math.PI * 2;
  const offsetX = (rng() - 0.5) * 600 * scale;
  const offsetZ = (rng() - 0.5) * 600 * scale;

  const sovietCommandEra =
    resolvedProfile === "blackout-window"
      ? pick(rng, ["ntu-1980s", "late-soviet"] as const)
      : rng() < 0.42
        ? "late-soviet"
        : pick(rng, SOVIET_ERAS);
  const datalinkEra =
    resolvedProfile === "heavy-screen"
      ? pick(rng, ["link16-modernized", "cec-enabled"] as const)
      : pick(rng, DATALINK_ERAS);
  const spaceWeatherPresetId =
    resolvedProfile === "blackout-window"
      ? pick(rng, ["EXTREME_SPACE_WEATHER", "TOTAL_BAND_DENIAL"] as const)
      : rng() < 0.35
        ? "EXTREME_SPACE_WEATHER"
        : "scenario-quiet";

  const forces: ScenarioForceDefinition[] = [];
  const zones: ScenarioZoneDefinition[] = [];

  // ----- Blue Force -----
  const blueShipCount =
    resolvedProfile === "heavy-screen"
      ? 3 + Math.floor(rng() * 3) // 3-5
      : resolvedProfile === "surface-heavy"
        ? 2 + Math.floor(rng() * 3) // 2-4
        : 1 + Math.floor(rng() * 4); // 1-4

  const blueShipSpacing = (180 + rng() * 140) * scale;
  for (let i = 0; i < blueShipCount; i++) {
    const isCommand = i === 0;
    const platformId = isCommand
      ? (rng() < 0.5 ? "long-beach" : "ticonderoga")
      : (rng() < 0.65 ? "ticonderoga" : "long-beach");
    const bx = (i - (blueShipCount - 1) / 2) * blueShipSpacing;
    const bz = (rng() - 0.5) * 90 * scale + (isCommand ? 0 : -45 * scale);
    const ship: ScenarioShipDefinition = {
      kind: "ship",
      id: `blue-ship-${i + 1}`,
      platformId,
      side: "blue",
      forceId: "blue-tf",
      position: rot(bx, bz, rotRad, offsetX, offsetZ),
      headingDeg: normHeadingDeg((rotRad * 180) / Math.PI),
      speedKnots: 12 + Math.round(rng() * 12),
      formationRole: isCommand ? "command" : i === 1 ? "picket" : "screen",
      commandRoles: isCommand ? ["otc", "aawc"] : [],
      radarState: rng() < 0.12 && !isCommand ? "silent" : "active",
      ecmEnabled: rng() < 0.55,
    };
    forces.push(ship);
  }

  // Blue AEW
  if (rng() < 0.72 || resolvedProfile === "heavy-screen") {
    const [ax, , az] = rot((rng() - 0.5) * 180 * scale, 160 * scale, rotRad, offsetX, offsetZ);
    const aew: ScenarioAirFormationDefinition = {
      kind: "air-formation",
      id: "blue-e2c",
      platformId: "E-2C",
      side: "blue",
      count: 1,
      position: [ax, 90, az],
      headingDeg: 90,
      altitude: 90,
      mission: "aew",
      radarState: "active",
    };
    forces.push(aew);
  }

  // Blue CAP
  const capCount =
    resolvedProfile === "heavy-screen"
      ? 4 + Math.floor(rng() * 5) // 4-8
      : resolvedProfile === "surface-heavy"
        ? Math.floor(rng() * 3) // 0-2
        : 2 + Math.floor(rng() * 5); // 2-6
  if (capCount > 0) {
    const [cx, , cz] = rot((rng() - 0.5) * 240 * scale, -220 * scale, rotRad, offsetX, offsetZ);
    forces.push({
      kind: "air-formation",
      id: "blue-f14-cap",
      platformId: "F-14A",
      side: "blue",
      count: capCount,
      position: [cx, 78, cz],
      headingDeg: 180,
      altitude: 78,
      mission: "cap",
      radarState: "active",
    });
  }

  // ----- Red Force -----
  const redShipCount =
    resolvedProfile === "surface-heavy"
      ? 2 + Math.floor(rng() * 2) // 2-3
      : resolvedProfile === "air-heavy"
        ? 0
        : Math.floor(rng() * 3); // 0-2

  const approachBaseDist = (720 + rng() * 340) * scale;
  const spreadMode = pick(rng, ["single-axis", "dual-flank", "multi-axis"] as const);

  for (let i = 0; i < redShipCount; i++) {
    const angle = spreadMode === "single-axis"
      ? (rng() - 0.5) * 0.25
      : (i - (redShipCount - 1) / 2) * (0.45 + rng() * 0.35);
    const dist = approachBaseDist * (0.78 + rng() * 0.28);
    const rx = Math.sin(angle) * dist;
    const rz = -Math.cos(angle) * dist;
    const specLoadout = rng() < 0.25 ? { surfaceStrike: 10 + Math.floor(rng() * 7) } : undefined;
    const rShip: ScenarioShipDefinition = {
      kind: "ship",
      id: `red-ship-${i + 1}`,
      platformId: "slava-moskva",
      side: "red",
      forceId: "red-sag",
      position: rot(rx, rz, rotRad, offsetX, offsetZ),
      headingDeg: normHeadingDeg((rotRad * 180) / Math.PI + 180),
      speedKnots: 18 + Math.round(rng() * 10),
      formationRole: i === 0 ? "command" : "screen",
      commandRoles: i === 0 ? ["otc", "asuwc"] : [],
      radarState: "active",
      ecmEnabled: rng() < 0.65,
      ...(specLoadout ? { loadout: specLoadout } : {}),
    };
    forces.push(rShip);
  }

  // Red strike air formations (TU-16K)
  const strikeFormCount =
    resolvedProfile === "air-heavy"
      ? 2 + Math.floor(rng() * 3) // 2-4
      : resolvedProfile === "surface-heavy"
        ? (rng() < 0.5 ? 1 : 0)
        : 1 + Math.floor(rng() * 3); // 1-3

  for (let i = 0; i < strikeFormCount; i++) {
    const flankAngle =
      spreadMode === "single-axis"
        ? (i - (strikeFormCount - 1) / 2) * 0.14
        : spreadMode === "dual-flank"
          ? (i % 2 === 0 ? -1 : 1) * (0.48 + rng() * 0.35)
          : (i - (strikeFormCount - 1) / 2) * (0.55 + rng() * 0.35);
    const dist = approachBaseDist * (0.85 + rng() * 0.42);
    const [fx, , fz] = rot(Math.sin(flankAngle) * dist, -Math.cos(flankAngle) * dist, rotRad, offsetX, offsetZ);
    const isScripted = resolvedProfile === "constrained-editor" && i === strikeFormCount - 1 && strikeFormCount > 1;
    const holdUntil = resolvedProfile === "constrained-editor" && i === 0 ? 45 + Math.floor(rng() * 45) : undefined;
    const formation: ScenarioAirFormationDefinition = {
      kind: "air-formation",
      id: `red-strike-${i + 1}`,
      platformId: "TU-16K",
      side: "red",
      count: 2 + Math.floor(rng() * 3), // 2-4 aircraft
      position: [fx, 68, fz],
      headingDeg: 0,
      altitude: 68,
      mission: "anti-ship",
      radarState: "active",
      ecmEnabled: rng() < 0.5,
      ...(holdUntil ? { weaponsHoldUntil: holdUntil } : {}),
      ...(isScripted ? { aiControl: "scripted" } : {}),
    };
    forces.push(formation);
  }

  // Red SEAD (only in late-soviet era to satisfy validator contract)
  if (sovietCommandEra === "late-soviet") {
    const [sx, , sz] = rot((rng() - 0.5) * 420 * scale, -approachBaseDist * 0.88, rotRad, offsetX, offsetZ);
    forces.push({
      kind: "air-formation",
      id: "red-sead-1",
      platformId: "MIG-29A-SEAD",
      side: "red",
      count: 2 + Math.floor(rng() * 2),
      position: [sx, 54, sz],
      headingDeg: 0,
      altitude: 54,
      mission: "sead",
      radarState: "silent",
      ecmEnabled: rng() < 0.4,
    });
  }

  // Red Escort fighters
  if (rng() < 0.78 || resolvedProfile === "air-heavy" || resolvedProfile === "heavy-screen") {
    const [ex, , ez] = rot((rng() - 0.5) * 320 * scale, -approachBaseDist * 0.78, rotRad, offsetX, offsetZ);
    forces.push({
      kind: "air-formation",
      id: "red-escort-1",
      platformId: "MIG-29A",
      side: "red",
      count: 2 + Math.floor(rng() * 3),
      position: [ex, 84, ez],
      headingDeg: 0,
      altitude: 84,
      mission: "escort",
      radarState: "active",
    });
  }

  // Optional Weather Front
  if (rng() < 0.55) {
    const [wx, , wz] = rot((rng() - 0.5) * 350 * scale, -approachBaseDist * 0.42, rotRad, offsetX, offsetZ);
    zones.push({
      id: `weather-front-${seed}`,
      kind: "weather-front",
      center: [wx, 0, wz],
      radius: (120 + rng() * 140) * scale,
      weather: {
        intensity: 0.45 + rng() * 0.45,
        visibilityKm: 4 + rng() * 8,
        radarAttenuation: 0.25 + rng() * 0.45,
        measurementNoise: 0.2 + rng() * 0.4,
        turbulence: 0.3,
        cloudBase: 10,
        cloudTop: 70,
      },
    });
  }

  // Optional Exclusion Zone (always present in constrained-editor profile)
  if (resolvedProfile === "constrained-editor" || rng() < 0.22) {
    const [zx, , zz] = rot((rng() < 0.5 ? -1 : 1) * (180 + rng() * 140) * scale, -approachBaseDist * 0.45, rotRad, offsetX, offsetZ);
    zones.push({
      id: `exclusion-${seed}`,
      kind: "exclusion",
      center: [zx, 0, zz],
      radius: (95 + rng() * 65) * scale,
    });
  }

  return {
    schemaVersion: 1,
    id: `proc-${resolvedProfile}-${seed}`,
    metadata: {
      title: `Procedural ${resolvedProfile} #${seed}`,
      description: "Procedurally generated Scenario Editor battle for Headless Sim & Acommander training.",
      year: 1986,
      region: "North Atlantic",
      tags: ["procedural", resolvedProfile],
      builtIn: false,
    },
    simulation: {
      seed,
      durationSeconds: 720,
      worldUnitsPerKm,
      datalinkEra,
      sovietCommandEra,
      advancedAirAi: true,
      autoFire: true,
    },
    environment: {
      presetId: pick(rng, ["open-ocean-afternoon", "arctic-twilight-high-sea"] as const),
      spaceWeatherPresetId,
    },
    forces,
    routes: [],
    zones,
    timeline:
      spaceWeatherPresetId === "TOTAL_BAND_DENIAL"
        ? [
            { id: "sw-t0", at: 0, type: "space-weather-phase", value: "quiet" },
            { id: "sw-t1", at: 180, type: "space-weather-phase", value: "total-blackout" },
            { id: "sw-t2", at: 540, type: "space-weather-phase", value: "recovery" },
          ]
        : spaceWeatherPresetId === "EXTREME_SPACE_WEATHER"
          ? [
              { id: "sw-t0", at: 0, type: "space-weather-phase", value: "quiet" },
              { id: "sw-t1", at: 160, type: "space-weather-phase", value: "solar-flare" },
              { id: "sw-t2", at: 480, type: "space-weather-phase", value: "recovery" },
            ]
          : [{ id: "sw-t0", at: 0, type: "space-weather-phase", value: "quiet" }],
    objectives: [],
    guidance: {
      briefing: {
        strategicBackground: ["Procedural campaign scenario."],
        blueMission: ["Defend the Blue task force."],
        intelligenceEstimate: ["Mixed Red maritime strike assets."],
        features: ["SE(2)-randomized geometry and loadouts."],
        controls: ["Standard simulation controls."],
      },
      cues: [],
    },
  };
}

/**
 * Generates the fixed, disjoint Held-out generalization benchmark suite (seed >= 900000)
 * spanning all 6 tactical archetypes — never seen during Stage 1 or Stage 2 training.
 */
export function generateHeldOutEvalSuite(count = 100, baseSeed = 900000): ScenarioDocument[] {
  const profiles: readonly ProceduralScenarioProfile[] = [
    "joint-sea-air",
    "heavy-screen",
    "blackout-window",
    "surface-heavy",
    "air-heavy",
    "constrained-editor",
  ];
  const suite: ScenarioDocument[] = [];
  for (let i = 0; i < count; i++) {
    suite.push(generateProceduralScenario(baseSeed + i * 37, profiles[i % profiles.length]));
  }
  return suite;
}
