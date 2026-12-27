import * as THREE from "three";
import { createP98FlashveilModel, type FlashveilRig } from "../threats/p98-flashveil.js";
import { createP105SidestepModel } from "../threats/p105-sidestep.js";
import { createShipInterceptorModel } from "../models/ship-interceptors.js";
import { updateRegisteredAssetDetailLods, type AssetDetailQuality } from "./asset-detail-lod.js";
import { measureVisibleGeometry, type RcsMissileRig } from "../models/rcs-plume.js";

export type StudioWeaponKey = "p98" | "p105" | "rim165";

export interface WeaponStudioStats {
  weapon: StudioWeaponKey;
  quality: AssetDetailQuality;
  visibleMeshes: number;
  visibleTriangles: number;
  totalMeshes: number;
  ready: boolean;
}

declare global {
  interface Window {
    __weaponStudioStats?: WeaponStudioStats;
    __setWeaponStudio?: (weapon: StudioWeaponKey, quality: AssetDetailQuality) => WeaponStudioStats;
  }
}

/**
 * Lightweight, high-contrast studio viewer for inspecting speculative missile
 * body geometry, materials, animated airbrakes/RCS plumes, and quality-tier
 * LOD reduction (`ultra` -> `high` -> `low`) via `?weaponStudio=1`.
 */
export function startWeaponStudio(renderer: {
  setSize: (w: number, h: number, updateStyle?: boolean) => void;
  setPixelRatio: (dpr: number) => void;
  render: (scene: THREE.Scene, camera: THREE.Camera) => void;
  domElement: HTMLCanvasElement;
}) {
  const params = new URLSearchParams(location.search);
  const initialWeapon = (params.get("weapon") as StudioWeaponKey) || "p105";
  const initialQuality = (params.get("quality") as AssetDetailQuality) || "ultra";

  // Hide tactical UI so the close-up frame is clean and unobstructed
  const style = document.createElement("style");
  style.textContent = `
    #sandbox, .sandbox, #hud, .hud, .panel, header, footer, nav, button,
    [id*="panel"], [id*="modal"], [id*="lobby"], [class*="overlay"] {
      display: none !important;
    }
    html, body { margin: 0; padding: 0; overflow: hidden; background: #0f1924; }
    canvas { display: block !important; width: 100vw !important; height: 100vh !important; }
    #weaponStudioBadge {
      position: fixed; left: 20px; top: 18px; z-index: 99999;
      padding: 10px 16px; border-radius: 8px;
      background: rgba(10, 22, 34, 0.84); border: 1px solid rgba(110, 210, 255, 0.45);
      color: #eaf6ff; font: 600 13px/1.45 "JetBrains Mono", ui-monospace, monospace;
      letter-spacing: 0.04em; pointer-events: none;
    }
    #weaponStudioBadge small { display: block; color: #8ec9e8; font-weight: 400; font-size: 11px; }
  `;
  document.head.appendChild(style);
  document.body.appendChild(renderer.domElement);

  const badge = document.createElement("div");
  badge.id = "weaponStudioBadge";
  document.body.appendChild(badge);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x13202e);
  scene.fog = new THREE.Fog(0x13202e, 28, 72);

  const camera = new THREE.PerspectiveCamera(34, window.innerWidth / window.innerHeight, 0.1, 150);
  camera.position.set(8.6, 3.8, 7.6);
  camera.lookAt(0, 0, 0);

  // Clean 3-point naval engineering studio lighting
  const hemi = new THREE.HemisphereLight(0xcbe2f5, 0x263442, 1.5);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xfff5e4, 2.8);
  key.position.set(10, 12, 9);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x66ccff, 1.8);
  rim.position.set(-10, 5, -9);
  scene.add(rim);
  const fill = new THREE.DirectionalLight(0x9ab8d4, 0.9);
  fill.position.set(-4, -3, 10);
  scene.add(fill);

  // Subtle calibrated studio floor grid
  const grid = new THREE.GridHelper(32, 32, 0x3b6380, 0x1d3142);
  grid.position.y = -2.4;
  scene.add(grid);

  const mount = new THREE.Group();
  scene.add(mount);

  let activeWeapon: StudioWeaponKey = initialWeapon;
  let activeQuality: AssetDetailQuality = initialQuality;
  let currentModel: THREE.Group | null = null;

  function buildAndShow(weapon: StudioWeaponKey, quality: AssetDetailQuality): WeaponStudioStats {
    if (currentModel) {
      mount.remove(currentModel);
      currentModel = null;
    }
    activeWeapon = weapon;
    activeQuality = quality;

    let model: THREE.Group;
    let label = "";
    if (weapon === "p98") {
      model = createP98FlashveilModel();
      label = "P-98 FLASHVEIL (Заря-М) // 3× FLASH + METALLIC DUST";
      // Hide effect cones/billboards for clean airframe inspection
      for (const k of ["seekerFov", "particleTrail", "exhaust", "mist", "glow"]) {
        if (model.userData[k]) model.userData[k].visible = false;
      }
      // Partially deploy decelerator wings so articulation & hinges shine
      const rig = model.userData.flashveilRig as FlashveilRig | undefined;
      if (rig) {
        for (const p of rig.airbrakePivots) p.rotation.x = Math.PI * 0.5 - 0.95;
        for (const r of rig.flashRings) {
          const mat = r.material as THREE.MeshStandardMaterial;
          mat.emissive.setHex(0xd8f0ff);
          mat.emissiveIntensity = 0.85;
        }
      }
      model.scale.setScalar(1.0);
      camera.position.set(8.2, 3.2, 5.8);
      camera.lookAt(0, 0.1, 0.15);
    } else if (weapon === "rim165") {
      model = createShipInterceptorModel("RIM-165");
      label = "RIM-165 SIDETHRUST (SM-2X RCS) // 4-WAY PIF-PAF HTK";
      // Rotate +Y-forward SAM horizontally for clean side-3/4 studio framing
      model.rotation.z = Math.PI * 0.5;
      model.scale.setScalar(0.95);
      // Light up 2 lateral PIF-PAF thruster plumes for vivid RCS demo
      const rig = model.userData.rcsRig as RcsMissileRig | undefined;
      if (rig) {
        rig.thrusters.forEach((t, idx) => {
          t.plumeGroup.visible = idx === 0 || idx === 2;
          t.plumeGroup.scale.set(1.05, 1.35, 1.05);
        });
      }
      camera.position.set(6.8, 3.4, 11.2);
      camera.lookAt(0.45, 0.0, 0);
    } else {
      model = createP105SidestepModel();
      label = "P-105 SIDESTEP (Вихрь-М) // 8-NOZZLE DACS RCS";
      for (const k of ["seekerFov", "particleTrail", "exhaust", "mist", "shockCone", "glow"]) {
        if (model.userData[k]) model.userData[k].visible = false;
      }
      // Light up 2 opposing lateral DACS plumes so nozzle-plume alignment is crystal clear
      const rig = model.userData.rcsRig as RcsMissileRig | undefined;
      if (rig) {
        rig.thrusters.forEach((t, idx) => {
          const active = idx === 0 || idx === 1;
          t.plumeGroup.visible = active;
          t.plumeGroup.scale.set(1.1, 1.38, 1.1);
        });
      }
      model.scale.setScalar(1.0);
      camera.position.set(7.8, 3.0, 5.8);
      camera.lookAt(0, 0.0, -0.2);
    }

    mount.add(model);
    currentModel = model;
    model.updateMatrixWorld(true);
    // Measure at close distance so quality tier strictly drives visible detail
    updateRegisteredAssetDetailLods(model, camera.position, quality);

    let totalMeshes = 0;
    model.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) totalMeshes++;
    });
    const measured = measureVisibleGeometry(model);

    const stats: WeaponStudioStats = {
      weapon,
      quality,
      visibleMeshes: measured.visibleMeshes,
      visibleTriangles: measured.visibleTriangles,
      totalMeshes,
      ready: true,
    };
    window.__weaponStudioStats = stats;

    const tierLabel = quality === "ultra" ? "ULTRA (精美)" : quality === "high" ? "HIGH (均衡)" : "LOW (缩减)";
    badge.innerHTML = `${label}<small>TIER: ${tierLabel} &nbsp;|&nbsp; MESHES: ${stats.visibleMeshes} &nbsp;|&nbsp; TRIS: ${stats.visibleTriangles.toLocaleString()}</small>`;
    renderer.render(scene, camera);
    return stats;
  }

  const resize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  };
  resize();
  window.addEventListener("resize", resize);

  window.__setWeaponStudio = (w, q) => buildAndShow(w, q);
  buildAndShow(activeWeapon, activeQuality);

  const animate = () => {
    requestAnimationFrame(animate);
    if (currentModel) {
      updateRegisteredAssetDetailLods(currentModel, camera.position, activeQuality);
      renderer.render(scene, camera);
    }
  };
  requestAnimationFrame(animate);
}
