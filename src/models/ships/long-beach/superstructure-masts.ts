import * as THREE from "three";
import {
  buildCantedDeckhouseGeometry,
  buildInclinedStaircase,
  buildInstancedGuardrailPath,
  buildOpenLatticeMast,
  buildRecessedGlazingStrip,
  buildRibbedRadarDish,
  buildStrutBatch,
} from "../shared-cad-math";
import type { ShipDetailProfile } from "../../ship-detail-config";
import type { LongBeachMaterials } from "./hull-and-textures";

function createUSFlagTexture() {
  const c = document.createElement("canvas");
  c.width = 247; c.height = 130;
  const ctx = c.getContext("2d")!;
  for (let i = 0; i < 13; i++) {
    ctx.fillStyle = i % 2 === 0 ? "#b22234" : "#f5f4ed";
    ctx.fillRect(0, i * 10, 247, 10);
  }
  ctx.fillStyle = "#3c3b6e";
  ctx.fillRect(0, 0, 99, 70);
  ctx.fillStyle = "#fff";
  for (let r = 0; r < 5; r++)
    for (let col = 0; col < 6; col++) {
      ctx.beginPath();
      ctx.arc(9 + col * 16 + (r % 2) * 8, 8 + r * 14, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Authentic smooth light-gray/off-white flat recessed SCANFAR billboard plates
 * (CGN-9's iconic former AN/SPS-32 wide rectangular & AN/SPS-33 tall vertical panels).
 */
function buildScanfarArray(w: number, h: number, mats: LongBeachMaterials, detailLevel: number): THREE.Group {
  const g = new THREE.Group();
  const bezel = new THREE.Mesh(new THREE.BoxGeometry(w + 0.18, h + 0.18, 0.14), mats.steelMat);
  const face = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.1), mats.arrayMat);
  face.position.z = 0.055;
  const drip = new THREE.Mesh(new THREE.BoxGeometry(w + 0.24, 0.06, 0.2), mats.steelMat);
  drip.position.set(0, h * 0.5 + 0.11, 0.08);
  g.add(bezel, face, drip);

  if (detailLevel >= 2) {
    // Subtle crisp vertical & horizontal plate seam grid (light steel — never jail bars!)
    const pairs: Array<readonly [THREE.Vector3, THREE.Vector3]> = [];
    const cols = Math.max(2, Math.round(w / 0.8));
    const rows = Math.max(2, Math.round(h / 0.72));
    for (let c = 1; c < cols; c++) {
      const px = -w * 0.5 + (c / cols) * w;
      pairs.push([new THREE.Vector3(px, -h * 0.49, 0.112), new THREE.Vector3(px, h * 0.49, 0.112)]);
    }
    for (let r = 1; r < rows; r++) {
      const py = -h * 0.5 + (r / rows) * h;
      pairs.push([new THREE.Vector3(-w * 0.49, py, 0.112), new THREE.Vector3(w * 0.49, py, 0.112)]);
    }
    if (pairs.length) g.add(buildStrutBatch(pairs, 0.011, mats.steelMat, 5));
  }
  return g;
}

export interface ScanfarPanelInfo {
  object: THREE.Group;
  width: number;
  height: number;
}

export interface LongBeachSuperstructureResult {
  group: THREE.Group;
  highGroup: THREE.Group;
  epicGroup: THREE.Group;
  mast: THREE.Group;
  aftMast: THREE.Group;
  radar: THREE.Group;
  sps49: THREE.Group;
  fireControl: THREE.Group;
  scanfarPanels: ScanfarPanelInfo[];
  windows: THREE.Group;
  ventTrunks: THREE.Group;
  flag: THREE.Mesh;
  bridgeWindowMeshes: THREE.Mesh[];
}

export function buildLongBeachSuperstructureAndMasts(
  mats: LongBeachMaterials,
  profile: ShipDetailProfile,
): LongBeachSuperstructureResult {
  const group = new THREE.Group();
  const highGroup = new THREE.Group();
  const epicGroup = new THREE.Group();
  const dl = profile.latticeDetailLevel;

  // ==================== 1. LOWER DECKHOUSE & ELECTRONICS BLOCK ====================
  const lowerHouse = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: 23.8, height: 2.6, width: 5.25, foreCut: 0.42, aftCut: 0.34, bevel: 0.08 }),
    mats.superMat,
  );
  lowerHouse.position.set(1.0, 4.72, 0);
  const lowerCoaming = new THREE.Mesh(new THREE.BoxGeometry(24.0, 0.24, 5.4), mats.darkMat);
  lowerCoaming.position.set(1.0, 3.54, 0);

  const aftDeckhouse = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: 11.8, height: 2.0, width: 4.85, foreCut: 0.3, aftCut: 0.34, bevel: 0.08 }),
    mats.superMat,
  );
  aftDeckhouse.position.set(-12.6, 4.42, 0);
  group.add(lowerHouse, lowerCoaming, aftDeckhouse);

  // ==================== 2. ICONIC MONUMENTAL SKYSCRAPER "CUBE" TOWER ====================
  const scanfTower = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: 8.4, height: 7.6, width: 5.0, foreCut: 0.24, aftCut: 0.22, tumblehomeZ: 0.08, bevel: 0.08 }),
    mats.superMat,
  );
  scanfTower.position.set(7.8, 9.75, 0);
  const scanfCrown = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: 8.8, height: 1.65, width: 4.95, foreCut: 0.34, aftCut: 0.24, foreSlope: 0.28, bevel: 0.08 }),
    mats.superMat,
  );
  scanfCrown.position.set(8.1, 14.35, 0);
  const scanfCap = new THREE.Mesh(new THREE.BoxGeometry(8.55, 0.24, 4.88), mats.darkMat);
  scanfCap.position.set(8.1, 15.22, 0);
  group.add(scanfTower, scanfCrown, scanfCap);

  // 4-face smooth light-gray/off-white SCANFAR billboard panels (SPS-32 wide + SPS-33 tall)
  const scanfarPanels: ScanfarPanelInfo[] = [];
  const sps32Fwd = buildScanfarArray(3.1, 1.45, mats, dl);
  sps32Fwd.rotation.y = Math.PI * 0.5;
  sps32Fwd.position.set(12.02, 11.6, 0);
  const sps33Fwd = buildScanfarArray(1.45, 2.35, mats, dl);
  sps33Fwd.rotation.y = Math.PI * 0.5;
  sps33Fwd.position.set(12.02, 9.1, 0);
  group.add(sps32Fwd, sps33Fwd);
  scanfarPanels.push({ object: sps32Fwd, width: 3.05, height: 1.4 }, { object: sps33Fwd, width: 1.4, height: 2.3 });

  for (const side of [-1, 1]) {
    const sps32Side = buildScanfarArray(3.2, 1.45, mats, dl);
    if (side < 0) sps32Side.rotation.y = Math.PI;
    sps32Side.position.set(9.2, 11.6, side * 2.51);
    const sps33Side = buildScanfarArray(1.45, 2.35, mats, dl);
    if (side < 0) sps33Side.rotation.y = Math.PI;
    sps33Side.position.set(6.15, 9.75, side * 2.51);
    group.add(sps32Side, sps33Side);
    scanfarPanels.push({ object: sps32Side, width: 3.15, height: 1.4 }, { object: sps33Side, width: 1.4, height: 2.3 });

    // Open cantilevered bridge wings + solid windscreens
    const wing = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.2, 1.35), mats.darkMat);
    wing.position.set(10.2, 13.78, side * 2.9);
    const bulwark = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.68, 0.14), mats.superMat);
    bulwark.position.set(10.2, 14.16, side * 3.52);
    group.add(wing, bulwark);
  }

  // Wrap-around cantilevered maintenance catwalks with guardrails on 2 levels of the skyscraper cube
  if (dl >= 1) {
    for (const cy of [7.55, 12.95]) {
      const catW = 9.4;
      const catZ = 5.8;
      for (const side of [-1, 1]) {
        const deck = new THREE.Mesh(new THREE.BoxGeometry(catW, 0.11, 0.52), mats.darkMat);
        deck.position.set(7.8, cy, side * (catZ * 0.5 - 0.14));
        highGroup.add(deck);
        if (dl >= 2) {
          highGroup.add(
            buildInstancedGuardrailPath(
              [
                new THREE.Vector3(7.8 - catW * 0.49, cy + 0.055, side * (catZ * 0.5 + 0.08)),
                new THREE.Vector3(7.8 + catW * 0.49, cy + 0.055, side * (catZ * 0.5 + 0.08)),
              ],
              0.48,
              mats.railMat,
              dl >= 3 ? 8 : 6,
              2,
            ),
          );
        }
      }
      const fwdCat = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.11, catZ + 0.16), mats.darkMat);
      fwdCat.position.set(12.42, cy, 0);
      highGroup.add(fwdCat);
      if (dl >= 2) {
        highGroup.add(
          buildInstancedGuardrailPath(
            [
              new THREE.Vector3(12.66, cy + 0.055, -catZ * 0.5),
              new THREE.Vector3(12.66, cy + 0.055, catZ * 0.5),
            ],
            0.48,
            mats.railMat,
            dl >= 3 ? 8 : 6,
            2,
          ),
        );
      }
    }
  }

  // ==================== 3. RECESSED BRIDGE GLAZING ====================
  const windows = new THREE.Group();
  const bridgeWindowMeshes: THREE.Mesh[] = [];
  if (profile.includeRecessedWindows) {
    const fRow = buildRecessedGlazingStrip({
      count: 6,
      spacing: 0.72,
      paneWidth: 0.56,
      paneHeight: 0.52,
      windowMat: mats.windowMat,
      frameMat: mats.darkMat,
      includeWipers: profile.includeEpicMicroDetails,
    });
    fRow.group.rotation.y = Math.PI * 0.5;
    fRow.group.position.set(12.46, 14.38, 0);
    windows.add(fRow.group);
    bridgeWindowMeshes.push(...fRow.glassMeshes);
    for (const side of [-1, 1]) {
      const sRow = buildRecessedGlazingStrip({
        count: 5,
        spacing: 0.96,
        paneWidth: 0.72,
        paneHeight: 0.52,
        windowMat: mats.windowMat,
        frameMat: mats.darkMat,
        includeWipers: profile.includeEpicMicroDetails,
      });
      if (side < 0) sRow.group.rotation.y = Math.PI;
      sRow.group.position.set(9.4, 14.38, side * 2.5);
      windows.add(sRow.group);
      bridgeWindowMeshes.push(...sRow.glassMeshes);
    }
  } else {
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.5, 4.1), mats.windowMat);
    band.position.set(12.46, 14.38, 0);
    windows.add(band);
    bridgeWindowMeshes.push(band);
  }
  group.add(windows);

  // Reactor compartment ventilation trunk (nuclear cruiser — no smoky funnels)
  const ventTrunks = new THREE.Group();
  const trunkA = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: 4.5, height: 2.05, width: 3.1, foreSlope: 0.28, aftSlope: 0.18, bevel: 0.08 }),
    mats.superMat,
  );
  trunkA.position.set(-4.2, 7.05, 0);
  const trunkCap = new THREE.Mesh(new THREE.BoxGeometry(3.95, 0.22, 2.75), mats.darkMat);
  trunkCap.position.set(-4.2, 8.12, 0);
  ventTrunks.add(trunkA, trunkCap);
  group.add(ventTrunks);

  // Fire-control pedestal housing atop SCANFAR cube
  const fireControl = new THREE.Group();
  fireControl.userData.static = true;
  fireControl.position.set(7.8, 15.35, 0);
  const fcBase = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1.02, 0.65, profile.radialSegments), mats.superMat);
  const fcDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.72, 0.85, profile.radialSegments), mats.superMat);
  fcDrum.position.y = 0.72;
  fireControl.add(fcBase, fcDrum);
  group.add(fireControl);

  // ==================== 4. TWIN SLENDER HAZE-GRAY LATTICE MASTS ====================
  const mast = new THREE.Group();
  mast.position.set(0.4, 6.02, 0);
  mast.add(
    buildOpenLatticeMast({
      height: 11.8,
      baseWidthX: 2.5,
      baseWidthZ: 2.4,
      topWidthX: 0.9,
      topWidthZ: 0.9,
      bays: 6,
      strutRadius: 0.06,
      braceRadiusScale: 0.42,
      mat: mats.superMat,
      platformMat: mats.steelMat,
      railMat: mats.railMat,
      platformFractions: [0.42, 0.72, 0.96],
      yardarmFractions: [
        { frac: 0.56, spanZ: 4.8 },
        { frac: 0.82, spanZ: 3.3 },
      ],
      detailLevel: dl,
    }),
  );
  // AN/SPS-48E 3D slatted planar radar on forward Haze-Gray lattice mast
  const radar = new THREE.Group();
  radar.position.set(0.4, 18.45, 0);
  const sps48Dish = buildRibbedRadarDish({
    width: 3.6,
    height: 2.4,
    curvature: 0.14,
    ribCols: dl >= 3 ? 12 : dl >= 2 ? 8 : 5,
    ribRows: dl >= 3 ? 10 : dl >= 2 ? 7 : 4,
    ribMat: mats.railMat,
    frameMat: mats.superMat,
    includeFeedArm: dl >= 2,
  });
  sps48Dish.rotation.z = 0.24;
  radar.add(sps48Dish);
  const searchBeam = new THREE.Mesh(
    new THREE.ConeGeometry(12, 95, 16, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x62f2df, transparent: true, opacity: 0.0, colorWrite: false, depthWrite: false, side: THREE.DoubleSide }),
  );
  searchBeam.scale.setScalar(0.001);
  searchBeam.rotation.z = -Math.PI * 0.5;
  searchBeam.position.x = 48;
  searchBeam.visible = false;
  radar.add(searchBeam);
  radar.userData.searchBeam = searchBeam;
  group.add(mast, radar);

  // Aft slender Haze-Gray 4-leg open lattice mast + curved ribbed AN/SPS-49 mesh dish + US ensign
  const aftMast = new THREE.Group();
  aftMast.position.set(-9.8, 5.42, 0);
  aftMast.add(
    buildOpenLatticeMast({
      height: 10.8,
      baseWidthX: 2.2,
      baseWidthZ: 2.1,
      topWidthX: 0.85,
      topWidthZ: 0.85,
      bays: 5,
      strutRadius: 0.056,
      braceRadiusScale: 0.42,
      mat: mats.superMat,
      platformMat: mats.steelMat,
      railMat: mats.railMat,
      platformFractions: [0.46, 0.9],
      yardarmFractions: [{ frac: 0.68, spanZ: 4.2 }],
      detailLevel: dl,
    }),
  );
  const sps49 = new THREE.Group();
  sps49.position.set(-9.8, 16.85, 0);
  sps49.add(
    buildRibbedRadarDish({
      width: 4.6,
      height: 2.6,
      curvature: 0.78,
      ribCols: dl >= 3 ? 14 : dl >= 2 ? 10 : 6,
      ribRows: dl >= 3 ? 9 : dl >= 2 ? 6 : 4,
      ribMat: mats.railMat,
      frameMat: mats.superMat,
      includeFeedArm: dl >= 1,
    }),
  );
  group.add(aftMast, sps49);

  // Animated US ensign flag on aft mast gaff
  const flagGeo = new THREE.PlaneGeometry(2.6, 1.4, 10, 4);
  const flag = new THREE.Mesh(
    flagGeo,
    new THREE.MeshStandardMaterial({ map: createUSFlagTexture(), side: THREE.DoubleSide, roughness: 0.72 }),
  );
  flag.position.set(-11.8, 14.2, 0.25);
  group.add(flag);

  // High detail: exterior companionway stairs, watertight doors, louvers & firemain piping
  if (dl >= 2) {
    for (const side of [-1, 1]) {
      const st1 = buildInclinedStaircase(2.55, 0.52, mats.darkMat, mats.railMat);
      st1.position.set(2.2, 3.48, side * 2.75);
      const st2 = buildInclinedStaircase(2.55, 0.48, mats.darkMat, mats.railMat);
      st2.position.set(11.1, 6.02, side * 2.72);
      highGroup.add(st1, st2);

      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 21.5, 8), mats.railMat);
      pipe.rotation.z = Math.PI * 0.5;
      pipe.position.set(1.0, 3.9, side * 2.65);
      highGroup.add(pipe);

      for (const dx of [-5.8, -0.4, 5.2, 9.8]) {
        const door = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.32, 0.12), mats.darkMat);
        door.position.set(dx, 4.35, side * 2.65);
        highGroup.add(door);
      }
      for (const lx of [-4.8, -3.2, 2.2]) {
        const louver = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.85, 0.14), mats.darkMat);
        louver.position.set(lx, 7.12, side * 1.58);
        highGroup.add(louver);
      }
    }
  }

  // EPIC exclusive micro-details: full rigging stay-wires, peloruses, whip antennas, firehoses
  if (profile.includeEpicMicroDetails) {
    const stayPairs: Array<readonly [THREE.Vector3, THREE.Vector3]> = [
      [new THREE.Vector3(0.4, 17.5, 0), new THREE.Vector3(8.1, 15.25, 2.15)],
      [new THREE.Vector3(0.4, 17.5, 0), new THREE.Vector3(8.1, 15.25, -2.15)],
      [new THREE.Vector3(0.4, 17.5, 0), new THREE.Vector3(-9.8, 16.0, 0)],
      [new THREE.Vector3(0.4, 13.0, 2.0), new THREE.Vector3(10.2, 14.2, 3.4)],
      [new THREE.Vector3(0.4, 13.0, -2.0), new THREE.Vector3(10.2, 14.2, -3.4)],
      [new THREE.Vector3(-9.8, 16.0, 0), new THREE.Vector3(-20.2, 3.6, 2.4)],
      [new THREE.Vector3(-9.8, 16.0, 0), new THREE.Vector3(-20.2, 3.6, -2.4)],
      [new THREE.Vector3(-9.8, 13.2, 1.8), new THREE.Vector3(-15.5, 5.5, 2.3)],
      [new THREE.Vector3(-9.8, 13.2, -1.8), new THREE.Vector3(-15.5, 5.5, -2.3)],
    ];
    epicGroup.add(buildStrutBatch(stayPairs, 0.015, mats.darkMat, 6));
    for (const side of [-1, 1]) {
      const pel = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.85, 12), mats.steelMat);
      pel.position.set(10.6, 14.3, side * 3.22);
      const binoc = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.11, 0.16), mats.darkMat);
      binoc.position.set(10.66, 14.78, side * 3.22);
      epicGroup.add(pel, binoc);

      for (const wx of [6.4, 11.2, -6.2]) {
        const wy = wx > 0 ? 15.32 : 5.45;
        const wz = side * (wx > 0 ? 2.1 : 2.25);
        const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.26, 10), mats.roundMat);
        ins.position.set(wx, wy + 0.13, wz);
        const whip = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.03, 5.2, 8), mats.darkMat);
        whip.position.set(wx, wy + 2.7, wz);
        epicGroup.add(ins, whip);
      }

      for (const fx of [4.2, -10.8]) {
        const box = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.56, 0.14), mats.redMat);
        box.position.set(fx, 4.3, side * 2.66);
        epicGroup.add(box);
      }
    }
  }

  return { group, highGroup, epicGroup, mast, aftMast, radar, sps49, fireControl, scanfarPanels, windows, ventTrunks, flag, bridgeWindowMeshes };
}
