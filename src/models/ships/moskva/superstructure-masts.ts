import * as THREE from "three";
import {
  buildCantedDeckhouseGeometry,
  buildInclinedStaircase,
  buildInstancedGuardrailPath,
  buildOpenLatticeMast,
  buildRecessedGlazingStrip,
  buildRibbedRadarDish,
  buildSolidPyramidalMast,
  buildStrutBatch,
} from "../shared-cad-math";
import type { ShipDetailProfile } from "../../ship-detail-config";
import type { MoskvaMaterials } from "./hull-and-textures";

function buildSovietFunnel(mats: MoskvaMaterials, profile: ShipDetailProfile, height: number): THREE.Group {
  const g = new THREE.Group();
  const casing = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: 4.1, height, width: 4.5, foreSlope: 0.48, aftSlope: 0.78, tumblehomeZ: 0.28, bevel: 0.09 }),
    mats.superMat,
  );
  const cap = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.34, 3.85), mats.darkMat);
  cap.position.y = height * 0.5 + 0.1;
  const uptake = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.52, 3.15), mats.darkMat);
  uptake.position.y = height * 0.5 + 0.45;
  g.add(casing, cap, uptake);
  if (profile.latticeDetailLevel >= 1) {
    for (const side of [-1, 1]) {
      const recess = new THREE.Mesh(new THREE.BoxGeometry(2.5, height * 0.44, 0.16), mats.darkMat);
      recess.position.set(0.15, 0.05, side * 2.12);
      g.add(recess);
      const slats = profile.latticeDetailLevel >= 2 ? 7 : 4;
      for (let i = 0; i < slats; i++) {
        const y = -height * 0.16 + (i / Math.max(1, slats - 1)) * (height * 0.34);
        const slat = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.06, 0.22), mats.steelMat);
        slat.position.set(0.15, y, side * 2.16);
        g.add(slat);
      }
    }
  }
  return g;
}

export interface MoskvaSuperstructureResult {
  group: THREE.Group;
  highGroup: THREE.Group;
  epicGroup: THREE.Group;
  forwardMast: THREE.Group;
  aftMast: THREE.Group;
  topSteer: THREE.Group;
  topPair: THREE.Group;
  topDome: THREE.Group;
  topDomeLensAnchor: THREE.Group;
  kiteScreech: THREE.Group;
  hangar: THREE.Group;
  hangarDoor: THREE.Mesh;
  funnels: THREE.Group[];
  bridgeWindowMeshes: THREE.Mesh[];
}

export function buildMoskvaSuperstructureAndMasts(
  mats: MoskvaMaterials,
  profile: ShipDetailProfile,
): MoskvaSuperstructureResult {
  const group = new THREE.Group();
  const highGroup = new THREE.Group();
  const epicGroup = new THREE.Group();
  const dl = profile.latticeDetailLevel;

  // ==================== 1. BRUTALIST 5-TIER SOVIET "WEDDING-CAKE" BRIDGE TOWER ====================
  const fwdHouse = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: 19.6, height: 2.9, width: 5.8, foreCut: 0.68, aftCut: 0.5, foreSlope: 1.4, aftSlope: 0.5, bevel: 0.09 }),
    mats.superMat,
  );
  fwdHouse.position.set(8.4, 4.55, 0);
  const fwdCoaming = new THREE.Mesh(new THREE.BoxGeometry(19.8, 0.26, 5.95), mats.darkMat);
  fwdCoaming.position.set(8.4, 3.12, 0);

  const opsDeck = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: 14.5, height: 2.1, width: 5.3, foreCut: 0.6, aftCut: 0.42, foreSlope: 1.15, bevel: 0.08 }),
    mats.superMat,
  );
  opsDeck.position.set(10.8, 6.75, 0);

  const bridgeDeck = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: 11.2, height: 1.65, width: 4.85, foreCut: 0.52, aftCut: 0.34, foreSlope: 0.85, bevel: 0.08 }),
    mats.superMat,
  );
  bridgeDeck.position.set(13.4, 8.45, 0);

  const bridge = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: 8.2, height: 1.55, width: 4.45, foreCut: 0.48, aftCut: 0.3, foreSlope: 0.65, bevel: 0.08 }),
    mats.superMat,
  );
  bridge.position.set(15.2, 9.95, 0);
  const bridgeRoof = new THREE.Mesh(new THREE.BoxGeometry(7.5, 0.24, 4.35), mats.darkMat);
  bridgeRoof.position.set(14.9, 10.78, 0);

  const machineryHouse = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: 16.2, height: 2.4, width: 5.9, foreCut: 0.48, aftCut: 0.52, bevel: 0.09 }),
    mats.superMat,
  );
  machineryHouse.position.set(-3.8, 4.22, 0);

  const aftControlHouse = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: 6.2, height: 3.45, width: 5.7, foreCut: 0.46, aftCut: 0.44, bevel: 0.09 }),
    mats.superMat,
  );
  aftControlHouse.position.set(-24.6, 4.72, 0);
  group.add(fwdHouse, fwdCoaming, opsDeck, bridgeDeck, bridge, bridgeRoof, machineryHouse, aftControlHouse);

  // Cantilevered Soviet solid steel bridge wings & Signal Director tubs
  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.42, 1.45), mats.superMat);
    wing.position.set(15.2, 9.25, side * 2.85);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.58, 0.14), mats.superMat);
    rail.position.set(15.2, 9.72, side * 3.5);
    group.add(wing, rail);
  }

  // Front Door / Argument P-500 missile guidance radome above bridge
  const frontDoor = new THREE.Mesh(
    new THREE.SphereGeometry(1.02, profile.radialSegments, Math.max(8, Math.round(profile.radialSegments * 0.45)), 0, Math.PI * 2, 0, Math.PI * 0.55),
    mats.radarMat,
  );
  frontDoor.position.set(16.8, 10.95, 0);
  group.add(frontDoor);

  // MR-184 Kite Screech AK-130 gun fire-control radar on fore bridge tier
  const kiteScreech = new THREE.Group();
  kiteScreech.position.set(20.0, 8.2, 0);
  const kitePed = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.58, 0.85, Math.max(10, Math.round(profile.radialSegments * 0.6))), mats.superMat);
  const kiteDome = new THREE.Mesh(
    new THREE.SphereGeometry(0.62, Math.max(12, Math.round(profile.radialSegments * 0.6)), 10, 0, Math.PI * 2, 0, Math.PI * 0.65),
    mats.radarMat,
  );
  kiteDome.position.y = 0.45;
  kiteScreech.add(kitePed, kiteDome);
  group.add(kiteScreech);

  // Recessed Soviet bridge glazing under deep storm hoods
  const bridgeWindowMeshes: THREE.Mesh[] = [];
  if (profile.includeRecessedWindows) {
    const fRow = buildRecessedGlazingStrip({
      count: 6,
      spacing: 0.66,
      paneWidth: 0.5,
      paneHeight: 0.38,
      windowMat: mats.windowMat,
      frameMat: mats.darkMat,
      includeWipers: profile.includeEpicMicroDetails,
    });
    fRow.group.rotation.y = Math.PI * 0.5;
    fRow.group.position.set(18.95, 10.05, 0);
    group.add(fRow.group);
    bridgeWindowMeshes.push(...fRow.glassMeshes);
    for (const side of [-1, 1]) {
      const sRow = buildRecessedGlazingStrip({
        count: 6,
        spacing: 0.94,
        paneWidth: 0.7,
        paneHeight: 0.38,
        windowMat: mats.windowMat,
        frameMat: mats.darkMat,
        includeWipers: profile.includeEpicMicroDetails,
      });
      if (side < 0) sRow.group.rotation.y = Math.PI;
      sRow.group.position.set(15.2, 10.05, side * 2.26);
      group.add(sRow.group);
      bridgeWindowMeshes.push(...sRow.glassMeshes);
    }
  } else {
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.38, 3.6), mats.windowMat);
    band.position.set(18.95, 10.05, 0);
    group.add(band);
    bridgeWindowMeshes.push(band);
  }

  // Twin wide swept-back Soviet funnels
  const f1 = buildSovietFunnel(mats, profile, 4.1);
  f1.position.set(-0.6, 6.95, 0);
  const f2 = buildSovietFunnel(mats, profile, 4.1);
  f2.position.set(-5.8, 6.95, 0);
  const funnels = [f1, f2];
  group.add(f1, f2);

  // Ka-27 stepped hangar + sliding hangar door
  const hangar = new THREE.Group();
  const hBody = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: 8.2, height: 3.4, width: 5.8, foreCut: 0.4, aftCut: 0.34, bevel: 0.08 }),
    mats.superMat,
  );
  hBody.position.set(-30.8, 4.68, 0);
  const hDoor = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.35, 4.2), mats.darkMat);
  hDoor.position.set(-34.95, 4.42, 0);
  hangar.add(hBody, hDoor);
  group.add(hangar);

  // ==================== 2. UNMISTAKABLE 3R41 VOLNA (TOP DOME) CYCLOPS RADAR ====================
  const topDome = new THREE.Group();
  topDome.position.set(-24.8, 6.45, 0);
  const tdPed = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 2.08, 2.0, profile.radialSegments), mats.superMat);
  tdPed.position.y = 1.0;
  const tdCollar = new THREE.Mesh(new THREE.CylinderGeometry(1.94, 1.94, 0.3, profile.radialSegments), mats.darkMat);
  tdCollar.position.y = 2.05;
  // Main cyclops dome tilted aft-upward with flat dark-gray circular phased-array lens face
  const tdHead = new THREE.Group();
  tdHead.position.set(0.05, 2.55, 0);
  tdHead.rotation.z = 0.56; // tilted ~32° looking aft-upward
  const tdSphere = new THREE.Mesh(
    new THREE.SphereGeometry(1.82, profile.radialSegments, Math.max(10, Math.round(profile.radialSegments * 0.5)), 0, Math.PI * 2, 0, Math.PI * 0.55),
    mats.radarMat,
  );
  tdSphere.rotation.z = Math.PI * 0.5;
  tdHead.add(tdSphere);
  // Flat dark-gray circular phased-array lens face + bezel ring facing aft (-X)
  const lensBezel = new THREE.Mesh(new THREE.TorusGeometry(1.46, 0.09, 8, profile.radialSegments), mats.darkMat);
  lensBezel.rotation.y = Math.PI * 0.5;
  lensBezel.position.x = -0.32;
  const lensFace = new THREE.Mesh(new THREE.CircleGeometry(1.44, profile.radialSegments), mats.darkMat);
  lensFace.rotation.y = -Math.PI * 0.5;
  lensFace.position.x = -0.36;
  const lensInner = new THREE.Mesh(
    new THREE.CircleGeometry(1.18, profile.radialSegments),
    new THREE.MeshStandardMaterial({ color: 0x3b454c, metalness: 0.32, roughness: 0.48 }),
  );
  lensInner.rotation.y = -Math.PI * 0.5;
  lensInner.position.x = -0.38;
  // Flush local-+Z fracture anchor aligned directly with the tilted circular lens face
  const topDomeLensAnchor = new THREE.Group();
  topDomeLensAnchor.position.set(-0.39, 0, 0);
  topDomeLensAnchor.rotation.y = -Math.PI * 0.5;
  tdHead.add(lensBezel, lensFace, lensInner, topDomeLensAnchor);
  // Flanking mini guidance horn domes
  for (const side of [-1, 1]) {
    const mini = new THREE.Mesh(
      new THREE.SphereGeometry(0.46, Math.max(10, Math.round(profile.radialSegments * 0.5)), 8),
      mats.radarMat,
    );
    mini.position.set(-0.25, 2.25, side * 1.98);
    topDome.add(mini);
  }
  topDome.add(tdPed, tdCollar, tdHead);
  group.add(topDome);

  // ==================== 3. ICONIC SOLID PYRAMIDAL FOREMAST + SLENDER HAZE-GRAY LATTICE AFT MAST ====================
  const forwardMast = new THREE.Group();
  forwardMast.position.set(6.8, 7.7, 0);
  forwardMast.add(
    buildSolidPyramidalMast({
      height: 9.6,
      baseWidthX: 3.0,
      baseWidthZ: 2.9,
      topWidthX: 1.15,
      topWidthZ: 1.15,
      mat: mats.superMat,
      darkMat: mats.darkMat,
      platformMat: mats.steelMat,
      railMat: mats.railMat,
      sponsons: [
        { frac: 0.36, widthX: 3.3, widthZ: 4.1, offsetX: 0.35 },
        { frac: 0.64, widthX: 2.6, widthZ: 3.4, offsetX: 0.15 },
        { frac: 0.9, widthX: 1.9, widthZ: 2.3 },
      ],
      yardarmFractions: [
        { frac: 0.54, spanZ: 5.4 },
        { frac: 0.8, spanZ: 4.0 },
      ],
      detailLevel: dl,
    }),
  );
  // MR-700 Fregat (Top Steer) back-to-back curved mesh radar!
  const topSteer = new THREE.Group();
  topSteer.position.set(0, 10.25, 0);
  const steerA = buildRibbedRadarDish({
    width: 4.6,
    height: 1.85,
    curvature: 0.34,
    ribCols: dl >= 3 ? 12 : dl >= 2 ? 8 : 5,
    ribRows: dl >= 3 ? 6 : 4,
    ribMat: mats.radarMat,
    frameMat: mats.superMat,
  });
  steerA.position.x = 0.24;
  const steerB = steerA.clone();
  steerB.rotation.y = Math.PI;
  steerB.position.x = -0.24;
  topSteer.add(steerA, steerB);
  forwardMast.add(topSteer);
  group.add(forwardMast);

  const aftMast = new THREE.Group();
  aftMast.position.set(-10.8, 5.4, 0);
  aftMast.add(
    buildOpenLatticeMast({
      height: 11.2,
      baseWidthX: 2.8,
      baseWidthZ: 2.6,
      topWidthX: 1.05,
      topWidthZ: 1.0,
      bays: 6,
      strutRadius: 0.064,
      braceRadiusScale: 0.42,
      mat: mats.superMat,
      platformMat: mats.steelMat,
      railMat: mats.railMat,
      platformFractions: [0.4, 0.72, 0.94],
      yardarmFractions: [{ frac: 0.58, spanZ: 5.2 }],
      detailLevel: dl,
    }),
  );
  // MASSIVE wide back-to-back MR-800 Voskhod (Top Pair) mesh arrays!
  const topPair = new THREE.Group();
  topPair.position.set(0, 12.0, 0);
  const pairA = buildRibbedRadarDish({
    width: 6.8,
    height: 2.9,
    curvature: 0.78,
    ribCols: dl >= 3 ? 14 : dl >= 2 ? 10 : 6,
    ribRows: dl >= 3 ? 8 : dl >= 2 ? 5 : 4,
    ribMat: mats.radarMat,
    frameMat: mats.superMat,
  });
  pairA.position.x = 0.45;
  const pairB = buildRibbedRadarDish({
    width: 6.8,
    height: 2.35,
    curvature: 0.25,
    ribCols: dl >= 3 ? 14 : dl >= 2 ? 10 : 6,
    ribRows: dl >= 3 ? 7 : 4,
    ribMat: mats.radarMat,
    frameMat: mats.superMat,
  });
  pairB.rotation.y = Math.PI;
  pairB.position.x = -0.45;
  topPair.add(pairA, pairB);
  aftMast.add(topPair);
  group.add(aftMast);

  // High detail: cantilevered bridge catwalks, inclined ladders & watertight doors
  if (dl >= 2) {
    for (const side of [-1, 1]) {
      const cat = new THREE.Mesh(new THREE.BoxGeometry(10.8, 0.11, 0.5), mats.darkMat);
      cat.position.set(12.2, 7.82, side * 2.75);
      highGroup.add(cat);
      highGroup.add(
        buildInstancedGuardrailPath(
          [
            new THREE.Vector3(6.8, 7.88, side * 2.98),
            new THREE.Vector3(17.6, 7.88, side * 2.98),
          ],
          0.46,
          mats.railMat,
          6,
          2,
        ),
      );
      const stair = buildInclinedStaircase(2.35, 0.5, mats.darkMat, mats.railMat);
      stair.position.set(16.2, 3.12, side * 3.0);
      highGroup.add(stair);
      for (const dx of [14.2, 7.8, 1.5, -5.8, -24.5, -31.2]) {
        const door = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.32, 0.12), mats.darkMat);
        door.position.set(dx, 3.92, side * 2.92);
        highGroup.add(door);
      }
    }
  }

  // EPIC exclusive micro-details: full mast rigging stay-wires, pelorus stands, whip antennas, firehoses
  if (profile.includeEpicMicroDetails) {
    const stayPairs: Array<readonly [THREE.Vector3, THREE.Vector3]> = [
      [new THREE.Vector3(6.8, 17.0, 0), new THREE.Vector3(15.2, 10.85, 2.05)],
      [new THREE.Vector3(6.8, 17.0, 0), new THREE.Vector3(15.2, 10.85, -2.05)],
      [new THREE.Vector3(6.8, 17.0, 0), new THREE.Vector3(-10.8, 16.4, 0)],
      [new THREE.Vector3(-10.8, 16.4, 0), new THREE.Vector3(-24.8, 7.6, 2.5)],
      [new THREE.Vector3(-10.8, 16.4, 0), new THREE.Vector3(-24.8, 7.6, -2.5)],
      [new THREE.Vector3(-10.8, 12.6, 2.2), new THREE.Vector3(-19.5, 3.1, 3.5)],
      [new THREE.Vector3(-10.8, 12.6, -2.2), new THREE.Vector3(-19.5, 3.1, -3.5)],
    ];
    epicGroup.add(buildStrutBatch(stayPairs, 0.015, mats.darkMat, 6));
    for (const side of [-1, 1]) {
      const pel = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.82, 12), mats.steelMat);
      pel.position.set(15.8, 9.85, side * 3.15);
      const binoc = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.11, 0.16), mats.darkMat);
      binoc.position.set(15.86, 10.3, side * 3.15);
      epicGroup.add(pel, binoc);

      for (const wx of [12.0, -24.6]) {
        const wy = wx > 0 ? 10.88 : 6.45;
        const wz = side * 2.1;
        const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.26, 10), mats.radarMat);
        ins.position.set(wx, wy + 0.13, wz);
        const whip = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.03, 5.4, 8), mats.darkMat);
        whip.position.set(wx, wy + 2.8, wz);
        epicGroup.add(ins, whip);
      }

      const fh = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.56, 0.14), mats.redMat);
      fh.position.set(11.4, 4.02, side * 2.94);
      epicGroup.add(fh);
    }
  }

  return { group, highGroup, epicGroup, forwardMast, aftMast, topSteer, topPair, topDome, topDomeLensAnchor, kiteScreech, hangar, hangarDoor: hDoor, funnels, bridgeWindowMeshes };
}
