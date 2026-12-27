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
import { longitudinal, type TiconderogaMaterials } from "./hull-and-textures";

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

/** Authentic flush-inset octagonal AN/SPY-1B phased-array billboard with stepped bezel, weather hood & T/R elements. */
function buildSpy1BArray(
  mats: TiconderogaMaterials,
  profile: ShipDetailProfile,
  position: THREE.Vector3,
  rotation: THREE.Euler,
): THREE.Group {
  const g = new THREE.Group();
  g.position.copy(position);
  g.rotation.copy(rotation);
  const outerBezel = new THREE.Mesh(new THREE.CylinderGeometry(2.15, 2.2, 0.18, 8), mats.borderMat);
  outerBezel.rotation.x = Math.PI * 0.5;
  const innerBezel = new THREE.Mesh(new THREE.CylinderGeometry(1.98, 2.02, 0.16, 8), mats.darkMat);
  innerBezel.rotation.x = Math.PI * 0.5;
  innerBezel.position.z = 0.05;
  const panelMat = mats.arrayMat.clone();
  const panel = new THREE.Mesh(new THREE.CylinderGeometry(1.88, 1.88, 0.14, 8), panelMat);
  panel.rotation.x = Math.PI * 0.5;
  panel.position.z = 0.1;
  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.08, 0.28), mats.darkMat);
  hood.position.set(0, 1.94, 0.14);
  g.add(outerBezel, innerBezel, panel, hood);

  if (profile.latticeDetailLevel >= 2) {
    const pts: THREE.Vector2[] = [];
    const step = profile.latticeDetailLevel >= 3 ? 0.22 : 0.28;
    for (let x = -1.35; x <= 1.35; x += step)
      for (let y = -1.35; y <= 1.35; y += step)
        if (Math.hypot(x, y) <= 1.54) pts.push(new THREE.Vector2(x, y));
    const modGeo = new THREE.CircleGeometry(0.03, 6);
    const modMat = new THREE.MeshStandardMaterial({ color: 0xe2e7eb, metalness: 0.22, roughness: 0.55 });
    const modules = new THREE.InstancedMesh(modGeo, modMat, pts.length);
    const m = new THREE.Matrix4();
    pts.forEach((p, idx) => {
      m.makeTranslation(p.x, p.y, 0.18);
      modules.setMatrixAt(idx, m);
    });
    modules.instanceMatrix.needsUpdate = true;
    modules.name = "SPY-1B T/R modules";
    g.add(modules);
    g.userData.moduleCount = pts.length;
  } else {
    g.userData.moduleCount = 0;
  }
  g.userData.panel = panel;
  return g;
}

/** Slanted US Navy Spruance/Ticonderoga gas-turbine funnel with dark intake louvers & blackened twin uptakes. */
function buildAegisFunnel(mats: TiconderogaMaterials, profile: ShipDetailProfile, widthX: number, height: number, widthZ: number): THREE.Group {
  const g = new THREE.Group();
  const casing = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: widthX, height, width: widthZ, foreSlope: 0.52, aftSlope: 0.42, tumblehomeZ: 0.22, bevel: 0.08 }),
    mats.superMat,
  );
  const cap = new THREE.Mesh(new THREE.BoxGeometry(widthX * 0.72, 0.28, widthZ * 0.74), mats.darkMat);
  cap.position.y = height * 0.5 + 0.08;
  g.add(casing, cap);
  for (const dz of [-0.55, 0.55]) {
    const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 0.8, Math.max(10, Math.round(profile.radialSegments * 0.6))), mats.darkMat);
    stack.position.set(-0.15, height * 0.5 + 0.4, dz);
    g.add(stack);
  }
  if (profile.latticeDetailLevel >= 1) {
    for (const side of [-1, 1]) {
      const recess = new THREE.Mesh(new THREE.BoxGeometry(widthX * 0.54, height * 0.42, 0.14), mats.darkMat);
      recess.position.set(0.12, 0.1, side * (widthZ * 0.46));
      g.add(recess);
      const slats = profile.latticeDetailLevel >= 2 ? 6 : 3;
      for (let i = 0; i < slats; i++) {
        const y = -height * 0.16 + (i / Math.max(1, slats - 1)) * (height * 0.32);
        const slat = new THREE.Mesh(new THREE.BoxGeometry(widthX * 0.5, 0.05, 0.18), mats.steelMat);
        slat.position.set(0.12, y, side * (widthZ * 0.48));
        g.add(slat);
      }
    }
  }
  return g;
}

/** Authentic AN/SLQ-32(V)3 EW wedge pod on bridge-wing sponsons. */
function buildSlq32Pod(mats: TiconderogaMaterials): THREE.Group {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.24, 0.72), mats.darkMat);
  const body = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: 1.0, height: 0.78, width: 0.62, foreCut: 0.22, aftCut: 0.22, tumblehomeZ: 0.08, bevel: 0.04 }),
    mats.superMat,
  );
  body.position.y = 0.48;
  const lens = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.34, 0.66), mats.darkMat);
  lens.position.y = 0.5;
  g.add(base, body, lens);
  return g;
}

export interface TiconderogaSuperstructureResult {
  group: THREE.Group;
  highGroup: THREE.Group;
  epicGroup: THREE.Group;
  foreMast: THREE.Group;
  aftMast: THREE.Group;
  radar: THREE.Group;
  sps49: THREE.Group;
  fireControl: THREE.Group;
  arrays: THREE.Group[];
  slq32Pods: THREE.Group[];
  exhaustUptakes: THREE.Group[];
  hangarDoors: THREE.Mesh[];
  flag: THREE.Mesh;
  bridgeWindowMeshes: THREE.Mesh[];
}

export function buildTiconderogaSuperstructureAndMasts(
  mats: TiconderogaMaterials,
  profile: ShipDetailProfile,
): TiconderogaSuperstructureResult {
  const group = new THREE.Group();
  const highGroup = new THREE.Group();
  const epicGroup = new THREE.Group();
  const dl = profile.latticeDetailLevel;

  // ==================== 1. FORWARD AEGIS DECKHOUSE + OVERHANGING PILOTHOUSE ("THE BROW") ====================
  const fwdHouse = new THREE.Mesh(
    buildCantedDeckhouseGeometry({
      length: longitudinal(12.6),
      height: 5.4,
      width: 6.35,
      foreCut: longitudinal(1.6),
      aftCut: 0.4,
      foreSlope: longitudinal(0.5),
      tumblehomeZ: 0.42,
      bevel: 0.09,
    }),
    mats.superMat,
  );
  fwdHouse.position.set(longitudinal(7.2), 5.6, 0);
  const fwdCoaming = new THREE.Mesh(new THREE.BoxGeometry(longitudinal(12.8), 0.24, 6.5), mats.darkMat);
  fwdCoaming.position.set(longitudinal(7.2), 3.05, 0);
  const fwdCap = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: longitudinal(9.8), height: 0.28, width: 5.85, foreCut: longitudinal(1.4), aftCut: 0.3, bevel: 0.06 }),
    mats.darkMat,
  );
  fwdCap.position.set(longitudinal(7.9), 8.32, 0);

  // Overhanging Ticonderoga pilothouse ("The Brow")
  const bridge = new THREE.Mesh(
    buildCantedDeckhouseGeometry({
      length: longitudinal(6.8),
      height: 2.35,
      width: 5.55,
      foreCut: longitudinal(1.1),
      aftCut: 0.34,
      foreSlope: longitudinal(0.35),
      tumblehomeZ: 0.2,
      bevel: 0.08,
    }),
    mats.superMat,
  );
  bridge.position.set(longitudinal(9.4), 9.48, 0);
  const bridgeRoof = new THREE.Mesh(new THREE.BoxGeometry(longitudinal(5.9), 0.24, 5.15), mats.darkMat);
  bridgeRoof.position.set(longitudinal(8.9), 10.68, 0);
  group.add(fwdHouse, fwdCoaming, fwdCap, bridge, bridgeRoof);

  // Open bridge wings + AN/SLQ-32(V)3 EW wedge pods on sponsons
  const slq32Pods: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(longitudinal(3.2), 0.2, 1.3), mats.darkMat);
    wing.position.set(longitudinal(9.2), 8.82, side * 3.02);
    const wingWall = new THREE.Mesh(new THREE.BoxGeometry(longitudinal(3.2), 0.62, 0.14), mats.superMat);
    wingWall.position.set(longitudinal(9.2), 9.18, side * 3.6);
    const slqPod = buildSlq32Pod(mats);
    slqPod.position.set(longitudinal(7.0), 8.95, side * 3.35);
    slq32Pods.push(slqPod);
    group.add(wing, wingWall, slqPod);
  }

  // ==================== 2. MIDSHIPS WAIST DIP (SIGNATURE TICONDEROGA TWO-ISLAND PROFILE!) ====================
  const waistBlock = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: longitudinal(6.4), height: 2.2, width: 5.35, foreCut: 0.3, aftCut: 0.3, bevel: 0.08 }),
    mats.superMat,
  );
  waistBlock.position.set(longitudinal(-1.2), 4.05, 0);
  group.add(waistBlock);

  // ==================== 3. RISING STEPPED AFT AEGIS DECKHOUSE + TWIN-BAY SH-60B HANGAR ====================
  const aftHouse = new THREE.Mesh(
    buildCantedDeckhouseGeometry({
      length: longitudinal(11.6),
      height: 5.15,
      width: 6.25,
      foreCut: 0.45,
      aftCut: longitudinal(0.85),
      tumblehomeZ: 0.4,
      bevel: 0.09,
    }),
    mats.superMat,
  );
  aftHouse.position.set(longitudinal(-9.8), 5.45, 0);
  const aftCoaming = new THREE.Mesh(new THREE.BoxGeometry(longitudinal(11.8), 0.24, 6.4), mats.darkMat);
  aftCoaming.position.set(longitudinal(-9.8), 2.98, 0);

  const hangar = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: longitudinal(7.2), height: 3.55, width: 5.85, foreCut: 0.28, aftCut: 0.24, bevel: 0.08 }),
    mats.superMat,
  );
  hangar.position.set(longitudinal(-18.6), 4.65, 0);
  group.add(aftHouse, aftCoaming, hangar);

  // Twin-bay ribbed sliding helicopter hangar doors
  const hangarDoors: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.45, 2.02), mats.darkMat);
    door.position.set(longitudinal(-22.25), 4.42, side * 1.4);
    hangarDoors.push(door);
    group.add(door);
  }

  // ==================== 4. HISTORICALLY CORRECT 4-FACE AN/SPY-1B PLACEMENT ====================
  // Forward AEGIS house: BOW + STARBOARD | Aft AEGIS house: STERN + PORT!
  const arrays: THREE.Group[] = [
    buildSpy1BArray(mats, profile, new THREE.Vector3(longitudinal(13.28), 6.18, 0.0), new THREE.Euler(-0.08, Math.PI * 0.5, 0)), // [0] BOW (fwd house)
    buildSpy1BArray(mats, profile, new THREE.Vector3(longitudinal(7.6), 6.18, -3.02), new THREE.Euler(0, Math.PI, 0)),             // [1] STARBOARD (fwd house)
    buildSpy1BArray(mats, profile, new THREE.Vector3(longitudinal(-15.55), 6.15, 0.0), new THREE.Euler(0, -Math.PI * 0.5, 0)),  // [2] STERN (aft house)
    buildSpy1BArray(mats, profile, new THREE.Vector3(longitudinal(-9.6), 6.15, 2.98), new THREE.Euler(0, 0, 0)),                  // [3] PORT (aft house!)
  ];
  arrays.forEach((a) => group.add(a));

  // Twin slanted gas-turbine funnels (fore above waist dip, aft atop aft AEGIS house)
  const funnelFore = buildAegisFunnel(mats, profile, longitudinal(4.2), 3.2, 3.85);
  funnelFore.position.set(longitudinal(-0.2), 7.55, 0);
  const funnelAft = buildAegisFunnel(mats, profile, longitudinal(4.5), 2.9, 4.05);
  funnelAft.position.set(longitudinal(-8.6), 9.45, 0);
  const exhaustUptakes = [funnelFore, funnelAft];
  group.add(funnelFore, funnelAft);

  // ==================== 5. RECESSED AEGIS BRIDGE GLAZING ====================
  const bridgeWindowMeshes: THREE.Mesh[] = [];
  if (profile.includeRecessedWindows) {
    const fRow = buildRecessedGlazingStrip({
      count: 6,
      spacing: 0.68,
      paneWidth: 0.52,
      paneHeight: 0.44,
      windowMat: mats.windowMat,
      frameMat: mats.darkMat,
      includeWipers: profile.includeEpicMicroDetails,
    });
    fRow.group.rotation.y = Math.PI * 0.5;
    fRow.group.position.set(longitudinal(12.56), 9.85, 0);
    group.add(fRow.group);
    bridgeWindowMeshes.push(...fRow.glassMeshes);
    for (const side of [-1, 1]) {
      const sRow = buildRecessedGlazingStrip({
        count: 5,
        spacing: longitudinal(0.84),
        paneWidth: longitudinal(0.64),
        paneHeight: 0.44,
        windowMat: mats.windowMat,
        frameMat: mats.darkMat,
        includeWipers: profile.includeEpicMicroDetails,
      });
      if (side < 0) sRow.group.rotation.y = Math.PI;
      sRow.group.position.set(longitudinal(9.5), 9.85, side * 2.75);
      group.add(sRow.group);
      bridgeWindowMeshes.push(...sRow.glassMeshes);
    }
  } else {
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.42, 3.9), mats.windowMat);
    band.position.set(longitudinal(12.56), 9.85, 0);
    group.add(band);
    bridgeWindowMeshes.push(band);
  }

  // ==================== 6. TWIN SLENDER HAZE-GRAY LATTICE MASTS + NEEDLE POLE TOPMAST ====================
  const foreMast = new THREE.Group();
  foreMast.position.set(longitudinal(4.0), 8.35, 0);
  foreMast.add(
    buildOpenLatticeMast({
      height: 9.6,
      baseWidthX: 2.15,
      baseWidthZ: 2.15,
      topWidthX: 0.68,
      topWidthZ: 0.68,
      bays: 6,
      strutRadius: 0.056,
      braceRadiusScale: 0.42,
      mat: mats.superMat,
      platformMat: mats.steelMat,
      railMat: mats.railMat,
      platformFractions: [0.38, 0.68, 0.94],
      yardarmFractions: [
        { frac: 0.56, spanZ: 5.0 },
        { frac: 0.8, spanZ: 3.6 },
      ],
      detailLevel: dl,
    }),
  );
  const poleTop = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.088, 4.2, Math.max(8, profile.microSegments)), mats.superMat);
  poleTop.position.y = 11.7;
  const tacan = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.52, Math.max(10, profile.microSegments)), mats.roundMat);
  tacan.position.y = 13.95;
  foreMast.add(poleTop, tacan);
  group.add(foreMast);

  const radar = new THREE.Group();
  radar.userData.static = true;
  radar.position.set(longitudinal(4.0), 16.5, 0);
  const sps55 = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.22, 3.2), mats.roundMat);
  radar.add(sps55);
  const searchBeam = new THREE.Mesh(
    new THREE.ConeGeometry(8, 70, 16, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x62f2df, transparent: true, opacity: 0, colorWrite: false, depthWrite: false, side: THREE.DoubleSide }),
  );
  searchBeam.scale.setScalar(0.001);
  searchBeam.rotation.z = Math.PI * 0.5;
  searchBeam.position.x = 35;
  searchBeam.visible = false;
  radar.add(searchBeam);
  radar.userData.searchBeam = searchBeam;
  group.add(radar);

  const aftMast = new THREE.Group();
  aftMast.position.set(longitudinal(-11.8), 8.05, 0);
  aftMast.add(
    buildOpenLatticeMast({
      height: 9.2,
      baseWidthX: 1.95,
      baseWidthZ: 1.95,
      topWidthX: 0.65,
      topWidthZ: 0.65,
      bays: 5,
      strutRadius: 0.054,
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
  sps49.position.set(longitudinal(-11.8), 18.0, 0);
  sps49.add(
    buildRibbedRadarDish({
      width: 4.8,
      height: 2.7,
      curvature: 0.8,
      ribCols: dl >= 3 ? 14 : dl >= 2 ? 10 : 6,
      ribRows: dl >= 3 ? 9 : dl >= 2 ? 6 : 4,
      ribMat: mats.railMat,
      frameMat: mats.superMat,
      includeFeedArm: dl >= 1,
    }),
  );
  group.add(aftMast, sps49);

  // 2 white OE-82 SATCOM bowls + Mk 36 SRBOC chaff decoy pods
  for (const side of [-1, 1]) {
    const satPed = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 0.55, 10), mats.superMat);
    satPed.position.set(longitudinal(-16.8), 6.72, side * 2.15);
    const satDish = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 8), mats.roundMat);
    satDish.position.set(longitudinal(-16.8), 7.12, side * 2.15);
    const srboc = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.58, 0.56), mats.superMat);
    srboc.position.set(longitudinal(-2.8), 5.38, side * 2.45);
    group.add(satPed, satDish, srboc);
  }

  const fireControl = new THREE.Group();
  fireControl.userData.static = true;
  fireControl.position.set(longitudinal(9.2), 10.9, 0);
  group.add(fireControl);

  const flag = new THREE.Mesh(
    new THREE.PlaneGeometry(2.5, 1.35, 10, 4),
    new THREE.MeshStandardMaterial({ map: createUSFlagTexture(), side: THREE.DoubleSide, roughness: 0.72 }),
  );
  flag.position.set(longitudinal(-13.8), 15.2, 0.25);
  group.add(flag);

  // High detail: cantilevered maintenance catwalks, inclined ladders, watertight doors & firemain piping
  if (dl >= 2) {
    for (const side of [-1, 1]) {
      const cat = new THREE.Mesh(new THREE.BoxGeometry(longitudinal(10.0), 0.11, 0.5), mats.darkMat);
      cat.position.set(longitudinal(7.2), 4.65, side * 3.22);
      highGroup.add(cat);
      highGroup.add(
        buildInstancedGuardrailPath(
          [
            new THREE.Vector3(longitudinal(2.2), 4.71, side * 3.45),
            new THREE.Vector3(longitudinal(12.2), 4.71, side * 3.45),
          ],
          0.46,
          mats.railMat,
          6,
          2,
        ),
      );
      const stair = buildInclinedStaircase(2.1, 0.48, mats.darkMat, mats.railMat);
      stair.position.set(longitudinal(2.4), 3.0, side * 3.2);
      highGroup.add(stair);
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, longitudinal(24), 8), mats.railMat);
      pipe.rotation.z = Math.PI * 0.5;
      pipe.position.set(longitudinal(-2.0), 3.36, side * 3.12);
      highGroup.add(pipe);
      for (const dx of [longitudinal(2.0), longitudinal(8.8), longitudinal(-4.5), longitudinal(-14.2)]) {
        const door = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.32, 0.12), mats.darkMat);
        door.position.set(dx, 3.82, side * 3.12);
        highGroup.add(door);
      }
    }
  }

  // EPIC exclusive micro-details: full rigging stay-wires, peloruses, whip antennas, firehoses
  if (profile.includeEpicMicroDetails) {
    const stayPairs: Array<readonly [THREE.Vector3, THREE.Vector3]> = [
      [new THREE.Vector3(longitudinal(4.0), 17.5, 0), new THREE.Vector3(longitudinal(11.6), 10.75, 2.35)],
      [new THREE.Vector3(longitudinal(4.0), 17.5, 0), new THREE.Vector3(longitudinal(11.6), 10.75, -2.35)],
      [new THREE.Vector3(longitudinal(4.0), 17.5, 0), new THREE.Vector3(longitudinal(-11.8), 17.2, 0)],
      [new THREE.Vector3(longitudinal(-11.8), 17.2, 0), new THREE.Vector3(longitudinal(-23.2), 3.0, 2.8)],
      [new THREE.Vector3(longitudinal(-11.8), 17.2, 0), new THREE.Vector3(longitudinal(-23.2), 3.0, -2.8)],
      [new THREE.Vector3(longitudinal(4.0), 14.2, 2.1), new THREE.Vector3(longitudinal(9.2), 9.4, 3.45)],
      [new THREE.Vector3(longitudinal(4.0), 14.2, -2.1), new THREE.Vector3(longitudinal(9.2), 9.4, -3.45)],
    ];
    epicGroup.add(buildStrutBatch(stayPairs, 0.015, mats.darkMat, 6));
    for (const side of [-1, 1]) {
      const pel = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.82, 12), mats.steelMat);
      pel.position.set(longitudinal(10.0), 9.3, side * 3.28);
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.11, 0.16), mats.darkMat);
      box.position.set(longitudinal(10.06), 9.76, side * 3.28);
      epicGroup.add(pel, box);

      for (const wx of [longitudinal(7.2), longitudinal(-6.5)]) {
        const wy = wx > 0 ? 10.8 : 8.08;
        const wz = side * 2.25;
        const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.25, 10), mats.roundMat);
        ins.position.set(wx, wy + 0.12, wz);
        const whip = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.03, 5.0, 8), mats.darkMat);
        whip.position.set(wx, wy + 2.6, wz);
        epicGroup.add(ins, whip);
      }

      const fh = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.56, 0.14), mats.redMat);
      fh.position.set(longitudinal(5.2), 3.75, side * 3.16);
      epicGroup.add(fh);
    }
  }

  return { group, highGroup, epicGroup, foreMast, aftMast, radar, sps49, fireControl, arrays, slq32Pods, exhaustUptakes, hangarDoors, flag, bridgeWindowMeshes };
}
