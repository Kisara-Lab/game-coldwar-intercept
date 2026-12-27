import * as THREE from "three";
import { applySurfaceDetail } from "./material-textures.js";
import { sampleHullStation, type ShipDamagePart, type ShipDamageRig } from "../models/naval-detail-kit.js";

export type ShipDamageStage = "intact" | "light" | "heavy" | "critical" | "sinking";
export type ShipDamagePreset = "intact" | "light" | "heavy" | "destroyed";

export interface ShipDamageStateInput {
  hullIntegrity: number;
  fireIntensity: number;
  flooding: number;
  destroyed: boolean;
  subsystemHealth?: ReadonlyMap<string, number>;
  sensorFaceHealth?: readonly number[];
}

export interface ShipDamageMotionInput {
  speedKnots?: number;
  headingRad?: number;
  windWorld?: THREE.Vector3;
  baseY?: number;
  wavePitch?: number;
  waveRoll?: number;
}

export interface ShipDamageControllerOptions {
  scene?: THREE.Scene | null;
  maxBreaches?: number;
  maxFireLights?: number;
  onEmitGpuParticles?: (
    worldPos: THREE.Vector3,
    kind: "debris" | "spray" | "flare",
    count: number,
    energy: number,
  ) => void;
  onSecondaryDetonation?: (worldPos: THREE.Vector3, stage: number) => void;
}

export interface ShipDamageController {
  readonly stage: ShipDamageStage;
  readonly breachCount: number;
  readonly listDeg: number;
  readonly trimDeg: number;
  readonly sinkDepth: number;
  recordImpact(
    point: THREE.Vector3,
    severity: number,
    opts?: { isLocal?: boolean; spawnParticles?: boolean; seed?: number },
  ): void;
  syncDamageState(state: ShipDamageStateInput): void;
  update(time: number, dt: number, motion?: ShipDamageMotionInput): void;
  applyPreset(preset: ShipDamagePreset, showcaseTime?: number): void;
  reset(): void;
  dispose(): void;
}

interface TexturePack {
  scorch: THREE.CanvasTexture;
  flame: THREE.CanvasTexture;
  smoke: THREE.CanvasTexture;
  oil: THREE.CanvasTexture;
  fracture: THREE.CanvasTexture;
}

let cachedTextures: TexturePack | null = null;
let cachedCharredMat: THREE.MeshStandardMaterial | null = null;
let cachedBurntInteriorMat: THREE.MeshStandardMaterial | null = null;
let cachedEmberMat: THREE.MeshStandardMaterial | null = null;

function hash1(n: number) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function getTextures(): TexturePack {
  if (cachedTextures) return cachedTextures;

  // 1. Jagged radial blast scorch + upward soot streak
  const scorchCanvas = document.createElement("canvas");
  scorchCanvas.width = 256;
  scorchCanvas.height = 256;
  const sctx = scorchCanvas.getContext("2d")!;
  sctx.clearRect(0, 0, 256, 256);
  // Upward soot plume stain
  const plumeGrad = sctx.createRadialGradient(128, 128, 18, 128, 72, 118);
  plumeGrad.addColorStop(0, "rgba(12,10,9,0.92)");
  plumeGrad.addColorStop(0.45, "rgba(24,20,18,0.68)");
  plumeGrad.addColorStop(1, "rgba(20,18,16,0)");
  sctx.fillStyle = plumeGrad;
  sctx.fillRect(0, 0, 256, 256);
  // Radial jagged blast rays
  sctx.save();
  sctx.translate(128, 138);
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2;
    const len = 54 + hash1(i * 3.1) * 62;
    sctx.rotate(a);
    const rg = sctx.createLinearGradient(0, 0, len, 0);
    rg.addColorStop(0, "rgba(10,8,7,0.85)");
    rg.addColorStop(0.6, "rgba(32,24,18,0.42)");
    rg.addColorStop(1, "rgba(20,16,12,0)");
    sctx.fillStyle = rg;
    sctx.fillRect(0, -5 - hash1(i) * 6, len, 10 + hash1(i + 7) * 10);
    sctx.rotate(-a);
  }
  sctx.restore();
  const scorch = new THREE.CanvasTexture(scorchCanvas);
  scorch.colorSpace = THREE.SRGBColorSpace;

  // 2. Turbulent multi-tongue flame card
  const flameCanvas = document.createElement("canvas");
  flameCanvas.width = 128;
  flameCanvas.height = 192;
  const fctx = flameCanvas.getContext("2d")!;
  fctx.clearRect(0, 0, 128, 192);
  for (let i = 0; i < 9; i++) {
    const cx = 64 + (hash1(i * 5.7) - 0.5) * 44;
    const cy = 148 - hash1(i * 2.3) * 68;
    const rx = 20 + hash1(i * 9.1) * 18;
    const ry = 36 + hash1(i * 4.2) * 46;
    fctx.save();
    fctx.translate(cx, cy);
    fctx.scale(1, ry / rx);
    const g = fctx.createRadialGradient(0, 0, 2, 0, 0, rx);
    if (i < 3) {
      g.addColorStop(0, "rgba(255,250,210,0.95)");
      g.addColorStop(0.35, "rgba(255,195,70,0.82)");
      g.addColorStop(0.75, "rgba(255,88,20,0.38)");
      g.addColorStop(1, "rgba(180,28,0,0)");
    } else {
      g.addColorStop(0, "rgba(255,165,45,0.78)");
      g.addColorStop(0.5, "rgba(235,68,14,0.45)");
      g.addColorStop(1, "rgba(60,12,0,0)");
    }
    fctx.fillStyle = g;
    fctx.beginPath();
    fctx.arc(0, 0, rx, 0, Math.PI * 2);
    fctx.fill();
    fctx.restore();
  }
  const flame = new THREE.CanvasTexture(flameCanvas);
  flame.colorSpace = THREE.SRGBColorSpace;

  // 3. Soft organic billowing dark smoke puff
  const smokeCanvas = document.createElement("canvas");
  smokeCanvas.width = 128;
  smokeCanvas.height = 128;
  const kctx = smokeCanvas.getContext("2d")!;
  kctx.clearRect(0, 0, 128, 128);
  for (let i = 0; i < 8; i++) {
    const cx = 64 + (hash1(i * 6.3 + 2) - 0.5) * 42;
    const cy = 64 + (hash1(i * 3.7 + 9) - 0.5) * 42;
    const r = 28 + hash1(i * 8.1) * 24;
    const sg = kctx.createRadialGradient(cx, cy, 4, cx, cy, r);
    const shade = Math.round(28 + hash1(i * 1.9) * 32);
    sg.addColorStop(0, `rgba(${shade},${shade},${shade + 2},0.72)`);
    sg.addColorStop(0.55, `rgba(${shade + 12},${shade + 13},${shade + 16},0.42)`);
    sg.addColorStop(1, `rgba(${shade + 18},${shade + 20},${shade + 22},0)`);
    kctx.fillStyle = sg;
    kctx.beginPath();
    kctx.arc(cx, cy, r, 0, Math.PI * 2);
    kctx.fill();
  }
  const smoke = new THREE.CanvasTexture(smokeCanvas);
  smoke.colorSpace = THREE.SRGBColorSpace;

  // 4. Waterline spreading oil slick + subtle iridescence
  const oilCanvas = document.createElement("canvas");
  oilCanvas.width = 256;
  oilCanvas.height = 256;
  const octx = oilCanvas.getContext("2d")!;
  octx.clearRect(0, 0, 256, 256);
  for (let i = 0; i < 12; i++) {
    const cx = 128 + (hash1(i * 4.9) - 0.5) * 90;
    const cy = 128 + (hash1(i * 7.3) - 0.5) * 90;
    const r = 42 + hash1(i * 2.1) * 56;
    const og = octx.createRadialGradient(cx, cy, 8, cx, cy, r);
    og.addColorStop(0, "rgba(10,12,16,0.72)");
    og.addColorStop(0.65, i % 3 === 0 ? "rgba(38,54,68,0.34)" : "rgba(22,20,18,0.4)");
    og.addColorStop(1, "rgba(10,14,18,0)");
    octx.fillStyle = og;
    octx.beginPath();
    octx.arc(cx, cy, r, 0, Math.PI * 2);
    octx.fill();
  }
  const oil = new THREE.CanvasTexture(oilCanvas);
  oil.colorSpace = THREE.SRGBColorSpace;

  // 5. Shattered radar-face / window fracture overlay
  const frCanvas = document.createElement("canvas");
  frCanvas.width = 128;
  frCanvas.height = 128;
  const xctx = frCanvas.getContext("2d")!;
  xctx.clearRect(0, 0, 128, 128);
  const bg = xctx.createRadialGradient(64, 64, 6, 64, 64, 64);
  bg.addColorStop(0, "rgba(10,8,8,0.92)");
  bg.addColorStop(0.55, "rgba(22,16,14,0.75)");
  bg.addColorStop(1, "rgba(16,14,12,0)");
  xctx.fillStyle = bg;
  xctx.fillRect(0, 0, 128, 128);
  xctx.strokeStyle = "rgba(255,140,65,0.62)";
  xctx.lineWidth = 2;
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + hash1(i) * 0.4;
    xctx.beginPath();
    xctx.moveTo(64, 64);
    let r = 0;
    let cx = 64;
    let cy = 64;
    while (r < 54) {
      r += 10 + hash1(i * 11 + r) * 10;
      const jitter = (hash1(r * 3 + i) - 0.5) * 0.3;
      cx = 64 + Math.cos(a + jitter) * r;
      cy = 64 + Math.sin(a + jitter) * r;
      xctx.lineTo(cx, cy);
    }
    xctx.stroke();
  }
  const fracture = new THREE.CanvasTexture(frCanvas);
  fracture.colorSpace = THREE.SRGBColorSpace;

  cachedTextures = { scorch, flame, smoke, oil, fracture };
  return cachedTextures;
}

function getSharedDamageMaterials() {
  if (!cachedCharredMat) {
    cachedCharredMat = applySurfaceDetail(
      new THREE.MeshStandardMaterial({ color: 0x3b312d, metalness: 0.36, roughness: 0.88, side: THREE.DoubleSide }),
      "charred-metal",
      0.55,
    );
  }
  if (!cachedBurntInteriorMat) {
    cachedBurntInteriorMat = applySurfaceDetail(
      new THREE.MeshStandardMaterial({ color: 0x201815, metalness: 0.25, roughness: 0.94 }),
      "burnt-interior",
      0.62,
    );
  }
  if (!cachedEmberMat) {
    cachedEmberMat = new THREE.MeshStandardMaterial({
      color: 0x30140a,
      emissive: 0xff4a14,
      emissiveIntensity: 1.8,
      roughness: 0.72,
      metalness: 0.15,
    });
  }
  return {
    charredMat: cachedCharredMat,
    interiorMat: cachedBurntInteriorMat,
    emberMat: cachedEmberMat,
  };
}

interface ActiveBreach {
  group: THREE.Group;
  flames: THREE.Mesh[];
  smoke: THREE.Mesh[];
  emberCore: THREE.Mesh;
  spark: THREE.Mesh;
  light: THREE.PointLight | null;
  baseLightIntensity: number;
  severity: number;
  seed: number;
  worldDir: THREE.Vector3;
  isVlsCrater?: boolean;
}

interface SavedPartState {
  part: ShipDamagePart;
  position: THREE.Vector3;
  rotation: THREE.Euler;
  scale: THREE.Vector3;
  ventSmokeGroup?: THREE.Group;
  ventSmokePuffs?: THREE.Mesh[];
}

interface SavedWindowState {
  mesh: THREE.Mesh;
  baseMat: THREE.Material | THREE.Material[];
  damagedMat: THREE.MeshStandardMaterial;
}

interface SavedLightState {
  obj: THREE.Object3D;
  visible: boolean;
}

function projectImpactToShipSurface(
  rig: ShipDamageRig | undefined,
  localInput: THREE.Vector3,
): { position: THREE.Vector3; normal: THREE.Vector3; onDeck: boolean } {
  const halfLen = (rig?.hullLength ?? 60) * 0.45;
  const x = THREE.MathUtils.clamp(localInput.x, -halfLen, halfLen);
  const s = sampleHullStation(rig?.hullStations ?? [], x);

  // Check superstructure boxes first if hit is elevated.
  if (rig && localInput.y >= s.deckY - 0.15) {
    for (const box of rig.superBoxes) {
      if (x >= box.minX && x <= box.maxX && localInput.y <= box.maxY + 0.6) {
        const y = THREE.MathUtils.clamp(localInput.y, box.minY + 0.8, box.maxY - 0.5);
        const side = localInput.z >= 0 ? 1 : -1;
        return {
          position: new THREE.Vector3(x, y, side * (box.halfWidth + 0.04)),
          normal: new THREE.Vector3(0, 0, side),
          onDeck: false,
        };
      }
    }
    // Otherwise land cleanly on the main weather deck.
    const zDeck = THREE.MathUtils.clamp(localInput.z, -s.deckHalf * 0.72, s.deckHalf * 0.72);
    return {
      position: new THREE.Vector3(x, s.deckY + 0.06, zDeck),
      normal: new THREE.Vector3(0, 1, 0),
      onDeck: true,
    };
  }

  // Side freeboard breach between waterline and deck sheer.
  const y = THREE.MathUtils.clamp(localInput.y, s.waterlineY + 0.7, s.deckY - 0.65);
  const t = THREE.MathUtils.clamp((y - s.waterlineY) / Math.max(0.5, s.deckY - s.waterlineY), 0, 1);
  const halfBeamAtY = THREE.MathUtils.lerp(s.waterlineHalf, s.deckHalf, t);
  const side = localInput.z >= 0 ? 1 : -1;
  return {
    position: new THREE.Vector3(x, y, side * (halfBeamAtY + 0.03)),
    normal: new THREE.Vector3(0, 0.12, side).normalize(),
    onDeck: false,
  };
}

function buildBreachAssembly(
  severity: number,
  seed: number,
  onDeck: boolean,
  withLight: boolean,
): ActiveBreach {
  const tex = getTextures();
  const { charredMat, interiorMat, emberMat } = getSharedDamageMaterials();
  const group = new THREE.Group();
  const scale = THREE.MathUtils.clamp(0.75 + severity * 0.012, 0.75, 1.55);

  // Local convention: breach faces +Z (normal = (0, 0, 1)).
  // 1. Blast scorch & upward soot-streak decal hugging the hull.
  const scorchMat = new THREE.MeshBasicMaterial({
    map: tex.scorch,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  });
  const scorch = new THREE.Mesh(new THREE.PlaneGeometry(4.6 * scale, 5.2 * scale), scorchMat);
  scorch.position.z = 0.04;
  group.add(scorch);

  // 2. Recessed burnt compartment box (gives immediate 3D hole depth!).
  const holeW = 2.0 * scale;
  const holeH = (onDeck ? 1.85 : 1.55) * scale;
  const holeDepth = 0.85 * scale;
  const cavity = new THREE.Mesh(new THREE.BoxGeometry(holeW, holeH, holeDepth), interiorMat);
  cavity.position.z = -holeDepth * 0.42;
  group.add(cavity);

  // 3. Exposed twisted interior steel ribs & sheared pipe stubs.
  for (let i = 0; i < 4; i++) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.11 * scale, holeH * 0.96, 0.14 * scale), charredMat);
    rib.position.set(((i - 1.5) / 2.2) * holeW, 0, -0.06);
    rib.rotation.z = (hash1(seed + i * 3.1) - 0.5) * 0.55;
    rib.rotation.x = (hash1(seed + i * 7.2) - 0.5) * 0.35;
    group.add(rib);
  }

  // 4. Jagged outward-peeled steel armor petals around the blast aperture.
  const petalCount = 8;
  for (let i = 0; i < petalCount; i++) {
    const a = (i / petalCount) * Math.PI * 2 + (hash1(seed + i * 2.7) - 0.5) * 0.25;
    const pLen = (0.58 + hash1(seed + i * 5.3) * 0.45) * scale;
    const pWid = (0.48 + hash1(seed + i * 8.1) * 0.32) * scale;
    const petalGeo = new THREE.ConeGeometry(pWid * 0.62, pLen, 3);
    petalGeo.scale(1.0, 1.0, 0.18);
    petalGeo.translate(0, pLen * 0.5, 0);
    const petal = new THREE.Mesh(petalGeo, charredMat);
    const rx = Math.cos(a) * holeW * 0.46;
    const ry = Math.sin(a) * holeH * 0.46;
    petal.position.set(rx, ry, 0.02);
    petal.rotation.z = a - Math.PI * 0.5;
    // Bend outward away from the blast cavity!
    petal.rotateX(0.65 + hash1(seed + i * 4.4) * 0.6);
    group.add(petal);
  }

  // 5. Glowing coal/ember interior core & rim.
  const emberCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.55 * scale, 8, 6),
    emberMat.clone(),
  );
  emberCore.scale.set(1.25, 0.9, 0.45);
  emberCore.position.z = -0.02;
  group.add(emberCore);

  // 6. Crossed flickering procedural flame cards.
  const flames: THREE.Mesh[] = [];
  const flameMat = new THREE.MeshBasicMaterial({
    map: tex.flame,
    transparent: true,
    opacity: 0.94,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  for (let i = 0; i < 3; i++) {
    const f = new THREE.Mesh(new THREE.PlaneGeometry(1.75 * scale, 2.75 * scale), flameMat.clone());
    if (onDeck) {
      f.rotation.x = Math.PI * 0.5;
      f.rotation.z = (i * Math.PI) / 3;
      f.position.set(0, 0, 1.2 * scale);
    } else {
      f.rotation.y = (i * Math.PI) / 3;
      f.position.set(0, 0.85 * scale, 0.55 * scale);
    }
    flames.push(f);
    group.add(f);
  }

  // 7. Soft billowing dark smoke puffs (animated & wind-sheared in update()).
  const smoke: THREE.Mesh[] = [];
  for (let i = 0; i < 9; i++) {
    const sMat = new THREE.MeshBasicMaterial({
      map: tex.smoke,
      color: i % 3 === 0 ? 0x262629 : 0x3b3e42,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const puff = new THREE.Mesh(new THREE.PlaneGeometry(2.6 * scale, 2.6 * scale), sMat);
    smoke.push(puff);
    group.add(puff);
  }

  // 8. Intermittent electric/metal spark flash.
  const spark = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.28 * scale, 0),
    new THREE.MeshBasicMaterial({
      color: 0xffe49e,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  spark.position.set(0, 0.1, 0.35 * scale);
  group.add(spark);

  // 9. Dynamic fire PointLight (drives ClusteredLighting + SSGINode bounce on WebGPU Ultra!).
  const baseLightIntensity = 9.5 + severity * 0.14;
  const light = withLight ? new THREE.PointLight(0xff6424, baseLightIntensity, 34, 1.45) : null;
  if (light) {
    light.position.set(0, 0.65 * scale, 1.15 * scale);
    group.add(light);
  }

  return {
    group,
    flames,
    smoke,
    emberCore,
    spark,
    light,
    baseLightIntensity,
    severity,
    seed,
    worldDir: new THREE.Vector3(0, 1, 0),
  };
}

export function attachShipDamageController(
  model: THREE.Group,
  options: ShipDamageControllerOptions = {},
): ShipDamageController {
  const rig = model.userData.damageRig as ShipDamageRig | undefined;
  const maxBreaches = options.maxBreaches ?? 8;
  const maxFireLights = options.maxFireLights ?? 4;

  // Ensure rotation.y stays pure heading while rotation.x is roll (list) and rotation.z is pitch (trim).
  model.rotation.order = "YZX";

  const root = new THREE.Group();
  root.name = "shipDamageSystemRoot";
  model.add(root);

  const zoneHeat = new Map<string, number>();
  const zoneOverlays = new Map<string, THREE.Mesh[]>();
  const breaches: ActiveBreach[] = [];
  const vlsCraters = new Map<string, THREE.Group>();
  const faceDamageOverlays = new Map<number, THREE.Mesh>();
  const savedParts: SavedPartState[] = [];
  const savedWindows: SavedWindowState[] = [];
  const savedLights: SavedLightState[] = [];
  const baseHullColor = (model.userData.hullMat as THREE.MeshStandardMaterial | undefined)?.color?.clone() ?? null;
  const baseHullMat = model.userData.hullMat as THREE.MeshStandardMaterial | undefined;

  const tex = getTextures();
  const { charredMat } = getSharedDamageMaterials();

  // Save original transforms & prepare optional funnel smoke vents.
  if (rig) {
    for (const part of rig.parts) {
      const state: SavedPartState = {
        part,
        position: part.object.position.clone(),
        rotation: part.object.rotation.clone(),
        scale: part.object.scale.clone(),
      };
      if (part.mode === "funnel-smoke" && part.ventLocal) {
        const g = new THREE.Group();
        g.position.copy(part.ventLocal);
        g.visible = false;
        const puffs: THREE.Mesh[] = [];
        for (let i = 0; i < 6; i++) {
          const p = new THREE.Mesh(
            new THREE.PlaneGeometry(3.2, 3.2),
            new THREE.MeshBasicMaterial({
              map: tex.smoke,
              color: 0x1a1c1e,
              transparent: true,
              opacity: 0.56,
              depthWrite: false,
              side: THREE.DoubleSide,
            }),
          );
          puffs.push(p);
          g.add(p);
        }
        root.add(g);
        state.ventSmokeGroup = g;
        state.ventSmokePuffs = puffs;
      }
      savedParts.push(state);
    }

    for (const win of rig.bridgeWindows ?? []) {
      const baseMat = win.material;
      const damagedMat = new THREE.MeshStandardMaterial({
        color: 0x120d0c,
        emissive: 0xff5a18,
        emissiveIntensity: 0,
        roughness: 0.9,
        metalness: 0.1,
      });
      savedWindows.push({ mesh: win, baseMat, damagedMat });
    }

    for (const lightObj of rig.lights ?? []) {
      savedLights.push({ obj: lightObj, visible: lightObj.visible });
    }

    // Create zonal soot-charring side decals (hidden at 0 heat; tapered at bow so nothing overhangs).
    for (const zone of rig.zones) {
      const len = zone.maxX - zone.minX;
      const cx = (zone.minX + zone.maxX) * 0.5;
      const isBow = zone.id === "bow";
      const isAft = zone.id === "aft";
      const wScale = isBow ? 0.72 : isAft ? 0.88 : 1.02;
      const beamScale = isBow ? 0.68 : 0.98;
      const meshes: THREE.Mesh[] = [];
      for (const side of [-1, 1]) {
        const mat = new THREE.MeshBasicMaterial({
          map: tex.scorch,
          color: 0x141110,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          side: THREE.DoubleSide,
        });
        const plane = new THREE.Mesh(new THREE.PlaneGeometry(len * wScale, zone.height * 0.96), mat);
        plane.position.set(cx + (isBow ? -len * 0.14 : 0), zone.centerY, side * (zone.halfBeam * beamScale + 0.08));
        plane.visible = false;
        root.add(plane);
        meshes.push(plane);
      }
      zoneOverlays.set(zone.id, meshes);
      zoneHeat.set(zone.id, 0);
    }

    // Create CG-57 SPY-1B fractured face overlays.
    if (rig.sensorFaces?.length) {
      rig.sensorFaces.forEach((face, idx) => {
        const ov = new THREE.Mesh(
          new THREE.PlaneGeometry(2.35, 2.35),
          new THREE.MeshBasicMaterial({
            map: tex.fracture,
            transparent: true,
            opacity: 0,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -4,
            side: THREE.DoubleSide,
          }),
        );
        ov.position.set(0.14, 0, 0);
        ov.rotation.y = Math.PI / 2;
        ov.visible = false;
        face.add(ov);
        faceDamageOverlays.set(idx, ov);
      });
    }

    // Create CG-57 Mk 41 VLS blown-open crater overlays.
    if (rig.vlsBanks?.length) {
      for (const bank of rig.vlsBanks) {
        const crater = new THREE.Group();
        crater.position.copy(bank.position);
        crater.visible = false;
        const hole = new THREE.Mesh(
          new THREE.BoxGeometry(bank.width * 0.68, 0.35, bank.depth * 0.68),
          getSharedDamageMaterials().interiorMat,
        );
        crater.add(hole);
        const scorch = new THREE.Mesh(
          new THREE.PlaneGeometry(bank.width * 1.45, bank.depth * 1.45),
          new THREE.MeshBasicMaterial({
            map: tex.scorch,
            transparent: true,
            opacity: 0.9,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -3,
          }),
        );
        scorch.rotation.x = -Math.PI / 2;
        scorch.position.y = 0.08;
        crater.add(scorch);
        // Blown twisted cell lids
        for (let i = 0; i < 6; i++) {
          const lid = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.08, 0.65), charredMat);
          lid.position.set((hash1(i * 4.1) - 0.5) * bank.width * 0.72, 0.25 + hash1(i) * 0.2, (hash1(i * 7.3) - 0.5) * bank.depth * 0.72);
          lid.rotation.set(hash1(i * 2.2) * 1.1, hash1(i * 5.1) * 2.0, hash1(i * 3.8) * 1.1);
          crater.add(lid);
        }
        root.add(crater);
        vlsCraters.set(bank.id, crater);
      }
    }
  }

  // Persistent sinking surface oil slick & floating debris (attached to scene when sinking!).
  let oilSlickGroup: THREE.Group | null = null;
  let lastParticleEmit = -10;
  let detonationFired = false;
  let detonationTime = -1;
  let sinkProgress = 0;
  let currentStage: ShipDamageStage = "intact";
  let lastState: ShipDamageStateInput = { hullIntegrity: 100, fireIntensity: 0, flooding: 0, destroyed: false };

  let listBias = 0; // -1 starboard, +1 port
  let trimBias = 0; // -1 stern down, +1 bow down
  let currentListRad = 0;
  let currentTrimRad = 0;
  let currentSinkDepth = 0;

  const ensureOilSlick = () => {
    if (oilSlickGroup || !options.scene) return;
    const g = new THREE.Group();
    g.name = "shipOilSlick";
    const slick = new THREE.Mesh(
      new THREE.PlaneGeometry((rig?.hullLength ?? 65) * 1.35, (rig?.hullBeam ?? 10) * 3.8),
      new THREE.MeshBasicMaterial({
        map: tex.oil,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      }),
    );
    slick.rotation.x = -Math.PI / 2;
    g.add(slick);
    // Floating wreckage timbers/plates
    for (let i = 0; i < 12; i++) {
      const piece = new THREE.Mesh(
        new THREE.BoxGeometry(1.1 + hash1(i * 3.7) * 2.4, 0.22, 0.45 + hash1(i * 8.1) * 0.9),
        charredMat,
      );
      piece.position.set(
        (hash1(i * 2.9) - 0.5) * (rig?.hullLength ?? 60) * 0.95,
        0.14,
        (hash1(i * 5.7) - 0.5) * (rig?.hullBeam ?? 10) * 2.2,
      );
      piece.rotation.y = hash1(i * 11.3) * Math.PI * 2;
      g.add(piece);
    }
    g.position.set(model.position.x, 0.22, model.position.z);
    g.rotation.y = model.rotation.y;
    options.scene.add(g);
    oilSlickGroup = g;
  };

  const countActiveLights = () => breaches.reduce((sum, b) => sum + (b.light ? 1 : 0), 0);

  const recordImpact: ShipDamageController["recordImpact"] = (point, severity, opts) => {
    const localInput = opts?.isLocal ? point.clone() : model.worldToLocal(point.clone());
    const projected = projectImpactToShipSurface(rig, localInput);
    const seed = opts?.seed ?? (breaches.length * 4.37 + Math.abs(localInput.x) * 0.31 + 0.7);

    // Accumulate realistic list/trim bias from hit side & longitudinal position.
    if (Math.abs(localInput.z) > 0.3) {
      listBias = THREE.MathUtils.clamp(listBias + Math.sign(localInput.z) * THREE.MathUtils.clamp(severity / 90, 0.12, 0.55), -1, 1);
    }
    trimBias = THREE.MathUtils.clamp(trimBias + THREE.MathUtils.clamp(localInput.x / Math.max(10, (rig?.hullLength ?? 60) * 0.5), -1, 1) * 0.35, -1, 1);

    // Update zonal charring heat.
    if (rig) {
      for (const z of rig.zones) {
        if (projected.position.x >= z.minX - 4 && projected.position.x <= z.maxX + 4) {
          const prev = zoneHeat.get(z.id) ?? 0;
          zoneHeat.set(z.id, THREE.MathUtils.clamp(prev + severity / 55, 0, 1));
        }
      }
    }

    // Recycle oldest breach when at cap so draw calls stay bounded.
    if (breaches.length >= maxBreaches) {
      const evicted = breaches.shift()!;
      root.remove(evicted.group);
    }

    const withLight = countActiveLights() < maxFireLights;
    const breach = buildBreachAssembly(severity, seed, projected.onDeck, withLight);
    breach.group.position.copy(projected.position);
    // Build a proper Y-up orthonormal basis so starboard breaches (normal = -Z) NEVER flip upside-down!
    const zAxis = projected.normal.clone().normalize();
    const refUp = Math.abs(zAxis.y) > 0.85 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const xAxis = new THREE.Vector3().crossVectors(refUp, zAxis).normalize();
    const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();
    const basisMat = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
    breach.group.quaternion.setFromRotationMatrix(basisMat);
    breach.worldDir.copy(zAxis);
    root.add(breach.group);
    breaches.push(breach);

    // Optional WebGPU Ultra 131K GPU spark/debris burst!
    if (opts?.spawnParticles !== false && options.onEmitGpuParticles) {
      model.updateMatrixWorld(true);
      const wp = model.localToWorld(projected.position.clone());
      options.onEmitGpuParticles(wp, "debris", Math.round(180 + severity * 5), 3.6 + severity * 0.05);
      options.onEmitGpuParticles(wp, "flare", Math.round(70 + severity * 2), 2.1);
    }
  };

  const syncDamageState: ShipDamageController["syncDamageState"] = (state) => {
    lastState = state;
    const hullLost = THREE.MathUtils.clamp(1 - state.hullIntegrity / 100, 0, 1);
    const fireNorm = THREE.MathUtils.clamp(state.fireIntensity / 100, 0, 1);

    if (state.destroyed) {
      currentStage = "sinking";
    } else if (state.hullIntegrity <= 25 || state.flooding >= 70) {
      currentStage = "critical";
    } else if (state.hullIntegrity <= 60 || state.fireIntensity >= 40) {
      currentStage = "heavy";
    } else if (hullLost > 0.02 || breaches.length > 0 || state.fireIntensity > 5) {
      currentStage = "light";
    } else {
      currentStage = "intact";
    }

    // Subtle overall hull darkening (zonal decals handle heavy localized charring!).
    if (baseHullMat && baseHullColor) {
      baseHullMat.color.copy(baseHullColor).lerp(new THREE.Color(0x3a322e), Math.min(0.36, hullLost * 0.34 + fireNorm * 0.14));
    }

    // Update zonal soot overlays.
    for (const [zoneId, overlays] of zoneOverlays) {
      const heat = Math.max(zoneHeat.get(zoneId) ?? 0, hullLost * 0.55);
      const visible = heat > 0.04;
      for (const m of overlays) {
        m.visible = visible;
        (m.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.clamp(heat * 0.56, 0, 0.58);
      }
    }

    // Drive structural deformation from subsystem health + overall hull integrity.
    for (const s of savedParts) {
      const subHealth = s.part.subsystem && state.subsystemHealth
        ? (state.subsystemHealth.get(s.part.subsystem) ?? 100)
        : state.hullIntegrity;
      const dmg = state.destroyed ? 1 : THREE.MathUtils.clamp(1 - subHealth / 100, 0, 1);
      const obj = s.part.object;
      const axis = s.part.foldAxis ?? "z";
      const sign = s.part.foldSign ?? 1;
      const maxAng = s.part.foldMaxAngle ?? 0.65;

      if (s.part.mode === "mast-fold") {
        // Lean gradually below 60% health, snap/fold sharply once destroyed (<=5% health).
        const foldFactor = dmg > 0.9 ? 1.0 : dmg > 0.35 ? (dmg - 0.35) * 0.55 : 0;
        const angle = sign * maxAng * foldFactor;
        if (s.part.foldPivot && foldFactor > 0.001) {
          // Rotate cleanly around the shared mast-base pivot so sibling radars/flags stay physically attached!
          const rotAxis = axis === "x" ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
          const dq = new THREE.Quaternion().setFromAxisAngle(rotAxis, angle);
          const relPos = s.position.clone().sub(s.part.foldPivot).applyQuaternion(dq);
          obj.position.copy(s.part.foldPivot).add(relPos);
          obj.position.y -= foldFactor * 0.45;
          const baseQ = new THREE.Quaternion().setFromEuler(s.rotation);
          obj.quaternion.copy(dq).multiply(baseQ);
        } else {
          obj.rotation.copy(s.rotation);
          obj.rotation[axis] += angle;
          obj.position.copy(s.position);
          obj.position.y -= foldFactor * 0.55;
        }
        if (s.part.subsystem === "primaryRadar" || s.part.subsystem === "secondaryRadar") {
          model.userData.radarDestroyed = subHealth <= 10 || state.destroyed;
        }
      } else if (s.part.mode === "radar-tilt") {
        const tilt = dmg > 0.4 ? (dmg - 0.4) / 0.6 : 0;
        obj.rotation.copy(s.rotation);
        obj.rotation[axis] += sign * maxAng * tilt;
        if (subHealth <= 10 || state.destroyed) {
          model.userData.radarDestroyed = true;
        }
      } else if (s.part.mode === "launcher-twist" || s.part.mode === "turret-slump" || s.part.mode === "canister-bank") {
        const slump = dmg > 0.3 ? (dmg - 0.3) / 0.7 : 0;
        obj.rotation.copy(s.rotation);
        obj.rotation[axis] += sign * maxAng * slump;
        obj.position.copy(s.position);
        obj.position.y -= slump * (s.part.mode === "canister-bank" ? 0.32 : 0.16);
      } else if (s.part.mode === "funnel-smoke" && s.ventSmokeGroup) {
        s.ventSmokeGroup.visible = dmg > 0.25 || state.fireIntensity > 20 || state.destroyed;
      }
    }

    // Bridge windows shatter/blacken + glow orange with internal fire when heavily damaged.
    const fwdHeat = Math.max(zoneHeat.get("fwd") ?? 0, hullLost * 0.8);
    for (const w of savedWindows) {
      if (fwdHeat > 0.28 || state.destroyed) {
        w.mesh.material = w.damagedMat;
        w.damagedMat.emissiveIntensity = state.destroyed ? 1.8 : THREE.MathUtils.clamp((fwdHeat - 0.28) * 1.9, 0.2, 1.6);
      } else {
        w.mesh.material = w.baseMat;
      }
    }

    // CG-57 SPY-1B face fracture overlays.
    if (state.sensorFaceHealth && faceDamageOverlays.size > 0) {
      state.sensorFaceHealth.forEach((hp, idx) => {
        const ov = faceDamageOverlays.get(idx);
        if (!ov) return;
        const dmg = THREE.MathUtils.clamp(1 - hp, 0, 1);
        ov.visible = dmg > 0.15;
        (ov.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.clamp(dmg * 1.05, 0, 0.96);
      });
    }

    // CG-57 Mk 41 VLS craters.
    for (const [bankId, crater] of vlsCraters) {
      const subId = bankId === "FWD" ? "forwardLauncher" : "aftLauncher";
      const hp = state.subsystemHealth?.get(subId) ?? state.hullIntegrity;
      crater.visible = hp < 65 || state.destroyed;
    }

    // Extinguish navigation/deck lights when heavily crippled or destroyed.
    const lightsOut = state.hullIntegrity <= 12 || state.destroyed;
    for (const l of savedLights) {
      l.obj.visible = lightsOut ? false : l.visible;
    }
  };

  const update: ShipDamageController["update"] = (time, dt, motion) => {
    const safeDt = Math.max(0, Math.min(0.1, dt));
    const speedKnots = motion?.speedKnots ?? 0;
    const windShear = 0.8 + speedKnots * 0.12;
    const fireLevel = lastState.destroyed
      ? 1.0
      : THREE.MathUtils.clamp(Math.max(lastState.fireIntensity / 70, (100 - lastState.hullIntegrity) / 95), 0.18, 1);

    // Animate breaches (flickering flame cards, billowing wind-sheared smoke, ember pulse, spark flashes, fire light flicker).
    for (const b of breaches) {
      const flicker = 0.82 + Math.sin(time * 13.7 + b.seed * 3) * 0.14 + Math.cos(time * 23.1 + b.seed) * 0.08;
      b.flames.forEach((f, idx) => {
        const active = lastState.fireIntensity > 2 || lastState.hullIntegrity < 95 || lastState.destroyed;
        f.visible = active;
        const fs = (0.72 + fireLevel * 0.65) * (0.85 + Math.sin(time * 11.4 + b.seed + idx * 1.9) * 0.2);
        f.scale.set(fs * 0.9, fs * (0.95 + Math.cos(time * 15.2 + idx) * 0.18), 1);
        (f.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.clamp(0.75 * fireLevel * flicker, 0.25, 0.96);
      });

      b.smoke.forEach((p, idx) => {
        const rate = 0.22 + fireLevel * 0.18;
        const phase = (time * rate + idx / b.smoke.length + b.seed * 0.13) % 1;
        const rise = phase * (9.5 + fireLevel * 6.5);
        const drift = phase * (2.6 * windShear);
        if (b.worldDir.y > 0.7) {
          // On deck: local +Z = UP, local +X = starboard, local +Y = bow (so -Y shears aft!).
          p.position.set(
            Math.sin(time * 1.1 + idx * 1.7 + b.seed) * (0.5 + phase * 1.6),
            -drift * 0.55,
            rise,
          );
        } else {
          // Hull/superstructure side: local +Y = UP, local +Z = outward, aft X flips with side.
          const aftSign = b.worldDir.z < 0 ? 1 : -1;
          p.position.set(
            Math.sin(time * 1.1 + idx * 1.7 + b.seed) * (0.5 + phase * 1.6) + aftSign * drift * 0.55,
            rise,
            rise * 0.28 + Math.cos(b.seed + idx) * phase * 0.9,
          );
        }
        const sc = 0.55 + phase * (2.6 + fireLevel * 1.4);
        p.scale.setScalar(sc);
        p.rotation.z = b.seed + idx + time * 0.35;
        (p.material as THREE.MeshBasicMaterial).opacity = 0.5 * (1 - phase) * (0.5 + fireLevel * 0.5);
      });

      const emberMat = b.emberCore.material as THREE.MeshStandardMaterial;
      emberMat.emissiveIntensity = 1.2 + Math.sin(time * 6.5 + b.seed) * 0.65 * fireLevel;

      const sparkBurst = Math.sin(time * 17.3 + b.seed * 5.7) > 0.94;
      (b.spark.material as THREE.MeshBasicMaterial).opacity = sparkBurst ? 0.92 : 0;
      b.spark.scale.setScalar(sparkBurst ? 0.8 + hash1(time * 10 + b.seed) * 0.9 : 0.01);

      if (b.light) {
        b.light.intensity = b.baseLightIntensity * (0.5 + fireLevel * 0.75) * flicker;
      }
    }

    // Animate damaged funnel heavy oil smoke plumes.
    for (const s of savedParts) {
      if (!s.ventSmokeGroup?.visible || !s.ventSmokePuffs) continue;
      s.ventSmokePuffs.forEach((p, idx) => {
        const phase = (time * 0.28 + idx / s.ventSmokePuffs!.length) % 1;
        p.position.set(-phase * (4.5 + speedKnots * 0.22), phase * 11.5, Math.sin(time * 0.8 + idx * 1.6) * phase * 2.1);
        p.scale.setScalar(0.8 + phase * 3.4);
        p.rotation.z = idx + time * 0.3;
        (p.material as THREE.MeshBasicMaterial).opacity = 0.58 * (1 - phase);
      });
    }

    // Periodic WebGPU Ultra ember/debris bursts from active breaches.
    if (options.onEmitGpuParticles && breaches.length > 0 && time - lastParticleEmit > 0.85 && lastState.fireIntensity > 10) {
      lastParticleEmit = time;
      const b = breaches[Math.floor(Math.abs(Math.sin(time * 3.1)) * breaches.length) % breaches.length];
      model.updateMatrixWorld(true);
      const wp = b.group.getWorldPosition(new THREE.Vector3());
      options.onEmitGpuParticles(wp, "flare", lastState.destroyed ? 60 : 24, 1.45);
    }

    // Trigger secondary magazine detonation & oil slick once on destroyed transition.
    if (lastState.destroyed && !detonationFired) {
      detonationFired = true;
      detonationTime = time;
      ensureOilSlick();
      if (options.onSecondaryDetonation) {
        const center = model.position.clone().add(new THREE.Vector3(0, 7.5, 0));
        options.onSecondaryDetonation(center, 0);
      }
      if (options.onEmitGpuParticles) {
        options.onEmitGpuParticles(model.position.clone().add(new THREE.Vector3(0, 7, 0)), "debris", 680, 5.2);
      }
    }
    if (lastState.destroyed && detonationTime >= 0 && options.onSecondaryDetonation) {
      const since = time - detonationTime;
      if (since > 0.9 && since < 1.02) {
        options.onSecondaryDetonation(model.position.clone().add(new THREE.Vector3(8, 6.5, 0)), 1);
      }
    }

    // Smooth flooding list (roll), trim (pitch) & sinkage.
    const floodingNorm = THREE.MathUtils.clamp(lastState.flooding / 100, 0, 1);
    const listSign = Math.abs(listBias) > 0.05 ? Math.sign(listBias) : 1;
    let targetList = 0;
    let targetTrim = 0;
    let targetSink = 0;

    if (lastState.destroyed) {
      sinkProgress = Math.min(1, sinkProgress + safeDt / 18.0);
      targetList = listSign * THREE.MathUtils.lerp(THREE.MathUtils.degToRad(14), THREE.MathUtils.degToRad(34), sinkProgress);
      targetTrim = (trimBias || -0.6) * THREE.MathUtils.degToRad(10 * sinkProgress);
      targetSink = THREE.MathUtils.lerp(1.4, 9.8, sinkProgress * sinkProgress);
    } else {
      targetList = listBias * THREE.MathUtils.degToRad(13.5) * Math.max(0.25, floodingNorm);
      targetTrim = trimBias * THREE.MathUtils.degToRad(4.8) * Math.max(0.2, floodingNorm);
      targetSink = floodingNorm * 1.65;
    }

    const alpha = safeDt > 0 ? Math.min(1, safeDt * 1.8) : 1;
    currentListRad = THREE.MathUtils.lerp(currentListRad, targetList, alpha);
    currentTrimRad = THREE.MathUtils.lerp(currentTrimRad, targetTrim, alpha);
    currentSinkDepth = THREE.MathUtils.lerp(currentSinkDepth, targetSink, alpha);

    model.rotation.x = currentListRad + (motion?.waveRoll ?? 0);
    model.rotation.z = currentTrimRad + (motion?.wavePitch ?? 0);
    if (motion?.baseY !== undefined) {
      model.position.y = motion.baseY - currentSinkDepth;
    }
    if (oilSlickGroup) {
      oilSlickGroup.position.x = model.position.x;
      oilSlickGroup.position.z = model.position.z;
    }
  };

  const reset = () => {
    while (breaches.length > 0) {
      const b = breaches.pop()!;
      root.remove(b.group);
    }
    if (oilSlickGroup && options.scene) {
      options.scene.remove(oilSlickGroup);
    }
    oilSlickGroup = null;
    for (const [k] of zoneHeat) zoneHeat.set(k, 0);
    for (const overlays of zoneOverlays.values()) {
      for (const m of overlays) {
        m.visible = false;
        (m.material as THREE.MeshBasicMaterial).opacity = 0;
      }
    }
    for (const ov of faceDamageOverlays.values()) {
      ov.visible = false;
      (ov.material as THREE.MeshBasicMaterial).opacity = 0;
    }
    for (const c of vlsCraters.values()) c.visible = false;
    for (const s of savedParts) {
      s.part.object.position.copy(s.position);
      s.part.object.rotation.copy(s.rotation);
      s.part.object.scale.copy(s.scale);
      if (s.ventSmokeGroup) s.ventSmokeGroup.visible = false;
    }
    for (const w of savedWindows) w.mesh.material = w.baseMat;
    for (const l of savedLights) l.obj.visible = l.visible;
    if (baseHullMat && baseHullColor) baseHullMat.color.copy(baseHullColor);
    model.userData.radarDestroyed = false;
    listBias = 0;
    trimBias = 0;
    currentListRad = 0;
    currentTrimRad = 0;
    currentSinkDepth = 0;
    sinkProgress = 0;
    detonationFired = false;
    detonationTime = -1;
    currentStage = "intact";
    lastState = { hullIntegrity: 100, fireIntensity: 0, flooding: 0, destroyed: false };
    model.rotation.x = 0;
    model.rotation.z = 0;
  };

  const applyPreset: ShipDamageController["applyPreset"] = (preset, showcaseTime = 4.2) => {
    reset();
    if (preset === "intact") {
      syncDamageState({ hullIntegrity: 100, fireIntensity: 0, flooding: 0, destroyed: false });
      update(showcaseTime, 0);
      return;
    }
    const len = rig?.hullLength ?? 60;
    const midY = rig?.midDeckY ?? 6.0;
    const subs = new Map<string, number>();

    if (preset === "light") {
      recordImpact(new THREE.Vector3(len * 0.12, midY - 1.5, -3.5), 34, { isLocal: true, spawnParticles: false, seed: 1.3 });
      subs.set("ecm", 68);
      subs.set("ciws", 72);
      syncDamageState({
        hullIntegrity: 76,
        fireIntensity: 26,
        flooding: 12,
        destroyed: false,
        subsystemHealth: subs,
        sensorFaceHealth: [0.85, 0.55, 1.0, 1.0],
      });
      currentListRad = THREE.MathUtils.degToRad(-2.5);
      model.rotation.x = currentListRad;
      update(showcaseTime, 0);
      return;
    }

    if (preset === "heavy") {
      recordImpact(new THREE.Vector3(len * 0.18, midY + 1.2, -3.2), 58, { isLocal: true, spawnParticles: false, seed: 2.1 });
      recordImpact(new THREE.Vector3(-len * 0.04, midY - 1.2, -3.8), 64, { isLocal: true, spawnParticles: false, seed: 5.4 });
      recordImpact(new THREE.Vector3(-len * 0.22, midY + 0.4, 2.2), 48, { isLocal: true, spawnParticles: false, seed: 8.7 });
      subs.set("primaryRadar", 34);
      subs.set("secondaryRadar", 42);
      subs.set("forwardLauncher", 45);
      subs.set("fireControl", 38);
      subs.set("propulsion", 48);
      subs.set("bazalt-canisters", 38);
      syncDamageState({
        hullIntegrity: 38,
        fireIntensity: 68,
        flooding: 46,
        destroyed: false,
        subsystemHealth: subs,
        sensorFaceHealth: [0.35, 0.18, 0.85, 0.72],
      });
      listBias = -0.68;
      trimBias = 0.35;
      currentListRad = THREE.MathUtils.degToRad(-7.8);
      currentTrimRad = THREE.MathUtils.degToRad(2.2);
      update(showcaseTime, 0);
      return;
    }

    // "destroyed" / critical showcase (capsized & heavily burning without vanishing below gallery floor!)
    recordImpact(new THREE.Vector3(len * 0.2, midY + 1.5, -3.2), 78, { isLocal: true, spawnParticles: false, seed: 1.7 });
    recordImpact(new THREE.Vector3(len * 0.03, midY - 1.0, -3.8), 86, { isLocal: true, spawnParticles: false, seed: 4.3 });
    recordImpact(new THREE.Vector3(-len * 0.14, midY + 1.0, -3.6), 74, { isLocal: true, spawnParticles: false, seed: 7.9 });
    recordImpact(new THREE.Vector3(-len * 0.28, midY + 0.2, -2.5), 68, { isLocal: true, spawnParticles: false, seed: 10.5 });
    subs.set("primaryRadar", 0);
    subs.set("secondaryRadar", 0);
    subs.set("fireControl", 0);
    subs.set("forwardLauncher", 0);
    subs.set("aftLauncher", 0);
    subs.set("propulsion", 0);
    subs.set("bazalt-canisters", 0);
    subs.set("strike-control", 0);
    subs.set("air-search", 0);
    subs.set("surface-search", 0);
    syncDamageState({
      hullIntegrity: 0,
      fireIntensity: 96,
      flooding: 95,
      destroyed: true,
      subsystemHealth: subs,
      sensorFaceHealth: [0.05, 0.0, 0.45, 0.25],
    });
    detonationFired = true; // avoid triggering live explosion callbacks in static gallery preview
    listBias = -1;
    trimBias = -0.5;
    sinkProgress = 0.28;
    currentListRad = THREE.MathUtils.degToRad(-20);
    currentTrimRad = THREE.MathUtils.degToRad(-3.5);
    currentSinkDepth = 0.9;
    update(showcaseTime, 0);
  };

  return {
    get stage() {
      return currentStage;
    },
    get breachCount() {
      return breaches.length;
    },
    get listDeg() {
      return THREE.MathUtils.radToDeg(currentListRad);
    },
    get trimDeg() {
      return THREE.MathUtils.radToDeg(currentTrimRad);
    },
    get sinkDepth() {
      return currentSinkDepth;
    },
    recordImpact,
    syncDamageState,
    update,
    applyPreset,
    reset,
    dispose() {
      reset();
      model.remove(root);
    },
  };
}
