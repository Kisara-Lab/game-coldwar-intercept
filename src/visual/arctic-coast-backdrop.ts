import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export interface ArcticCoastBackdrop {
  object: THREE.Group;
  setEnabled(enabled: boolean): void;
  update(time: number): void;
  dispose(): void;
}

export function createArcticCoastBackdrop(): ArcticCoastBackdrop {
  const object = new THREE.Group();
  object.name = "norwegian-barents-distant-coast";
  const materials: THREE.Material[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const mountainMaterial = new THREE.MeshStandardMaterial({ color: 0x17242b, roughness: 0.95, metalness: 0 });
  const snowMaterial = new THREE.MeshStandardMaterial({ color: 0xb9c8ce, roughness: 0.88, metalness: 0 });
  const lightMaterial = new THREE.MeshBasicMaterial({ color: 0xf2c478, transparent: true, opacity: 0.58, depthWrite: false });
  materials.push(mountainMaterial, snowMaterial, lightMaterial);

  const mGeos: THREE.BufferGeometry[] = [];
  const capGeos: THREE.BufferGeometry[] = [];
  const mat4 = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();

  for (let index = 0; index < 18; index++) {
    const height = 55 + (index % 5) * 18;
    const radius = 70 + (index % 4) * 22;
    const mx = -1260 + (index % 3) * 35;
    const mz = -2700 + index * 310;

    const g = new THREE.ConeGeometry(radius, height, 5, 1).toNonIndexed();
    g.rotateY((index % 3) * 0.34);
    pos.set(mx, height * 0.42, mz);
    scale.set(1, 1, 1.7);
    mat4.compose(pos, quat, scale);
    g.applyMatrix4(mat4);
    mGeos.push(g);

    const cg = new THREE.ConeGeometry(radius * 0.48, height * 0.33, 5, 1).toNonIndexed();
    pos.set(mx, height * 0.78, mz);
    scale.set(1, 1, 1);
    mat4.compose(pos, quat, scale);
    cg.applyMatrix4(mat4);
    capGeos.push(cg);
  }

  const lightGeos: THREE.BufferGeometry[] = [];
  for (let index = 0; index < 24; index++) {
    const lg = new THREE.SphereGeometry(1.6, 8, 5).toNonIndexed();
    pos.set(-1170, 4 + (index % 3), -2550 + index * 225);
    scale.set(1, 1, 1);
    mat4.compose(pos, quat, scale);
    lg.applyMatrix4(mat4);
    lightGeos.push(lg);
  }

  const mergedMountainsGeo = mergeGeometries(mGeos, false);
  const mergedCapsGeo = mergeGeometries(capGeos, false);
  const mergedLightsGeo = mergeGeometries(lightGeos, false);
  mGeos.forEach((g) => g.dispose());
  capGeos.forEach((g) => g.dispose());
  lightGeos.forEach((g) => g.dispose());

  if (mergedMountainsGeo) {
    geometries.push(mergedMountainsGeo);
    const mountains = new THREE.Mesh(mergedMountainsGeo, mountainMaterial);
    mountains.matrixAutoUpdate = false;
    mountains.updateMatrix();
    object.add(mountains);
  }
  if (mergedCapsGeo) {
    geometries.push(mergedCapsGeo);
    const caps = new THREE.Mesh(mergedCapsGeo, snowMaterial);
    caps.matrixAutoUpdate = false;
    caps.updateMatrix();
    object.add(caps);
  }
  if (mergedLightsGeo) {
    geometries.push(mergedLightsGeo);
    const lights = new THREE.Mesh(mergedLightsGeo, lightMaterial);
    lights.matrixAutoUpdate = false;
    lights.updateMatrix();
    object.add(lights);
  }

  object.visible = false;
  return {
    object,
    setEnabled(enabled) {
      object.visible = enabled;
    },
    update(time) {
      if (!object.visible) return;
      lightMaterial.opacity = 0.48 + 0.14 * Math.sin(time * 0.35);
    },
    dispose() {
      object.removeFromParent();
      geometries.forEach((value) => value.dispose());
      materials.forEach((value) => value.dispose());
    },
  };
}
