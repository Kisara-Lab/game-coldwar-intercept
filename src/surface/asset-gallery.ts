import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { buildLongBeach } from "../models/long-beach.js";
import { buildTiconderoga } from "../models/ticonderoga.js";
import { MOSKVA } from "../platforms/models/moskva.js";
import { mountViewerShell } from "../visual/asset-viewer.js";
import { attachShipDamageController, type ShipDamagePreset } from "../visual/ship-damage-system.js";
import { getShipDetailProfile, setActiveShipModelQuality } from "../models/ship-detail-config.js";

type GalleryPlatformId = "cgn-9" | "cg-57" | "project-1164";
type GalleryQuality = "epic" | "ultra" | "high" | "standard";
type GalleryView =
  | "bow-quarter"
  | "starboard"
  | "broadside"
  | "bridge-closeup"
  | "weapons-closeup"
  | "stern-quarter"
  | "stern-closeup"
  | "top";

interface PlatformGalleryDefinition {
  name: string;
  realLengthMeters: number;
  realBeamMeters: number;
  build: () => THREE.Group;
  bridgeTarget: [number, number, number];
  bridgeCamOffset: [number, number, number];
  weaponsTarget: [number, number, number];
  weaponsCamOffset: [number, number, number];
}

const platforms: Record<GalleryPlatformId, PlatformGalleryDefinition> = {
  "cgn-9": {
    name: "USS LONG BEACH (CGN-9)",
    realLengthMeters: 219.8,
    realBeamMeters: 22.3,
    build: () => buildLongBeach(),
    bridgeTarget: [5.5, 1.6, 0],
    bridgeCamOffset: [16, 6.2, -13.5],
    weaponsTarget: [17.8, -2.0, 0],
    weaponsCamOffset: [15.5, 6.2, -11.5],
  },
  "cg-57": {
    name: "USS LAKE CHAMPLAIN (CG-57)",
    realLengthMeters: 172.8,
    realBeamMeters: 16.8,
    build: buildTiconderoga,
    bridgeTarget: [4.5, 0.2, 0],
    bridgeCamOffset: [18, 6.5, -15.5],
    weaponsTarget: [20.5, -5.0, 0],
    weaponsCamOffset: [16.5, 6.8, -11.5],
  },
  "project-1164": {
    name: "PROJECT 1164 / SLAVA CLASS",
    realLengthMeters: 186.4,
    realBeamMeters: 20.8,
    build: MOSKVA.buildModel,
    bridgeTarget: [10.0, 0.6, 0],
    bridgeCamOffset: [21, 7.0, -16.5],
    weaponsTarget: [5.0, -3.8, -4.4],
    weaponsCamOffset: [20, 8.0, -15.5],
  },
};

const params = new URLSearchParams(location.search);
const requestedPlatform = params.get("platform") as GalleryPlatformId | null;
const platformId = requestedPlatform && platforms[requestedPlatform] ? requestedPlatform : "cgn-9";
const requestedDamage = params.get("damage") as ShipDamagePreset | null;
const damageState: ShipDamagePreset =
  requestedDamage && ["intact", "light", "heavy", "destroyed"].includes(requestedDamage)
    ? requestedDamage
    : "intact";
const requestedQuality = params.get("quality") as GalleryQuality | null;
const quality: GalleryQuality =
  requestedQuality === "epic" || requestedQuality === "high" || requestedQuality === "standard"
    ? requestedQuality
    : "ultra";
setActiveShipModelQuality(quality);
const detailProfile = getShipDetailProfile(quality);

const validViews: readonly GalleryView[] = [
  "bow-quarter", "starboard", "broadside", "bridge-closeup", "weapons-closeup", "stern-quarter", "stern-closeup", "top",
];
const requestedView = params.get("view") as GalleryView | null;
const view: GalleryView = requestedView && validViews.includes(requestedView) ? requestedView : "bow-quarter";

const shell = mountViewerShell({
  activePage: "surface",
  items: (Object.keys(platforms) as GalleryPlatformId[]).map((id) => ({ id, label: platforms[id].name })),
  selectedId: platformId,
  onSelect: (nextId) => {
    const nextParams = new URLSearchParams(location.search);
    nextParams.set("platform", nextId);
    location.search = nextParams.toString();
  },
});

if (shell.toolbar) {
  const mkSelect = (labelText: string, aria: string, opts: ReadonlyArray<readonly [string, string]>, cur: string, param: string) => {
    const lbl = document.createElement("label");
    lbl.style.marginLeft = "12px";
    lbl.textContent = `${labelText} `;
    const sel = document.createElement("select");
    sel.setAttribute("aria-label", aria);
    for (const [val, text] of opts) {
      const opt = document.createElement("option");
      opt.value = val; opt.textContent = text;
      if (val === cur) opt.selected = true;
      sel.appendChild(opt);
    }
    sel.addEventListener("change", () => {
      const nextParams = new URLSearchParams(location.search);
      nextParams.set(param, sel.value);
      location.search = nextParams.toString();
    });
    lbl.appendChild(sel);
    shell.toolbar!.appendChild(lbl);
  };
  mkSelect("DAMAGE", "Select ship damage state", [
    ["intact", "INTACT"], ["light", "LIGHT DAMAGE"], ["heavy", "HEAVY DAMAGE"], ["destroyed", "CRITICAL / SINKING"],
  ], damageState, "damage");
  mkSelect("DETAIL", "Select ship model detail tier", [
    ["standard", "STANDARD (1x / 256px)"],
    ["high", "HIGH (2x / 512px)"],
    ["ultra", "ULTRA (3x / 1024px)"],
    ["epic", "EPIC (4x / 2048px 16xAF)"],
  ], quality, "quality");
  mkSelect("VIEW", "Select inspection camera angle", [
    ["bow-quarter", "BOW 3/4"],
    ["broadside", "BROADSIDE"],
    ["bridge-closeup", "BRIDGE CLOSE-UP"],
    ["weapons-closeup", "WEAPONS CLOSE-UP"],
    ["stern-closeup", "STERN / HELIPAD"],
    ["top", "TOP PLAN"],
  ], view, "view");
}

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.prepend(renderer.domElement);

// Natural neutral North Atlantic daylight (renders US Haze Gray & Soviet Brick-Red Deck faithfully!)
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9cb1c2);
scene.fog = new THREE.Fog(0x9cb1c2, 220, 420);
scene.add(new THREE.HemisphereLight(0xdceaf5, 0x263847, 1.85));
const key = new THREE.DirectionalLight(0xfaf6f0, 3.15);
key.position.set(68, 88, -72);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.camera.left = -55;
key.shadow.camera.right = 55;
key.shadow.camera.top = 55;
key.shadow.camera.bottom = -55;
key.shadow.bias = -0.0004;
scene.add(key);
const fill = new THREE.DirectionalLight(0x8ec0e6, 1.45);
fill.position.set(-70, 36, 65);
scene.add(fill);
const rim = new THREE.DirectionalLight(0xc8dcf0, 0.95);
rim.position.set(-40, 28, -80);
scene.add(rim);

const definition = platforms[platformId];
const model = definition.build();
model.updateMatrixWorld(true);
scene.add(model);

const epicDetail = model.userData.epicDetail as THREE.Object3D | undefined;
const highDetail = model.userData.highDetail as THREE.Object3D | undefined;
const mediumDetail = model.userData.mediumDetail as THREE.Object3D | undefined;
const lowDetail = model.userData.lowDetail as THREE.Object3D | undefined;
const persistentDetail = (model.userData.detail as THREE.Object3D[] | undefined) ?? [];
if (epicDetail) epicDetail.visible = quality === "epic";
if (highDetail) highDetail.visible = quality === "ultra" || quality === "epic";
if (mediumDetail) mediumDetail.visible = quality === "high";
if (lowDetail) lowDetail.visible = quality === "standard";
persistentDetail.forEach((object) => { object.visible = quality !== "standard"; });

const transientVisuals = new Set<THREE.Object3D>();
const registerTransient = (value: unknown) => {
  if (value instanceof THREE.Object3D) transientVisuals.add(value);
  if (Array.isArray(value)) value.forEach(registerTransient);
};
registerTransient(model.userData.smokePuffs);
registerTransient(model.userData.ewPulse);
registerTransient(model.userData.navigationLights);
registerTransient(model.userData.lightBulbs);
model.traverse((object) => {
  if (object.userData.temporalReactive || object instanceof THREE.Light) transientVisuals.add(object);
});
transientVisuals.forEach((object) => { object.visible = false; });

const isEffectivelyVisible = (object: THREE.Object3D) => {
  for (let current: THREE.Object3D | null = object; current; current = current.parent) {
    if (!current.visible) return false;
  }
  return true;
};
const belongsToTransientVisual = (object: THREE.Object3D) => {
  for (let current: THREE.Object3D | null = object; current; current = current.parent) {
    if (transientVisuals.has(current)) return true;
  }
  return false;
};
const visibleBoundingBox = (root: THREE.Object3D) => {
  root.updateMatrixWorld(true);
  const result = new THREE.Box3();
  const meshBox = new THREE.Box3();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || !isEffectivelyVisible(object) || belongsToTransientVisual(object)) return;
    if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
    if (!object.geometry.boundingBox) return;
    meshBox.copy(object.geometry.boundingBox).applyMatrix4(object.matrixWorld);
    result.union(meshBox);
  });
  return result;
};

let box = visibleBoundingBox(model);
const center = box.getCenter(new THREE.Vector3());
model.position.sub(center);
model.updateMatrixWorld(true);
box = visibleBoundingBox(model);
const size = box.getSize(new THREE.Vector3());
const maximumDimension = Math.max(size.x, size.y, size.z);
const aspect = innerWidth / innerHeight;

const camera = new THREE.PerspectiveCamera(34, aspect, 0.25, 800);
const target = new THREE.Vector3(0, 0, 0);

if (view === "bridge-closeup") {
  target.set(...definition.bridgeTarget);
  camera.position.copy(target).add(new THREE.Vector3(...definition.bridgeCamOffset));
} else if (view === "weapons-closeup") {
  target.set(...definition.weaponsTarget);
  camera.position.copy(target).add(new THREE.Vector3(...definition.weaponsCamOffset));
} else if (view === "stern-closeup" || view === "stern-quarter") {
  target.set(-size.x * 0.26, 0, 0);
  camera.position.set(-size.x * 0.68, size.y * 0.78, -size.x * 0.42);
} else if (view === "broadside" || view === "starboard") {
  camera.position.set(0, size.y * 0.16, -maximumDimension * 1.12);
} else if (view === "top") {
  camera.position.set(0, maximumDimension * 1.15, -0.05);
  camera.up.set(0, 0, -1);
} else {
  // Hero bow 3/4 perspective view (sleeker low warship silhouette)
  camera.position.set(size.x * 0.72, size.y * 0.56, -size.x * 0.62);
}
camera.lookAt(target);
camera.updateProjectionMatrix();

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.target.copy(target);
controls.minDistance = 8;
controls.maxDistance = 260;
controls.update();

// Place sea surface right at the ship's exact painted waterline (respects CGN-9's 0.66 verticalScale!)
const groundY = model.position.y + 0.34 * Number(model.userData.verticalScale ?? 1);
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(maximumDimension * 8, maximumDimension * 8),
  new THREE.MeshStandardMaterial({ color: 0x264357, roughness: 0.42, metalness: 0.18 }),
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = groundY;
ground.receiveShadow = true;
scene.add(ground);

let meshes = 0;
let triangles = 0;
model.traverse((object) => {
  if (!(object instanceof THREE.Mesh) || !isEffectivelyVisible(object) || belongsToTransientVisual(object)) return;
  meshes++;
  const geometry = object.geometry;
  const geometryTriangles = geometry.index
    ? geometry.index.count / 3
    : (geometry.getAttribute("position")?.count ?? 0) / 3;
  triangles += geometryTriangles * (object instanceof THREE.InstancedMesh ? object.count : 1);
  object.castShadow = true;
  object.receiveShadow = true;
});

const dimensions = {
  length: Number(size.x.toFixed(2)),
  height: Number(size.y.toFixed(2)),
  beam: Number(size.z.toFixed(2)),
};
const declaredHullLength = Number(model.userData.hullLength ?? 0);
const declaredHullBeam = Number(model.userData.hullBeam ?? 0);
const modelRatio = declaredHullLength > 0 && declaredHullBeam > 0 ? declaredHullLength / declaredHullBeam : 0;
const realRatio = definition.realLengthMeters / definition.realBeamMeters;
const info = document.querySelector("#info") as HTMLElement;
info.textContent = [
  `${definition.name} / ${quality.toUpperCase()} / ${view.toUpperCase()} / ${damageState.toUpperCase()}`,
  `VISIBLE EXTENT L ${dimensions.length}  H ${dimensions.height}  B ${dimensions.beam}`,
  `HULL L/B      ${modelRatio > 0 ? modelRatio.toFixed(2) : "NOT DECLARED"}   SUBDIV ${detailProfile.hullSubdivX}x / ${detailProfile.textureResolution}px`,
  `REAL L/B      ${realRatio.toFixed(2)}  (${definition.realLengthMeters.toFixed(1)} M / ${definition.realBeamMeters.toFixed(1)} M)`,
  `VISIBLE MESH  ${meshes}  TRI ${Math.round(triangles)}`,
].join("\n");
const scale = document.querySelector("#scale") as HTMLElement;
scale.textContent = `${Math.max(10, Math.round((definition.realLengthMeters * 0.1) / 5) * 5)} M VISUAL REFERENCE`;

const damageController = attachShipDamageController(model, {
  scene: null,
  maxBreaches: 8,
  maxFireLights: 3,
});
if (damageState !== "intact") {
  damageController.applyPreset(damageState, 4.2);
}

renderer.render(scene, camera);
renderer.domElement.dataset.galleryReady = "true";
renderer.domElement.dataset.surfacePlatform = platformId;
renderer.domElement.dataset.assetQuality = quality;
renderer.domElement.dataset.hullSubdiv = `${detailProfile.hullSubdivX}x${detailProfile.hullSubdivSection}`;
renderer.domElement.dataset.textureResolution = String(detailProfile.textureResolution);
renderer.domElement.dataset.galleryView = view;
renderer.domElement.dataset.damageState = damageState;
renderer.domElement.dataset.damageBreaches = String(damageController.breachCount);
renderer.domElement.dataset.visibleMeshes = String(meshes);
renderer.domElement.dataset.visibleTriangles = String(Math.round(triangles));
renderer.domElement.dataset.modelExtent = `${dimensions.length},${dimensions.height},${dimensions.beam}`;
renderer.domElement.dataset.modelLengthBeamRatio = modelRatio.toFixed(3);

if (!shell.suppressed) {
  let startStamp = performance.now();
  const animateGallery = (now: number) => {
    controls.update();
    if (damageState !== "intact") damageController.update(4.2 + (now - startStamp) * 0.001, 0.016);
    renderer.render(scene, camera);
    requestAnimationFrame(animateGallery);
  };
  requestAnimationFrame(animateGallery);
}

addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  renderer.render(scene, camera);
});

Object.assign(window, {
  __surfaceGallery: {
    platformId,
    name: definition.name,
    quality,
    view,
    damageState,
    damageBreaches: damageController.breachCount,
    damageListDeg: Number(damageController.listDeg.toFixed(2)),
    meshes,
    triangles: Math.round(triangles),
    dimensions,
    hullLength: declaredHullLength,
    hullBeam: declaredHullBeam,
    hullSubdiv: `${detailProfile.hullSubdivX}x${detailProfile.hullSubdivSection}`,
    textureResolution: detailProfile.textureResolution,
    modelLengthBeamRatio: modelRatio > 0 ? Number(modelRatio.toFixed(3)) : null,
    realLengthBeamRatio: Number(realRatio.toFixed(3)),
  },
});
