import * as THREE from "three";
import type { HullStation } from "../../hull-geometry";
import {
  buildBowHullNumberDecals,
  buildBulbousBowGeometry,
  buildInstancedGuardrailPath,
  buildNavalDeckGeometry,
  buildNavalHullGeometry,
  buildStrutBatch,
  createPerShipDeckPbrSet,
  createPerShipHullPbrSet,
  createPerShipSuperstructurePbrSet,
  sampleNavalStation,
  type NavalHullStation,
} from "../shared-cad-math";
import type { ShipDetailProfile } from "../../ship-detail-config";

export const TICONDEROGA_REAL_LENGTH_M = 172.8;
export const TICONDEROGA_REAL_BEAM_M = 16.8;
export const MODEL_METERS_PER_UNIT = 2.25;
export const TICONDEROGA_LENGTH_SCALE =
  TICONDEROGA_REAL_LENGTH_M / MODEL_METERS_PER_UNIT / 68;
export const TICONDEROGA_MODEL_BEAM = TICONDEROGA_REAL_BEAM_M / MODEL_METERS_PER_UNIT;
export const longitudinal = (value: number) => value * TICONDEROGA_LENGTH_SCALE;

// 19-station predatory low-freeboard Spruance-derived CG-57 hull (+X bow)
// Midships deckY lowered 5.84 -> 2.95 (stern 2.75), sweeping up sharply past the bow spray-knuckle to deckY=4.55!
export const TICONDEROGA_NAVAL_STATIONS: readonly NavalHullStation[] = [
  { x: longitudinal(-34.0), keelY: -0.56, keelHalf: 0.92, bilgeY: -0.10, bilgeHalf: 2.02, waterlineY: 0.38, waterlineHalf: 2.48, chineY: 1.38, chineHalf: 2.62, upperY: 2.12, upperHalf: 2.68, deckY: 2.75, deckHalf: 2.72 },
  { x: longitudinal(-32.8), keelY: -0.68, keelHalf: 1.04, bilgeY: -0.18, bilgeHalf: 2.30, waterlineY: 0.34, waterlineHalf: 2.78, chineY: 1.39, chineHalf: 2.95, upperY: 2.14, upperHalf: 3.04, deckY: 2.78, deckHalf: 3.12 },
  { x: longitudinal(-30.5), keelY: -0.78, keelHalf: 1.14, bilgeY: -0.24, bilgeHalf: 2.48, waterlineY: 0.31, waterlineHalf: 3.00, chineY: 1.39, chineHalf: 3.22, upperY: 2.16, upperHalf: 3.33, deckY: 2.81, deckHalf: 3.42 },
  { x: longitudinal(-27.0), keelY: -0.86, keelHalf: 1.18, bilgeY: -0.28, bilgeHalf: 2.58, waterlineY: 0.29, waterlineHalf: 3.11, chineY: 1.40, chineHalf: 3.36, upperY: 2.18, upperHalf: 3.48, deckY: 2.84, deckHalf: 3.55 },
  { x: longitudinal(-22.5), keelY: -0.90, keelHalf: 1.20, bilgeY: -0.30, bilgeHalf: 2.63, waterlineY: 0.28, waterlineHalf: 3.15, chineY: 1.40, chineHalf: 3.44, upperY: 2.19, upperHalf: 3.56, deckY: 2.87, deckHalf: 3.64 },
  { x: longitudinal(-17.0), keelY: -0.92, keelHalf: 1.20, bilgeY: -0.32, bilgeHalf: 2.65, waterlineY: 0.28, waterlineHalf: 3.17, chineY: 1.41, chineHalf: 3.48, upperY: 2.20, upperHalf: 3.60, deckY: 2.90, deckHalf: 3.69 },
  { x: longitudinal(-10.0), keelY: -0.94, keelHalf: 1.20, bilgeY: -0.32, bilgeHalf: 2.66, waterlineY: 0.27, waterlineHalf: 3.19, chineY: 1.42, chineHalf: 3.50, upperY: 2.22, upperHalf: 3.62, deckY: 2.93, deckHalf: 3.73 },
  { x: longitudinal(-2.0),  keelY: -0.94, keelHalf: 1.20, bilgeY: -0.32, bilgeHalf: 2.66, waterlineY: 0.27, waterlineHalf: 3.19, chineY: 1.42, chineHalf: 3.50, upperY: 2.22, upperHalf: 3.62, deckY: 2.95, deckHalf: 3.73 },
  { x: longitudinal(5.5),   keelY: -0.94, keelHalf: 1.18, bilgeY: -0.32, bilgeHalf: 2.64, waterlineY: 0.27, waterlineHalf: 3.17, chineY: 1.45, chineHalf: 3.48, upperY: 2.26, upperHalf: 3.60, deckY: 2.98, deckHalf: 3.73 },
  { x: longitudinal(11.5),  keelY: -0.90, keelHalf: 1.15, bilgeY: -0.30, bilgeHalf: 2.58, waterlineY: 0.28, waterlineHalf: 3.11, chineY: 1.50, chineHalf: 3.40, upperY: 2.32, upperHalf: 3.56, deckY: 3.04, deckHalf: 3.70 },
  { x: longitudinal(16.0),  keelY: -0.84, keelHalf: 1.08, bilgeY: -0.26, bilgeHalf: 2.48, waterlineY: 0.30, waterlineHalf: 3.01, chineY: 1.58, chineHalf: 3.28, upperY: 2.42, upperHalf: 3.48, deckY: 3.14, deckHalf: 3.64 },
  { x: longitudinal(19.5),  keelY: -0.76, keelHalf: 0.98, bilgeY: -0.20, bilgeHalf: 2.32, waterlineY: 0.32, waterlineHalf: 2.86, chineY: 1.68, chineHalf: 3.10, upperY: 2.54, upperHalf: 3.34, deckY: 3.26, deckHalf: 3.50 },
  { x: longitudinal(22.5),  keelY: -0.66, keelHalf: 0.88, bilgeY: -0.12, bilgeHalf: 2.10, waterlineY: 0.34, waterlineHalf: 2.63, chineY: 1.80, chineHalf: 2.88, upperY: 2.68, upperHalf: 3.14, deckY: 3.40, deckHalf: 3.34, rakeKeel: -0.2 },
  { x: longitudinal(25.2),  keelY: -0.54, keelHalf: 0.72, bilgeY: -0.02, bilgeHalf: 1.80, waterlineY: 0.37, waterlineHalf: 2.26, chineY: 1.94, chineHalf: 2.52, upperY: 2.84, upperHalf: 2.80, deckY: 3.56, deckHalf: 3.02, rakeKeel: -0.45, rakeWaterline: -0.15 },
  { x: longitudinal(27.6),  keelY: -0.38, keelHalf: 0.54, bilgeY: 0.08,  bilgeHalf: 1.40, waterlineY: 0.40, waterlineHalf: 1.82, chineY: 2.08, chineHalf: 2.08, upperY: 3.02, upperHalf: 2.36, deckY: 3.74, deckHalf: 2.56, rakeKeel: -0.82, rakeWaterline: -0.32, rakeChine: -0.08 },
  { x: longitudinal(29.8),  keelY: -0.20, keelHalf: 0.36, bilgeY: 0.20,  bilgeHalf: 0.96, waterlineY: 0.44, waterlineHalf: 1.28, chineY: 2.22, chineHalf: 1.56, upperY: 3.20, upperHalf: 1.82, deckY: 3.96, deckHalf: 2.02, rakeKeel: -1.24, rakeWaterline: -0.52, rakeChine: -0.16 },
  { x: longitudinal(31.6),  keelY: 0.02,  keelHalf: 0.18, bilgeY: 0.32,  bilgeHalf: 0.52, waterlineY: 0.49, waterlineHalf: 0.68, chineY: 2.34, chineHalf: 0.94, upperY: 3.36, upperHalf: 1.16, deckY: 4.18, deckHalf: 1.24, rakeKeel: -1.68, rakeWaterline: -0.78, rakeChine: -0.28 },
  { x: longitudinal(33.0),  keelY: 0.20,  keelHalf: 0.06, bilgeY: 0.44,  bilgeHalf: 0.20, waterlineY: 0.54, waterlineHalf: 0.26, chineY: 2.45, chineHalf: 0.44, upperY: 3.50, upperHalf: 0.52, deckY: 4.38, deckHalf: 0.54, rakeKeel: -2.05, rakeWaterline: -1.04, rakeChine: -0.42 },
  { x: longitudinal(34.0),  keelY: 0.36,  keelHalf: 0.015, bilgeY: 0.52, bilgeHalf: 0.025, waterlineY: 0.59, waterlineHalf: 0.03, chineY: 2.55, chineHalf: 0.045, upperY: 3.62, upperHalf: 0.05, deckY: 4.55, deckHalf: 0.055, rakeKeel: -2.28, rakeWaterline: -1.2, rakeChine: -0.5 },
];

export const TICONDEROGA_LEGACY_STATIONS: readonly HullStation[] = TICONDEROGA_NAVAL_STATIONS.map((s) => ({
  x: s.x,
  deckHalf: s.deckHalf,
  shoulderHalf: s.upperHalf,
  waterlineHalf: s.waterlineHalf,
  keelHalf: s.keelHalf,
  deckY: s.deckY,
  shoulderY: s.upperY,
  waterlineY: s.waterlineY,
  keelY: s.keelY,
}));

export interface TiconderogaMaterials {
  hullMat: THREE.MeshStandardMaterial;
  deckMat: THREE.MeshStandardMaterial;
  superMat: THREE.MeshStandardMaterial;
  darkMat: THREE.MeshStandardMaterial;
  steelMat: THREE.MeshStandardMaterial;
  railMat: THREE.MeshStandardMaterial;
  arrayMat: THREE.MeshStandardMaterial;
  borderMat: THREE.MeshStandardMaterial;
  windowMat: THREE.MeshStandardMaterial;
  roundMat: THREE.MeshStandardMaterial;
  redMat: THREE.MeshStandardMaterial;
}

export function createTiconderogaMaterials(profile: ShipDetailProfile): TiconderogaMaterials {
  const hullTex = createPerShipHullPbrSet({
    cacheKey: "cg-57",
    resolution: profile.textureResolution,
    anisotropy: profile.textureAnisotropy,
    hullColorHex: "#6b7882",
    bootTopHex: "#171c22",
    antiFoulingHex: "#55231f",
    hullNumber: "57",
    hullNumberU: 0.875,
    hullNumberV: 0.72,
    hullNumberFontScale: 0.34,
    scupperCount: 14,
  });
  const deckTex = createPerShipDeckPbrSet({
    cacheKey: "cg-57",
    resolution: profile.textureResolution,
    anisotropy: profile.textureAnisotropy,
    baseHex: "#3c444c",
    flightDeckHex: "#323940",
    markingPrimaryHex: "#e8edf2",
    markingAccentHex: "#d9b44a",
    helipadU: 0.088,
    helipadRadiusU: 0.044,
    flightDeckStartU: 0.168,
    hasRastTrack: true,
    drawLetterH: true,
  });
  const superTex = createPerShipSuperstructurePbrSet({
    cacheKey: "cg-57",
    resolution: profile.textureResolution,
    anisotropy: profile.textureAnisotropy,
    baseHex: "#7c8993",
  });

  const hullMat = new THREE.MeshStandardMaterial({
    map: hullTex.colorMap,
    roughnessMap: hullTex.roughnessMap,
    normalMap: hullTex.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    metalness: 0.18,
    roughness: 0.62,
  });
  const deckMat = new THREE.MeshStandardMaterial({
    map: deckTex.colorMap,
    roughnessMap: deckTex.roughnessMap,
    normalMap: deckTex.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    metalness: 0.1,
    roughness: 0.82,
  });
  const superMat = new THREE.MeshStandardMaterial({
    map: superTex.colorMap,
    roughnessMap: superTex.roughnessMap,
    normalMap: superTex.normalMap,
    normalScale: new THREE.Vector2(0.32, 0.32),
    metalness: 0.16,
    roughness: 0.56,
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x242e36, metalness: 0.5, roughness: 0.46 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x55606a, metalness: 0.56, roughness: 0.4 });
  const railMat = new THREE.MeshStandardMaterial({ color: 0x9aa6b0, metalness: 0.42, roughness: 0.45 });
  const arrayMat = new THREE.MeshStandardMaterial({ color: 0xbac2c6, metalness: 0.24, roughness: 0.52 });
  const borderMat = new THREE.MeshStandardMaterial({ color: 0x4b5862, metalness: 0.22, roughness: 0.6 });
  const windowMat = new THREE.MeshStandardMaterial({
    color: 0x0e1f28,
    emissive: 0x091a22,
    emissiveIntensity: 0.42,
    metalness: 0.42,
    roughness: 0.14,
  });
  const roundMat = new THREE.MeshStandardMaterial({ color: 0xe6eaee, metalness: 0.24, roughness: 0.36 });
  const redMat = new THREE.MeshStandardMaterial({ color: 0xb83828, metalness: 0.15, roughness: 0.52 });
  return { hullMat, deckMat, superMat, darkMat, steelMat, railMat, arrayMat, borderMat, windowMat, roundMat, redMat };
}

export function buildTiconderogaHullGroup(mats: TiconderogaMaterials, profile: ShipDetailProfile): {
  core: THREE.Group;
  detailFurniture: THREE.Group;
} {
  const core = new THREE.Group();
  core.name = "CG57HullCore";
  const hullMesh = new THREE.Mesh(
    buildNavalHullGeometry(TICONDEROGA_NAVAL_STATIONS, profile.hullSubdivX, profile.hullSubdivSection, true),
    mats.hullMat,
  );
  const deckMesh = new THREE.Mesh(
    buildNavalDeckGeometry(TICONDEROGA_NAVAL_STATIONS, profile.hullSubdivX, 0.045),
    mats.deckMat,
  );
  core.add(hullMesh, deckMesh);

  // Crisp 3D bow hull number "57" decals (port & starboard, unstretched)
  core.add(buildBowHullNumberDecals("57", TICONDEROGA_NAVAL_STATIONS, longitudinal(26.6), 2.8, 1.38, 1.02));

  // SQS-53 bulbous bow sonar dome (tucked cleanly under the raked stem)
  if (profile.latticeDetailLevel >= 1) {
    const bulb = new THREE.Mesh(
      buildBulbousBowGeometry(6.0, 0.78, 0.66, Math.max(12, profile.radialSegments)),
      new THREE.MeshStandardMaterial({ color: 0x4a201d, metalness: 0.22, roughness: 0.34 }),
    );
    bulb.position.set(longitudinal(28.0), -0.35, 0);
    core.add(bulb);
  }

  const detailFurniture = new THREE.Group();
  detailFurniture.name = "CG57HullFurniture";
  if (profile.includeHullFurniture) {
    const segs = Math.max(6, Math.round(profile.microSegments * 0.6));
    const rubPairs: Array<readonly [THREE.Vector3, THREE.Vector3]> = [];
    const railPtsPort: THREE.Vector3[] = [];
    const railPtsStbd: THREE.Vector3[] = [];
    for (let x = longitudinal(-33.4); x <= longitudinal(32.8); x += 1.7) {
      const s = sampleNavalStation(TICONDEROGA_NAVAL_STATIONS, x);
      const next = sampleNavalStation(TICONDEROGA_NAVAL_STATIONS, Math.min(longitudinal(33.8), x + 1.7));
      for (const side of [-1, 1]) {
        rubPairs.push([
          new THREE.Vector3(x, s.deckY - 0.09, side * (s.deckHalf + 0.04)),
          new THREE.Vector3(next.x, next.deckY - 0.09, side * (next.deckHalf + 0.04)),
        ]);
        if (x > longitudinal(14)) {
          rubPairs.push([
            new THREE.Vector3(x + (s.rakeChine ?? 0), s.chineY, side * (s.chineHalf + 0.05)),
            new THREE.Vector3(next.x + (next.rakeChine ?? 0), next.chineY, side * (next.chineHalf + 0.05)),
          ]);
        }
      }
      railPtsPort.push(new THREE.Vector3(x, s.deckY + 0.04, s.deckHalf - 0.08));
      railPtsStbd.push(new THREE.Vector3(x, s.deckY + 0.04, -(s.deckHalf - 0.08)));
    }
    detailFurniture.add(buildStrutBatch(rubPairs, 0.045, mats.darkMat, segs));
    detailFurniture.add(buildInstancedGuardrailPath(railPtsPort, 0.46, mats.railMat, segs, 3));
    detailFurniture.add(buildInstancedGuardrailPath(railPtsStbd, 0.46, mats.railMat, segs, 3));

    for (const side of [-1, 1]) {
      const bk = new THREE.Mesh(new THREE.BoxGeometry(longitudinal(30), 0.11, 0.4), mats.darkMat);
      bk.position.set(longitudinal(-2), -0.26, side * 2.66);
      bk.rotation.x = side * 0.36;
      detailFurniture.add(bk);
    }

    // Recessed bow anchor pockets + sculpted stockless bower anchors
    const ax = longitudinal(28.0);
    const sA = sampleNavalStation(TICONDEROGA_NAVAL_STATIONS, ax);
    const sA2 = sampleNavalStation(TICONDEROGA_NAVAL_STATIONS, ax + 1.0);
    const yaw = Math.atan2(sA.upperHalf - sA2.upperHalf, 1.0);
    const flare = Math.atan2(sA.deckHalf - sA.chineHalf, Math.max(0.2, sA.deckY - sA.chineY));
    for (const side of [-1, 1]) {
      const pocket = new THREE.Group();
      pocket.position.set(ax, sA.deckY - 0.96, side * (sA.upperHalf + 0.12));
      pocket.rotation.y = side * yaw;
      pocket.rotation.x = side * flare * 0.6;
      const recess = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.04, 0.11), mats.darkMat);
      const bolster = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.06, 8, Math.max(12, profile.microSegments)), mats.hullMat);
      bolster.position.set(0.04, 0.35, side * 0.05);
      const shank = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.065, 0.68, 10), mats.steelMat);
      shank.position.set(0.04, 0.02, side * 0.08);
      const crown = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.12, 0.12), mats.steelMat);
      crown.position.set(0.04, -0.26, side * 0.08);
      pocket.add(recess, bolster, shank, crown);
      for (const fx of [-0.18, 0.18]) {
        const fluke = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.34, 0.08), mats.steelMat);
        fluke.position.set(0.04 + fx, -0.1, side * 0.1);
        fluke.rotation.z = fx < 0 ? 0.2 : -0.2;
        pocket.add(fluke);
      }
      detailFurniture.add(pocket);
    }

    // Forecastle V-wave breakwater + windlasses + linked anchor chains
    const sBw = sampleNavalStation(TICONDEROGA_NAVAL_STATIONS, longitudinal(25.2));
    const sCap = sampleNavalStation(TICONDEROGA_NAVAL_STATIONS, longitudinal(29.8));
    for (const side of [-1, 1]) {
      const bw = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.56, 2.2), mats.superMat);
      bw.position.set(longitudinal(25.2), sBw.deckY + 0.3, side * 1.05);
      bw.rotation.y = side * -0.44;
      detailFurniture.add(bw);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.46, profile.microSegments), mats.darkMat);
      cap.position.set(longitudinal(29.8), sCap.deckY + 0.25, side * 0.66);
      const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.022, 6, profile.microSegments), mats.steelMat);
      wheel.rotation.x = Math.PI * 0.5;
      wheel.position.set(longitudinal(29.8), sCap.deckY + 0.5, side * 0.66);
      detailFurniture.add(cap, wheel);

      const links = profile.includeEpicMicroDetails ? 20 : 11;
      const linkGeo = new THREE.TorusGeometry(0.065, 0.02, profile.includeEpicMicroDetails ? 8 : 5, profile.includeEpicMicroDetails ? 12 : 8);
      const linkMesh = new THREE.InstancedMesh(linkGeo, mats.steelMat, links);
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const e = new THREE.Euler();
      for (let i = 0; i < links; i++) {
        const t = i / (links - 1);
        const cx = longitudinal(29.9 + t * 2.6);
        const sc = sampleNavalStation(TICONDEROGA_NAVAL_STATIONS, cx);
        e.set(i % 2 === 0 ? Math.PI * 0.5 : 0, side * 0.16, 0);
        q.setFromEuler(e);
        m.compose(
          new THREE.Vector3(cx, sc.deckY + 0.1, side * (0.66 - t * 0.3)),
          q,
          new THREE.Vector3(1.2, 0.9, 1),
        );
        linkMesh.setMatrixAt(i, m);
      }
      linkMesh.instanceMatrix.needsUpdate = true;
      detailFurniture.add(linkMesh);
    }

    // Flight deck perimeter folding safety nets
    const sNet = sampleNavalStation(TICONDEROGA_NAVAL_STATIONS, longitudinal(-28.8));
    for (const side of [-1, 1]) {
      const net = new THREE.Mesh(new THREE.BoxGeometry(longitudinal(9.2), 0.05, 0.72), mats.darkMat);
      net.position.set(longitudinal(-28.8), sNet.deckY + 0.04, side * 3.52);
      net.rotation.x = side * 0.28;
      detailFurniture.add(net);
    }
  }

  return { core, detailFurniture };
}
