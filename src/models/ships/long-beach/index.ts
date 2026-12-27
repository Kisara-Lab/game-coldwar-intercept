import * as THREE from "three";
import { getShipDetailProfile, type ShipModelQuality } from "../../ship-detail-config";
import { registerShipDamageRig } from "../../naval-detail-kit";
import {
  LONG_BEACH_HALF_BEAM,
  LONG_BEACH_LEGACY_STATIONS,
  LONG_BEACH_MODEL_BEAM,
  LONG_BEACH_MODEL_LENGTH,
  LONG_BEACH_REAL_BEAM_M,
  LONG_BEACH_REAL_LENGTH_M,
  LONG_BEACH_VERTICAL_SCALE,
  buildLongBeachHullGroup,
  createLongBeachMaterials,
} from "./hull-and-textures";
import { buildLongBeachSuperstructureAndMasts } from "./superstructure-masts";
import { buildLongBeachWeaponsAndFittings } from "./weapons-and-fittings";

export function buildLongBeach(color = 0x6c7983, scale = 1, options?: { quality?: ShipModelQuality }): THREE.Group {
  const profile = getShipDetailProfile(options?.quality);
  const mats = createLongBeachMaterials(profile, color);
  const g = new THREE.Group();
  g.name = "USS Long Beach (CGN-9)";
  g.scale.set(scale, scale * LONG_BEACH_VERTICAL_SCALE, scale);

  const hullBuilt = buildLongBeachHullGroup(mats, profile);
  const superBuilt = buildLongBeachSuperstructureAndMasts(mats, profile);
  const weaponsBuilt = buildLongBeachWeaponsAndFittings(mats, profile);

  // Subtle vent heat-haze puffs (kept invisible in gallery, animated in live sim)
  const smokePuffs: THREE.Mesh[] = [];
  const puffMat = new THREE.MeshBasicMaterial({ color: 0xd0dce4, transparent: true, opacity: 0.08, depthWrite: false });
  for (let i = 0; i < 9; i++) {
    const p = new THREE.Mesh(new THREE.SphereGeometry(0.42 + (i % 3) * 0.14, 8, 6), puffMat);
    p.position.set(-4.2, 11.2, 0);
    smokePuffs.push(p);
    g.add(p);
  }

  // Navigation lights & EW pulse ring
  const navPort = new THREE.PointLight(0xff2c2c, 0.8, 12);
  navPort.position.set(10.2, 14.35, 3.55);
  const navStbd = new THREE.PointLight(0x28ff6a, 0.8, 12);
  navStbd.position.set(10.2, 14.35, -3.55);
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffd27a });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), bulbMat);
  bulb.position.set(0.4, 18.8, 0);
  const ewPulse = new THREE.Group();
  ewPulse.visible = false;
  g.add(navPort, navStbd, bulb, ewPulse);

  const lowDetail = new THREE.Group();
  lowDetail.name = "CGN9LowDetail";
  const mediumDetail = new THREE.Group();
  mediumDetail.name = "CGN9MediumDetail";
  const highDetail = new THREE.Group();
  highDetail.name = "CGN9HighDetail";
  const epicDetail = new THREE.Group();
  epicDetail.name = "CGN9EpicDetail";

  highDetail.add(hullBuilt.detailFurniture, superBuilt.highGroup);
  epicDetail.add(superBuilt.epicGroup);

  g.add(hullBuilt.core, superBuilt.group, weaponsBuilt.group, highDetail, mediumDetail, lowDetail, epicDetail);

  const isLow = profile.quality === "standard";
  const isHigh = profile.quality === "high";
  const isEpic = profile.quality === "epic";
  lowDetail.visible = isLow;
  mediumDetail.visible = isHigh;
  highDetail.visible = !isLow && !isHigh;
  epicDetail.visible = isEpic;

  g.userData = {
    shipClass: "long-beach",
    hullStations: LONG_BEACH_LEGACY_STATIONS.length,
    hullSubdivX: profile.hullSubdivX,
    hullSubdivSection: profile.hullSubdivSection,
    textureResolution: profile.textureResolution,
    hullLength: LONG_BEACH_MODEL_LENGTH,
    hullBeam: LONG_BEACH_MODEL_BEAM,
    hullHalfBeam: LONG_BEACH_HALF_BEAM,
    realLengthMeters: LONG_BEACH_REAL_LENGTH_M,
    realBeamMeters: LONG_BEACH_REAL_BEAM_M,
    modelMetersPerUnit: LONG_BEACH_REAL_LENGTH_M / LONG_BEACH_MODEL_LENGTH,
    verticalScale: LONG_BEACH_VERTICAL_SCALE,
    surfaceStrikeHardpoints: weaponsBuilt.surfaceStrikeHardpoints,
    radar: superBuilt.radar,
    secondaryRadar: superBuilt.sps49,
    fireControl: superBuilt.fireControl,
    launcher: weaponsBuilt.launcher,
    forwardLauncher: weaponsBuilt.forwardLauncher,
    directors: weaponsBuilt.directors,
    epicDetail,
    highDetail,
    mediumDetail,
    lowDetail,
    smokePuffs,
    flag: superBuilt.flag,
    hullMat: mats.hullMat,
    hullMaterial: mats.hullMat,
    ewPulse,
    navigationLights: [navPort, navStbd],
    lightBulbs: [bulb],
    detail: [superBuilt.mast, superBuilt.aftMast, superBuilt.radar, superBuilt.sps49, weaponsBuilt.group],
    nocturnalAnchors: {
      bridgeLight: [8.0, 14.0, 0],
      midDeckLight: [-3.0, 6.9, 2.6],
      fwdStrip: [12.52, 14.38, 0],
      fwdStripWidth: 4.3,
      sideStrip: [9.4, 14.38, 2.55],
      cabinStrip: [-1.8, 5.1, 2.7],
      helipadLight: [-24.0, 5.6, 0],
      padMarkerXs: [-21.2, -27.4],
      padMarkerZ: 2.3,
      padMarkerY: 3.42,
      searchlightPivot: [12.6, 13.7, 0],
    },
  };

  registerShipDamageRig(g, {
    shipClass: "long-beach",
    hullStations: LONG_BEACH_LEGACY_STATIONS,
    hullLength: LONG_BEACH_MODEL_LENGTH,
    hullBeam: LONG_BEACH_MODEL_BEAM,
    verticalScale: LONG_BEACH_VERTICAL_SCALE,
    midDeckY: 3.45,
    superMaterial: mats.superMat,
    parts: [
      { id: "mainMast", object: superBuilt.mast, subsystem: "primaryRadar", mode: "mast-fold", foldAxis: "z", foldSign: -1, foldMaxAngle: 0.62, foldPivot: new THREE.Vector3(0.4, 6.02, 0), ventLocal: new THREE.Vector3(0.4, 17.2, 0) },
      { id: "primaryRadar", object: superBuilt.radar, subsystem: "primaryRadar", mode: "mast-fold", foldAxis: "z", foldSign: -1, foldMaxAngle: 0.62, foldPivot: new THREE.Vector3(0.4, 6.02, 0) },
      { id: "aftMast", object: superBuilt.aftMast, subsystem: "secondaryRadar", mode: "mast-fold", foldAxis: "z", foldSign: 1, foldMaxAngle: 0.68, foldPivot: new THREE.Vector3(-9.8, 5.42, 0), ventLocal: new THREE.Vector3(-9.8, 15.6, 0) },
      { id: "secondaryRadar", object: superBuilt.sps49, subsystem: "secondaryRadar", mode: "mast-fold", foldAxis: "z", foldSign: 1, foldMaxAngle: 0.68, foldPivot: new THREE.Vector3(-9.8, 5.42, 0) },
      { id: "aftFlag", object: superBuilt.flag, subsystem: "secondaryRadar", mode: "mast-fold", foldAxis: "z", foldSign: 1, foldMaxAngle: 0.68, foldPivot: new THREE.Vector3(-9.8, 5.42, 0) },
      { id: "fireControl", object: superBuilt.fireControl, subsystem: "fireControl", mode: "radar-tilt", foldAxis: "z", foldSign: -1, foldMaxAngle: 0.45 },
      ...weaponsBuilt.directors.map((d, idx) => ({
        id: `spg55-${idx + 1}`,
        object: d,
        subsystem: "fireControl",
        mode: "radar-tilt" as const,
        foldAxis: "z" as const,
        foldSign: idx % 2 === 0 ? -1 : 1,
        foldMaxAngle: 0.45,
      })),
      ...weaponsBuilt.mk30Guns.map((gun, idx) => ({
        id: `mk30-${idx + 1}`,
        object: gun,
        subsystem: "fireControl",
        mode: "turret-slump" as const,
        foldAxis: "x" as const,
        foldSign: idx === 0 ? -1 : 1,
        foldMaxAngle: 0.28,
        ventLocal: gun.position.clone().add(new THREE.Vector3(0, 1.0, 0)),
      })),
      ...weaponsBuilt.ablLaunchers.map((abl, idx) => ({
        id: `abl-${idx + 1}`,
        object: abl,
        subsystem: "aftLauncher",
        mode: "launcher-twist" as const,
        foldAxis: "x" as const,
        foldSign: idx === 0 ? -1 : 1,
        foldMaxAngle: 0.24,
        ventLocal: abl.position.clone().add(new THREE.Vector3(0, 0.85, 0)),
      })),
      { id: "ciwsFore", object: weaponsBuilt.ciwsFore, subsystem: "ciws", mode: "equipment-scorch", foldAxis: "x", foldSign: 1, foldMaxAngle: 0.34, ventLocal: weaponsBuilt.ciwsFore.position.clone().add(new THREE.Vector3(0, 0.9, 0)), sparkLocal: weaponsBuilt.ciwsFore.position.clone().add(new THREE.Vector3(0, 0.85, 0)) },
      { id: "ciwsAft", object: weaponsBuilt.ciwsAft, subsystem: "ciws", mode: "equipment-scorch", foldAxis: "x", foldSign: -1, foldMaxAngle: 0.34, ventLocal: weaponsBuilt.ciwsAft.position.clone().add(new THREE.Vector3(0, 0.9, 0)), sparkLocal: weaponsBuilt.ciwsAft.position.clone().add(new THREE.Vector3(0, 0.85, 0)) },
      { id: "fwdMk10", object: weaponsBuilt.forwardLauncher, subsystem: "forwardLauncher", mode: "launcher-twist", foldAxis: "x", foldSign: 1, foldMaxAngle: 0.36, ventLocal: new THREE.Vector3(22.0, 4.9, 0) },
      { id: "aftMk10", object: weaponsBuilt.launcher, subsystem: "aftLauncher", mode: "launcher-twist", foldAxis: "x", foldSign: -1, foldMaxAngle: 0.36, ventLocal: new THREE.Vector3(16.4, 5.5, 0) },
      { id: "bridgeWindows", object: superBuilt.windows, subsystem: "fireControl", mode: "bridge-window", ventLocal: new THREE.Vector3(12.46, 14.38, 0) },
      { id: "ventTrunks", object: superBuilt.ventTrunks, subsystem: "propulsion", mode: "funnel-smoke", ventLocal: new THREE.Vector3(-4.2, 8.2, 0) },
    ],
    sensorFaceOverlays: superBuilt.scanfarPanels.map((p, idx) => ({
      object: p.object,
      width: p.width,
      height: p.height,
      offsetZ: 0.13,
      subsystem: "primaryRadar",
      faceIndex: idx < 2 ? 0 : idx < 4 ? 1 : 3,
    })),
    bridgeWindows: superBuilt.bridgeWindowMeshes,
    lights: [navPort, navStbd, bulb],
    zones: [
      { id: "bow", minX: 14, maxX: 29.5, centerY: 2.3, height: 4.4, halfBeam: 2.8 },
      { id: "fwd", minX: 3, maxX: 14, centerY: 5.5, height: 9.8, halfBeam: 2.95 },
      { id: "mid", minX: -11, maxX: 3, centerY: 4.8, height: 8.6, halfBeam: 2.95 },
      { id: "aft", minX: -30, maxX: -11, centerY: 2.2, height: 4.2, halfBeam: 2.9 },
    ],
    superBoxes: [
      { minX: -10.9, maxX: 12.9, minY: 3.45, maxY: 6.1, halfWidth: 2.65 },
      { minX: 3.6, maxX: 12.4, minY: 6.0, maxY: 15.2, halfWidth: 2.55 },
    ],
  });

  return g;
}
