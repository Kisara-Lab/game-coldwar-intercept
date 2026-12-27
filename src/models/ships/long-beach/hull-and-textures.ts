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

export const LONG_BEACH_REAL_LENGTH_M = 219.8;
export const LONG_BEACH_REAL_BEAM_M = 22.3;
export const LONG_BEACH_MODEL_LENGTH = 59.5;
export const LONG_BEACH_MODEL_BEAM =
  LONG_BEACH_MODEL_LENGTH / (LONG_BEACH_REAL_LENGTH_M / LONG_BEACH_REAL_BEAM_M);
export const LONG_BEACH_HALF_BEAM = LONG_BEACH_MODEL_BEAM / 2;
export const LONG_BEACH_VERTICAL_SCALE = 0.66;

// 21-station authentic sleek low-freeboard CGN-9 USS Long Beach clipper-bow hull (+X bow, -Z starboard, +Z port)
// Midships freeboard lowered to deckY=3.45 (stern 3.25), sweeping up gracefully forward of x=11 to deckY=5.15 at stem!
export const LONG_BEACH_NAVAL_STATIONS: readonly NavalHullStation[] = [
  { x: -30.0, keelY: -0.72, keelHalf: 0.72, bilgeY: -0.25, bilgeHalf: 1.72, waterlineY: 0.34, waterlineHalf: 2.18, chineY: 1.56, chineHalf: 2.40, upperY: 2.46, upperHalf: 2.52, deckY: 3.25, deckHalf: 2.58 },
  { x: -28.8, keelY: -0.80, keelHalf: 0.80, bilgeY: -0.30, bilgeHalf: 1.90, waterlineY: 0.32, waterlineHalf: 2.38, chineY: 1.57, chineHalf: 2.60, upperY: 2.48, upperHalf: 2.74, deckY: 3.28, deckHalf: 2.82 },
  { x: -26.5, keelY: -0.86, keelHalf: 0.86, bilgeY: -0.34, bilgeHalf: 2.02, waterlineY: 0.31, waterlineHalf: 2.48, chineY: 1.58, chineHalf: 2.72, upperY: 2.50, upperHalf: 2.86, deckY: 3.31, deckHalf: 2.94 },
  { x: -23.5, keelY: -0.92, keelHalf: 0.90, bilgeY: -0.38, bilgeHalf: 2.10, waterlineY: 0.30, waterlineHalf: 2.53, chineY: 1.59, chineHalf: 2.79, upperY: 2.52, upperHalf: 2.93, deckY: 3.35, deckHalf: 2.99 },
  { x: -19.5, keelY: -0.96, keelHalf: 0.95, bilgeY: -0.40, bilgeHalf: 2.14, waterlineY: 0.29, waterlineHalf: 2.56, chineY: 1.60, chineHalf: 2.84, upperY: 2.54, upperHalf: 2.96, deckY: 3.39, deckHalf: LONG_BEACH_HALF_BEAM },
  { x: -14.5, keelY: -0.98, keelHalf: 0.97, bilgeY: -0.42, bilgeHalf: 2.16, waterlineY: 0.28, waterlineHalf: 2.57, chineY: 1.61, chineHalf: 2.86, upperY: 2.56, upperHalf: 2.97, deckY: 3.42, deckHalf: LONG_BEACH_HALF_BEAM },
  { x: -9.5,  keelY: -1.00, keelHalf: 0.98, bilgeY: -0.42, bilgeHalf: 2.17, waterlineY: 0.28, waterlineHalf: 2.58, chineY: 1.62, chineHalf: 2.87, upperY: 2.57, upperHalf: 2.98, deckY: 3.44, deckHalf: LONG_BEACH_HALF_BEAM },
  { x: -4.0,  keelY: -1.00, keelHalf: 0.98, bilgeY: -0.42, bilgeHalf: 2.17, waterlineY: 0.28, waterlineHalf: 2.58, chineY: 1.62, chineHalf: 2.87, upperY: 2.58, upperHalf: 2.98, deckY: 3.45, deckHalf: LONG_BEACH_HALF_BEAM },
  { x: 1.5,   keelY: -1.00, keelHalf: 0.98, bilgeY: -0.42, bilgeHalf: 2.17, waterlineY: 0.28, waterlineHalf: 2.58, chineY: 1.63, chineHalf: 2.87, upperY: 2.60, upperHalf: 2.98, deckY: 3.48, deckHalf: LONG_BEACH_HALF_BEAM },
  { x: 6.5,   keelY: -0.98, keelHalf: 0.97, bilgeY: -0.40, bilgeHalf: 2.15, waterlineY: 0.28, waterlineHalf: 2.56, chineY: 1.66, chineHalf: 2.85, upperY: 2.64, upperHalf: 2.96, deckY: 3.53, deckHalf: LONG_BEACH_HALF_BEAM },
  { x: 11.0,  keelY: -0.95, keelHalf: 0.94, bilgeY: -0.38, bilgeHalf: 2.10, waterlineY: 0.29, waterlineHalf: 2.51, chineY: 1.72, chineHalf: 2.80, upperY: 2.72, upperHalf: 2.92, deckY: 3.62, deckHalf: 2.99 },
  { x: 14.5,  keelY: -0.90, keelHalf: 0.90, bilgeY: -0.34, bilgeHalf: 2.01, waterlineY: 0.30, waterlineHalf: 2.43, chineY: 1.82, chineHalf: 2.71, upperY: 2.86, upperHalf: 2.86, deckY: 3.76, deckHalf: 2.94 },
  { x: 17.5,  keelY: -0.82, keelHalf: 0.84, bilgeY: -0.28, bilgeHalf: 1.88, waterlineY: 0.32, waterlineHalf: 2.30, chineY: 1.94, chineHalf: 2.56, upperY: 3.02, upperHalf: 2.74, deckY: 3.94, deckHalf: 2.84 },
  { x: 20.0,  keelY: -0.74, keelHalf: 0.74, bilgeY: -0.20, bilgeHalf: 1.72, waterlineY: 0.34, waterlineHalf: 2.12, chineY: 2.06, chineHalf: 2.36, upperY: 3.18, upperHalf: 2.56, deckY: 4.12, deckHalf: 2.68, rakeKeel: -0.15 },
  { x: 22.2,  keelY: -0.62, keelHalf: 0.62, bilgeY: -0.10, bilgeHalf: 1.48, waterlineY: 0.37, waterlineHalf: 1.86, chineY: 2.18, chineHalf: 2.10, upperY: 3.34, upperHalf: 2.30, deckY: 4.30, deckHalf: 2.44, rakeKeel: -0.35, rakeWaterline: -0.10 },
  { x: 24.0,  keelY: -0.48, keelHalf: 0.49, bilgeY: 0.02,  bilgeHalf: 1.18, waterlineY: 0.41, waterlineHalf: 1.54, chineY: 2.30, chineHalf: 1.78, upperY: 3.48, upperHalf: 1.98, deckY: 4.46, deckHalf: 2.14, rakeKeel: -0.65, rakeWaterline: -0.26, rakeChine: -0.06 },
  { x: 25.6,  keelY: -0.30, keelHalf: 0.34, bilgeY: 0.14,  bilgeHalf: 0.86, waterlineY: 0.45, waterlineHalf: 1.16, chineY: 2.42, chineHalf: 1.38, upperY: 3.62, upperHalf: 1.58, deckY: 4.62, deckHalf: 1.72, rakeKeel: -0.95, rakeWaterline: -0.44, rakeChine: -0.14 },
  { x: 27.0,  keelY: -0.10, keelHalf: 0.20, bilgeY: 0.26,  bilgeHalf: 0.56, waterlineY: 0.49, waterlineHalf: 0.72, chineY: 2.52, chineHalf: 0.96, upperY: 3.76, upperHalf: 1.12, deckY: 4.78, deckHalf: 1.24, rakeKeel: -1.28, rakeWaterline: -0.64, rakeChine: -0.24 },
  { x: 28.1,  keelY: 0.08,  keelHalf: 0.11, bilgeY: 0.38,  bilgeHalf: 0.32, waterlineY: 0.53, waterlineHalf: 0.42, chineY: 2.62, chineHalf: 0.62, upperY: 3.88, upperHalf: 0.74, deckY: 4.92, deckHalf: 0.82, rakeKeel: -1.55, rakeWaterline: -0.82, rakeChine: -0.32 },
  { x: 28.9,  keelY: 0.24,  keelHalf: 0.05, bilgeY: 0.48,  bilgeHalf: 0.16, waterlineY: 0.57, waterlineHalf: 0.20, chineY: 2.69, chineHalf: 0.34, upperY: 3.97, upperHalf: 0.42, deckY: 5.04, deckHalf: 0.46, rakeKeel: -1.75, rakeWaterline: -0.96, rakeChine: -0.38 },
  { x: 29.5,  keelY: 0.38,  keelHalf: 0.015, bilgeY: 0.56, bilgeHalf: 0.025, waterlineY: 0.62, waterlineHalf: 0.03, chineY: 2.75, chineHalf: 0.045, upperY: 4.05, upperHalf: 0.05, deckY: 5.15, deckHalf: 0.055, rakeKeel: -1.9, rakeWaterline: -1.08, rakeChine: -0.44 },
];

/** Compatible legacy HullStation export for ship-damage-system.ts breach projection. */
export const LONG_BEACH_LEGACY_STATIONS: readonly HullStation[] = LONG_BEACH_NAVAL_STATIONS.map((s) => ({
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

export interface LongBeachMaterials {
  hullMat: THREE.MeshStandardMaterial;
  deckMat: THREE.MeshStandardMaterial;
  superMat: THREE.MeshStandardMaterial;
  darkMat: THREE.MeshStandardMaterial;
  steelMat: THREE.MeshStandardMaterial;
  railMat: THREE.MeshStandardMaterial;
  windowMat: THREE.MeshStandardMaterial;
  arrayMat: THREE.MeshStandardMaterial;
  roundMat: THREE.MeshStandardMaterial;
  redMat: THREE.MeshStandardMaterial;
}

export function createLongBeachMaterials(profile: ShipDetailProfile, hullColorOverride?: number): LongBeachMaterials {
  const hullTex = createPerShipHullPbrSet({
    cacheKey: "cgn-9",
    resolution: profile.textureResolution,
    anisotropy: profile.textureAnisotropy,
    hullColorHex: hullColorOverride !== undefined ? `#${hullColorOverride.toString(16).padStart(6, "0")}` : "#6c7983",
    bootTopHex: "#181d22",
    antiFoulingHex: "#552420",
    hullNumber: "9",
    hullNumberU: 0.89,
    hullNumberV: 0.72,
    hullNumberFontScale: 0.36,
    scupperCount: 12,
  });
  const deckTex = createPerShipDeckPbrSet({
    cacheKey: "cgn-9",
    resolution: profile.textureResolution,
    anisotropy: profile.textureAnisotropy,
    baseHex: "#3f4850",
    flightDeckHex: "#353d44",
    markingPrimaryHex: "#e6ebf0",
    markingAccentHex: "#d9b44a",
    helipadU: 0.088,
    helipadRadiusU: 0.044,
    flightDeckStartU: 0.17,
    hasRastTrack: false,
    drawLetterH: true,
  });
  const superTex = createPerShipSuperstructurePbrSet({
    cacheKey: "cgn-9",
    resolution: profile.textureResolution,
    anisotropy: profile.textureAnisotropy,
    baseHex: "#7b8892",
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
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x242e36,
    metalness: 0.5,
    roughness: 0.46,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x55616a,
    metalness: 0.56,
    roughness: 0.4,
  });
  const railMat = new THREE.MeshStandardMaterial({
    color: 0x9aa6b0,
    metalness: 0.42,
    roughness: 0.45,
  });
  const windowMat = new THREE.MeshStandardMaterial({
    color: 0x0e1f28,
    emissive: 0x0a1c24,
    emissiveIntensity: 0.45,
    metalness: 0.42,
    roughness: 0.14,
  });
  // Iconic weathered light billboard gray-white for CGN-9 flat SCANFAR panels
  const arrayMat = new THREE.MeshStandardMaterial({
    color: 0xaab4bc,
    metalness: 0.22,
    roughness: 0.54,
  });
  const roundMat = new THREE.MeshStandardMaterial({
    color: 0xe6eaee,
    metalness: 0.24,
    roughness: 0.36,
  });
  const redMat = new THREE.MeshStandardMaterial({
    color: 0xb83828,
    metalness: 0.15,
    roughness: 0.52,
  });
  return { hullMat, deckMat, superMat, darkMat, steelMat, railMat, windowMat, arrayMat, roundMat, redMat };
}

export function buildLongBeachHullGroup(mats: LongBeachMaterials, profile: ShipDetailProfile): {
  core: THREE.Group;
  detailFurniture: THREE.Group;
} {
  const core = new THREE.Group();
  core.name = "CGN9HullCore";

  const hullMesh = new THREE.Mesh(
    buildNavalHullGeometry(LONG_BEACH_NAVAL_STATIONS, profile.hullSubdivX, profile.hullSubdivSection, true),
    mats.hullMat,
  );
  const deckMesh = new THREE.Mesh(
    buildNavalDeckGeometry(LONG_BEACH_NAVAL_STATIONS, profile.hullSubdivX, 0.04),
    mats.deckMat,
  );
  core.add(hullMesh, deckMesh);

  // Crisp 3D bow hull number "9" decals (port & starboard, unstretched)
  core.add(buildBowHullNumberDecals("9", LONG_BEACH_NAVAL_STATIONS, 23.6, 1.65, 1.85, 1.15));

  // Integrated nuclear-cruiser sonar bulbous bow (tucked cleanly under the clipper stem)
  if (profile.latticeDetailLevel >= 1) {
    const bulb = new THREE.Mesh(
      buildBulbousBowGeometry(5.2, 0.72, 0.6, Math.max(12, profile.radialSegments)),
      new THREE.MeshStandardMaterial({ color: 0x4a201d, metalness: 0.22, roughness: 0.34 }),
    );
    bulb.position.set(24.9, -0.35, 0);
    core.add(bulb);
  }

  const detailFurniture = new THREE.Group();
  detailFurniture.name = "CGN9HullFurniture";

  if (profile.includeHullFurniture) {
    const segs = Math.max(6, Math.round(profile.microSegments * 0.6));
    const rubPairs: Array<readonly [THREE.Vector3, THREE.Vector3]> = [];
    const railPtsPort: THREE.Vector3[] = [];
    const railPtsStbd: THREE.Vector3[] = [];
    for (let x = -29.4; x <= 28.6; x += 1.65) {
      const s = sampleNavalStation(LONG_BEACH_NAVAL_STATIONS, x);
      const next = sampleNavalStation(LONG_BEACH_NAVAL_STATIONS, Math.min(29.4, x + 1.65));
      for (const side of [-1, 1]) {
        rubPairs.push([
          new THREE.Vector3(x, s.deckY - 0.1, side * (s.deckHalf + 0.035)),
          new THREE.Vector3(next.x, next.deckY - 0.1, side * (next.deckHalf + 0.035)),
        ]);
        if (x > 16) {
          rubPairs.push([
            new THREE.Vector3(x + (s.rakeChine ?? 0), s.chineY, side * (s.chineHalf + 0.04)),
            new THREE.Vector3(next.x + (next.rakeChine ?? 0), next.chineY, side * (next.chineHalf + 0.04)),
          ]);
        }
      }
      railPtsPort.push(new THREE.Vector3(x, s.deckY + 0.04, s.deckHalf - 0.08));
      railPtsStbd.push(new THREE.Vector3(x, s.deckY + 0.04, -(s.deckHalf - 0.08)));
    }
    detailFurniture.add(buildStrutBatch(rubPairs, 0.048, mats.darkMat, segs));
    detailFurniture.add(buildInstancedGuardrailPath(railPtsPort, 0.52, mats.railMat, segs, 3));
    detailFurniture.add(buildInstancedGuardrailPath(railPtsStbd, 0.52, mats.railMat, segs, 3));

    // Twin bilge keels
    for (const side of [-1, 1]) {
      const bk = new THREE.Mesh(new THREE.BoxGeometry(24, 0.1, 0.36), mats.darkMat);
      bk.position.set(-2, -0.32, side * 2.18);
      bk.rotation.x = side * 0.36;
      detailFurniture.add(bk);
    }

    // Recessed bow hawse anchor pockets + sculpted 3D stockless bower anchors
    const sA = sampleNavalStation(LONG_BEACH_NAVAL_STATIONS, 25.4);
    const sA2 = sampleNavalStation(LONG_BEACH_NAVAL_STATIONS, 26.4);
    const yaw = Math.atan2(sA.upperHalf - sA2.upperHalf, 1.0);
    const flare = Math.atan2(sA.deckHalf - sA.chineHalf, Math.max(0.2, sA.deckY - sA.chineY));
    for (const side of [-1, 1]) {
      const pocket = new THREE.Group();
      pocket.position.set(25.4, sA.deckY - 1.02, side * (sA.upperHalf + 0.12));
      pocket.rotation.y = side * yaw;
      pocket.rotation.x = side * flare * 0.6;
      const recess = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.08, 0.11), mats.darkMat);
      const bolster = new THREE.Mesh(new THREE.TorusGeometry(0.23, 0.06, 8, Math.max(12, profile.microSegments)), mats.hullMat);
      bolster.position.set(0.04, 0.36, side * 0.05);
      const shank = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.065, 0.72, 10), mats.steelMat);
      shank.position.set(0.04, 0.02, side * 0.08);
      const crown = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.12, 0.12), mats.steelMat);
      crown.position.set(0.04, -0.28, side * 0.08);
      pocket.add(recess, bolster, shank, crown);
      for (const fx of [-0.18, 0.18]) {
        const fluke = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.36, 0.08), mats.steelMat);
        fluke.position.set(0.04 + fx, -0.12, side * 0.1);
        fluke.rotation.z = fx < 0 ? 0.2 : -0.2;
        pocket.add(fluke);
      }
      detailFurniture.add(pocket);
    }

    // Forecastle V-wave breakwater + twin windlasses + linked anchor chains
    const sBw = sampleNavalStation(LONG_BEACH_NAVAL_STATIONS, 20.6);
    const sCap = sampleNavalStation(LONG_BEACH_NAVAL_STATIONS, 25.8);
    for (const side of [-1, 1]) {
      const bw = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.56, 1.85), mats.superMat);
      bw.position.set(20.6, sBw.deckY + 0.3, side * 0.85);
      bw.rotation.y = side * -0.46;
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 1.9), mats.darkMat);
      cap.position.set(20.6, sBw.deckY + 0.59, side * 0.85);
      cap.rotation.y = side * -0.46;
      detailFurniture.add(bw, cap);

      const capstan = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.46, profile.microSegments), mats.darkMat);
      capstan.position.set(25.8, sCap.deckY + 0.25, side * 0.62);
      const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.022, 6, profile.microSegments), mats.steelMat);
      wheel.rotation.x = Math.PI * 0.5;
      wheel.position.set(25.8, sCap.deckY + 0.5, side * 0.62);
      detailFurniture.add(capstan, wheel);

      const links = profile.includeEpicMicroDetails ? 18 : 10;
      const linkGeo = new THREE.TorusGeometry(0.065, 0.02, profile.includeEpicMicroDetails ? 8 : 5, profile.includeEpicMicroDetails ? 12 : 8);
      const linkMesh = new THREE.InstancedMesh(linkGeo, mats.steelMat, links);
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const e = new THREE.Euler();
      for (let i = 0; i < links; i++) {
        const t = i / (links - 1);
        const cx = 25.9 + t * 2.3;
        const sc = sampleNavalStation(LONG_BEACH_NAVAL_STATIONS, cx);
        e.set(i % 2 === 0 ? Math.PI * 0.5 : 0, side * 0.16, 0);
        q.setFromEuler(e);
        m.compose(new THREE.Vector3(cx, sc.deckY + 0.1, side * (0.62 - t * 0.28)), q, new THREE.Vector3(1.2, 0.9, 1));
        linkMesh.setMatrixAt(i, m);
      }
      linkMesh.instanceMatrix.needsUpdate = true;
      detailFurniture.add(linkMesh);
    }

    // Flight deck folding perimeter safety nets
    const sNet = sampleNavalStation(LONG_BEACH_NAVAL_STATIONS, -25.8);
    for (const side of [-1, 1]) {
      const net = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.05, 0.68), mats.darkMat);
      net.position.set(-25.8, sNet.deckY + 0.04, side * 2.86);
      net.rotation.x = side * 0.28;
      detailFurniture.add(net);
    }
  }

  return { core, detailFurniture };
}
