import * as THREE from "three";
import { TileShadowNode } from "three/addons/tsl/shadows/TileShadowNode.js";

const TILE_FRUSTUM_HALF = 180;
const TILE_FRUSTUM_SIZE = TILE_FRUSTUM_HALF * 2;
const TILE_RESOLUTION = 2048;
const TILE_GRID_X = 2;
const TILE_GRID_Y = 2;
const TILE_EFFECTIVE_RES = TILE_RESOLUTION * TILE_GRID_X; // 4096x4096
const WORLD_UNITS_PER_TEXEL = TILE_FRUSTUM_SIZE / TILE_EFFECTIVE_RES;

const BASELINE_FRUSTUM_HALF = 250;
const BASELINE_FRUSTUM_SIZE = BASELINE_FRUSTUM_HALF * 2;
const SUN_DISTANCE = 360;

export interface WebGpuTileShadowController {
  readonly enabled: boolean;
  readonly effectiveResolution: "8192x8192" | "4096x4096" | "2048x2048";
  readonly tilesLabel: "4x4" | "2x2" | "1x1";
  readonly frustumSize: number;
  setEnabled(enabled: boolean): void;
  setUpdateInterval(interval: number): void;
  forceRefresh(): void;
  update(sunDirection: THREE.Vector3, focusPosition: THREE.Vector3): void;
  dispose(): void;
}

export function resolveInitialTileShadow(settingsEnabled: boolean): boolean {
  const params = new URLSearchParams(location.search);
  const flag = params.get("tileShadow");
  if (flag === "off" || flag === "0" || flag === "false") return false;
  if (flag === "on" || flag === "1" || flag === "true") return true;
  return settingsEnabled;
}

function markShadowReceivingMaterialsDirty(scene: THREE.Scene) {
  const visited = new Set<THREE.Material>();
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (visited.has(mat)) continue;
      visited.add(mat);
      if (mesh.receiveShadow) mat.needsUpdate = true;
    }
  });
}

export function createWebGpuTileShadowController(
  sun: THREE.DirectionalLight,
  scene: THREE.Scene,
  initialEnabled: boolean,
  options?: { grid?: 2 | 4; maxTextureArrayLayers?: number; forceOverride?: boolean },
): WebGpuTileShadowController {
  if (!sun.target.parent) {
    scene.add(sun.target);
  }

  const maxLayers = Number(options?.maxTextureArrayLayers ?? 256);
  const grid = options?.grid === 4 && (maxLayers >= 16 || options?.forceOverride) ? 4 : TILE_GRID_X;
  const effRes = TILE_RESOLUTION * grid;
  const unitsPerTexel = TILE_FRUSTUM_SIZE / effRes;
  const is8k = grid === 4;

  const params = new URLSearchParams(location.search);
  const debug = params.get("tileShadowDebug") === "on";

  const tileShadowNode = new TileShadowNode(sun, {
    tilesX: grid,
    tilesY: grid,
    resolution: { width: TILE_RESOLUTION, height: TILE_RESOLUTION },
    debug,
  });

  let updateInterval = 1;
  let shadowFrameCounter = 0;
  let forceShadowRefresh = true;
  let lastSeenFrameId = -1;
  const _renderedSunDir = new THREE.Vector3();
  const _renderedFocus = new THREE.Vector3();
  const _dir = new THREE.Vector3();
  const _worldUp = new THREE.Vector3(0, 1, 0);
  const _fallbackUp = new THREE.Vector3(0, 0, 1);
  const _right = new THREE.Vector3();
  const _up = new THREE.Vector3();
  const _snappedFocus = new THREE.Vector3();
  const _lastFocus = new THREE.Vector3();
  const _lastSunDir = new THREE.Vector3(0, 1, 0);

  let cachedBundles: THREE.Object3D[] = [];
  let cachedBundleChildCount = -1;
  let cachedBundleScene: THREE.Scene | null = null;

  // Workaround for three@0.188.0: WebGPUBackend.finishRender() calls currentPass.executeBundles()
  // on BundleGroups even during layered ArrayCamera shadow passes where currentPass is null.
  // Also guarantees strictly at-most-once shadow redraw per display frameId across
  // scenePass / opaquePass / ReflectorNode, plus CDI-nDLSS interval throttling.
  const tileNodeAny = tileShadowNode as unknown as {
    updateShadow: (frame: { scene: THREE.Scene; frameId?: number }) => void;
  };
  const originalUpdateShadow = tileNodeAny.updateShadow.bind(tileShadowNode);
  tileNodeAny.updateShadow = (frame) => {
    const frameId = typeof frame?.frameId === "number" ? frame.frameId : -1;
    if (frameId >= 0 && frameId === lastSeenFrameId) {
      return;
    }
    if (frameId >= 0) {
      lastSeenFrameId = frameId;
    }
    if (!forceShadowRefresh && updateInterval > 1 && (shadowFrameCounter % updateInterval) !== 0) {
      shadowFrameCounter++;
      return;
    }
    forceShadowRefresh = false;
    _renderedSunDir.copy(_dir);
    _renderedFocus.copy(_lastFocus);
    shadowFrameCounter++;

    if (cachedBundleScene !== frame.scene || cachedBundleChildCount !== frame.scene.children.length) {
      cachedBundleScene = frame.scene;
      cachedBundleChildCount = frame.scene.children.length;
      cachedBundles = [];
      for (let i = 0; i < frame.scene.children.length; i++) {
        const child = frame.scene.children[i];
        if ((child as unknown as { isBundleGroup?: boolean }).isBundleGroup) {
          cachedBundles.push(child);
        }
      }
    }
    const hiddenBundles: THREE.Object3D[] = [];
    for (let i = 0; i < cachedBundles.length; i++) {
      const obj = cachedBundles[i];
      if (obj.visible) {
        obj.visible = false;
        hiddenBundles.push(obj);
      }
    }
    try {
      originalUpdateShadow(frame);
    } finally {
      for (let i = 0; i < hiddenBundles.length; i++) hiddenBundles[i].visible = true;
    }
  };

  let enabled = false;
  let initialized = false;

  const applyLightConfig = (nextEnabled: boolean, forceRebuild: boolean) => {
    const changed = nextEnabled !== enabled;
    enabled = nextEnabled;

    if (enabled) {
      sun.shadow.mapSize.set(TILE_RESOLUTION, TILE_RESOLUTION);
      sun.shadow.camera.left = -TILE_FRUSTUM_HALF;
      sun.shadow.camera.right = TILE_FRUSTUM_HALF;
      sun.shadow.camera.top = TILE_FRUSTUM_HALF;
      sun.shadow.camera.bottom = -TILE_FRUSTUM_HALF;
      sun.shadow.camera.near = 10;
      sun.shadow.camera.far = 950;
      sun.shadow.bias = is8k ? -0.00008 : -0.00012;
      sun.shadow.normalBias = is8k ? 0.016 : 0.024;
      sun.shadow.radius = is8k ? 1.6 : 2.0;
      (sun.shadow as unknown as { shadowNode: unknown }).shadowNode = tileShadowNode;
    } else {
      (sun.shadow as unknown as { shadowNode: unknown }).shadowNode = null;
      sun.shadow.mapSize.set(TILE_RESOLUTION, TILE_RESOLUTION);
      sun.shadow.camera.left = -BASELINE_FRUSTUM_HALF;
      sun.shadow.camera.right = BASELINE_FRUSTUM_HALF;
      sun.shadow.camera.top = BASELINE_FRUSTUM_HALF;
      sun.shadow.camera.bottom = -BASELINE_FRUSTUM_HALF;
      sun.shadow.camera.near = 0.5;
      sun.shadow.camera.far = 500;
      sun.shadow.bias = -0.00018;
      sun.shadow.normalBias = 0.035;
      sun.shadow.radius = 3;
      sun.target.position.set(0, 0, 0);
      sun.target.updateMatrixWorld();
    }

    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.needsUpdate = true;

    if (forceRebuild && changed) {
      markShadowReceivingMaterialsDirty(scene);
    }
  };

  applyLightConfig(initialEnabled, false);
  initialized = true;

  const update = (sunDirection: THREE.Vector3, focusPosition: THREE.Vector3) => {
    _lastSunDir.copy(sunDirection);
    _lastFocus.copy(focusPosition);
    _dir.copy(sunDirection);
    if (_dir.lengthSq() < 1e-6) _dir.set(0.3, 0.7, 0.5);
    _dir.normalize();

    if (enabled) {
      const refUp = Math.abs(_dir.dot(_worldUp)) > 0.99 ? _fallbackUp : _worldUp;
      _right.crossVectors(refUp, _dir).normalize();
      _up.crossVectors(_dir, _right).normalize();

      // Snap focus center along light-space right/up axes to whole shadow texels to prevent edge swimming.
      const focusX = focusPosition.x;
      const focusZ = focusPosition.z;
      const dotRight = focusX * _right.x + focusZ * _right.z;
      const dotUp = focusX * _up.x + focusZ * _up.z;
      const dotDir = focusX * _dir.x + focusZ * _dir.z;

      const snappedRight = Math.round(dotRight / unitsPerTexel) * unitsPerTexel;
      const snappedUp = Math.round(dotUp / unitsPerTexel) * unitsPerTexel;

      _snappedFocus
        .set(0, 0, 0)
        .addScaledVector(_right, snappedRight)
        .addScaledVector(_up, snappedUp)
        .addScaledVector(_dir, dotDir);
      _snappedFocus.y = 0;

      sun.target.position.copy(_snappedFocus);
      sun.position.copy(_snappedFocus).addScaledVector(_dir, SUN_DISTANCE);
    } else {
      sun.target.position.set(0, 0, 0);
      sun.position.copy(_dir).multiplyScalar(SUN_DISTANCE);
    }

    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();
    if (_dir.distanceToSquared(_renderedSunDir) > 1e-6 || focusPosition.distanceToSquared(_renderedFocus) > 9.0) {
      forceShadowRefresh = true;
    }
  };

  return {
    get enabled() {
      return enabled;
    },
    get effectiveResolution() {
      return enabled ? (is8k ? "8192x8192" : "4096x4096") : "2048x2048";
    },
    get tilesLabel() {
      return enabled ? (is8k ? "4x4" : "2x2") : "1x1";
    },
    get frustumSize() {
      return enabled ? TILE_FRUSTUM_SIZE : BASELINE_FRUSTUM_SIZE;
    },
    setEnabled(nextEnabled: boolean) {
      if (nextEnabled === enabled && initialized) return;
      forceShadowRefresh = true;
      applyLightConfig(nextEnabled, true);
      update(_lastSunDir, _lastFocus);
    },
    setUpdateInterval(interval: number) {
      const next = Math.max(1, Math.round(interval));
      if (next !== updateInterval) {
        updateInterval = next;
        forceShadowRefresh = true;
      }
    },
    forceRefresh() {
      forceShadowRefresh = true;
    },
    update,
    dispose() {
      if ((sun.shadow as unknown as { shadowNode: unknown }).shadowNode === tileShadowNode) {
        (sun.shadow as unknown as { shadowNode: unknown }).shadowNode = null;
      }
      tileShadowNode.dispose();
    },
  };
}
