import * as THREE from "three";
import { createChamferedSlopedBoxGeometry, createSlopedBoxGeometry } from "./model-primitives";
import { getShipDetailProfile } from "./ship-detail-config";

export type VlsCell = {
  lid: THREE.Group;
  origin: THREE.Object3D;
  index: number;
};

export function createMk45Gun(
  material: THREE.Material,
  dark: THREE.Material,
) {
  const segs = getShipDetailProfile().cylinderSegments;
  const group = new THREE.Group();
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(1.48, 1.78, 0.68, segs),
    dark,
  );
  const turret = new THREE.Mesh(
    createChamferedSlopedBoxGeometry(2.95, 1.62, 2.52, 0.18, 0.68, 0.26),
    material,
  );
  const mantlet = new THREE.Mesh(
    new THREE.BoxGeometry(0.55, 0.78, 0.86),
    dark,
  );
  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.12, 0.21, 5.25, segs),
    dark,
  );
  base.position.y = 0.3;
  turret.position.set(0.15, 1.16, 0);
  mantlet.position.set(1.38, 1.52, 0);
  barrel.rotation.z = Math.PI / 2;
  barrel.position.set(3.12, 1.55, 0);
  group.add(base, turret, mantlet, barrel);

  if (segs >= 14) {
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.34, segs), dark);
    collar.rotation.z = Math.PI / 2;
    collar.position.set(2.45, 1.55, 0);
    const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.14, 0.26, segs), dark);
    muzzle.rotation.z = Math.PI / 2;
    muzzle.position.set(5.68, 1.55, 0);
    const hatch = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.85, 0.72), dark);
    hatch.position.set(-1.32, 1.1, 0);
    group.add(collar, muzzle, hatch);
  }
  return group;
}

export function createPhalanxCiws(
  material: THREE.Material,
  dark: THREE.Material,
  name: string,
) {
  const segs = getShipDetailProfile().cylinderSegments;
  const group = new THREE.Group();
  group.name = name;
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(0.72, 0.96, 0.72, segs),
    dark,
  );
  const turret = new THREE.Mesh(
    createChamferedSlopedBoxGeometry(1.06, 1.05, 0.94, 0.1, 0.12, 0.08),
    material,
  );
  const pivot = new THREE.Group();
  // Smooth ogive LatheGeometry radome (authentic R2-D2 Phalanx profile!)
  const radomePts = [
    new THREE.Vector2(0.0, 0.96),
    new THREE.Vector2(0.19, 0.91),
    new THREE.Vector2(0.32, 0.74),
    new THREE.Vector2(0.38, 0.48),
    new THREE.Vector2(0.39, 0.0),
  ];
  const radome = new THREE.Mesh(new THREE.LatheGeometry(radomePts, segs), material);
  base.position.y = 0.34;
  turret.position.y = 0.88;
  pivot.position.set(0, 1.08, 0);
  const barrelCount = segs >= 22 ? 6 : 3;
  const bSegs = Math.max(6, Math.round(segs * 0.4));
  for (let i = 0; i < barrelCount; i++) {
    const a = (i / barrelCount) * Math.PI * 2;
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.028, 0.03, 2.24, bSegs),
      dark,
    );
    barrel.rotation.z = Math.PI / 2;
    barrel.position.set(1.3, Math.sin(a) * 0.075, Math.cos(a) * 0.075);
    pivot.add(barrel);
  }
  if (segs >= 14) {
    const clampGeo = new THREE.CylinderGeometry(0.12, 0.12, 0.08, segs);
    clampGeo.rotateZ(Math.PI / 2);
    for (const cx of [1.25, 2.15]) {
      const clamp = new THREE.Mesh(clampGeo, dark);
      clamp.position.set(cx, 0, 0);
      pivot.add(clamp);
    }
    const flir = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.28, 0.24), dark);
    flir.position.set(0.18, 0.22, 0.48);
    pivot.add(flir);
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.42, segs), dark);
    drum.position.set(-0.18, 0.68, -0.32);
    group.add(drum);
  }
  radome.position.set(-0.24, 1.32, 0);
  group.add(base, turret, pivot, radome);
  group.userData.elevationPivot = pivot;
  return group;
}

export function createSlq32Array(
  material: THREE.Material,
  dark: THREE.Material,
) {
  const segs = Math.max(8, getShipDetailProfile().microSegments);
  const group = new THREE.Group();
  group.add(new THREE.Mesh(createSlopedBoxGeometry(1.18, 1.72, 0.3, 0.08, 0.08), dark));
  const eGeo = new THREE.SphereGeometry(0.085, segs, Math.max(6, Math.round(segs * 0.6)));
  for (let y = -0.48; y <= 0.48; y += 0.32)
    for (let x = -0.32; x <= 0.32; x += 0.32) {
      const emitter = new THREE.Mesh(eGeo, material);
      emitter.position.set(x, y, 0.19);
      group.add(emitter);
    }
  return group;
}

export function createSpg62Director(
  material: THREE.Material,
  dark: THREE.Material,
  position: THREE.Vector3,
  heading: number,
) {
  const segs = getShipDetailProfile().cylinderSegments;
  const group = new THREE.Group();
  group.position.copy(position);
  group.rotation.y = heading;
  group.userData.stowHeading = heading;
  const pedestal = new THREE.Mesh(
    new THREE.CylinderGeometry(0.58, 0.82, 1.05, segs),
    dark,
  );
  const pivot = new THREE.Group();
  const dish = new THREE.Mesh(
    new THREE.SphereGeometry(1.05, Math.max(16, segs), 10, 0, Math.PI * 2, 0, Math.PI * 0.46),
    material,
  );
  const back = new THREE.Mesh(
    new THREE.CylinderGeometry(0.88, 0.72, 0.28, segs),
    dark,
  );
  const feed = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.11, 1.45, Math.max(8, Math.round(segs * 0.5))),
    dark,
  );
  const tip = new THREE.Object3D();
  pivot.position.y = 0.65;
  dish.rotation.z = -Math.PI / 2;
  dish.position.x = 0.74;
  back.rotation.z = Math.PI / 2;
  back.position.x = 0.55;
  feed.rotation.z = Math.PI / 2;
  feed.position.x = 1.35;
  tip.position.x = 2.1;
  pivot.add(back, dish, feed, tip);
  if (segs >= 14) {
    // 3-strut feed tripod
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const from = new THREE.Vector3(0.75, Math.sin(a) * 0.82, Math.cos(a) * 0.82);
      const to = new THREE.Vector3(1.98, 0, 0);
      const delta = to.clone().sub(from);
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, delta.length(), 6), dark);
      strut.position.copy(from).add(to).multiplyScalar(0.5);
      strut.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
      pivot.add(strut);
    }
    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.03, 0.04, 6, segs), dark);
    rim.rotation.y = Math.PI / 2;
    rim.position.x = 0.74;
    pivot.add(rim);
  }
  group.add(pedestal, pivot);
  group.userData.elevationPivot = pivot;
  group.userData.feedTip = tip;
  return group;
}

export function createMk41VlsBank(
  rows: number,
  columns: number,
  spacing: number,
  material: THREE.Material,
  dark: THREE.Material,
  omitted: readonly number[] = [],
) {
  const segs = Math.max(6, getShipDetailProfile().microSegments);
  const group = new THREE.Group();
  const cells: VlsCell[] = [];
  const width = (rows - 1) * spacing + 1.05;
  const depth = (columns - 1) * spacing + 1.05;
  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(width + 0.55, 0.28, depth + 0.55),
    dark,
  );
  plinth.position.y = 0.05;
  group.add(plinth);
  const frameGeo = new THREE.BoxGeometry(0.67, 0.1, 0.67);
  const wellGeo = new THREE.BoxGeometry(0.51, 0.04, 0.51);
  const wellMat = new THREE.MeshBasicMaterial({ color: 0x182326 });
  const panelGeo = new THREE.BoxGeometry(0.53, 0.055, 0.53);
  const ribGeo = new THREE.BoxGeometry(0.46, 0.018, 0.045);
  const hingeGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.5, segs >= 10 ? 8 : 6);
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const physicalIndex = row * columns + column;
      const x = (row - (rows - 1) / 2) * spacing;
      const z = (column - (columns - 1) / 2) * spacing;
      if (omitted.includes(physicalIndex)) {
        const cranePlate = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.1, 0.68), dark);
        cranePlate.position.set(x, 0.25, z);
        group.add(cranePlate);
        continue;
      }
      const frame = new THREE.Mesh(frameGeo, material);
      const well = new THREE.Mesh(wellGeo, wellMat);
      const lid = new THREE.Group();
      const panel = new THREE.Mesh(panelGeo, material);
      const hinge = new THREE.Mesh(hingeGeo, dark);
      const origin = new THREE.Object3D();
      frame.position.set(x, 0.22, z);
      well.position.set(x, 0.29, z);
      lid.position.set(x - 0.265, 0.34, z);
      panel.position.x = 0.265;
      hinge.rotation.x = Math.PI / 2;
      hinge.position.z = -0.265;
      origin.position.set(x, 0.42, z);
      lid.add(panel, hinge);
      if (segs >= 12) {
        const rib = new THREE.Mesh(ribGeo, dark);
        rib.position.set(0.265, 0.032, 0);
        lid.add(rib);
      }
      group.add(frame, well, lid, origin);
      cells.push({ lid, origin, index: physicalIndex });
    }
  group.userData.cells = cells;
  return group;
}

export function createSpy1Array(
  material: THREE.Material,
  dark: THREE.Material,
  position: THREE.Vector3,
  rotation: THREE.Euler,
) {
  const segs = getShipDetailProfile().microSegments;
  const group = new THREE.Group();
  group.position.copy(position);
  group.rotation.copy(rotation);
  const border = new THREE.Mesh(
    new THREE.CylinderGeometry(2.48, 2.52, 0.16, 8),
    dark,
  );
  const innerBezel = new THREE.Mesh(
    new THREE.CylinderGeometry(2.3, 2.34, 0.14, 8),
    dark,
  );
  const panelMaterial = material.clone();
  const panel = new THREE.Mesh(
    new THREE.CylinderGeometry(2.18, 2.18, 0.18, 8),
    panelMaterial,
  );
  border.rotation.x = Math.PI / 2;
  innerBezel.rotation.x = Math.PI / 2;
  innerBezel.position.z = 0.05;
  panel.rotation.x = Math.PI / 2;
  panel.position.z = 0.095;
  group.add(border, innerBezel, panel);
  if (segs >= 12) {
    // Top weather drip hood across upper face edge
    const hood = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.08, 0.24), dark);
    hood.position.set(0, 2.18, 0.14);
    group.add(hood);
  }
  const modulePositions: THREE.Vector2[] = [];
  for (let x = -1.54; x <= 1.54; x += 0.28)
    for (let y = -1.54; y <= 1.54; y += 0.28)
      if (Math.hypot(x, y) <= 1.78) modulePositions.push(new THREE.Vector2(x, y));
  const modules = new THREE.InstancedMesh(
    new THREE.CircleGeometry(0.032, 6),
    new THREE.MeshStandardMaterial({ color: 0xdfe3d9, metalness: 0.18, roughness: 0.62 }),
    modulePositions.length,
  );
  const matrix = new THREE.Matrix4();
  modulePositions.forEach((point, index) => {
    matrix.makeTranslation(point.x, point.y, 0.205);
    modules.setMatrixAt(index, matrix);
  });
  modules.instanceMatrix.needsUpdate = true;
  modules.name = "SPY-1 T/R modules";
  group.add(modules);
  group.userData.panel = panel;
  group.userData.moduleCount = modulePositions.length;
  return group;
}
