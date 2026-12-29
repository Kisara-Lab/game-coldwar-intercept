import * as THREE from "three";
import type { ShipDefinition } from "../../../ship-types";
import { getShipDetailProfile, type ShipModelQuality } from "../../ship-detail-config";
import { registerShipDamageRig } from "../../naval-detail-kit";
import { getSoftExhaustTexture } from "../../../visual/launch-effects";
import {
  MODEL_METERS_PER_UNIT,
  TICONDEROGA_LEGACY_STATIONS,
  TICONDEROGA_MODEL_BEAM,
  TICONDEROGA_REAL_BEAM_M,
  TICONDEROGA_REAL_LENGTH_M,
  buildTiconderogaHullGroup,
  createTiconderogaMaterials,
  longitudinal,
} from "./hull-and-textures";
import { buildTiconderogaSuperstructureAndMasts } from "./superstructure-masts";
import { buildTiconderogaWeaponsAndFittings } from "./weapons-and-fittings";
import { optimizeShipStaticGeometry } from "../ship-static-batcher";

export function buildTiconderoga(options?: { quality?: ShipModelQuality }): THREE.Group {
  const profile = getShipDetailProfile(options?.quality);
  const mats = createTiconderogaMaterials(profile);
  const ship = new THREE.Group();
  ship.name = "USS Lake Champlain (CG-57)";

  const hullBuilt = buildTiconderogaHullGroup(mats, profile);
  const superBuilt = buildTiconderogaSuperstructureAndMasts(mats, profile);
  const weaponsBuilt = buildTiconderogaWeaponsAndFittings(mats, profile);

  // Soft alpha-feathered gas-turbine exhaust billboards aligned to BOTH real funnel uptakes (zero low-poly spheres!)
  const funnelOrigins = [
    new THREE.Vector3(longitudinal(-0.2), 9.45, 0),
    new THREE.Vector3(longitudinal(-8.6), 11.2, 0),
  ];
  const srbocOrigins = [
    new THREE.Vector3(longitudinal(-2.8), 5.65, 2.45),
    new THREE.Vector3(longitudinal(-2.8), 5.65, -2.45),
  ];
  const smokePuffs: THREE.Mesh[] = [];
  const exhaustTex = getSoftExhaustTexture();
  for (let i = 0; i < 10; i++) {
    const puffMat = new THREE.MeshBasicMaterial({
      map: exhaustTex,
      color: 0xd6dee4,
      transparent: true,
      opacity: 0.075,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const p = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6), puffMat);
    p.position.copy(funnelOrigins[i % funnelOrigins.length]);
    smokePuffs.push(p);
    ship.add(p);
  }

  // Navigation lights & EW pulse
  const navPort = new THREE.PointLight(0xff2c2c, 0.8, 12);
  navPort.position.set(longitudinal(9.2), 9.45, 3.62);
  const navStbd = new THREE.PointLight(0x28ff6a, 0.8, 12);
  navStbd.position.set(longitudinal(9.2), 9.45, -3.62);
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffd27a }));
  bulb.position.set(longitudinal(4.0), 22.5, 0);
  const ewPulse = new THREE.Group();
  ewPulse.visible = false;
  ship.add(navPort, navStbd, bulb, ewPulse);

  const lowDetail = new THREE.Group();
  lowDetail.name = "CG57LowDetail";
  const mediumDetail = new THREE.Group();
  mediumDetail.name = "CG57MediumDetail";
  const highDetail = new THREE.Group();
  highDetail.name = "CG57HighDetail";
  const epicDetail = new THREE.Group();
  epicDetail.name = "CG57EpicDetail";

  highDetail.add(hullBuilt.detailFurniture, superBuilt.highGroup);
  epicDetail.add(superBuilt.epicGroup);

  ship.add(hullBuilt.core, superBuilt.group, weaponsBuilt.group, highDetail, mediumDetail, lowDetail, epicDetail);

  const isLow = profile.quality === "standard";
  const isHigh = profile.quality === "high";
  const isEpic = profile.quality === "epic";
  lowDetail.visible = isLow;
  mediumDetail.visible = isHigh;
  highDetail.visible = !isLow && !isHigh;
  epicDetail.visible = isEpic;

  ship.userData = {
    shipClass: "ticonderoga",
    hullStations: TICONDEROGA_LEGACY_STATIONS.length,
    hullSubdivX: profile.hullSubdivX,
    hullSubdivSection: profile.hullSubdivSection,
    textureResolution: profile.textureResolution,
    hullLength: longitudinal(68),
    hullBeam: TICONDEROGA_MODEL_BEAM,
    hullLengthBeamRatio: longitudinal(68) / TICONDEROGA_MODEL_BEAM,
    realLengthMeters: TICONDEROGA_REAL_LENGTH_M,
    realBeamMeters: TICONDEROGA_REAL_BEAM_M,
    modelMetersPerUnit: MODEL_METERS_PER_UNIT,
    surfaceStrikeHardpoints: weaponsBuilt.surfaceStrikeHardpoints,
    vlsCells: weaponsBuilt.vlsCells,
    radar: superBuilt.radar,
    secondaryRadar: superBuilt.sps49,
    fireControl: superBuilt.fireControl,
    directors: weaponsBuilt.directors,
    sensorFaceModels: superBuilt.arrays,
    fixedSensorFaceHealth: [1, 1, 1, 1],
    epicDetail,
    highDetail,
    mediumDetail,
    lowDetail,
    smokePuffs,
    funnelOrigins,
    srbocOrigins,
    hangarDoors: superBuilt.hangarDoors,
    flag: superBuilt.flag,
    hullMat: mats.hullMat,
    hullMaterial: mats.hullMat,
    ewPulse,
    navigationLights: [navPort, navStbd],
    lightBulbs: [bulb],
    detail: [superBuilt.foreMast, superBuilt.aftMast, superBuilt.radar, superBuilt.sps49, weaponsBuilt.group],
    nocturnalAnchors: {
      bridgeLight: [longitudinal(9.2), 9.6, 0],
      midDeckLight: [longitudinal(-2.0), 6.2, 2.8],
      fwdStrip: [longitudinal(12.64), 9.85, 0],
      fwdStripWidth: 4.1,
      sideStrip: [longitudinal(9.5), 9.85, 2.8],
      cabinStrip: [longitudinal(-1.2), 4.4, 2.8],
      helipadLight: [longitudinal(-28.0), 5.0, 0],
      padMarkerXs: [longitudinal(-25.2), longitudinal(-31.8)],
      padMarkerZ: 2.6,
      padMarkerY: 2.9,
      searchlightPivot: [longitudinal(12.8), 9.0, 0],
    },
  };

  registerShipDamageRig(ship, {
    shipClass: "ticonderoga",
    hullStations: TICONDEROGA_LEGACY_STATIONS,
    hullLength: longitudinal(68),
    hullBeam: TICONDEROGA_MODEL_BEAM,
    verticalScale: 1,
    midDeckY: 2.95,
    superMaterial: mats.superMat,
    parts: [
      { id: "foreMast", object: superBuilt.foreMast, subsystem: "primaryRadar", mode: "mast-fold", foldAxis: "z", foldSign: -1, foldMaxAngle: 0.68, foldPivot: new THREE.Vector3(longitudinal(4.0), 8.35, 0), ventLocal: new THREE.Vector3(longitudinal(4.0), 15.8, 0) },
      { id: "primaryRadarBar", object: superBuilt.radar, subsystem: "primaryRadar", mode: "mast-fold", foldAxis: "z", foldSign: -1, foldMaxAngle: 0.68, foldPivot: new THREE.Vector3(longitudinal(4.0), 8.35, 0) },
      { id: "aftMast", object: superBuilt.aftMast, subsystem: "secondaryRadar", mode: "mast-fold", foldAxis: "z", foldSign: 1, foldMaxAngle: 0.72, foldPivot: new THREE.Vector3(longitudinal(-11.8), 8.05, 0), ventLocal: new THREE.Vector3(longitudinal(-11.8), 15.2, 0) },
      { id: "secondaryRadar", object: superBuilt.sps49, subsystem: "secondaryRadar", mode: "mast-fold", foldAxis: "z", foldSign: 1, foldMaxAngle: 0.72, foldPivot: new THREE.Vector3(longitudinal(-11.8), 8.05, 0) },
      { id: "aftFlag", object: superBuilt.flag, subsystem: "secondaryRadar", mode: "mast-fold", foldAxis: "z", foldSign: 1, foldMaxAngle: 0.72, foldPivot: new THREE.Vector3(longitudinal(-11.8), 8.05, 0) },
      { id: "foreGun", object: weaponsBuilt.foreGun, subsystem: "fireControl", mode: "turret-slump", foldAxis: "z", foldSign: -1, foldMaxAngle: 0.28, ventLocal: new THREE.Vector3(longitudinal(28.8), 4.8, 0) },
      { id: "aftGun", object: weaponsBuilt.aftGun, subsystem: "fireControl", mode: "turret-slump", foldAxis: "z", foldSign: 1, foldMaxAngle: 0.28, ventLocal: new THREE.Vector3(longitudinal(-30.8), 3.9, 0) },
      ...weaponsBuilt.directors.map((d, idx) => ({
        id: `spg62-${idx + 1}`,
        object: d,
        subsystem: "fireControl",
        mode: "radar-tilt" as const,
        foldAxis: "z" as const,
        foldSign: idx % 2 === 0 ? -1 : 1,
        foldMaxAngle: 0.42,
      })),
      { id: "ciwsFore", object: weaponsBuilt.ciwsFore, subsystem: "ciws", mode: "equipment-scorch", foldAxis: "x", foldSign: 1, foldMaxAngle: 0.34, ventLocal: weaponsBuilt.ciwsFore.position.clone().add(new THREE.Vector3(0, 1.0, 0)), sparkLocal: weaponsBuilt.ciwsFore.position.clone().add(new THREE.Vector3(0, 0.9, 0)) },
      { id: "ciwsAft", object: weaponsBuilt.ciwsAft, subsystem: "ciws", mode: "equipment-scorch", foldAxis: "x", foldSign: -1, foldMaxAngle: 0.34, ventLocal: weaponsBuilt.ciwsAft.position.clone().add(new THREE.Vector3(0, 1.0, 0)), sparkLocal: weaponsBuilt.ciwsAft.position.clone().add(new THREE.Vector3(0, 0.9, 0)) },
      ...superBuilt.slq32Pods.map((pod, idx) => ({
        id: `slq32-${idx + 1}`,
        object: pod,
        subsystem: "ecm",
        mode: "equipment-scorch" as const,
        foldAxis: "x" as const,
        foldSign: idx === 0 ? -1 : 1,
        foldMaxAngle: 0.32,
        ventLocal: pod.position.clone().add(new THREE.Vector3(0, 0.7, 0)),
        sparkLocal: pod.position.clone().add(new THREE.Vector3(0, 0.65, 0)),
      })),
      { id: "hangarDoors", object: superBuilt.hangarDoors[0], subsystem: "propulsion", mode: "hangar", blowOffObjects: superBuilt.hangarDoors, ventLocal: new THREE.Vector3(longitudinal(-22.5), 4.4, 0) },
      ...(superBuilt.exhaustUptakes[0] ? [{ id: "funnelFore", object: superBuilt.exhaustUptakes[0], subsystem: "propulsion", mode: "funnel-smoke" as const, ventLocal: new THREE.Vector3(longitudinal(-0.2), 9.8, 0) }] : []),
      ...(superBuilt.exhaustUptakes[1] ? [{ id: "funnelAft", object: superBuilt.exhaustUptakes[1], subsystem: "propulsion", mode: "funnel-smoke" as const, ventLocal: new THREE.Vector3(longitudinal(-8.6), 11.4, 0) }] : []),
    ],
    sensorFaceOverlays: superBuilt.arrays.map((face, idx) => ({
      object: face,
      width: 3.4,
      height: 3.4,
      offsetZ: 0.21,
      subsystem: "primaryRadar",
      faceIndex: idx,
    })),
    bridgeWindows: superBuilt.bridgeWindowMeshes,
    lights: [navPort, navStbd, bulb],
    vlsBanks: [
      {
        id: "FWD",
        subsystem: "forwardLauncher",
        style: "mk41-cells",
        parentObject: weaponsBuilt.forwardVls,
        position: new THREE.Vector3(0, 0.31, 0),
        width: 4.8,
        depth: 4.8,
        cells: weaponsBuilt.forwardVls.userData.damageCells,
      },
      {
        id: "AFT",
        subsystem: "aftLauncher",
        style: "mk41-cells",
        parentObject: weaponsBuilt.aftVls,
        position: new THREE.Vector3(0, 0.31, 0),
        width: 4.8,
        depth: 4.8,
        cells: weaponsBuilt.aftVls.userData.damageCells,
      },
    ],
    zones: [
      { id: "bow", minX: longitudinal(16), maxX: longitudinal(34), centerY: 2.0, height: 3.8, halfBeam: 3.2 },
      { id: "fwd", minX: longitudinal(2), maxX: longitudinal(16), centerY: 5.5, height: 9.8, halfBeam: 3.5 },
      { id: "mid", minX: longitudinal(-14), maxX: longitudinal(2), centerY: 4.8, height: 8.6, halfBeam: 3.5 },
      { id: "aft", minX: longitudinal(-34), maxX: longitudinal(-14), centerY: 2.4, height: 4.6, halfBeam: 3.3 },
    ],
    superBoxes: [
      { minX: longitudinal(0.9), maxX: longitudinal(13.5), minY: 3.0, maxY: 8.4, halfWidth: 3.12 },
      { minX: longitudinal(6.0), maxX: longitudinal(12.8), minY: 8.3, maxY: 10.8, halfWidth: 2.75 },
      { minX: longitudinal(-15.6), maxX: longitudinal(-4.0), minY: 2.95, maxY: 8.1, halfWidth: 3.05 },
    ],
  });

  optimizeShipStaticGeometry(ship);
  return ship;
}

export const TICONDEROGA_METADATA: Omit<ShipDefinition, "build"> = {
  id: "ticonderoga",
  name: "USS LAKE CHAMPLAIN",
  hullNumber: "CG-57",
  era: "1990s AEGIS",
  role: "AEGIS AIR DEFENSE CRUISER",
  platform: {
    maxSpeedKnots: 32.5,
    cruiseSpeedKnots: 22,
    patrolSpeedKnots: 12,
    accelerationKnotsPerSecond: 1.75,
    decelerationKnotsPerSecond: 1.25,
    turnRateDeg: 1.8,
    decisionInterval: 1,
    standoffRange: 560,
    standoffTolerance: 60,
    significantHeightMeters: 32,
    radarRcs: 10.5,
  },
  hullColor: 0x6b7882,
  surfaceStrike: {
    weapon: "RGM-84 Harpoon",
    displayName: "2 x MK 141 QUAD HARPOON",
    magazine: 8,
    minimumInterval: 1.4,
    minRange: 35,
    maxRange: 720,
    requiredTrackQuality: 0.58,
    maximumTrackAge: 4,
    minimumTrackAge: 2.2,
    fireControlDelay: 1.6,
    passiveTargeting: { minimumTrackQuality: 0.18, minimumTrackAge: 5, fireControlDelay: 2, maximumUncertainty: 190 },
    datalinkUpdateInterval: 2.4,
    datalinkLatency: 0.4,
    datalinkMinimumQuality: 0.18,
    routeLateralOffset: 38,
    routeJoinRange: 210,
    arrivalWindow: 2,
    maximumSpeedCompensation: 0.24,
    damage: 34,
    fuseDelay: 0.32,
    salvoSize: 4,
    minimumSalvoSize: 2,
    maximumWeaponsInFlight: 4,
    assessmentDelay: 3,
    expectedLeakProbability: 0.46,
    targetHullEstimate: 100,
  },
  launcher: {
    kind: "mk41",
    displayName: "MK 41 VLS",
    compatibleWeapons: ["SM-2MR", "SM-2ER", "RIM-165"],
    columns: 8,
    sequenceInterval: 0.5,
    exhaustClearance: 1.6,
    isolationStartsAt: 0.75,
    maximumIsolationFraction: 0.48,
    loadingPermutation: 17,
    gridSize: 64,
  },
  fixedSensorFaces: {
    sensorName: "AN/SPY-1B",
    subsystemId: "primaryRadar",
    labels: ["BOW", "STARBOARD", "STERN", "PORT"],
    headings: [0, Math.PI / 2, Math.PI, -Math.PI / 2],
    damageMultiplier: 1.45,
    healthyColor: 0xcbd0c8,
    damagedColor: 0x4a302c,
    criticalEmissive: 0x45120c,
  },
  sensors: [
    { name: "AN/SPY-1B", threeDimensional: true, baseInterval: 0.42, maxRange: 820, radarHeight: 32, precision: 1.12, scanMode: "phased-array" },
    { name: "AN/SPS-49", threeDimensional: false, baseInterval: 1.05, maxRange: 1100, radarHeight: 38, precision: 0.75, scanMode: "mechanical" },
  ],
  subsystemLabels: {
    primaryRadar: "AN/SPY-1B",
    secondaryRadar: "AN/SPS-49",
    fireControl: "AN/SPG-62",
    aftLauncher: "MK 41 AFT",
    forwardLauncher: "MK 41 FWD",
    ciws: "PHALANX CIWS",
    ecm: "AN/SLQ-32",
    srboc: "MK 36 SRBOC",
    propulsion: "PROPULSION",
  },
  subsystemPositions: {
    primaryRadar: new THREE.Vector3(longitudinal(7), 7.5, 0),
    secondaryRadar: new THREE.Vector3(longitudinal(4), 17, 0),
    fireControl: new THREE.Vector3(longitudinal(10), 11, 0),
    aftLauncher: new THREE.Vector3(longitudinal(-25), 3.2, 0),
    forwardLauncher: new THREE.Vector3(longitudinal(22), 3.4, 0),
    ciws: new THREE.Vector3(longitudinal(0.4), 5.6, 3),
    ecm: new THREE.Vector3(longitudinal(7.0), 9.2, 3.4),
    srboc: new THREE.Vector3(longitudinal(-2.8), 5.5, 2.5),
    propulsion: new THREE.Vector3(longitudinal(-7), 3.2, 0),
  },
  damageModel: {
    longitudinalLimit: longitudinal(30),
    zones: [
      { minX: longitudinal(18), systems: ["forwardLauncher", "ciws", "fireControl"] },
      { minX: longitudinal(6), systems: ["primaryRadar", "fireControl", "ecm", "ciws"] },
      { minX: longitudinal(-9), systems: ["fireControl", "ecm", "propulsion", "primaryRadar"] },
      { minX: longitudinal(-20), systems: ["secondaryRadar", "srboc", "propulsion", "fireControl"] },
      { minX: -Infinity, systems: ["aftLauncher", "srboc", "ciws", "secondaryRadar"] },
    ],
  },
  ammo: { rim67: 0, sm2mr: 48, sm2er: 32, rim165: 16, ciws: 1800, channels: 6, illuminators: 4 },
  electronicWarfare: { ecmStrength: 0.64, burnThroughRange: 70, decoyRounds: 12, decoyCooldownSeconds: 2.2, decoyDeployRange: 92, decoyRcs: 8.5, decoyLifeSeconds: 14 },
  ciws: {
    mounts: [
      { objectName: "ciwsFore", label: "FORE", centerBearingDeg: 90, arcDeg: 210 },
      { objectName: "ciwsAft", label: "AFT", centerBearingDeg: -90, arcDeg: 210 },
    ],
    maximumRange: 15,
    minimumClosingSpeed: 0.5,
    minimumTti: 0.35,
    burstRounds: 60,
    cooldownSeconds: 0.55,
    traverseRateDeg: 70,
    firingToleranceDeg: 12,
    basePk: 0.46,
    maximumPk: 0.72,
    damage: 42,
  },
};
