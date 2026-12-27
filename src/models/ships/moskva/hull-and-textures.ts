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

// 19-station razor-low predatory Project 1164 Slava-class hull (186.4 m x 20.8 m, dramatic 38° Soviet clipper bow)
// Midships deckY lowered 5.92 -> 2.95 (stern 2.78), sweeping dramatically up forward of x=14 to deckY=4.95 at x=41.5!
export const MOSKVA_NAVAL_STATIONS: readonly NavalHullStation[] = [
  { x: -41.5, keelY: -0.92, keelHalf: 1.12, bilgeY: -0.32, bilgeHalf: 2.52, waterlineY: 0.30, waterlineHalf: 3.18, chineY: 1.40, chineHalf: 3.44, upperY: 2.15, upperHalf: 3.60, deckY: 2.78, deckHalf: 3.68, rakeKeel: 0.65, rakeWaterline: 0.34, rakeChine: 0.16 },
  { x: -39.4, keelY: -1.00, keelHalf: 1.28, bilgeY: -0.36, bilgeHalf: 2.86, waterlineY: 0.28, waterlineHalf: 3.56, chineY: 1.41, chineHalf: 3.88, upperY: 2.17, upperHalf: 4.06, deckY: 2.80, deckHalf: 4.16, rakeKeel: 0.32, rakeWaterline: 0.18, rakeChine: 0.08 },
  { x: -36.0, keelY: -1.05, keelHalf: 1.38, bilgeY: -0.38, bilgeHalf: 3.06, waterlineY: 0.27, waterlineHalf: 3.74, chineY: 1.42, chineHalf: 4.08, upperY: 2.19, upperHalf: 4.28, deckY: 2.83, deckHalf: 4.38 },
  { x: -31.5, keelY: -1.08, keelHalf: 1.44, bilgeY: -0.40, bilgeHalf: 3.16, waterlineY: 0.27, waterlineHalf: 3.82, chineY: 1.42, chineHalf: 4.18, upperY: 2.20, upperHalf: 4.40, deckY: 2.86, deckHalf: 4.50 },
  { x: -25.5, keelY: -1.10, keelHalf: 1.48, bilgeY: -0.40, bilgeHalf: 3.22, waterlineY: 0.27, waterlineHalf: 3.89, chineY: 1.43, chineHalf: 4.28, upperY: 2.22, upperHalf: 4.48, deckY: 2.89, deckHalf: 4.58 },
  { x: -18.5, keelY: -1.10, keelHalf: 1.49, bilgeY: -0.40, bilgeHalf: 3.25, waterlineY: 0.27, waterlineHalf: 3.91, chineY: 1.44, chineHalf: 4.32, upperY: 2.23, upperHalf: 4.52, deckY: 2.91, deckHalf: 4.61 },
  { x: -10.5, keelY: -1.10, keelHalf: 1.50, bilgeY: -0.40, bilgeHalf: 3.26, waterlineY: 0.27, waterlineHalf: 3.92, chineY: 1.44, chineHalf: 4.34, upperY: 2.24, upperHalf: 4.54, deckY: 2.93, deckHalf: 4.63 },
  { x: -1.5,  keelY: -1.10, keelHalf: 1.50, bilgeY: -0.40, bilgeHalf: 3.26, waterlineY: 0.27, waterlineHalf: 3.92, chineY: 1.45, chineHalf: 4.34, upperY: 2.25, upperHalf: 4.54, deckY: 2.95, deckHalf: 4.63 },
  { x: 7.5,   keelY: -1.08, keelHalf: 1.48, bilgeY: -0.38, bilgeHalf: 3.22, waterlineY: 0.28, waterlineHalf: 3.88, chineY: 1.48, chineHalf: 4.30, upperY: 2.30, upperHalf: 4.52, deckY: 3.00, deckHalf: 4.62 },
  { x: 14.5,  keelY: -1.02, keelHalf: 1.42, bilgeY: -0.34, bilgeHalf: 3.12, waterlineY: 0.29, waterlineHalf: 3.80, chineY: 1.56, chineHalf: 4.22, upperY: 2.40, upperHalf: 4.46, deckY: 3.12, deckHalf: 4.58 },
  { x: 20.5,  keelY: -0.94, keelHalf: 1.30, bilgeY: -0.28, bilgeHalf: 2.94, waterlineY: 0.31, waterlineHalf: 3.60, chineY: 1.68, chineHalf: 4.02, upperY: 2.54, upperHalf: 4.30, deckY: 3.28, deckHalf: 4.44 },
  { x: 25.5,  keelY: -0.82, keelHalf: 1.14, bilgeY: -0.20, bilgeHalf: 2.64, waterlineY: 0.34, waterlineHalf: 3.30, chineY: 1.84, chineHalf: 3.74, upperY: 2.74, upperHalf: 4.02, deckY: 3.50, deckHalf: 4.20 },
  { x: 29.5,  keelY: -0.68, keelHalf: 0.94, bilgeY: -0.10, bilgeHalf: 2.26, waterlineY: 0.37, waterlineHalf: 2.86, chineY: 2.02, chineHalf: 3.32, upperY: 2.96, upperHalf: 3.64, deckY: 3.74, deckHalf: 3.86, rakeKeel: -0.25 },
  { x: 33.0,  keelY: -0.52, keelHalf: 0.72, bilgeY: 0.02,  bilgeHalf: 1.78, waterlineY: 0.42, waterlineHalf: 2.30, chineY: 2.22, chineHalf: 2.76, upperY: 3.18, upperHalf: 3.10, deckY: 4.00, deckHalf: 3.34, rakeKeel: -0.65, rakeWaterline: -0.26, rakeChine: -0.06 },
  { x: 35.8,  keelY: -0.34, keelHalf: 0.50, bilgeY: 0.14,  bilgeHalf: 1.24, waterlineY: 0.47, waterlineHalf: 1.62, chineY: 2.42, chineHalf: 2.08, upperY: 3.40, upperHalf: 2.40, deckY: 4.26, deckHalf: 2.62, rakeKeel: -1.18, rakeWaterline: -0.52, rakeChine: -0.16 },
  { x: 38.0,  keelY: -0.14, keelHalf: 0.30, bilgeY: 0.28,  bilgeHalf: 0.74, waterlineY: 0.52, waterlineHalf: 0.96, chineY: 2.60, chineHalf: 1.38, upperY: 3.60, upperHalf: 1.66, deckY: 4.50, deckHalf: 1.82, rakeKeel: -1.72, rakeWaterline: -0.82, rakeChine: -0.28 },
  { x: 39.8,  keelY: 0.08,  keelHalf: 0.14, bilgeY: 0.42,  bilgeHalf: 0.36, waterlineY: 0.57, waterlineHalf: 0.44, chineY: 2.74, chineHalf: 0.74, upperY: 3.76, upperHalf: 0.92, deckY: 4.70, deckHalf: 1.02, rakeKeel: -2.18, rakeWaterline: -1.08, rakeChine: -0.38 },
  { x: 40.9,  keelY: 0.26,  keelHalf: 0.06, bilgeY: 0.52,  bilgeHalf: 0.14, waterlineY: 0.61, waterlineHalf: 0.16, chineY: 2.83, chineHalf: 0.30, upperY: 3.87, upperHalf: 0.38, deckY: 4.84, deckHalf: 0.44, rakeKeel: -2.42, rakeWaterline: -1.24, rakeChine: -0.44 },
  { x: 41.5,  keelY: 0.42,  keelHalf: 0.015, bilgeY: 0.60, bilgeHalf: 0.025, waterlineY: 0.65, waterlineHalf: 0.03, chineY: 2.90, chineHalf: 0.045, upperY: 3.95, upperHalf: 0.05, deckY: 4.95, deckHalf: 0.055, rakeKeel: -2.58, rakeWaterline: -1.35, rakeChine: -0.48 },
];

export const MOSKVA_LEGACY_STATIONS: readonly HullStation[] = MOSKVA_NAVAL_STATIONS.map((s) => ({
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

export interface MoskvaMaterials {
  hullMat: THREE.MeshStandardMaterial;
  deckMat: THREE.MeshStandardMaterial;
  superMat: THREE.MeshStandardMaterial;
  darkMat: THREE.MeshStandardMaterial;
  steelMat: THREE.MeshStandardMaterial;
  railMat: THREE.MeshStandardMaterial;
  missileMat: THREE.MeshStandardMaterial;
  capMat: THREE.MeshStandardMaterial;
  radarMat: THREE.MeshStandardMaterial;
  windowMat: THREE.MeshStandardMaterial;
  redMat: THREE.MeshStandardMaterial;
}

export function createMoskvaMaterials(profile: ShipDetailProfile): MoskvaMaterials {
  const hullTex = createPerShipHullPbrSet({
    cacheKey: "moskva-121",
    resolution: profile.textureResolution,
    anisotropy: profile.textureAnisotropy,
    hullColorHex: "#67747c",
    bootTopHex: "#181f24",
    antiFoulingHex: "#5c221e",
    hullNumber: "121",
    hullNumberU: 0.875,
    hullNumberV: 0.72,
    hullNumberFontScale: 0.30,
    scupperCount: 16,
  });
  // Authentic iconic Soviet Brick-Red Oxide Weather Deck (#7f3f32) with yellow/white Ka-27 helipad
  const deckTex = createPerShipDeckPbrSet({
    cacheKey: "moskva-121",
    resolution: profile.textureResolution,
    anisotropy: profile.textureAnisotropy,
    baseHex: "#7f3f32",
    flightDeckHex: "#5e332b",
    markingPrimaryHex: "#f0d45a",
    markingAccentHex: "#edf0f4",
    helipadU: 0.056,
    helipadRadiusU: 0.036,
    flightDeckStartU: 0.125,
    hasRastTrack: false,
    drawLetterH: false,
  });
  const superTex = createPerShipSuperstructurePbrSet({
    cacheKey: "moskva-121",
    resolution: profile.textureResolution,
    anisotropy: profile.textureAnisotropy,
    baseHex: "#76838b",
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
    metalness: 0.08,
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
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x222c34, metalness: 0.5, roughness: 0.46 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x545f68, metalness: 0.56, roughness: 0.4 });
  const railMat = new THREE.MeshStandardMaterial({ color: 0x9ba7b0, metalness: 0.42, roughness: 0.45 });
  const missileMat = new THREE.MeshStandardMaterial({ color: 0x7c878c, metalness: 0.26, roughness: 0.46 });
  // Crisp off-white / light-gray hinged P-500 Bazalt nose blast caps
  const capMat = new THREE.MeshStandardMaterial({ color: 0xcfd6dc, metalness: 0.18, roughness: 0.42 });
  const radarMat = new THREE.MeshStandardMaterial({ color: 0xbac2c8, metalness: 0.24, roughness: 0.5 });
  const windowMat = new THREE.MeshStandardMaterial({
    color: 0x0e1f28,
    emissive: 0x07191f,
    emissiveIntensity: 0.4,
    metalness: 0.42,
    roughness: 0.14,
  });
  const redMat = new THREE.MeshStandardMaterial({ color: 0xc23828, metalness: 0.14, roughness: 0.52 });
  return { hullMat, deckMat, superMat, darkMat, steelMat, railMat, missileMat, capMat, radarMat, windowMat, redMat };
}

export function buildMoskvaHullGroup(mats: MoskvaMaterials, profile: ShipDetailProfile): {
  core: THREE.Group;
  detailFurniture: THREE.Group;
} {
  const core = new THREE.Group();
  core.name = "MoskvaHullCore";
  const hullMesh = new THREE.Mesh(
    buildNavalHullGeometry(MOSKVA_NAVAL_STATIONS, profile.hullSubdivX, profile.hullSubdivSection, true),
    mats.hullMat,
  );
  const deckMesh = new THREE.Mesh(
    buildNavalDeckGeometry(MOSKVA_NAVAL_STATIONS, profile.hullSubdivX, 0.05),
    mats.deckMat,
  );
  core.add(hullMesh, deckMesh);

  // Crisp 3D bow hull number "121" decals (port & starboard, unstretched)
  core.add(buildBowHullNumberDecals("121", MOSKVA_NAVAL_STATIONS, 32.5, 3.8, 1.48, 1.05));

  // Integrated Soviet bow sonar dome (tucked cleanly under the swept clipper stem)
  if (profile.latticeDetailLevel >= 1) {
    const bulb = new THREE.Mesh(
      buildBulbousBowGeometry(6.4, 0.85, 0.68, Math.max(12, profile.radialSegments)),
      new THREE.MeshStandardMaterial({ color: 0x521e1b, metalness: 0.22, roughness: 0.34 }),
    );
    bulb.position.set(34.2, -0.35, 0);
    core.add(bulb);
  }

  const detailFurniture = new THREE.Group();
  detailFurniture.name = "MoskvaHullFurniture";
  if (profile.includeHullFurniture) {
    const segs = Math.max(6, Math.round(profile.microSegments * 0.6));
    const rubPairs: Array<readonly [THREE.Vector3, THREE.Vector3]> = [];
    const railPtsPort: THREE.Vector3[] = [];
    const railPtsStbd: THREE.Vector3[] = [];
    for (let x = -40.8; x <= 40.0; x += 2.0) {
      const s = sampleNavalStation(MOSKVA_NAVAL_STATIONS, x);
      const next = sampleNavalStation(MOSKVA_NAVAL_STATIONS, Math.min(41.2, x + 2.0));
      for (const side of [-1, 1]) {
        rubPairs.push([
          new THREE.Vector3(x, s.deckY - 0.1, side * (s.deckHalf + 0.04)),
          new THREE.Vector3(next.x, next.deckY - 0.1, side * (next.deckHalf + 0.04)),
        ]);
        if (x > 22) {
          rubPairs.push([
            new THREE.Vector3(x + (s.rakeChine ?? 0), s.chineY, side * (s.chineHalf + 0.05)),
            new THREE.Vector3(next.x + (next.rakeChine ?? 0), next.chineY, side * (next.chineHalf + 0.05)),
          ]);
        }
      }
      if (x < -12 || x > 18) {
        railPtsPort.push(new THREE.Vector3(x, s.deckY + 0.04, s.deckHalf - 0.1));
        railPtsStbd.push(new THREE.Vector3(x, s.deckY + 0.04, -(s.deckHalf - 0.1)));
      }
    }
    detailFurniture.add(buildStrutBatch(rubPairs, 0.05, mats.darkMat, segs));
    detailFurniture.add(buildInstancedGuardrailPath(railPtsPort, 0.48, mats.railMat, segs, 3));
    detailFurniture.add(buildInstancedGuardrailPath(railPtsStbd, 0.48, mats.railMat, segs, 3));

    // Twin bilge keels
    for (const side of [-1, 1]) {
      const bk = new THREE.Mesh(new THREE.BoxGeometry(36, 0.12, 0.44), mats.darkMat);
      bk.position.set(-2, -0.35, side * 3.24);
      bk.rotation.x = side * 0.36;
      detailFurniture.add(bk);
    }

    // Heavy Soviet Hall anchors in recessed bow pockets
    const sA = sampleNavalStation(MOSKVA_NAVAL_STATIONS, 34.8);
    const sA2 = sampleNavalStation(MOSKVA_NAVAL_STATIONS, 35.8);
    const yaw = Math.atan2(sA.upperHalf - sA2.upperHalf, 1.0);
    const flare = Math.atan2(sA.deckHalf - sA.chineHalf, Math.max(0.2, sA.deckY - sA.chineY));
    for (const side of [-1, 1]) {
      const pocket = new THREE.Group();
      pocket.position.set(34.8 + (sA.rakeUpper ?? 0), sA.deckY - 1.06, side * (sA.upperHalf + 0.13));
      pocket.rotation.y = side * yaw;
      pocket.rotation.x = side * flare * 0.6;
      const recess = new THREE.Mesh(new THREE.BoxGeometry(1.06, 1.2, 0.12), mats.darkMat);
      const bolster = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.068, 8, Math.max(12, profile.microSegments)), mats.hullMat);
      bolster.position.set(0.04, 0.4, side * 0.06);
      const shank = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.075, 0.82, 10), mats.steelMat);
      shank.position.set(0.04, 0.04, side * 0.08);
      const crown = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.14, 0.14), mats.steelMat);
      crown.position.set(0.04, -0.3, side * 0.08);
      pocket.add(recess, bolster, shank, crown);
      for (const fx of [-0.22, 0.22]) {
        const fluke = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.42, 0.09), mats.steelMat);
        fluke.position.set(0.04 + fx, -0.12, side * 0.1);
        fluke.rotation.z = fx < 0 ? 0.2 : -0.2;
        pocket.add(fluke);
      }
      detailFurniture.add(pocket);
    }

    // Forecastle breakwater + Soviet capstans + linked anchor chains
    const sBw = sampleNavalStation(MOSKVA_NAVAL_STATIONS, 29.2);
    const sCap = sampleNavalStation(MOSKVA_NAVAL_STATIONS, 35.8);
    for (const side of [-1, 1]) {
      const bw = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.66, 2.55), mats.superMat);
      bw.position.set(29.2, sBw.deckY + 0.34, side * 1.25);
      bw.rotation.y = side * -0.48;
      detailFurniture.add(bw);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.52, profile.microSegments), mats.darkMat);
      cap.position.set(35.8, sCap.deckY + 0.28, side * 0.78);
      const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.025, 6, profile.microSegments), mats.steelMat);
      wheel.rotation.x = Math.PI * 0.5;
      wheel.position.set(35.8, sCap.deckY + 0.56, side * 0.78);
      detailFurniture.add(cap, wheel);

      const links = profile.includeEpicMicroDetails ? 22 : 12;
      const linkGeo = new THREE.TorusGeometry(0.075, 0.022, profile.includeEpicMicroDetails ? 8 : 5, profile.includeEpicMicroDetails ? 12 : 8);
      const linkMesh = new THREE.InstancedMesh(linkGeo, mats.steelMat, links);
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const e = new THREE.Euler();
      for (let i = 0; i < links; i++) {
        const t = i / (links - 1);
        const cx = 35.9 + t * 3.1;
        const sc = sampleNavalStation(MOSKVA_NAVAL_STATIONS, cx);
        e.set(i % 2 === 0 ? Math.PI * 0.5 : 0, side * 0.16, 0);
        q.setFromEuler(e);
        m.compose(
          new THREE.Vector3(cx, sc.deckY + 0.1, side * (0.78 - t * 0.35)),
          q,
          new THREE.Vector3(1.25, 0.9, 1),
        );
        linkMesh.setMatrixAt(i, m);
      }
      linkMesh.instanceMatrix.needsUpdate = true;
      detailFurniture.add(linkMesh);
    }

    // Flight deck perimeter safety nets
    const sNet = sampleNavalStation(MOSKVA_NAVAL_STATIONS, -35.8);
    for (const side of [-1, 1]) {
      const net = new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.05, 0.8), mats.darkMat);
      net.position.set(-35.8, sNet.deckY + 0.04, side * 4.32);
      net.rotation.x = side * 0.26;
      detailFurniture.add(net);
    }
  }

  return { core, detailFurniture };
}
