import * as THREE from "three";
import { getShipDetailProfile } from "./ship-detail-config";

/**
 * Compute world-scale triplanar box UVs so welded steel plates, rivets,
 * rust streaks, and non-skid grit stay evenly scaled on every superstructure
 * slab regardless of its dimensions.
 */
export function applyBoxWorldUVs(geometry: THREE.BufferGeometry, tileSize = 6.0): THREE.BufferGeometry {
  const nonIndexed = geometry.index ? geometry.toNonIndexed() : geometry;
  nonIndexed.computeVertexNormals();
  const pos = nonIndexed.getAttribute("position") as THREE.BufferAttribute;
  const norm = nonIndexed.getAttribute("normal") as THREE.BufferAttribute;
  const uvs = new Float32Array(pos.count * 2);
  const inv = 1 / Math.max(0.1, tileSize);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ax = Math.abs(norm.getX(i));
    const ay = Math.abs(norm.getY(i));
    const az = Math.abs(norm.getZ(i));
    let u = 0;
    let v = 0;
    if (ay >= ax && ay >= az) {
      u = x * inv;
      v = z * inv;
    } else if (ax >= az) {
      u = z * inv;
      v = y * inv;
    } else {
      u = x * inv;
      v = y * inv;
    }
    uvs[i * 2] = u;
    uvs[i * 2 + 1] = v;
  }
  nonIndexed.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  nonIndexed.computeBoundingSphere();
  return nonIndexed;
}

export function createSlopedBoxGeometry(
  length: number,
  height: number,
  depth: number,
  foreSlope: number,
  aftSlope = 0,
) {
  const geometry = new THREE.BoxGeometry(length, height, depth);
  const position = geometry.attributes.position as THREE.BufferAttribute;
  for (let index = 0; index < position.count; index++) {
    const x = position.getX(index);
    const y = position.getY(index);
    if (y > 0 && x > 0) position.setX(index, x - foreSlope);
    if (y > 0 && x < 0) position.setX(index, x + aftSlope);
  }
  position.needsUpdate = true;
  return applyBoxWorldUVs(geometry, 5.5);
}

export function createChamferedBoxGeometry(
  length: number,
  height: number,
  depth: number,
  chamfer: number,
) {
  const halfDepth = depth * 0.5;
  const halfHeight = height * 0.5;
  const cut = Math.min(chamfer, halfDepth * 0.45, halfHeight * 0.45);
  const shape = new THREE.Shape();
  shape.moveTo(-halfDepth + cut, -halfHeight);
  shape.lineTo(halfDepth - cut, -halfHeight);
  shape.lineTo(halfDepth, -halfHeight + cut);
  shape.lineTo(halfDepth, halfHeight - cut);
  shape.lineTo(halfDepth - cut, halfHeight);
  shape.lineTo(-halfDepth + cut, halfHeight);
  shape.lineTo(-halfDepth, halfHeight - cut);
  shape.lineTo(-halfDepth, -halfHeight + cut);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: length,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geometry.translate(0, 0, -length * 0.5);
  geometry.rotateY(Math.PI * 0.5);
  return applyBoxWorldUVs(geometry, 6.0);
}

export function createChamferedSlopedBoxGeometry(
  length: number,
  height: number,
  depth: number,
  chamfer: number,
  foreSlope: number,
  aftSlope = 0,
) {
  const geometry = createChamferedBoxGeometry(length, height, depth, chamfer);
  const position = geometry.attributes.position as THREE.BufferAttribute;
  for (let index = 0; index < position.count; index++) {
    const x = position.getX(index);
    const y = position.getY(index);
    if (y > 0 && x > 0) position.setX(index, x - foreSlope);
    if (y > 0 && x < 0) position.setX(index, x + aftSlope);
  }
  position.needsUpdate = true;
  return applyBoxWorldUVs(geometry, 6.0);
}

export function addModelStrut(
  group: THREE.Group,
  from: THREE.Vector3,
  to: THREE.Vector3,
  radius: number,
  material: THREE.Material,
  radialSegments?: number,
) {
  const segs = radialSegments ?? Math.max(6, Math.round(getShipDetailProfile().microSegments * 0.85));
  const delta = to.clone().sub(from);
  const len = delta.length();
  if (len < 1e-4) return null;
  const strut = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, len, segs),
    material,
  );
  strut.position.copy(from).add(to).multiplyScalar(0.5);
  strut.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    delta.normalize(),
  );
  group.add(strut);
  return strut;
}

export type ModelWeaponHardpoint = {
  id: string;
  mount: THREE.Object3D;
  localDirection: THREE.Vector3;
  cover?: THREE.Object3D;
};

export function createMk141Launcher(
  material: THREE.Material,
  dark: THREE.Material,
  idPrefix: string,
) {
  const profile = getShipDetailProfile();
  const segs = profile.cylinderSegments;
  const group = new THREE.Group();
  const hardpoints: ModelWeaponHardpoint[] = [];
  const cradle = new THREE.Mesh(
    new THREE.BoxGeometry(3.85, 0.24, 2.2),
    dark,
  );
  cradle.position.y = 0.16;
  group.add(cradle);
  // Angled support frame gussets & cross-brace
  for (const x of [-1.25, 0, 1.25]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.56, 2.18), dark);
    leg.position.set(x, 0.52, 0);
    group.add(leg);
  }
  const ringGeo = segs >= 14 ? new THREE.TorusGeometry(0.415, 0.032, 6, segs) : null;
  let index = 0;
  for (const y of [0.6, 1.2])
    for (const z of [-0.54, 0.54]) {
      const tube = new THREE.Mesh(
        new THREE.CylinderGeometry(0.39, 0.43, 3.55, segs),
        material,
      );
      tube.rotation.z = Math.PI / 2;
      tube.position.set(0, y, z);
      const cover = new THREE.Mesh(new THREE.CircleGeometry(0.34, segs), dark);
      cover.rotation.y = Math.PI / 2;
      cover.position.set(1.78, y, z);
      const mount = new THREE.Object3D();
      mount.position.set(1.98, y, z);
      group.add(tube, cover, mount);
      if (ringGeo) {
        for (const rx of [-1.15, 0.0, 1.15]) {
          const ring = new THREE.Mesh(ringGeo, dark);
          ring.rotation.y = Math.PI / 2;
          ring.position.set(rx, y, z);
          group.add(ring);
        }
        const aftCap = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.44, 0.12, segs), dark);
        aftCap.rotation.z = Math.PI / 2;
        aftCap.position.set(-1.76, y, z);
        group.add(aftCap);
      }
      hardpoints.push({
        id: `${idPrefix}-${++index}`,
        mount,
        localDirection: new THREE.Vector3(1, 0.08, 0).normalize(),
        cover,
      });
    }
  group.userData.weaponHardpoints = hardpoints;
  return group;
}

export function createShipBoat(
  radius: number,
  length: number,
  material: THREE.Material,
) {
  const segs = Math.max(8, getShipDetailProfile().microSegments);
  const boat = new THREE.Mesh(
    new THREE.CapsuleGeometry(radius, length, 5, segs),
    material,
  );
  boat.rotation.z = Math.PI / 2;
  return boat;
}

export function createLifeRaftCanister(
  radius: number,
  length: number,
  material: THREE.Material,
) {
  const segs = Math.max(8, getShipDetailProfile().microSegments);
  const canister = new THREE.Mesh(
    new THREE.CapsuleGeometry(radius, length, 4, segs),
    material,
  );
  canister.rotation.z = Math.PI / 2;
  return canister;
}

export function createHawsePipe(
  radius: number,
  tubeRadius: number,
  material: THREE.Material,
) {
  const segs = Math.max(12, getShipDetailProfile().cylinderSegments);
  return new THREE.Mesh(
    new THREE.TorusGeometry(radius, tubeRadius, 8, segs),
    material,
  );
}

export function createGuardRailBeam(
  length: number,
  thickness: number,
  material: THREE.Material,
) {
  return new THREE.Mesh(
    new THREE.BoxGeometry(length, thickness, thickness),
    material,
  );
}

/**
 * Recessed architectural bridge window row:
 * dark outer surround frame, lower sill, vertical mullions, angled top storm brow,
 * glossy dark reflective glass panes (kept on `windowMat` so battle-damage shattering works),
 * and optional micro wipers on EPIC.
 */
export function createRecessedBridgeWindowRow(opts: {
  count: number;
  spacing: number;
  paneWidth: number;
  paneHeight: number;
  windowMat: THREE.Material;
  frameMat: THREE.Material;
  includeWipers?: boolean;
}): { group: THREE.Group; glassMeshes: THREE.Mesh[] } {
  const group = new THREE.Group();
  const glassMeshes: THREE.Mesh[] = [];
  const totalW = (opts.count - 1) * opts.spacing + opts.paneWidth + 0.16;
  const frameBack = new THREE.Mesh(
    new THREE.BoxGeometry(totalW, opts.paneHeight + 0.16, 0.12),
    opts.frameMat,
  );
  frameBack.position.z = -0.02;
  group.add(frameBack);

  const brow = new THREE.Mesh(
    new THREE.BoxGeometry(totalW + 0.12, 0.06, 0.22),
    opts.frameMat,
  );
  brow.position.set(0, opts.paneHeight * 0.5 + 0.08, 0.07);
  brow.rotation.x = 0.2;
  const sill = new THREE.Mesh(
    new THREE.BoxGeometry(totalW + 0.06, 0.065, 0.16),
    opts.frameMat,
  );
  sill.position.set(0, -opts.paneHeight * 0.5 - 0.07, 0.04);
  group.add(brow, sill);

  const paneGeo = new THREE.BoxGeometry(opts.paneWidth * 0.86, opts.paneHeight * 0.86, 0.05);
  const mullionGeo = new THREE.BoxGeometry(0.055, opts.paneHeight + 0.06, 0.11);
  for (let i = 0; i < opts.count; i++) {
    const x = (i - (opts.count - 1) * 0.5) * opts.spacing;
    const glass = new THREE.Mesh(paneGeo, opts.windowMat);
    glass.position.set(x, 0, 0.032);
    group.add(glass);
    glassMeshes.push(glass);
    if (i < opts.count - 1) {
      const m = new THREE.Mesh(mullionGeo, opts.frameMat);
      m.position.set(x + opts.spacing * 0.5, 0, 0.035);
      group.add(m);
    }
    if (opts.includeWipers && i % 2 === 0) {
      const wiper = new THREE.Mesh(new THREE.BoxGeometry(0.022, opts.paneHeight * 0.62, 0.02), opts.frameMat);
      wiper.position.set(x + opts.paneWidth * 0.12, -opts.paneHeight * 0.08, 0.065);
      wiper.rotation.z = 0.28;
      group.add(wiper);
    }
  }
  return { group, glassMeshes };
}

/** Realistic inclined exterior steel companionway stair with side stringers, treads & twin handrails. */
export function createInclinedNavalLadder(
  height: number,
  width: number,
  darkMat: THREE.Material,
  railMat: THREE.Material,
  slopeDeg = 52,
): THREE.Group {
  const group = new THREE.Group();
  const rad = THREE.MathUtils.degToRad(slopeDeg);
  const len = height / Math.sin(rad);
  const tilt = Math.PI * 0.5 - rad;
  const inner = new THREE.Group();
  inner.rotation.z = tilt;

  for (const side of [-1, 1]) {
    const stringer = new THREE.Mesh(new THREE.BoxGeometry(0.11, len, 0.05), darkMat);
    stringer.position.set(0, len * 0.5, side * width * 0.5);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.035, len, 0.035), railMat);
    rail.position.set(0.32, len * 0.5, side * width * 0.5);
    const topPost = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.035, 0.035), railMat);
    topPost.position.set(0.16, len * 0.96, side * width * 0.5);
    const botPost = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.035, 0.035), railMat);
    botPost.position.set(0.16, len * 0.06, side * width * 0.5);
    inner.add(stringer, rail, topPost, botPost);
  }
  const steps = Math.max(4, Math.round(height / 0.36));
  const treadGeo = new THREE.BoxGeometry(0.18, 0.032, width - 0.04);
  for (let i = 1; i < steps; i++) {
    const t = new THREE.Mesh(treadGeo, darkMat);
    t.position.set(0, (i / steps) * len, 0);
    inner.add(t);
  }
  group.add(inner);
  return group;
}

/** Dark watertight deck-to-bulkhead skirt coaming grounding superstructure blocks onto the deck. */
export function createBulkheadCoaming(
  length: number,
  depth: number,
  height: number,
  darkMat: THREE.Material,
): THREE.Mesh {
  const m = new THREE.Mesh(
    createChamferedBoxGeometry(length + 0.14, height, depth + 0.14, 0.16),
    darkMat,
  );
  return m;
}

/** Instanced fine mast stay-wires & yardarm halyards for EPIC close-ups. */
export function createRiggingStayWires(
  pairs: ReadonlyArray<readonly [THREE.Vector3, THREE.Vector3]>,
  wireMat: THREE.Material,
  radius = 0.016,
): THREE.InstancedMesh | null {
  if (pairs.length === 0) return null;
  const geo = new THREE.CylinderGeometry(radius, radius, 1, 5);
  const mesh = new THREE.InstancedMesh(geo, wireMat, pairs.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const sc = new THREE.Vector3();
  pairs.forEach(([a, b], idx) => {
    dir.subVectors(b, a);
    const len = dir.length();
    if (len < 1e-4) return;
    dir.divideScalar(len);
    q.setFromUnitVectors(up, dir);
    mid.copy(a).add(b).multiplyScalar(0.5);
    sc.set(1, len, 1);
    m.compose(mid, q, sc);
    mesh.setMatrixAt(idx, m);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.name = "epicRiggingStayWires";
  return mesh;
}
