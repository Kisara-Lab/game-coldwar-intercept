import * as THREE from "three";
import { DEFAULT_SENSORS } from "./sim";
import { buildTiconderoga, TICONDEROGA_METADATA } from "./models/ticonderoga";
import { buildLongBeach } from "./models/long-beach";
import type { ShipDefinition } from "./ship-types";
import type { PassiveSensorSuite } from "./sensors/passive-types";

const SURFACE_ESM_SUITE: PassiveSensorSuite = {
  esm: { id: "surface-esm", kind: "esm", range: 900, fieldOfViewDeg: 360, updateInterval: 2.5, bearingPrecisionDeg: 3.5, rangeEstimateError: 0.28, minimumSignal: 0.08, detects: ["aircraft", "ship", "missile"] },
};

export const LONG_BEACH_METADATA: Omit<ShipDefinition, "build"> = {
  id: "long-beach",
  name: "USS LONG BEACH",
  hullNumber: "CGN-9",
  era: "NTU 1980s",
  role: "NUCLEAR GUIDED MISSILE CRUISER",
  platform: {
    maxSpeedKnots: 30,
    cruiseSpeedKnots: 20,
    patrolSpeedKnots: 10,
    accelerationKnotsPerSecond: 1.5,
    decelerationKnotsPerSecond: 1.1,
    turnRateDeg: 1.6,
    decisionInterval: 1,
    standoffRange: 520,
    standoffTolerance: 65,
    significantHeightMeters: 34,
    radarRcs: 12,
  },
  hullColor: 0x687574,
  surfaceStrike: {
    weapon: "RGM-84 Harpoon",
    displayName: "2 x MK 141 QUAD HARPOON",
    magazine: 8,
    minimumInterval: 1.6,
    minRange: 35,
    maxRange: 680,
    requiredTrackQuality: 0.62,
    maximumTrackAge: 4,
    minimumTrackAge: 2.8,
    fireControlDelay: 2.2,
    passiveTargeting: {
      minimumTrackQuality: 0.18,
      minimumTrackAge: 6,
      fireControlDelay: 2.5,
      maximumUncertainty: 190,
    },
    datalinkUpdateInterval: 2.8,
    datalinkLatency: 0.55,
    datalinkMinimumQuality: 0.22,
    routeLateralOffset: 34,
    routeJoinRange: 190,
    arrivalWindow: 2.4,
    maximumSpeedCompensation: 0.24,
    damage: 34,
    fuseDelay: 0.32,
    salvoSize: 4,
    minimumSalvoSize: 2,
    maximumWeaponsInFlight: 4,
    assessmentDelay: 3.5,
    expectedLeakProbability: 0.44,
    targetHullEstimate: 100,
  },
  launcher: {
    kind: "mk10",
    displayName: "MK 10",
    compatibleWeapons: ["RIM-67", "SM-2MR", "SM-2ER", "RIM-165"],
    azimuthRateDeg: 55,
    elevationRateDeg: 25,
    reloadSeconds: 1.8,
  },
  sensors: DEFAULT_SENSORS,
  passiveSensors: SURFACE_ESM_SUITE,
  defaultEmconMode: "active",
  subsystemLabels: {
    primaryRadar: "AN/SPS-48E",
    secondaryRadar: "AN/SPS-49",
    fireControl: "AN/SPG-55",
    aftLauncher: "MK 10 AFT",
    forwardLauncher: "MK 10 FWD",
    ciws: "CIWS",
    ecm: "AN/SLQ-32",
    srboc: "MK 36 SRBOC",
    propulsion: "PROPULSION",
  },
  subsystemPositions: {
    primaryRadar: new THREE.Vector3(1, 24, 0),
    secondaryRadar: new THREE.Vector3(-7, 23, 0),
    fireControl: new THREE.Vector3(8, 13, 0),
    aftLauncher: new THREE.Vector3(-23, 7, 0),
    forwardLauncher: new THREE.Vector3(23, 7, 0),
    ciws: new THREE.Vector3(13, 8, 0),
    ecm: new THREE.Vector3(2.5, 16, 3.2),
    srboc: new THREE.Vector3(0, 8, 4),
    propulsion: new THREE.Vector3(-4, 6, 0),
  },
  damageModel: {
    longitudinalLimit: 24,
    zones: [
      { minX: 14, systems: ["forwardLauncher", "ciws", "fireControl"] },
      { minX: 4, systems: ["primaryRadar", "fireControl", "ecm", "ciws"] },
      {
        minX: -7,
        systems: ["fireControl", "ecm", "propulsion", "primaryRadar"],
      },
      {
        minX: -16,
        systems: ["secondaryRadar", "srboc", "propulsion", "fireControl"],
      },
      {
        minX: -Infinity,
        systems: ["aftLauncher", "srboc", "ciws", "secondaryRadar"],
      },
    ],
  },
  ammo: {
    rim67: 6,
    sm2mr: 12,
    sm2er: 8,
    rim165: 8,
    ciws: 1200,
    channels: 3,
    illuminators: 2,
  },
  electronicWarfare: {
    ecmStrength: 0.62,
    burnThroughRange: 72,
    decoyRounds: 12,
    decoyCooldownSeconds: 2.4,
    decoyDeployRange: 90,
    decoyRcs: 8,
    decoyLifeSeconds: 14,
  },
  ciws: {
    mounts: [
      { objectName: "ciwsFore", label: "FORE", centerBearingDeg: 90, arcDeg: 210 },
      { objectName: "ciwsAft", label: "AFT", centerBearingDeg: -90, arcDeg: 210 },
    ],
    maximumRange: 15,
    minimumClosingSpeed: 0.5,
    minimumTti: 0.35,
    burstRounds: 60,
    cooldownSeconds: 0.6,
    traverseRateDeg: 65,
    firingToleranceDeg: 12,
    basePk: 0.44,
    maximumPk: 0.7,
    damage: 42,
  },
};

export function createShipCatalog() {
  const ships: ShipDefinition[] = [
    { ...LONG_BEACH_METADATA, build: buildLongBeach },
    { ...TICONDEROGA_METADATA, passiveSensors: SURFACE_ESM_SUITE, defaultEmconMode: "active", build: buildTiconderoga },
  ];
  return {
    ships,
    byId: new Map(ships.map((ship) => [ship.id, ship])),
    defaultShip: ships[0],
  };
}
