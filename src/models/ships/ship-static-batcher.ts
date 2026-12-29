import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { ShipDamageRig } from "../naval-detail-kit";

export interface ShipStaticBatchStats {
  beforeMeshes: number;
  afterMeshes: number;
  mergedBatches: number;
}

function collectObject3Ds(value: unknown, out: Set<THREE.Object3D>) {
  if (!value) return;
  if (value instanceof THREE.Object3D) {
    out.add(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectObject3Ds(item, out);
    return;
  }
  if (typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) {
      if (v instanceof THREE.Object3D || Array.isArray(v)) {
        collectObject3Ds(v, out);
      }
    }
  }
}

/** Collect only leaf anchors/covers/barrels inside Moskva's platformSlots without blocking parent cradles. */
function collectPlatformSlotLeaves(slots: unknown, leafOut: Set<THREE.Object3D>) {
  if (!slots || typeof slots !== "object") return;
  const s = slots as Record<string, unknown>;
  for (const key of ["weapons", "hardpoints", "pointDefense", "sensors", "sensorAnchors", "mounts"]) {
    const arr = s[key];
    if (!arr) continue;
    const list = Array.isArray(arr) ? arr : typeof arr === "object" ? Object.values(arr as Record<string, unknown>) : [];
    for (const item of list) {
      if (item instanceof THREE.Object3D) {
        if ((item as THREE.Mesh).isMesh || item.children.length === 0) leafOut.add(item);
        continue;
      }
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      for (const field of ["cover", "anchor", "origin", "muzzle", "pivot", "barrel"]) {
        const ref = rec[field];
        if (ref instanceof THREE.Object3D) leafOut.add(ref);
      }
      if (Array.isArray(rec.blowOffObjects)) collectObject3Ds(rec.blowOffObjects, leafOut);
    }
  }
}

function getAncestorDepth(obj: THREE.Object3D): number {
  let depth = 0;
  let cur = obj.parent;
  while (cur) {
    depth++;
    cur = cur.parent;
  }
  return depth;
}

function hasNoShadowAncestor(obj: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (cur.userData?._noShadow === true) return true;
    cur = cur.parent;
  }
  return false;
}

function flipNonIndexedWinding(geo: THREE.BufferGeometry) {
  const names = Object.keys(geo.attributes);
  for (const name of names) {
    const attr = geo.attributes[name] as THREE.BufferAttribute;
    const itemSize = attr.itemSize;
    const arr = attr.array as Float32Array;
    if (!arr || typeof arr.length !== "number") continue;
    const count = attr.count;
    for (let i = 0; i + 2 < count; i += 3) {
      const i1 = (i + 1) * itemSize;
      const i2 = (i + 2) * itemSize;
      for (let k = 0; k < itemSize; k++) {
        const tmp = arr[i1 + k];
        arr[i1 + k] = arr[i2 + k];
        arr[i2 + k] = tmp;
      }
    }
    attr.needsUpdate = true;
  }
}

function normalizeGeometryForMerge(
  source: THREE.BufferGeometry,
  relMatrix: THREE.Matrix4,
  keepUv: boolean,
  keepColor: boolean,
  flipWinding: boolean,
): THREE.BufferGeometry | null {
  if (!source.attributes.position || source.attributes.position.count === 0) return null;
  const g = source.index ? source.toNonIndexed() : source.clone();
  g.applyMatrix4(relMatrix);

  if (!g.attributes.normal) {
    g.computeVertexNormals();
  }
  if (flipWinding) {
    flipNonIndexedWinding(g);
  }
  for (const name of Object.keys(g.attributes)) {
    if (name === "position" || name === "normal") continue;
    if (name === "uv" && keepUv) continue;
    if (name === "color" && keepColor) continue;
    g.deleteAttribute(name);
  }
  const posCount = g.attributes.position.count;
  if (keepUv && !g.attributes.uv) {
    g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(posCount * 2), 2));
  }
  if (keepColor && !g.attributes.color) {
    const arr = new Float32Array(posCount * 3);
    arr.fill(1);
    g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  }
  return g;
}

function countMeshes(root: THREE.Object3D): number {
  let n = 0;
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) n++;
  });
  return n;
}

function runScopedStaticBatch(
  root: THREE.Group,
  leafProtected: Set<THREE.Object3D>,
  scopeSet: Set<THREE.Object3D>,
  refProtected: Set<THREE.Object3D>,
  noShadowScopes: Set<THREE.Object3D>,
  allowMirroredFlip: boolean,
): ShipStaticBatchStats {
  const beforeMeshes = countMeshes(root);
  scopeSet.add(root);
  for (const obj of leafProtected) refProtected.add(obj);
  for (const obj of scopeSet) refProtected.add(obj);

  const scopeRoots = [...scopeSet].sort((a, b) => getAncestorDepth(b) - getAncestorDepth(a));
  root.updateMatrixWorld(true);
  const invScope = new THREE.Matrix4();
  const relMatrix = new THREE.Matrix4();
  let mergedBatches = 0;
  let batchSeq = 0;

  for (const scope of scopeRoots) {
    if (leafProtected.has(scope)) continue;
    invScope.copy(scope.matrixWorld).invert();
    const forceNoShadow = noShadowScopes.has(scope) || hasNoShadowAncestor(scope);

    const candidates: Array<{ mesh: THREE.Mesh; rel: THREE.Matrix4; flip: boolean; noShadow: boolean }> = [];
    const visit = (node: THREE.Object3D) => {
      if (node !== scope) {
        if (leafProtected.has(node) || scopeSet.has(node)) return;
        if (node.userData?.noBatch === true || node.userData?.temporalReactive === true) return;
      }
      const mesh = node as THREE.Mesh;
      if (mesh.isMesh) {
        const isSpecial =
          (mesh as THREE.InstancedMesh).isInstancedMesh ||
          (mesh as THREE.SkinnedMesh).isSkinnedMesh;
        if (!isSpecial && mesh.visible && mesh.geometry && !Array.isArray(mesh.material)) {
          relMatrix.multiplyMatrices(invScope, mesh.matrixWorld);
          const det = relMatrix.determinant();
          if (det > 0 || (allowMirroredFlip && det < 0)) {
            candidates.push({
              mesh,
              rel: relMatrix.clone(),
              flip: det < 0,
              noShadow: forceNoShadow || mesh.userData?._noShadow === true || hasNoShadowAncestor(mesh),
            });
          }
        }
      }
      for (const child of node.children) {
        if (child.visible) visit(child);
      }
    };
    visit(scope);

    const buckets = new Map<
      string,
      {
        mat: THREE.Material;
        castShadow: boolean;
        receiveShadow: boolean;
        noShadow: boolean;
        renderOrder: number;
        items: Array<{ mesh: THREE.Mesh; rel: THREE.Matrix4; flip: boolean; noShadow: boolean }>;
      }
    >();
    for (const item of candidates) {
      const m = item.mesh;
      const mat = m.material as THREE.Material;
      const castShadow = item.noShadow ? false : Boolean(m.castShadow);
      const receiveShadow = Boolean(m.receiveShadow);
      const hasUv = Boolean(m.geometry.attributes.uv);
      const hasColor = Boolean(m.geometry.attributes.color);
      const key = `${mat.uuid}|${castShadow ? 1 : 0}|${receiveShadow ? 1 : 0}|${item.noShadow ? 1 : 0}|${m.renderOrder}|${hasUv ? 1 : 0}|${hasColor ? 1 : 0}`;
      let b = buckets.get(key);
      if (!b) {
        b = {
          mat,
          castShadow,
          receiveShadow,
          noShadow: item.noShadow,
          renderOrder: m.renderOrder,
          items: [],
        };
        buckets.set(key, b);
      }
      b.items.push(item);
    }

    const removedParents = new Set<THREE.Object3D>();
    for (const bucket of buckets.values()) {
      if (bucket.items.length < 2) continue;
      const keepUv = bucket.items.some((it) => Boolean(it.mesh.geometry.attributes.uv));
      const keepColor = bucket.items.some((it) => Boolean(it.mesh.geometry.attributes.color));
      const prepared: THREE.BufferGeometry[] = [];
      for (const it of bucket.items) {
        const g = normalizeGeometryForMerge(it.mesh.geometry, it.rel, keepUv, keepColor, it.flip);
        if (!g) {
          prepared.forEach((p) => p.dispose());
          prepared.length = 0;
          break;
        }
        prepared.push(g);
      }
      if (prepared.length < 2) continue;

      const mergedGeo = mergeGeometries(prepared, false);
      prepared.forEach((p) => p.dispose());
      if (!mergedGeo) continue;

      const merged = new THREE.Mesh(mergedGeo, bucket.mat);
      merged.name = `${scope.name || "batch"}_batch_${batchSeq++}`;
      merged.castShadow = bucket.castShadow;
      merged.receiveShadow = bucket.receiveShadow;
      merged.renderOrder = bucket.renderOrder;
      merged.matrixAutoUpdate = false;
      merged.updateMatrix();
      merged.userData._staticMergedBatch = true;
      if (bucket.noShadow) merged.userData._noShadow = true;
      scope.add(merged);
      mergedBatches++;

      for (const it of bucket.items) {
        const p = it.mesh.parent;
        if (p) {
          p.remove(it.mesh);
          if (p !== scope) removedParents.add(p);
        }
      }
    }

    for (const p of removedParents) {
      let cur: THREE.Object3D | null = p;
      while (cur && cur !== scope && cur.children.length === 0 && !refProtected.has(cur)) {
        const next: THREE.Object3D | null = cur.parent;
        if (next) next.remove(cur);
        cur = next;
      }
    }
  }

  const afterMeshes = countMeshes(root);
  const stats: ShipStaticBatchStats = { beforeMeshes, afterMeshes, mergedBatches };
  root.userData.staticBatchStats = stats;
  return stats;
}

/**
 * Lossless per-scope, per-material static geometry batcher for warship models.
 * Promotes rigid rotating/tilting/slumping assemblies (`radar`, `secondaryRadar`,
 * `directors`, `launcher`, `turret-slump`, `canister-bank`, VLS wells) into independent
 * merge scopes while keeping all animated/destructible child pivots & lids intact.
 */
export function optimizeShipStaticGeometry(ship: THREE.Group): ShipStaticBatchStats {
  const ud = ship.userData ?? {};
  const rig = ud.damageRig as ShipDamageRig | undefined;

  const leafProtected = new Set<THREE.Object3D>();
  const scopeSet = new Set<THREE.Object3D>();
  const refProtected = new Set<THREE.Object3D>();
  const noShadowScopes = new Set<THREE.Object3D>();

  const addAsRigidScope = (obj: unknown) => {
    if (!(obj instanceof THREE.Object3D)) return;
    if ((obj as THREE.Mesh).isMesh) {
      leafProtected.add(obj);
      return;
    }
    scopeSet.add(obj);
    if (obj.userData?.elevationPivot instanceof THREE.Object3D) {
      addAsRigidScope(obj.userData.elevationPivot);
    }
    if (Array.isArray(obj.userData?.arms)) {
      for (const arm of obj.userData.arms) {
        if (arm instanceof THREE.Object3D) leafProtected.add(arm);
      }
    }
  };

  // True leaf animated/FX objects
  for (const key of ["flag", "ewPulse"]) {
    if (ud[key] instanceof THREE.Object3D) leafProtected.add(ud[key]);
  }
  for (const key of ["smokePuffs", "navigationLights", "lightBulbs", "sensorFaceModels", "hangarDoors"]) {
    collectObject3Ds(ud[key], leafProtected);
  }
  if (ud.platformSlots) {
    collectPlatformSlotLeaves(ud.platformSlots, leafProtected);
  }

  // Promote rigid animated assemblies into merge scopes
  for (const key of ["radar", "secondaryRadar", "fireControl", "launcher", "forwardLauncher", "topSteer", "topPair"]) {
    addAsRigidScope(ud[key]);
  }
  if (Array.isArray(ud.directors)) {
    for (const d of ud.directors) addAsRigidScope(d);
  }

  // Damage-rig protected leaves & rigid part scopes
  if (rig) {
    collectObject3Ds(rig.sensorFaces, leafProtected);
    for (const ov of rig.sensorFaceOverlays ?? []) {
      if (ov.object) leafProtected.add(ov.object);
    }
    collectObject3Ds(rig.bridgeWindows, leafProtected);
    collectObject3Ds(rig.lights, leafProtected);
    for (const bank of rig.vlsBanks ?? []) {
      if (bank.parentObject) scopeSet.add(bank.parentObject);
      for (const cell of bank.cells ?? []) {
        if (!cell.lid) continue;
        cell.lid.userData._noShadow = true;
        if ((cell.lid as THREE.Mesh).isMesh) {
          leafProtected.add(cell.lid);
        } else {
          scopeSet.add(cell.lid);
          noShadowScopes.add(cell.lid);
        }
      }
      for (const drum of bank.drums ?? []) {
        if (!drum.cap) continue;
        drum.cap.userData._noShadow = true;
        leafProtected.add(drum.cap);
      }
    }
    for (const part of rig.parts ?? []) {
      const obj = part.object;
      if (!obj) continue;
      collectObject3Ds(part.blowOffObjects, leafProtected);
      const isLeafOnly = (obj as THREE.Mesh).isMesh || part.mode === "bridge-window";
      if (isLeafOnly) {
        leafProtected.add(obj);
      } else if (!leafProtected.has(obj)) {
        addAsRigidScope(obj);
      }
    }
  }

  // LOD groups batched independently; epicDetail micro-details skip shadow casting
  const epicDetailObj = ud.epicDetail instanceof THREE.Object3D ? ud.epicDetail : null;
  if (epicDetailObj) {
    epicDetailObj.userData._noShadow = true;
    noShadowScopes.add(epicDetailObj);
  }
  for (const lodKey of ["epicDetail", "highDetail", "mediumDetail", "lowDetail"]) {
    const lodObj = ud[lodKey];
    if (lodObj instanceof THREE.Object3D) scopeSet.add(lodObj);
  }

  collectObject3Ds(ud.detail, refProtected);
  return runScopedStaticBatch(ship, leafProtected, scopeSet, refProtected, noShadowScopes, true);
}

/**
 * Lossless per-tier, per-material static geometry batcher for aircraft models (F-14, A-6, MiG-29, Tu-16, E-2C, Tu-126).
 * Preserves LOD tier switching, variable-sweep wing pivots, AEW rotodomes/propellers, weapon mounts & FX meshes.
 */
export function optimizeAircraftStaticGeometry(aircraft: THREE.Group): ShipStaticBatchStats {
  const ud = aircraft.userData ?? {};
  const leafProtected = new Set<THREE.Object3D>();
  const scopeSet = new Set<THREE.Object3D>();
  const refProtected = new Set<THREE.Object3D>();
  const noShadowScopes = new Set<THREE.Object3D>();

  for (const key of ["damageSmoke", "damageFire", "crashSplash"]) {
    if (ud[key] instanceof THREE.Object3D) leafProtected.add(ud[key]);
  }
  for (const key of ["exhausts", "contrails", "formationLights", "surfaceMarkings"]) {
    collectObject3Ds(ud[key], leafProtected);
  }
  if (ud.airWeaponMounts && typeof ud.airWeaponMounts === "object") {
    for (const mount of Object.values(ud.airWeaponMounts as Record<string, unknown>)) {
      if (mount instanceof THREE.Object3D) leafProtected.add(mount);
    }
  }

  // Preserve swing-wing pivots and AEW rotating assemblies as independent scopes
  for (const key of ["variableWings", "rotodomes", "propellers", "propellerAssemblies"]) {
    const val = ud[key];
    if (!Array.isArray(val)) continue;
    for (const item of val) {
      if (!(item instanceof THREE.Object3D)) continue;
      if ((item as THREE.Mesh).isMesh) leafProtected.add(item);
      else scopeSet.add(item);
    }
  }
  if (ud.rotodome instanceof THREE.Object3D) {
    if ((ud.rotodome as THREE.Mesh).isMesh) leafProtected.add(ud.rotodome);
    else scopeSet.add(ud.rotodome);
  }

  // Preserve independent LOD tier member branches
  const members = ud.modelTierMembers as Record<string, unknown> | undefined;
  if (members) {
    for (const tierList of Object.values(members)) {
      if (!Array.isArray(tierList)) continue;
      for (const node of tierList) {
        if (!(node instanceof THREE.Object3D)) continue;
        if ((node as THREE.Mesh).isMesh) leafProtected.add(node);
        else scopeSet.add(node);
      }
    }
  }
  const tiers = ud.modelTiers as Record<string, unknown> | undefined;
  if (tiers) {
    for (const node of Object.values(tiers)) {
      if (node instanceof THREE.Object3D) scopeSet.add(node);
    }
  }

  return runScopedStaticBatch(aircraft, leafProtected, scopeSet, refProtected, noShadowScopes, true);
}

/**
 * Sets shadow flags cleanly without forcing micro-details (`_noShadow`), VLS deck lids,
 * transparent panes, or emissive/basic FX meshes into 16-tile 8K shadow passes.
 */
export function applyShipShadowFlags(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const isFxOrTrans =
      !mat ||
      Boolean(mat.transparent) ||
      mat.depthWrite === false ||
      (mat as THREE.MeshBasicMaterial).isMeshBasicMaterial === true;
    const noShadow = Boolean(mesh.userData?._noShadow) || hasNoShadowAncestor(mesh);
    mesh.castShadow = !isFxOrTrans && !noShadow;
    mesh.receiveShadow = !isFxOrTrans;
  });
}
