import * as THREE from "three";

export interface RcsThrusterPlume {
  name: string;
  dirLocal: THREE.Vector3;
  nozzlePosLocal: THREE.Vector3;
  plumeGroup: THREE.Group;
  coreMesh: THREE.Mesh;
  outerMesh: THREE.Mesh;
  shockMesh: THREE.Mesh;
  intensity: number;
}

export interface RcsMissileRig {
  thrusters: RcsThrusterPlume[];
  plumeColor: number;
}

const _up = new THREE.Vector3(0, 1, 0);

/**
 * Builds a single radial aerospace RCS / DACS thruster plume oriented outward
 * along `dirLocal`, anchored directly at `nozzlePosLocal`.
 * Includes an inner white-hot core cone, an outer cyan-blue plasma sheath,
 * and a Mach shock diamond bead so close-up Ultra renders look crisp without
 * blowing out HDR bloom.
 */
export function createRcsThrusterPlume(
  name: string,
  nozzlePosLocal: THREE.Vector3,
  dirLocal: THREE.Vector3,
  scale = 1,
  colorHex = 0x5be3ff,
): RcsThrusterPlume {
  const dir = dirLocal.clone().normalize();
  const plumeGroup = new THREE.Group();
  plumeGroup.name = `rcs-plume-${name}`;
  plumeGroup.position.copy(nozzlePosLocal);
  plumeGroup.quaternion.setFromUnitVectors(_up, dir);
  plumeGroup.visible = false;

  const coreLen = 1.25 * scale;
  const outerLen = 2.25 * scale;
  const baseRadius = 0.13 * scale;

  const coreMat = new THREE.MeshBasicMaterial({
    color: 0xeefbff,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const outerMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.56,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const shockMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.82,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const coreGeom = new THREE.ConeGeometry(baseRadius * 0.68, coreLen, 10, 1, true);
  // Tip away from nozzle -> base at y=0, tip at y=+coreLen
  coreGeom.translate(0, coreLen * 0.5, 0);
  const coreMesh = new THREE.Mesh(coreGeom, coreMat);
  coreMesh.name = `${name}-core`;
  plumeGroup.add(coreMesh);

  const outerGeom = new THREE.ConeGeometry(baseRadius * 1.48, outerLen, 12, 1, true);
  outerGeom.translate(0, outerLen * 0.5, 0);
  const outerMesh = new THREE.Mesh(outerGeom, outerMat);
  outerMesh.name = `${name}-outer`;
  plumeGroup.add(outerMesh);

  const shockGeom = new THREE.OctahedronGeometry(baseRadius * 0.55, 0);
  shockGeom.scale(0.85, 2.2, 0.85);
  const shockMesh = new THREE.Mesh(shockGeom, shockMat);
  shockMesh.position.y = coreLen * 0.42;
  shockMesh.name = `${name}-mach-diamond`;
  plumeGroup.add(shockMesh);

  return {
    name,
    dirLocal: dir,
    nozzlePosLocal: nozzlePosLocal.clone(),
    plumeGroup,
    coreMesh,
    outerMesh,
    shockMesh,
    intensity: 0,
  };
}

/**
 * Computes total triangle count and visible mesh count on a 3D object tree.
 */
export function measureVisibleGeometry(root: THREE.Object3D): {
  visibleMeshes: number;
  visibleTriangles: number;
} {
  let visibleMeshes = 0;
  let visibleTriangles = 0;
  const walk = (node: THREE.Object3D, parentVisible: boolean) => {
    const isVis = parentVisible && node.visible;
    if (!isVis) return;
    if ((node as THREE.Mesh).isMesh) {
      const mesh = node as THREE.Mesh;
      if (!mesh.userData.isEffectHelper) {
        visibleMeshes++;
        const geom = mesh.geometry;
        visibleTriangles += geom.index
          ? geom.index.count / 3
          : (geom.attributes.position?.count ?? 0) / 3;
      }
    }
    for (const child of node.children) walk(child, isVis);
  };
  walk(root, true);
  return { visibleMeshes, visibleTriangles: Math.round(visibleTriangles) };
}
