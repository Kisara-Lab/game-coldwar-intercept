import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { buildCantedDeckhouseGeometry, buildStrutBatch } from "../shared-cad-math";
import type { ModelWeaponHardpoint } from "../../model-primitives";
import type { ShipDetailProfile } from "../../ship-detail-config";
import type { VlsDamageCellRef } from "../../naval-detail-kit";
import type { VlsCell } from "../../us-navy-equipment";
import { longitudinal, type TiconderogaMaterials } from "./hull-and-textures";

/** Flush sunken 61-cell Mk 41 VLS deck well (instanced lids + merged static frames/wells/hinges). */
function buildMk41Well(
  rows: number,
  columns: number,
  spacing: number,
  mats: TiconderogaMaterials,
  profile: ShipDetailProfile,
  omitted: readonly number[],
): THREE.Group {
  const g = new THREE.Group();
  const cells: VlsCell[] = [];
  const damageCells: VlsDamageCellRef[] = [];
  const width = (rows - 1) * spacing + 1.0;
  const depth = (columns - 1) * spacing + 1.0;
  const coaming = new THREE.Mesh(new THREE.BoxGeometry(width + 0.58, 0.28, depth + 0.58), mats.darkMat);
  coaming.position.y = 0.06;
  coaming.userData._noShadow = true;
  g.add(coaming);

  const frameBase = new THREE.BoxGeometry(0.65, 0.09, 0.65).toNonIndexed();
  const wellBase = new THREE.BoxGeometry(0.5, 0.04, 0.5).toNonIndexed();
  const wellMat = new THREE.MeshBasicMaterial({ color: 0x10171b });
  const craneBase = new THREE.BoxGeometry(0.66, 0.1, 0.66).toNonIndexed();
  const hingeBase = new THREE.CylinderGeometry(
    0.034,
    0.034,
    0.48,
    Math.max(6, Math.round(profile.microSegments * 0.6)),
  ).toNonIndexed();
  hingeBase.rotateX(Math.PI * 0.5);

  const panelPart = new THREE.BoxGeometry(0.52, 0.05, 0.52).toNonIndexed();
  panelPart.translate(0.26, 0, 0);
  const lidParts: THREE.BufferGeometry[] = [panelPart];
  if (profile.latticeDetailLevel >= 2) {
    const ribPart = new THREE.BoxGeometry(0.45, 0.02, 0.05).toNonIndexed();
    ribPart.translate(0.26, 0.03, 0);
    lidParts.push(ribPart);
  }
  const lidMergedGeo = mergeGeometries(lidParts, false) ?? panelPart;
  lidParts.forEach((p) => { if (p !== lidMergedGeo) p.dispose(); });

  const frameGeos: THREE.BufferGeometry[] = [];
  const wellGeos: THREE.BufferGeometry[] = [];
  const hingeGeos: THREE.BufferGeometry[] = [];
  const craneGeos: THREE.BufferGeometry[] = [];
  const lidNodes: THREE.Object3D[] = [];
  const lidBasePos: THREE.Vector3[] = [];

  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const physicalIndex = row * columns + column;
      const x = (row - (rows - 1) / 2) * spacing;
      const z = (column - (columns - 1) / 2) * spacing;
      if (omitted.includes(physicalIndex)) {
        const cg = craneBase.clone();
        cg.translate(x, 0.24, z);
        craneGeos.push(cg);
        continue;
      }
      const fg = frameBase.clone();
      fg.translate(x, 0.2, z);
      frameGeos.push(fg);

      const wg = wellBase.clone();
      wg.translate(x, 0.25, z);
      wellGeos.push(wg);

      const hg = hingeBase.clone();
      hg.translate(x - 0.26, 0.3, z - 0.26);
      hingeGeos.push(hg);

      // Lightweight empty Group proxies preserve VlsCell & VlsDamageCellRef contracts with zero draw calls
      const lid = new THREE.Group();
      lid.userData._noShadow = true;
      lid.position.set(x - 0.26, 0.3, z);
      const origin = new THREE.Object3D();
      origin.position.set(x, 0.38, z);
      g.add(lid, origin);
      lidNodes.push(lid);
      lidBasePos.push(new THREE.Vector3(x - 0.26, 0.3, z));
      cells.push({ lid, origin, index: physicalIndex });
      damageCells.push({ lid, localPos: new THREE.Vector3(x, 0.28, z), index: physicalIndex });
    }
  }

  frameBase.dispose();
  wellBase.dispose();
  craneBase.dispose();
  hingeBase.dispose();

  const addMerged = (geos: THREE.BufferGeometry[], mat: THREE.Material, name: string) => {
    if (geos.length === 0) return;
    const merged = mergeGeometries(geos, false);
    geos.forEach((geo) => geo.dispose());
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = name;
    mesh.userData._noShadow = true;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    g.add(mesh);
  };
  addMerged(frameGeos, mats.superMat, "mk41_frames");
  addMerged(wellGeos, wellMat, "mk41_wells");
  addMerged(hingeGeos, mats.darkMat, "mk41_hinges");
  addMerged(craneGeos, mats.steelMat, "mk41_cranes");

  const lidInstanced = new THREE.InstancedMesh(lidMergedGeo, mats.superMat, Math.max(1, lidNodes.length));
  lidInstanced.name = "mk41_lids_instanced";
  lidInstanced.count = lidNodes.length;
  lidInstanced.frustumCulled = false;
  lidInstanced.castShadow = false;
  lidInstanced.userData._noShadow = true;
  lidInstanced.userData.noBatch = true;
  g.add(lidInstanced);

  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3();
  const tmpMat = new THREE.Matrix4();
  const cachedState = new Float32Array(lidNodes.length * 7); // px,py,pz,rx,ry,rz,vis
  cachedState.fill(Number.NaN);

  const syncInstancedLids = () => {
    let dirty = false;
    for (let i = 0; i < lidNodes.length; i++) {
      const lid = lidNodes[i];
      const o = i * 7;
      const px = lid.position.x;
      const py = lid.position.y;
      const pz = lid.position.z;
      const rx = lid.rotation.x;
      const ry = lid.rotation.y;
      const rz = lid.rotation.z;
      const vis = lid.visible ? 1 : 0;
      if (
        cachedState[o] === px &&
        cachedState[o + 1] === py &&
        cachedState[o + 2] === pz &&
        cachedState[o + 3] === rx &&
        cachedState[o + 4] === ry &&
        cachedState[o + 5] === rz &&
        cachedState[o + 6] === vis
      ) {
        continue;
      }
      cachedState[o] = px;
      cachedState[o + 1] = py;
      cachedState[o + 2] = pz;
      cachedState[o + 3] = rx;
      cachedState[o + 4] = ry;
      cachedState[o + 5] = rz;
      cachedState[o + 6] = vis;
      tmpPos.set(px, py, pz);
      tmpQuat.setFromEuler(lid.rotation);
      if (vis) tmpScale.set(1, 1, 1);
      else tmpScale.set(0, 0, 0);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      lidInstanced.setMatrixAt(i, tmpMat);
      dirty = true;
    }
    if (dirty) {
      lidInstanced.instanceMatrix.needsUpdate = true;
    }
  };
  syncInstancedLids();

  for (const lid of lidNodes) {
    lid.userData.vlsWellSync = syncInstancedLids;
  }

  g.userData.cells = cells;
  g.userData.damageCells = damageCells;
  g.userData.syncInstancedLids = syncInstancedLids;
  g.userData.lidBasePos = lidBasePos;
  return g;
}

/** Crisp angular wedge-shield Mk 45 5"/54 naval gun turret. */
function buildMk45(mats: TiconderogaMaterials, profile: ShipDetailProfile): THREE.Group {
  const segs = profile.radialSegments;
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(1.18, 1.42, 0.5, segs), mats.darkMat);
  base.position.y = 0.25;
  const turret = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: 2.45, height: 1.28, width: 2.05, foreSlope: 0.62, aftSlope: 0.22, bevel: 0.06 }),
    mats.superMat,
  );
  turret.position.set(0.12, 0.96, 0);
  const mantlet = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.62, 0.7), mats.darkMat);
  mantlet.position.set(1.15, 1.26, 0);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.16, 4.4, segs), mats.darkMat);
  barrel.rotation.z = Math.PI * 0.5;
  barrel.position.set(2.65, 1.28, 0);
  const evac = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.3, segs), mats.steelMat);
  evac.rotation.z = Math.PI * 0.5;
  evac.position.set(2.1, 1.28, 0);
  const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.11, 0.22, segs), mats.steelMat);
  muzzle.rotation.z = Math.PI * 0.5;
  muzzle.position.set(4.82, 1.28, 0);
  g.add(base, turret, mantlet, barrel, evac, muzzle);
  return g;
}

/** High-precision AN/SPG-62 target illuminator dish with 3-strut feed tripod. */
function buildSpg62(mats: TiconderogaMaterials, profile: ShipDetailProfile, position: THREE.Vector3, heading: number): THREE.Group {
  const segs = profile.radialSegments;
  const g = new THREE.Group();
  g.position.copy(position);
  g.rotation.y = heading;
  g.userData.stowHeading = heading;
  const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.66, 0.96, segs), mats.superMat);
  const pivot = new THREE.Group();
  pivot.position.y = 0.64;
  const dish = new THREE.Mesh(
    new THREE.SphereGeometry(0.92, segs, Math.max(8, Math.round(segs * 0.4)), 0, Math.PI * 2, 0, Math.PI * 0.46),
    mats.roundMat,
  );
  dish.rotation.z = -Math.PI * 0.5;
  dish.position.x = 0.62;
  const back = new THREE.Mesh(new THREE.CylinderGeometry(0.74, 0.6, 0.24, segs), mats.superMat);
  back.rotation.z = Math.PI * 0.5;
  back.position.x = 0.44;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.036, 8, segs), mats.darkMat);
  rim.rotation.y = Math.PI * 0.5;
  rim.position.x = 0.62;
  const tip = new THREE.Object3D();
  tip.position.x = 1.78;
  pivot.add(back, dish, rim, tip);
  if (profile.latticeDetailLevel >= 1) {
    const tripod: Array<readonly [THREE.Vector3, THREE.Vector3]> = [0, 1, 2].map((i) => {
      const a = (i / 3) * Math.PI * 2;
      return [new THREE.Vector3(0.64, Math.sin(a) * 0.72, Math.cos(a) * 0.72), tip.position.clone()];
    });
    pivot.add(buildStrutBatch(tripod, 0.02, mats.darkMat, 6));
  }
  g.add(ped, pivot);
  g.userData.elevationPivot = pivot;
  g.userData.feedTip = tip;
  return g;
}

function buildPhalanx(mats: TiconderogaMaterials, profile: ShipDetailProfile, name: string): THREE.Group {
  const segs = profile.radialSegments;
  const g = new THREE.Group();
  g.name = name;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.74, 0.58, segs), mats.darkMat);
  base.position.y = 0.28;
  const turret = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.84, 0.74), mats.roundMat);
  turret.position.y = 0.74;
  const domePts = [
    new THREE.Vector2(0, 0.8),
    new THREE.Vector2(0.16, 0.74),
    new THREE.Vector2(0.27, 0.6),
    new THREE.Vector2(0.32, 0.38),
    new THREE.Vector2(0.33, 0),
  ];
  const dome = new THREE.Mesh(new THREE.LatheGeometry(domePts, segs), mats.roundMat);
  dome.position.set(-0.18, 1.12, 0);
  const pivot = new THREE.Group();
  pivot.position.set(0, 0.92, 0);
  const bc = segs >= 24 ? 6 : 3;
  for (let i = 0; i < bc; i++) {
    const a = (i / bc) * Math.PI * 2;
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.026, 1.85, 8), mats.darkMat);
    b.rotation.z = Math.PI * 0.5;
    b.position.set(1.06, Math.sin(a) * 0.062, Math.cos(a) * 0.062);
    pivot.add(b);
  }
  if (profile.latticeDetailLevel >= 2) {
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.35, segs), mats.darkMat);
    drum.position.set(-0.14, 0.58, -0.26);
    g.add(drum);
  }
  g.add(base, turret, dome, pivot);
  g.userData.elevationPivot = pivot;
  return g;
}

function buildMk141(mats: TiconderogaMaterials, profile: ShipDetailProfile, prefix: string): THREE.Group {
  const segs = profile.radialSegments;
  const g = new THREE.Group();
  const hardpoints: ModelWeaponHardpoint[] = [];
  const cradle = new THREE.Mesh(new THREE.BoxGeometry(2.85, 0.2, 1.65), mats.darkMat);
  cradle.position.y = 0.12;
  g.add(cradle);
  let idx = 0;
  for (const y of [0.46, 0.94]) {
    for (const z of [-0.42, 0.42]) {
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.32, 2.7, segs), mats.superMat);
      tube.rotation.z = Math.PI * 0.5;
      tube.position.set(0, y, z);
      const cover = new THREE.Mesh(new THREE.CircleGeometry(0.26, segs), mats.darkMat);
      cover.rotation.y = Math.PI * 0.5;
      cover.position.set(1.36, y, z);
      const mount = new THREE.Object3D();
      mount.position.set(1.52, y, z);
      g.add(tube, cover, mount);
      if (profile.latticeDetailLevel >= 2) {
        for (const rx of [-0.82, 0, 0.82]) {
          const ring = new THREE.Mesh(new THREE.TorusGeometry(0.315, 0.025, 6, segs), mats.darkMat);
          ring.rotation.y = Math.PI * 0.5;
          ring.position.set(rx, y, z);
          g.add(ring);
        }
      }
      hardpoints.push({ id: `${prefix}-${++idx}`, mount, localDirection: new THREE.Vector3(1, 0.08, 0).normalize(), cover });
    }
  }
  g.userData.weaponHardpoints = hardpoints;
  return g;
}

export type TiconderogaVlsCell = VlsCell & { bank: "FWD" | "AFT" };

export interface TiconderogaWeaponsResult {
  group: THREE.Group;
  forwardVls: THREE.Group;
  aftVls: THREE.Group;
  vlsCells: TiconderogaVlsCell[];
  directors: THREE.Group[];
  foreGun: THREE.Group;
  aftGun: THREE.Group;
  ciwsFore: THREE.Group;
  ciwsAft: THREE.Group;
  surfaceStrikeHardpoints: ModelWeaponHardpoint[];
}

export function buildTiconderogaWeaponsAndFittings(
  mats: TiconderogaMaterials,
  profile: ShipDetailProfile,
): TiconderogaWeaponsResult {
  const group = new THREE.Group();
  const surfaceStrikeHardpoints: ModelWeaponHardpoint[] = [];

  // Fore & aft 61-cell Mk 41 VLS wells seated flush with forecastle sheer!
  const forwardVls = buildMk41Well(8, 8, 0.66, mats, profile, [27, 28, 35]);
  forwardVls.position.set(longitudinal(21.4), 3.24, 0);
  forwardVls.rotation.z = 0.042;
  const aftVls = buildMk41Well(8, 8, 0.66, mats, profile, [27, 28, 35]);
  aftVls.position.set(longitudinal(-25.2), 2.84, 0);
  group.add(forwardVls, aftVls);
  const vlsCells: TiconderogaVlsCell[] = [
    ...(forwardVls.userData.cells as VlsCell[]).map((cell) => ({ ...cell, bank: "FWD" as const })),
    ...(aftVls.userData.cells as VlsCell[]).map((cell) => ({ ...cell, bank: "AFT" as const })),
  ];

  // 2x crisp angular wedge Mk 45 5"/54 turrets
  const foreGun = buildMk45(mats, profile);
  foreGun.position.set(longitudinal(28.8), 3.72, 0);
  const aftGun = buildMk45(mats, profile);
  aftGun.position.set(longitudinal(-30.8), 2.82, 0);
  aftGun.rotation.y = Math.PI;
  group.add(foreGun, aftGun);

  // 4x SPG-62 illuminators (authentic CG-57 placement: fwd pilothouse roof, mid-fore, 2 aft stepping down)
  const d1 = buildSpg62(mats, profile, new THREE.Vector3(longitudinal(10.0), 11.15, 0), 0);
  const d2 = buildSpg62(mats, profile, new THREE.Vector3(longitudinal(1.6), 10.65, 0), 0);
  const d3 = buildSpg62(mats, profile, new THREE.Vector3(longitudinal(-14.6), 8.6, 1.35), Math.PI);
  const d4 = buildSpg62(mats, profile, new THREE.Vector3(longitudinal(-14.6), 8.6, -1.35), Math.PI);
  group.add(d1, d2, d3, d4);
  const directors = [d1, d2, d3, d4];

  // 2x Phalanx CIWS in authentic midships waist sponsons
  const ciwsFore = buildPhalanx(mats, profile, "ciwsFore");
  ciwsFore.position.set(longitudinal(0.4), 5.35, 3.05);
  const ciwsAft = buildPhalanx(mats, profile, "ciwsAft");
  ciwsAft.position.set(longitudinal(-2.8), 5.35, -3.05);
  group.add(ciwsFore, ciwsAft);

  // 2x compact quad Mk 141 Harpoon launchers aft
  for (const [side, id] of [[-1, "stbd"], [1, "port"]] as const) {
    const harp = buildMk141(mats, profile, `cg57-harpoon-${id}`);
    harp.position.set(longitudinal(-31.2), 2.82, side * 2.0);
    harp.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    group.add(harp);
    surfaceStrikeHardpoints.push(...(harp.userData.weaponHardpoints as ModelWeaponHardpoint[]));
  }

  // Compact RHIBs tucked neatly inside midships alcoves
  if (profile.latticeDetailLevel >= 1) {
    const boatMat = new THREE.MeshStandardMaterial({ color: 0xbac2c8, roughness: 0.55 });
    for (const side of [-1, 1]) {
      const hull = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 2.0, 6, profile.microSegments), boatMat);
      hull.rotation.z = Math.PI * 0.5;
      hull.scale.set(0.6, 1, 1);
      hull.position.set(longitudinal(-2.0), 3.62, side * 2.95);
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.88, 0.07, 6, Math.max(12, profile.microSegments)), mats.darkMat);
      collar.rotation.x = Math.PI * 0.5;
      collar.scale.set(1.22, 0.36, 1);
      collar.position.set(longitudinal(-2.0), 3.72, side * 2.95);
      group.add(hull, collar);
    }
  }

  return { group, forwardVls, aftVls, vlsCells, directors, foreGun, aftGun, ciwsFore, ciwsAft, surfaceStrikeHardpoints };
}
