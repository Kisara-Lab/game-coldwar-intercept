import * as THREE from "three";
import assert from "node:assert/strict";
import { createShipInterceptorModel } from "../dist-test/models/ship-interceptors.js";
import { updateRegisteredAssetDetailLods } from "../dist-test/visual/asset-detail-lod.js";
import { measureVisibleGeometry } from "../dist-test/models/rcs-plume.js";

const weapons = ["RIM-67", "SM-2MR", "SM-2ER", "RIM-165"];
const result = weapons.map((weapon) => {
  const model = createShipInterceptorModel(weapon);
  const box = new THREE.Box3().setFromObject(model);
  let meshes = 0, mapped = 0;
  model.traverse((object) => {
    if (!object.isMesh) return;
    meshes++;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    if (materials.some((material) => material.map && material.roughnessMap && material.normalMap)) mapped++;
  });
  let tierStats = null;
  if (weapon === "RIM-165") {
    assert(model.userData.rcsRig?.thrusters?.length === 4, "RIM-165 must expose 4 PIF-PAF RCS thrusters");
    const camClose = new THREE.Vector3(0, 0, 18);
    updateRegisteredAssetDetailLods(model, camClose, "ultra");
    const ultra = measureVisibleGeometry(model);
    updateRegisteredAssetDetailLods(model, camClose, "high");
    const high = measureVisibleGeometry(model);
    updateRegisteredAssetDetailLods(model, camClose, "low");
    const low = measureVisibleGeometry(model);
    tierStats = { ultra, high, low };
    assert(ultra.visibleTriangles > high.visibleTriangles, `RIM-165 ultra tris (${ultra.visibleTriangles}) must exceed high (${high.visibleTriangles})`);
    assert(high.visibleTriangles > low.visibleTriangles, `RIM-165 high tris (${high.visibleTriangles}) must exceed low (${low.visibleTriangles})`);
    assert(ultra.visibleMeshes > high.visibleMeshes && high.visibleMeshes > low.visibleMeshes, "RIM-165 visible meshes must decrease strictly across tiers");
  }
  return {
    weapon,
    meshes,
    mapped,
    forwardAxis: model.userData.forwardAxis,
    profile: model.userData.visualProfile,
    length: Number(model.userData.visualLength.toFixed(2)),
    extent: box.getSize(new THREE.Vector3()).toArray().map((value) => Number(value.toFixed(2))),
    booster: Boolean(model.userData.booster),
    lod: Boolean(model.userData.assetDetailLod),
    tierStats,
  };
});
console.log(JSON.stringify(result, null, 2));
if (
  result.some((model) => model.meshes < 20 || model.mapped < 16 || model.forwardAxis !== "+Y" || !model.booster || !model.lod) ||
  new Set(result.map((model) => model.profile)).size !== 4 ||
  new Set(result.map((model) => model.length)).size !== 4
) process.exitCode = 1;
