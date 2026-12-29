import * as THREE from "three";
import { createPlatformModelSlots } from "../../../platforms/model-slots";
import { registerAssetDetailLod } from "../../../visual/asset-detail-lod";
import { getShipDetailProfile, type ShipModelQuality } from "../../ship-detail-config";
import { registerShipDamageRig } from "../../naval-detail-kit";
import { getSoftExhaustTexture } from "../../../visual/launch-effects";
import {
  MOSKVA_LEGACY_STATIONS,
  buildMoskvaHullGroup,
  createMoskvaMaterials,
} from "./hull-and-textures";
import { buildMoskvaSuperstructureAndMasts } from "./superstructure-masts";
import { buildMoskvaWeaponsAndFittings } from "./weapons-and-fittings";
import { optimizeShipStaticGeometry } from "../ship-static-batcher";

export function createMoskvaModel(options?: { quality?: ShipModelQuality }): THREE.Group {
  const profile = getShipDetailProfile(options?.quality);
  const slots = createPlatformModelSlots();
  const mats = createMoskvaMaterials(profile);
  const ship = new THREE.Group();
  ship.name = "Project 1164 Moskva (121)";

  const hullBuilt = buildMoskvaHullGroup(mats, profile);
  const superBuilt = buildMoskvaSuperstructureAndMasts(mats, profile);
  const weaponsBuilt = buildMoskvaWeaponsAndFittings(mats, profile, slots);

  // Soft alpha-feathered Soviet gas-turbine exhaust billboards aligned to twin swept-back funnels
  const funnelOrigins = [
    new THREE.Vector3(-0.6, 9.55, 0),
    new THREE.Vector3(-5.8, 9.55, 0),
  ];
  const smokePuffs: THREE.Mesh[] = [];
  const exhaustTex = getSoftExhaustTexture();
  for (let i = 0; i < 10; i++) {
    const puffMat = new THREE.MeshBasicMaterial({
      map: exhaustTex,
      color: 0xcad2d8,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const p = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 1.75), puffMat);
    p.position.copy(funnelOrigins[i % funnelOrigins.length]);
    smokePuffs.push(p);
    ship.add(p);
  }

  const lowDetail = new THREE.Group();
  lowDetail.name = "MoskvaLowDetail";
  const mediumDetail = new THREE.Group();
  mediumDetail.name = "MoskvaMediumDetail";
  const highDetail = new THREE.Group();
  highDetail.name = "MoskvaHighDetail";
  const epicDetail = new THREE.Group();
  epicDetail.name = "MoskvaEpicDetail";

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

  registerAssetDetailLod(ship, {
    nearDistance: 270,
    mediumDistance: 340,
    epic: [epicDetail],
    high: [highDetail],
    medium: [mediumDetail],
    low: [lowDetail],
    exclusiveTiers: true,
    qualityAware: true,
  });

  ship.userData.platformSlots = slots;
  ship.userData.hullMaterial = mats.hullMat;
  ship.userData.hullMat = mats.hullMat;
  ship.userData.hullLength = 83;
  ship.userData.hullBeam = 9.26;
  ship.userData.hullLengthBeamRatio = 83 / 9.26;
  ship.userData.hullSubdivX = profile.hullSubdivX;
  ship.userData.hullSubdivSection = profile.hullSubdivSection;
  ship.userData.textureResolution = profile.textureResolution;
  ship.userData.epicDetail = epicDetail;
  ship.userData.highDetail = highDetail;
  ship.userData.mediumDetail = mediumDetail;
  ship.userData.lowDetail = lowDetail;
  ship.userData.smokePuffs = smokePuffs;
  ship.userData.funnelOrigins = funnelOrigins;
  ship.userData.topSteer = superBuilt.topSteer;
  ship.userData.topPair = superBuilt.topPair;
  ship.userData.detail = [superBuilt.forwardMast, superBuilt.aftMast, superBuilt.topDome, weaponsBuilt.group];

  registerShipDamageRig(ship, {
    shipClass: "moskva",
    hullStations: MOSKVA_LEGACY_STATIONS,
    hullLength: 83,
    hullBeam: 9.26,
    verticalScale: 1,
    midDeckY: 2.95,
    superMaterial: mats.superMat,
    parts: [
      { id: "forwardMast", object: superBuilt.forwardMast, subsystem: "surface-search", mode: "pyramidal-mast", foldAxis: "z", foldSign: -1, foldMaxAngle: 0.26, ventLocal: new THREE.Vector3(6.8, 12.6, 0) },
      { id: "aftMast", object: superBuilt.aftMast, subsystem: "air-search", mode: "mast-fold", foldAxis: "z", foldSign: 1, foldMaxAngle: 0.72, ventLocal: new THREE.Vector3(-10.8, 13.8, 0) },
      { id: "topDome", object: superBuilt.topDome, subsystem: "strike-control", mode: "radar-tilt", foldAxis: "x", foldSign: 1, foldMaxAngle: 0.42 },
      { id: "kiteScreech", object: superBuilt.kiteScreech, subsystem: "strike-control", mode: "equipment-scorch", foldAxis: "z", foldSign: -1, foldMaxAngle: 0.35, ventLocal: superBuilt.kiteScreech.position.clone().add(new THREE.Vector3(0, 0.85, 0)), sparkLocal: superBuilt.kiteScreech.position.clone().add(new THREE.Vector3(0, 0.75, 0)) },
      { id: "gunTurret", object: weaponsBuilt.gunTurret, subsystem: "strike-control", mode: "turret-slump", foldAxis: "z", foldSign: -1, foldMaxAngle: 0.28, ventLocal: new THREE.Vector3(33.0, 5.9, 0) },
      { id: "hangar", object: superBuilt.hangar, subsystem: "propulsion", mode: "hangar", blowOffObjects: [superBuilt.hangarDoor], ventLocal: new THREE.Vector3(-35.1, 4.5, 0) },
      ...(superBuilt.funnels[0] ? [{ id: "funnelFore", object: superBuilt.funnels[0], subsystem: "propulsion", mode: "funnel-smoke" as const, ventLocal: new THREE.Vector3(-0.6, 11.4, 0) }] : []),
      ...(superBuilt.funnels[1] ? [{ id: "funnelAft", object: superBuilt.funnels[1], subsystem: "propulsion", mode: "funnel-smoke" as const, ventLocal: new THREE.Vector3(-5.8, 11.4, 0) }] : []),
      ...weaponsBuilt.bazaltCradleGroups.map((b) => ({
        id: b.id,
        object: b.object,
        subsystem: "bazalt-canisters",
        mode: "canister-bank" as const,
        foldAxis: "x" as const,
        foldSign: b.side,
        foldMaxAngle: 0.32,
        blowOffObjects: b.covers,
        ventLocal: b.position.clone().add(new THREE.Vector3(2.8, 1.0, 0)),
      })),
      ...weaponsBuilt.ak630Mounts.map((m, idx) => ({
        id: `ak630-${idx + 1}`,
        object: m,
        subsystem: "point-defense",
        mode: "equipment-scorch" as const,
        foldAxis: "x" as const,
        foldSign: idx % 2 === 0 ? 1 : -1,
        foldMaxAngle: 0.34,
        sparkLocal: m.position.clone().add(new THREE.Vector3(0, 0.85, 0)),
      })),
      ...weaponsBuilt.bassTiltRadars.map((bt, idx) => ({
        id: `bassTilt-${idx + 1}`,
        object: bt,
        subsystem: "point-defense",
        mode: "equipment-scorch" as const,
        foldAxis: "z" as const,
        foldSign: idx % 2 === 0 ? -1 : 1,
        foldMaxAngle: 0.32,
        ventLocal: bt.position.clone().add(new THREE.Vector3(0, 0.9, 0)),
        sparkLocal: bt.position.clone().add(new THREE.Vector3(0, 0.85, 0)),
      })),
    ],
    sensorFaceOverlays: [
      {
        object: superBuilt.topDomeLensAnchor,
        width: 2.75,
        height: 2.75,
        offsetZ: 0.04,
        subsystem: "strike-control",
        circular: true,
      },
    ],
    vlsBanks: [
      {
        id: "S300F",
        subsystem: "air-search",
        style: "rotary-drums",
        position: new THREE.Vector3(-17.6, 3.08, 0),
        width: 7.4,
        depth: 3.4,
        drums: weaponsBuilt.s300Drums,
      },
    ],
    bridgeWindows: superBuilt.bridgeWindowMeshes,
    canisterBanks: weaponsBuilt.bazaltCradleGroups.map((b) => ({ id: b.id, position: b.position, side: b.side })),
    zones: [
      { id: "bow", minX: 18, maxX: 41.5, centerY: 2.2, height: 4.2, halfBeam: 4.1 },
      { id: "fwd", minX: 2, maxX: 18, centerY: 5.2, height: 9.2, halfBeam: 4.6 },
      { id: "mid", minX: -16, maxX: 2, centerY: 4.8, height: 8.6, halfBeam: 4.6 },
      { id: "aft", minX: -41.5, maxX: -16, centerY: 2.4, height: 4.6, halfBeam: 4.3 },
    ],
    superBoxes: [
      { minX: -1.4, maxX: 18.2, minY: 3.0, maxY: 10.7, halfWidth: 2.9 },
      { minX: -11.9, maxX: 4.3, minY: 3.0, maxY: 7.4, halfWidth: 2.95 },
      { minX: -34.9, maxX: -21.5, minY: 3.0, maxY: 6.5, halfWidth: 2.95 },
    ],
  });

  optimizeShipStaticGeometry(ship);
  return ship;
}
