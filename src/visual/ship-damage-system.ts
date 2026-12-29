import * as THREE from "three";
import { applySurfaceDetail } from "./material-textures.js";
import {
  sampleHullStation,
  type SensorFaceOverlaySpec,
  type ShipDamagePart,
  type ShipDamageRig,
} from "../models/naval-detail-kit.js";
import { getShipDetailProfile, type ShipDetailProfile, type ShipModelQuality } from "../models/ship-detail-config.js";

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
  quality?: ShipModelQuality;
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
    opts?: { isLocal?: boolean; spawnParticles?: boolean; seed?: number; isMicro?: boolean },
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

const cachedTexturesByTier = new Map<ShipModelQuality, TexturePack>();
let cachedCharredMat: THREE.MeshStandardMaterial | null = null;
let cachedBurntInteriorMat: THREE.MeshStandardMaterial | null = null;
let cachedEmberMat: THREE.MeshStandardMaterial | null = null;
let cachedWireMat: THREE.MeshStandardMaterial | null = null;

function hash1(n: number) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function getTextures(quality: ShipModelQuality): TexturePack {
  const cached = cachedTexturesByTier.get(quality);
  if (cached) return cached;

  const scorchSize = quality === "epic" ? 1024 : quality === "standard" ? 256 : 512;
  const fxSize = quality === "epic" ? 256 : 128;

  // 1. Jagged radial blast scorch + upward soot streak
  const scorchCanvas = document.createElement("canvas");
  scorchCanvas.width = scorchSize;
  scorchCanvas.height = scorchSize;
  const sctx = scorchCanvas.getContext("2d")!;
  const half = scorchSize * 0.5;
  sctx.clearRect(0, 0, scorchSize, scorchSize);

  const plumeGrad = sctx.createRadialGradient(half, half * 1.02, scorchSize * 0.05, half, scorchSize * 0.34, scorchSize * 0.48);
  plumeGrad.addColorStop(0, "rgba(10,8,7,0.94)");
  plumeGrad.addColorStop(0.45, "rgba(22,18,16,0.72)");
  plumeGrad.addColorStop(0.78, "rgba(28,22,18,0.28)");
  plumeGrad.addColorStop(1, "rgba(20,18,16,0)");
  sctx.fillStyle = plumeGrad;
  sctx.fillRect(0, 0, scorchSize, scorchSize);

  // Radial jagged carbonized blast rays (finer ray count at higher quality tiers!)
  const rayCount = quality === "epic" ? 56 : quality === "ultra" ? 40 : quality === "high" ? 28 : 18;
  sctx.save();
  sctx.translate(half, scorchSize * 0.54);
  for (let i = 0; i < rayCount; i++) {
    const a = (i / rayCount) * Math.PI * 2 + (hash1(i * 1.7) - 0.5) * 0.08;
    const len = scorchSize * (0.2 + hash1(i * 3.1) * 0.24);
    const rw = scorchSize * (0.014 + hash1(i + 7) * 0.028);
    sctx.rotate(a);
    const rg = sctx.createLinearGradient(0, 0, len, 0);
    rg.addColorStop(0, "rgba(8,6,5,0.9)");
    rg.addColorStop(0.55, "rgba(30,22,16,0.46)");
    rg.addColorStop(1, "rgba(20,16,12,0)");
    sctx.fillStyle = rg;
    sctx.fillRect(0, -rw * 0.5, len, rw);
    if (quality === "epic" || quality === "ultra") {
      // Subtle micro carbon flakes along ray
      sctx.fillStyle = "rgba(8,6,5,0.35)";
      for (let d = 0; d < 4; d++) {
        const px = len * (0.25 + hash1(i * 9 + d) * 0.65);
        const py = (hash1(i * 5 + d * 2) - 0.5) * rw * 1.8;
        sctx.fillRect(px, py, Math.max(1.5, scorchSize * 0.004), Math.max(1.5, scorchSize * 0.004));
      }
    }
    sctx.rotate(-a);
  }
  sctx.restore();
  const scorch = new THREE.CanvasTexture(scorchCanvas);
  scorch.colorSpace = THREE.SRGBColorSpace;

  // 2. Turbulent multi-tongue flame card
  const flameCanvas = document.createElement("canvas");
  flameCanvas.width = fxSize;
  flameCanvas.height = Math.round(fxSize * 1.5);
  const fctx = flameCanvas.getContext("2d")!;
  const fw = flameCanvas.width;
  const fh = flameCanvas.height;
  fctx.clearRect(0, 0, fw, fh);
  const tongues = quality === "epic" ? 13 : 9;
  for (let i = 0; i < tongues; i++) {
    const cx = fw * 0.5 + (hash1(i * 5.7) - 0.5) * fw * 0.34;
    const cy = fh * 0.77 - hash1(i * 2.3) * fh * 0.36;
    const rx = fw * (0.14 + hash1(i * 9.1) * 0.14);
    const ry = fh * (0.18 + hash1(i * 4.2) * 0.24);
    fctx.save();
    fctx.translate(cx, cy);
    fctx.scale(1, ry / rx);
    const g = fctx.createRadialGradient(0, 0, 1, 0, 0, rx);
    if (i < 4) {
      g.addColorStop(0, "rgba(255,250,210,0.96)");
      g.addColorStop(0.32, "rgba(255,195,70,0.85)");
      g.addColorStop(0.74, "rgba(255,88,20,0.4)");
      g.addColorStop(1, "rgba(180,28,0,0)");
    } else {
      g.addColorStop(0, "rgba(255,165,45,0.8)");
      g.addColorStop(0.5, "rgba(235,68,14,0.46)");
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
  smokeCanvas.width = fxSize;
  smokeCanvas.height = fxSize;
  const kctx = smokeCanvas.getContext("2d")!;
  kctx.clearRect(0, 0, fxSize, fxSize);
  const puffs = quality === "epic" ? 12 : 8;
  for (let i = 0; i < puffs; i++) {
    const cx = fxSize * 0.5 + (hash1(i * 6.3 + 2) - 0.5) * fxSize * 0.32;
    const cy = fxSize * 0.5 + (hash1(i * 3.7 + 9) - 0.5) * fxSize * 0.32;
    const r = fxSize * (0.2 + hash1(i * 8.1) * 0.18);
    const sg = kctx.createRadialGradient(cx, cy, r * 0.12, cx, cy, r);
    const shade = Math.round(24 + hash1(i * 1.9) * 32);
    sg.addColorStop(0, `rgba(${shade},${shade},${shade + 2},0.74)`);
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

  // 5. High-resolution shattered phased-array / SCANFAR / Top Dome fracture overlay
  const frCanvas = document.createElement("canvas");
  frCanvas.width = scorchSize;
  frCanvas.height = scorchSize;
  const xctx = frCanvas.getContext("2d")!;
  xctx.clearRect(0, 0, scorchSize, scorchSize);
  // Central charred blast hole + soot halo
  const bg = xctx.createRadialGradient(half, half, scorchSize * 0.03, half, half, scorchSize * 0.48);
  bg.addColorStop(0, "rgba(10,7,6,0.96)");
  bg.addColorStop(0.35, "rgba(22,16,14,0.82)");
  bg.addColorStop(0.7, "rgba(24,18,16,0.35)");
  bg.addColorStop(1, "rgba(16,14,12,0)");
  xctx.fillStyle = bg;
  xctx.fillRect(0, 0, scorchSize, scorchSize);

  const crackCount = quality === "epic" ? 18 : quality === "ultra" ? 14 : 10;
  for (let i = 0; i < crackCount; i++) {
    const a = (i / crackCount) * Math.PI * 2 + (hash1(i) - 0.5) * 0.25;
    xctx.beginPath();
    xctx.moveTo(half, half);
    let r = 0;
    const maxR = scorchSize * (0.34 + hash1(i * 4.3) * 0.14);
    while (r < maxR) {
      r += scorchSize * (0.045 + hash1(i * 11 + r) * 0.055);
      const jitter = (hash1(r * 3 + i) - 0.5) * 0.28;
      xctx.lineTo(half + Math.cos(a + jitter) * r, half + Math.sin(a + jitter) * r);
    }
    xctx.strokeStyle = "rgba(8,6,6,0.88)";
    xctx.lineWidth = Math.max(2, scorchSize * 0.011);
    xctx.stroke();
    xctx.strokeStyle = i % 2 === 0 ? "rgba(255,128,48,0.72)" : "rgba(255,186,92,0.48)";
    xctx.lineWidth = Math.max(1, scorchSize * 0.004);
    xctx.stroke();
  }
  // Exposed damaged grid traces inside the central aperture for high/epic clarity
  if (quality === "ultra" || quality === "epic") {
    xctx.strokeStyle = "rgba(195,92,34,0.42)";
    xctx.lineWidth = Math.max(1, scorchSize * 0.003);
    const step = scorchSize * 0.04;
    for (let gx = -2; gx <= 2; gx++) {
      xctx.beginPath();
      xctx.moveTo(half + gx * step, half - step * 2.1);
      xctx.lineTo(half + gx * step, half + step * 2.1);
      xctx.stroke();
    }
  }
  const fracture = new THREE.CanvasTexture(frCanvas);
  fracture.colorSpace = THREE.SRGBColorSpace;

  const pack: TexturePack = { scorch, flame, smoke, oil, fracture };
  cachedTexturesByTier.set(quality, pack);
  return pack;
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
      new THREE.MeshStandardMaterial({ color: 0x1c1411, metalness: 0.25, roughness: 0.94 }),
      "burnt-interior",
      0.62,
    );
  }
  if (!cachedEmberMat) {
    cachedEmberMat = new THREE.MeshStandardMaterial({
      color: 0x30140a,
      emissive: 0xff4a14,
      emissiveIntensity: 1.9,
      roughness: 0.72,
      metalness: 0.15,
    });
  }
  if (!cachedWireMat) {
    cachedWireMat = new THREE.MeshStandardMaterial({
      color: 0x262220,
      metalness: 0.72,
      roughness: 0.48,
    });
  }
  return {
    charredMat: cachedCharredMat,
    interiorMat: cachedBurntInteriorMat,
    emberMat: cachedEmberMat,
    wireMat: cachedWireMat,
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
  scale: number;
  worldDir: THREE.Vector3;
}

interface SavedBlowOffState {
  obj: THREE.Object3D;
  position: THREE.Vector3;
  rotation: THREE.Euler;
  visible: boolean;
}

interface SavedPartState {
  part: ShipDamagePart;
  position: THREE.Vector3;
  rotation: THREE.Euler;
  quaternion: THREE.Quaternion;
  scale: THREE.Vector3;
  blowOffStates: SavedBlowOffState[];
  ventSmokeGroup?: THREE.Group;
  ventSmokePuffs?: THREE.Mesh[];
  sparkNode?: THREE.Mesh;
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

interface SensorOverlayEntry {
  mesh: THREE.Mesh;
  spec: SensorFaceOverlaySpec;
}

interface FittedOverlayEntry {
  zoneId: string;
  mesh: THREE.Mesh;
  isSuper: boolean;
}

function projectImpactToShipSurface(
  rig: ShipDamageRig | undefined,
  localInput: THREE.Vector3,
): { position: THREE.Vector3; normal: THREE.Vector3; onDeck: boolean; maxSpanY: number } {
  const halfLen = (rig?.hullLength ?? 60) * 0.45;
  const x = THREE.MathUtils.clamp(localInput.x, -halfLen, halfLen);
  const s = sampleHullStation(rig?.hullStations ?? [], x);

  // Check superstructure boxes first if hit is elevated.
  if (rig && localInput.y >= s.deckY - 0.1) {
    for (const box of rig.superBoxes) {
      if (x >= box.minX && x <= box.maxX && localInput.y <= box.maxY + 0.8) {
        const boxH = Math.max(1.4, box.maxY - box.minY);
        const pad = Math.min(0.45, boxH * 0.22);
        const y = THREE.MathUtils.clamp(localInput.y, box.minY + pad, box.maxY - pad);
        const side = localInput.z >= 0 ? 1 : -1;
        return {
          position: new THREE.Vector3(x, y, side * (box.halfWidth + 0.04)),
          normal: new THREE.Vector3(0, 0, side),
          onDeck: false,
          maxSpanY: boxH,
        };
      }
    }
    // Otherwise land cleanly on the main weather deck.
    const zDeck = THREE.MathUtils.clamp(localInput.z, -s.deckHalf * 0.72, s.deckHalf * 0.72);
    return {
      position: new THREE.Vector3(x, s.deckY + 0.05, zDeck),
      normal: new THREE.Vector3(0, 1, 0),
      onDeck: true,
      maxSpanY: Math.max(1.6, s.deckHalf * 1.15),
    };
  }

  // Side freeboard breach strictly clamped between waterline and weather deck sheer!
  const freeboard = Math.max(1.1, s.deckY - s.waterlineY);
  const padY = Math.min(0.44, freeboard * 0.24);
  const y = THREE.MathUtils.clamp(localInput.y, s.waterlineY + padY, s.deckY - padY);
  const t = THREE.MathUtils.clamp((y - s.waterlineY) / freeboard, 0, 1);
  const halfBeamAtY = THREE.MathUtils.lerp(s.waterlineHalf, s.deckHalf, t);
  const side = localInput.z >= 0 ? 1 : -1;
  return {
    position: new THREE.Vector3(x, y, side * (halfBeamAtY + 0.03)),
    normal: new THREE.Vector3(0, 0.08, side).normalize(),
    onDeck: false,
    maxSpanY: freeboard,
  };
}

function buildBreachAssembly(
  severity: number,
  seed: number,
  onDeck: boolean,
  withLight: boolean,
  maxSpanY: number,
  profile: ShipDetailProfile,
  tex: TexturePack,
  isMicro = false,
): ActiveBreach {
  const { charredMat, interiorMat, emberMat, wireMat } = getSharedDamageMaterials();
  const group = new THREE.Group();
  const dl = profile.latticeDetailLevel;

  // Adaptive low-freeboard scale clamping: side breaches never clip above deck or deep underwater!
  const rawScale = isMicro
    ? THREE.MathUtils.clamp(0.36 + severity * 0.005, 0.34, 0.54)
    : THREE.MathUtils.clamp(0.58 + severity * 0.009, 0.58, 1.18);
  const heightCapScale = onDeck
    ? Math.min(1.08, maxSpanY / 1.9)
    : Math.max(0.38, (maxSpanY * 0.62) / 1.38);
  const scale = Math.min(rawScale, heightCapScale);

  // Local convention: breach faces +Z (normal = (0, 0, 1)).
  // 1. Blast scorch & upward soot-streak decal clamped cleanly to local freeboard / wall height
  const scorchW = (isMicro ? 2.5 : 3.6) * scale;
  const scorchH = Math.min(maxSpanY * 1.04, (isMicro ? 2.6 : 3.35) * scale);
  const scorchMat = new THREE.MeshBasicMaterial({
    map: tex.scorch,
    transparent: true,
    opacity: isMicro ? 0.85 : 0.92,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  });
  const scorch = new THREE.Mesh(new THREE.PlaneGeometry(scorchW, scorchH), scorchMat);
  scorch.position.z = 0.035;
  group.add(scorch);

  // 2. Recessed burnt compartment box (3D hole depth!)
  const holeW = 1.9 * scale;
  const holeH = (onDeck ? 1.75 : 1.36) * scale;
  const holeDepth = 0.62 * scale;
  const cavity = new THREE.Mesh(new THREE.BoxGeometry(holeW, holeH, holeDepth), interiorMat);
  cavity.position.z = -holeDepth * 0.44;
  group.add(cavity);

  // 3. Exposed twisted interior steel ribs (scaled by LOD tier)
  const ribCount: number = dl >= 3 ? 6 : dl >= 2 ? 5 : dl >= 1 ? 4 : 2;
  for (let i = 0; i < ribCount; i++) {
    const frac = (i / (ribCount - 1) - 0.5) * 0.82;
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.085 * scale, holeH * 0.94, 0.11 * scale), charredMat);
    rib.position.set(frac * holeW, 0, -0.04);
    rib.rotation.z = (hash1(seed + i * 3.1) - 0.5) * 0.52;
    rib.rotation.x = (hash1(seed + i * 7.2) - 0.5) * 0.34;
    group.add(rib);
  }

  // 4. Jagged outward-peeled armor petals (LOD 0: 6 → LOD 1: 8 → LOD 2: 10 → LOD 3 EPIC: 14 multi-layer!)
  const petalCount = dl >= 3 ? 14 : dl >= 2 ? 10 : dl >= 1 ? 8 : 6;
  for (let i = 0; i < petalCount; i++) {
    const a = (i / petalCount) * Math.PI * 2 + (hash1(seed + i * 2.7) - 0.5) * 0.22;
    const pLen = (0.42 + hash1(seed + i * 5.3) * 0.36) * scale;
    const pWid = (0.38 + hash1(seed + i * 8.1) * 0.26) * scale;
    const petalGeo = new THREE.ConeGeometry(pWid * 0.58, pLen, 3);
    petalGeo.scale(1.0, 1.0, 0.16);
    petalGeo.translate(0, pLen * 0.5, 0);
    const petal = new THREE.Mesh(petalGeo, charredMat);
    const rx = Math.cos(a) * holeW * 0.45;
    const ry = Math.sin(a) * holeH * 0.45;
    petal.position.set(rx, ry, 0.018);
    petal.rotation.z = a - Math.PI * 0.5;
    petal.rotateX(0.6 + hash1(seed + i * 4.4) * 0.58);
    group.add(petal);
  }

  // EPIC & Ultra exclusive micro-structural destruction: bent girders & hanging snapped cables
  if (dl >= 2) {
    const wireCount = dl >= 3 ? 5 : 2;
    for (let w = 0; w < wireCount; w++) {
      const wx = ((w / Math.max(1, wireCount - 1)) - 0.5) * holeW * 0.72;
      const wLen = (0.65 + hash1(seed + w * 6.3) * 0.6) * scale;
      const strand = new THREE.Mesh(new THREE.CylinderGeometry(0.016 * scale, 0.024 * scale, wLen, 6), wireMat);
      strand.position.set(wx, holeH * 0.18 - wLen * 0.32, 0.08 * scale);
      strand.rotation.set(0.32 + hash1(w + seed) * 0.35, 0, (hash1(w * 2.1 + seed) - 0.5) * 0.65);
      group.add(strand);
    }
  }

  // 5. Glowing coal/ember interior core & rim
  const emberCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.48 * scale, dl >= 2 ? 10 : 7, dl >= 2 ? 8 : 5),
    emberMat.clone(),
  );
  emberCore.scale.set(1.22, 0.86, 0.38);
  emberCore.position.z = -0.02;
  group.add(emberCore);

  // 6. Crossed flickering procedural flame cards
  const flameCount = dl >= 1 ? 3 : 2;
  const flames: THREE.Mesh[] = [];
  const flameMat = new THREE.MeshBasicMaterial({
    map: tex.flame,
    transparent: true,
    opacity: 0.94,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  for (let i = 0; i < flameCount; i++) {
    const f = new THREE.Mesh(new THREE.PlaneGeometry(1.55 * scale, 2.35 * scale), flameMat.clone());
    if (onDeck) {
      f.rotation.x = Math.PI * 0.5;
      f.rotation.z = (i * Math.PI) / flameCount;
      f.position.set(0, 0, 1.0 * scale);
    } else {
      f.rotation.y = (i * Math.PI) / flameCount;
      f.position.set(0, 0.72 * scale, 0.45 * scale);
    }
    flames.push(f);
    group.add(f);
  }

  // 7. Soft billowing dark smoke puffs (LOD 0: 5 → LOD 1: 7 → LOD 2: 9 → LOD 3 EPIC: 12 dual-layer!)
  const smokeCount = dl >= 3 ? 12 : dl >= 2 ? 9 : dl >= 1 ? 7 : 5;
  const smoke: THREE.Mesh[] = [];
  for (let i = 0; i < smokeCount; i++) {
    const isDarkBase = i % 3 === 0;
    const sMat = new THREE.MeshBasicMaterial({
      map: tex.smoke,
      color: isDarkBase ? 0x1e1f22 : 0x3b3f44,
      transparent: true,
      opacity: isDarkBase ? 0.54 : 0.44,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const puff = new THREE.Mesh(new THREE.PlaneGeometry(2.3 * scale, 2.3 * scale), sMat);
    smoke.push(puff);
    group.add(puff);
  }

  // 8. Intermittent electric/metal spark flash
  const spark = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.24 * scale, 0),
    new THREE.MeshBasicMaterial({
      color: isMicro ? 0xfff0b5 : 0xffe49e,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  spark.position.set(0, 0.08, 0.28 * scale);
  group.add(spark);

  // 9. Dynamic fire PointLight (feeds WebGPU ClusteredLighting + SSGINode bounce)
  const baseLightIntensity = (isMicro ? 4.2 : 8.8) + severity * 0.12;
  const light = withLight ? new THREE.PointLight(0xff6424, baseLightIntensity, isMicro ? 18 : 30, 1.48) : null;
  if (light) {
    light.position.set(0, 0.55 * scale, 0.95 * scale);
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
    scale,
    worldDir: new THREE.Vector3(0, 1, 0),
  };
}

export function attachShipDamageController(
  model: THREE.Group,
  options: ShipDamageControllerOptions = {},
): ShipDamageController {
  const rig = model.userData.damageRig as ShipDamageRig | undefined;
  const profile = getShipDetailProfile(options.quality);
  const tex = getTextures(profile.quality);
  const maxBreaches = options.maxBreaches ?? 8;
  const maxFireLights = options.maxFireLights ?? 4;

  // Ensure rotation.y stays pure heading while rotation.x is roll (list) and rotation.z is pitch (trim).
  model.rotation.order = "YZX";

  const root = new THREE.Group();
  root.name = "shipDamageSystemRoot";
  model.add(root);

  const zoneHeat = new Map<string, number>();
  const fittedOverlays: FittedOverlayEntry[] = [];
  const breaches: ActiveBreach[] = [];
  const vlsCraters = new Map<
    string,
    {
      style: "mk41-cells" | "rotary-drums";
      subsystem?: string;
      scorch: THREE.Mesh;
      flames: THREE.Mesh[];
      smoke: THREE.Mesh[];
      light: THREE.PointLight | null;
      cellEntries: Array<{
        lid: THREE.Object3D;
        savedPos: THREE.Vector3;
        savedRot: THREE.Euler;
        savedVis: boolean;
        pit: THREE.Group;
        ember?: THREE.Mesh;
        rank: number;
      }>;
      drumEntries: Array<{
        cap: THREE.Object3D;
        savedPos: THREE.Vector3;
        savedRot: THREE.Euler;
        savedVis: boolean;
        pit: THREE.Group;
        ember?: THREE.Mesh;
        rank: number;
      }>;
    }
  >();
  const sensorOverlays: SensorOverlayEntry[] = [];
  const savedParts: SavedPartState[] = [];
  const savedWindows: SavedWindowState[] = [];
  const savedLights: SavedLightState[] = [];

  const baseHullMat = model.userData.hullMat as THREE.MeshStandardMaterial | undefined;
  const baseHullColor = baseHullMat?.color?.clone() ?? null;
  const baseSuperMat = rig?.superMaterial;
  const baseSuperColor = baseSuperMat?.color?.clone() ?? null;

  const { charredMat, interiorMat } = getSharedDamageMaterials();

  const findZoneIdAtX = (x: number): string => {
    if (!rig) return "mid";
    for (const z of rig.zones) {
      if (x >= z.minX && x <= z.maxX) return z.id;
    }
    return rig.zones[0]?.id ?? "mid";
  };

  // Save original transforms & prepare smoke vents / spark nodes / blow-off parts
  if (rig) {
    for (const part of rig.parts) {
      const blowOffStates: SavedBlowOffState[] = (part.blowOffObjects ?? []).map((obj) => ({
        obj,
        position: obj.position.clone(),
        rotation: obj.rotation.clone(),
        visible: obj.visible,
      }));
      const state: SavedPartState = {
        part,
        position: part.object.position.clone(),
        rotation: part.object.rotation.clone(),
        quaternion: part.object.quaternion.clone(),
        scale: part.object.scale.clone(),
        blowOffStates,
      };

      const needsSmoke =
        (part.mode === "funnel-smoke" ||
          part.mode === "pyramidal-mast" ||
          part.mode === "hangar" ||
          part.mode === "canister-bank" ||
          part.mode === "equipment-scorch") &&
        Boolean(part.ventLocal);
      if (needsSmoke && part.ventLocal) {
        const isSmall = part.mode === "equipment-scorch";
        const g = new THREE.Group();
        g.position.copy(part.ventLocal);
        g.visible = false;
        const puffCount = isSmall ? 4 : 6;
        const puffs: THREE.Mesh[] = [];
        for (let i = 0; i < puffCount; i++) {
          const p = new THREE.Mesh(
            new THREE.PlaneGeometry(isSmall ? 1.55 : 2.9, isSmall ? 1.55 : 2.9),
            new THREE.MeshBasicMaterial({
              map: tex.smoke,
              color: 0x1a1c1f,
              transparent: true,
              opacity: isSmall ? 0.5 : 0.56,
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

      if (part.sparkLocal) {
        const sparkNode = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.2, 0),
          new THREE.MeshBasicMaterial({
            color: 0xffe49e,
            transparent: true,
            opacity: 0,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        );
        sparkNode.position.copy(part.sparkLocal);
        sparkNode.visible = false;
        root.add(sparkNode);
        state.sparkNode = sparkNode;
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

    // Fitted low-freeboard hull zonal soot overlays (strictly clamped inside waterline..deckY!)
    for (const zone of rig.zones) {
      zoneHeat.set(zone.id, 0);
      const len = zone.maxX - zone.minX;
      const cx = (zone.minX + zone.maxX) * 0.5;
      const sMid = sampleHullStation(rig.hullStations, cx);
      const freeboard = Math.max(1.0, sMid.deckY - sMid.waterlineY);
      const isBow = zone.id === "bow";
      const isAft = zone.id === "aft";
      const wScale = isBow ? 0.68 : isAft ? 0.86 : 0.98;
      const halfAtMid = THREE.MathUtils.lerp(sMid.waterlineHalf, sMid.deckHalf, 0.72) * (isBow ? 0.74 : 1.0);
      const cy = (sMid.waterlineY + sMid.deckY) * 0.5;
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
        const plane = new THREE.Mesh(new THREE.PlaneGeometry(len * wScale, freeboard * 0.92), mat);
        plane.position.set(cx + (isBow ? -len * 0.14 : 0), cy, side * (halfAtMid + 0.06));
        plane.visible = false;
        root.add(plane);
        fittedOverlays.push({ zoneId: zone.id, mesh: plane, isSuper: false });
      }
    }

    // Fitted per-superBox superstructure wall soot overlays (zero gap spanning across CG-57 waist!)
    for (const box of rig.superBoxes) {
      const len = box.maxX - box.minX;
      const cx = (box.minX + box.maxX) * 0.5;
      const boxH = Math.max(1.2, box.maxY - box.minY);
      const cy = (box.minY + box.maxY) * 0.5;
      const zoneId = findZoneIdAtX(cx);
      for (const side of [-1, 1]) {
        const mat = new THREE.MeshBasicMaterial({
          map: tex.scorch,
          color: 0x151210,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          side: THREE.DoubleSide,
        });
        const plane = new THREE.Mesh(new THREE.PlaneGeometry(len * 0.94, boxH * 0.92), mat);
        plane.position.set(cx, cy, side * (box.halfWidth + 0.06));
        plane.visible = false;
        root.add(plane);
        fittedOverlays.push({ zoneId, mesh: plane, isSuper: true });
      }
    }

    // Flush local-+Z radar/sensor face fracture overlays (SPY-1B, SCANFAR billboards, Top Dome lens!)
    if (rig.sensorFaceOverlays?.length) {
      for (const spec of rig.sensorFaceOverlays) {
        const geo = spec.circular
          ? new THREE.CircleGeometry(spec.width * 0.5, 24)
          : new THREE.PlaneGeometry(spec.width, spec.height);
        const ov = new THREE.Mesh(
          geo,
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
        ov.position.set(0, 0, spec.offsetZ);
        ov.visible = false;
        spec.object.add(ov);
        sensorOverlays.push({ mesh: ov, spec });
      }
    } else if (rig.sensorFaces?.length) {
      rig.sensorFaces.forEach((face, idx) => {
        const spec: SensorFaceOverlaySpec = {
          object: face,
          width: 3.1,
          height: 3.1,
          offsetZ: 0.21,
          subsystem: "primaryRadar",
          faceIndex: idx,
        };
        const ov = new THREE.Mesh(
          new THREE.PlaneGeometry(spec.width, spec.height),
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
        ov.position.set(0, 0, spec.offsetZ);
        ov.visible = false;
        face.add(ov);
        sensorOverlays.push({ mesh: ov, spec });
      });
    }

    // Authentic Cell-by-Cell Mk 41 & Circular Rotary-Drum S-300F VLS Destruction (zero black tabletop slab!)
    if (rig.vlsBanks?.length) {
      const dl = profile.latticeDetailLevel;
      const cellShaftGeo = new THREE.BoxGeometry(0.54, 0.08, 0.54);
      const cellLipGeo = new THREE.ConeGeometry(0.14, 0.24, 3);
      cellLipGeo.scale(1, 1, 0.28);
      cellLipGeo.translate(0, 0.12, 0);
      const flameMat = new THREE.MeshBasicMaterial({
        map: tex.flame,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });

      for (const bank of rig.vlsBanks) {
        const host = bank.parentObject ?? root;
        const container = new THREE.Group();
        container.name = `vlsDamage-${bank.id}`;
        container.position.copy(bank.parentObject ? bank.position : new THREE.Vector3(0, 0, 0));
        host.add(container);

        const isRotary = bank.style === "rotary-drums" && Boolean(bank.drums?.length);
        const scorch = new THREE.Mesh(
          new THREE.PlaneGeometry(isRotary ? 6.2 : bank.width * 0.92, isRotary ? 4.4 : bank.depth * 0.92),
          new THREE.MeshBasicMaterial({
            map: tex.scorch,
            transparent: true,
            opacity: 0,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -3,
          }),
        );
        scorch.rotation.x = -Math.PI / 2;
        if (!isRotary) {
          scorch.position.set(0.35, 0.035, -0.4);
        } else {
          scorch.position.set(-16.8, 3.07, -0.15);
        }
        scorch.visible = false;
        container.add(scorch);

        const flames: THREE.Mesh[] = [];
        const smoke: THREE.Mesh[] = [];
        const cellEntries: Array<{
          lid: THREE.Object3D;
          savedPos: THREE.Vector3;
          savedRot: THREE.Euler;
          savedVis: boolean;
          pit: THREE.Group;
          ember?: THREE.Mesh;
          rank: number;
        }> = [];
        const drumEntries: Array<{
          cap: THREE.Object3D;
          savedPos: THREE.Vector3;
          savedRot: THREE.Euler;
          savedVis: boolean;
          pit: THREE.Group;
          ember?: THREE.Mesh;
          rank: number;
        }> = [];

        if (!isRotary && bank.cells?.length) {
          // Off-center realistic blast focal cluster on the 8x8 Mk 41 grid!
          const focus = bank.id === "FWD" ? new THREE.Vector2(0.75, -0.7) : new THREE.Vector2(-0.65, 0.55);
          const sorted = [...bank.cells].sort((a, b) => {
            const da = Math.hypot(a.localPos.x - focus.x, a.localPos.z - focus.y);
            const db = Math.hypot(b.localPos.x - focus.x, b.localPos.z - focus.y);
            return da - db || a.index - b.index;
          });
          const maxBlown = dl >= 2 ? 16 : 10;
          sorted.slice(0, maxBlown).forEach((ref, rank) => {
            const pit = new THREE.Group();
            pit.position.set(ref.localPos.x, 0.012, ref.localPos.z);
            pit.visible = false;
            const shaft = new THREE.Mesh(cellShaftGeo, interiorMat);
            pit.add(shaft);
            let ember: THREE.Mesh | undefined;
            if (rank < 5) {
              ember = new THREE.Mesh(
                new THREE.PlaneGeometry(0.42, 0.42),
                new THREE.MeshBasicMaterial({
                  color: 0xff5a18,
                  transparent: true,
                  opacity: 0.85,
                  depthWrite: false,
                  blending: THREE.AdditiveBlending,
                }),
              );
              ember.rotation.x = -Math.PI / 2;
              ember.position.y = 0.048;
              pit.add(ember);
            }
            if (dl >= 2 && rank < 10) {
              for (let p = 0; p < 3; p++) {
                const ang = (p / 3) * Math.PI * 2 + hash1(ref.index + p * 3.1) * 0.8;
                const lip = new THREE.Mesh(cellLipGeo, charredMat);
                lip.position.set(Math.cos(ang) * 0.24, 0.04, Math.sin(ang) * 0.24);
                lip.rotation.set(0.55, -ang, 0);
                pit.add(lip);
              }
            }
            container.add(pit);
            cellEntries.push({
              lid: ref.lid,
              savedPos: ref.lid.position.clone(),
              savedRot: ref.lid.rotation.clone(),
              savedVis: ref.lid.visible,
              pit,
              ember,
              rank,
            });
          });
          // Center scorch directly over the blast focal cell!
          if (sorted.length > 0) {
            scorch.position.set(sorted[0].localPos.x, 0.045, sorted[0].localPos.z);
          }
          // Active flickering silo flames & smoke plumes rising straight out of the hottest 3 missile shafts!
          for (let f = 0; f < 3; f++) {
            const originCell = sorted[Math.min(f * 2, sorted.length - 1)];
            const fc = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 1.55), flameMat.clone());
            fc.position.set(originCell.localPos.x, 0.72, originCell.localPos.z);
            fc.rotation.y = (f * Math.PI) / 3;
            fc.visible = false;
            container.add(fc);
            flames.push(fc);
          }
          const smokeOrigin = sorted[0]?.localPos ?? new THREE.Vector3(0, 0, 0);
          const puffCount = dl >= 2 ? 7 : 5;
          for (let i = 0; i < puffCount; i++) {
            const p = new THREE.Mesh(
              new THREE.PlaneGeometry(2.1, 2.1),
              new THREE.MeshBasicMaterial({
                map: tex.smoke,
                color: i % 2 === 0 ? 0x1c1d20 : 0x34383d,
                transparent: true,
                opacity: 0.5,
                depthWrite: false,
                side: THREE.DoubleSide,
              }),
            );
            p.position.set(smokeOrigin.x, 0.4, smokeOrigin.z);
            p.visible = false;
            container.add(p);
            smoke.push(p);
          }
        } else if (isRotary && bank.drums?.length) {
          // Deterministic hit cluster order across the 8 circular S-300F drums
          const order = [2, 3, 5, 1, 4, 6, 0, 7].filter((i) => i < bank.drums!.length);
          const spokeGeo = new THREE.BoxGeometry(1.56, 0.06, 0.09);
          order.forEach((drumIdx, rank) => {
            const ref = bank.drums![drumIdx];
            const pit = new THREE.Group();
            pit.position.copy(ref.localPos);
            pit.visible = false;
            const hole = new THREE.Mesh(
              new THREE.CircleGeometry(ref.radius * 0.9, 20),
              interiorMat,
            );
            hole.rotation.x = -Math.PI / 2;
            hole.position.y = 0.025;
            pit.add(hole);
            // Charred revolver spider spokes inside circular S-300F silo
            for (let s = 0; s < 3; s++) {
              const spoke = new THREE.Mesh(spokeGeo, charredMat);
              spoke.position.y = 0.032;
              spoke.rotation.y = (s * Math.PI) / 3 + 0.15 * rank;
              pit.add(spoke);
            }
            let ember: THREE.Mesh | undefined;
            if (rank < 3) {
              ember = new THREE.Mesh(
                new THREE.CircleGeometry(ref.radius * 0.56, 16),
                new THREE.MeshBasicMaterial({
                  color: 0xff5a18,
                  transparent: true,
                  opacity: 0.85,
                  depthWrite: false,
                  blending: THREE.AdditiveBlending,
                }),
              );
              ember.rotation.x = -Math.PI / 2;
              ember.position.y = 0.038;
              pit.add(ember);
            }
            if (dl >= 2 && rank < 5) {
              for (let p = 0; p < 5; p++) {
                const ang = (p / 5) * Math.PI * 2 + rank * 0.7;
                const tooth = new THREE.Mesh(cellLipGeo, charredMat);
                tooth.scale.set(1.4, 1.4, 1.4);
                tooth.position.set(Math.cos(ang) * (ref.radius * 0.88), 0.04, Math.sin(ang) * (ref.radius * 0.88));
                tooth.rotation.set(0.62, -ang, 0);
                pit.add(tooth);
              }
            }
            container.add(pit);
            drumEntries.push({
              cap: ref.cap,
              savedPos: ref.cap.position.clone(),
              savedRot: ref.cap.rotation.clone(),
              savedVis: ref.cap.visible,
              pit,
              ember,
              rank,
            });
          });
          // Position circular scorch & flames over the primary hit drum
          const hitDrum = bank.drums[order[0]];
          scorch.position.set(hitDrum.localPos.x, hitDrum.localPos.y + 0.015, hitDrum.localPos.z);
          for (let f = 0; f < 2; f++) {
            const d = bank.drums[order[Math.min(f, order.length - 1)]];
            const fc = new THREE.Mesh(new THREE.PlaneGeometry(1.35, 2.05), flameMat.clone());
            fc.position.set(d.localPos.x, d.localPos.y + 0.85, d.localPos.z);
            fc.rotation.y = f * 1.1;
            fc.visible = false;
            container.add(fc);
            flames.push(fc);
          }
          const puffCount = dl >= 2 ? 7 : 5;
          for (let i = 0; i < puffCount; i++) {
            const p = new THREE.Mesh(
              new THREE.PlaneGeometry(2.3, 2.3),
              new THREE.MeshBasicMaterial({
                map: tex.smoke,
                color: i % 2 === 0 ? 0x1c1d20 : 0x34383d,
                transparent: true,
                opacity: 0.52,
                depthWrite: false,
                side: THREE.DoubleSide,
              }),
            );
            p.position.set(hitDrum.localPos.x, hitDrum.localPos.y + 0.45, hitDrum.localPos.z);
            p.visible = false;
            container.add(p);
            smoke.push(p);
          }
        }

        const lightOrigin = isRotary && drumEntries.length
          ? drumEntries[0].savedPos
          : cellEntries.length
            ? cellEntries[0].pit.position
            : new THREE.Vector3(0, 0.5, 0);
        const light = new THREE.PointLight(0xff6220, 0, 18, 1.5);
        light.position.set(lightOrigin.x, lightOrigin.y + 1.1, lightOrigin.z);
        light.visible = false;
        container.add(light);

        vlsCraters.set(bank.id, {
          style: isRotary ? "rotary-drums" : "mk41-cells",
          subsystem: bank.subsystem,
          scorch,
          flames,
          smoke,
          light,
          cellEntries,
          drumEntries,
        });
      }
    }
  }

  let oilSlickGroup: THREE.Group | null = null;
  let lastParticleEmit = -10;
  let detonationFired = false;
  let detonationTime = -1;
  let sinkProgress = 0;
  let currentStage: ShipDamageStage = "intact";
  let lastState: ShipDamageStateInput = { hullIntegrity: 100, fireIntensity: 0, flooding: 0, destroyed: false };

  let listBias = 0;
  let trimBias = 0;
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

    if (Math.abs(localInput.z) > 0.3) {
      listBias = THREE.MathUtils.clamp(listBias + Math.sign(localInput.z) * THREE.MathUtils.clamp(severity / 90, 0.12, 0.55), -1, 1);
    }
    trimBias = THREE.MathUtils.clamp(trimBias + THREE.MathUtils.clamp(localInput.x / Math.max(10, (rig?.hullLength ?? 60) * 0.5), -1, 1) * 0.35, -1, 1);

    if (rig) {
      for (const z of rig.zones) {
        if (projected.position.x >= z.minX - 4 && projected.position.x <= z.maxX + 4) {
          const prev = zoneHeat.get(z.id) ?? 0;
          zoneHeat.set(z.id, THREE.MathUtils.clamp(prev + severity / (opts?.isMicro ? 110 : 55), 0, 1));
        }
      }
    }

    if (breaches.length >= maxBreaches) {
      const evicted = breaches.shift()!;
      root.remove(evicted.group);
    }

    const withLight = countActiveLights() < maxFireLights;
    const breach = buildBreachAssembly(
      severity,
      seed,
      projected.onDeck,
      withLight,
      projected.maxSpanY,
      profile,
      tex,
      Boolean(opts?.isMicro),
    );
    breach.group.position.copy(projected.position);
    const zAxis = projected.normal.clone().normalize();
    const refUp = Math.abs(zAxis.y) > 0.85 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const xAxis = new THREE.Vector3().crossVectors(refUp, zAxis).normalize();
    const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();
    const basisMat = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
    breach.group.quaternion.setFromRotationMatrix(basisMat);
    breach.worldDir.copy(zAxis);
    root.add(breach.group);
    breaches.push(breach);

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

    // Dual hull + superstructure charring (eliminates bright clean deckhouses on burning ships!)
    const charTint = new THREE.Color(0x3a312c);
    const charAmt = Math.min(0.42, hullLost * 0.36 + fireNorm * 0.16);
    if (baseHullMat && baseHullColor) {
      baseHullMat.color.copy(baseHullColor).lerp(charTint, charAmt);
    }
    if (baseSuperMat && baseSuperColor) {
      baseSuperMat.color.copy(baseSuperColor).lerp(charTint, charAmt * 0.88);
    }

    // Update fitted hull + superstructure soot overlays
    for (const ov of fittedOverlays) {
      const heat = Math.max(zoneHeat.get(ov.zoneId) ?? 0, hullLost * (ov.isSuper ? 0.52 : 0.6));
      const visible = heat > 0.06;
      ov.mesh.visible = visible;
      (ov.mesh.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.clamp(
        heat * (ov.isSuper ? 0.44 : 0.52),
        0,
        ov.isSuper ? 0.46 : 0.55,
      );
    }

    // Drive structural deformation from subsystem health + overall hull integrity
    for (const s of savedParts) {
      const subHealth =
        s.part.subsystem && state.subsystemHealth
          ? (state.subsystemHealth.get(s.part.subsystem) ?? state.hullIntegrity)
          : state.hullIntegrity;
      const dmg = state.destroyed ? 1 : THREE.MathUtils.clamp(1 - subHealth / 100, 0, 1);
      const obj = s.part.object;
      const axis = s.part.foldAxis ?? "z";
      const sign = s.part.foldSign ?? 1;
      const maxAng = s.part.foldMaxAngle ?? 0.65;

      if (s.part.mode === "mast-fold" || s.part.mode === "pyramidal-mast") {
        const foldFactor = dmg > 0.9 ? 1.0 : dmg > 0.35 ? (dmg - 0.35) * 0.55 : 0;
        const capAng = s.part.mode === "pyramidal-mast" ? Math.min(maxAng, 0.28) : maxAng;
        const angle = sign * capAng * foldFactor;
        if (s.part.foldPivot && foldFactor > 0.001) {
          const rotAxis = axis === "x" ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
          const dq = new THREE.Quaternion().setFromAxisAngle(rotAxis, angle);
          const relPos = s.position.clone().sub(s.part.foldPivot).applyQuaternion(dq);
          obj.position.copy(s.part.foldPivot).add(relPos);
          obj.position.y -= foldFactor * (s.part.mode === "pyramidal-mast" ? 0.22 : 0.36);
          obj.quaternion.copy(dq).multiply(s.quaternion);
        } else {
          obj.rotation.copy(s.rotation);
          obj.rotation[axis] += angle;
          obj.position.copy(s.position);
          obj.position.y -= foldFactor * (s.part.mode === "pyramidal-mast" ? 0.2 : 0.38);
        }
        if (s.ventSmokeGroup) {
          s.ventSmokeGroup.visible = dmg > 0.32 || state.destroyed;
        }
        if (s.part.subsystem === "primaryRadar" || s.part.subsystem === "secondaryRadar" || s.part.subsystem === "air-search" || s.part.subsystem === "surface-search") {
          model.userData.radarDestroyed = subHealth <= 10 || state.destroyed;
        }
      } else if (s.part.mode === "radar-tilt") {
        const tilt = dmg > 0.38 ? (dmg - 0.38) / 0.62 : 0;
        obj.rotation.copy(s.rotation);
        obj.rotation[axis] += sign * maxAng * tilt;
        if (subHealth <= 10 || state.destroyed) {
          model.userData.radarDestroyed = true;
        }
      } else if (
        s.part.mode === "launcher-twist" ||
        s.part.mode === "turret-slump" ||
        s.part.mode === "canister-bank" ||
        s.part.mode === "equipment-scorch"
      ) {
        const slump = dmg > 0.28 ? (dmg - 0.28) / 0.72 : 0;
        obj.rotation.copy(s.rotation);
        obj.rotation[axis] += sign * maxAng * slump;
        obj.position.copy(s.position);
        const dropAmt = s.part.mode === "canister-bank" ? 0.24 : s.part.mode === "equipment-scorch" ? 0.08 : 0.14;
        obj.position.y -= slump * dropAmt;
        if (s.ventSmokeGroup) {
          s.ventSmokeGroup.visible = dmg > 0.36 || state.destroyed;
        }
        // Blow off / hinge open white Bazalt blast caps when heavily damaged!
        if (s.blowOffStates.length > 0) {
          const popped = dmg > 0.45 || state.destroyed;
          s.blowOffStates.forEach((b, idx) => {
            if (!popped) {
              b.obj.position.copy(b.position);
              b.obj.rotation.copy(b.rotation);
              b.obj.visible = b.visible;
            } else if (idx % 2 === 0 || state.destroyed) {
              // Hinged violently open / detached
              b.obj.visible = false;
            } else {
              b.obj.position.copy(b.position);
              b.obj.position.x += 0.22;
              b.obj.rotation.copy(b.rotation);
              b.obj.rotation.z += 0.85;
              b.obj.visible = true;
            }
          });
        }
      } else if (s.part.mode === "hangar") {
        if (s.ventSmokeGroup) s.ventSmokeGroup.visible = dmg > 0.38 || state.destroyed;
        if (s.blowOffStates.length > 0) {
          const open = dmg > 0.35 || state.destroyed;
          s.blowOffStates.forEach((b, idx) => {
            b.obj.position.copy(b.position);
            b.obj.rotation.copy(b.rotation);
            if (open) {
              b.obj.rotation.z += (idx % 2 === 0 ? 0.28 : -0.24) * dmg;
              b.obj.position.x -= 0.14 * dmg;
            }
          });
        }
      } else if (s.part.mode === "funnel-smoke" && s.ventSmokeGroup) {
        s.ventSmokeGroup.visible = dmg > 0.25 || state.fireIntensity > 20 || state.destroyed;
      }

      if (s.sparkNode) {
        s.sparkNode.visible = dmg > 0.35 || state.destroyed;
      }
    }

    // Bridge windows shatter/blacken + glow orange with internal fire
    const fwdHeat = Math.max(zoneHeat.get("fwd") ?? 0, hullLost * 0.8);
    for (const w of savedWindows) {
      if (fwdHeat > 0.28 || state.destroyed) {
        w.mesh.material = w.damagedMat;
        w.damagedMat.emissiveIntensity = state.destroyed ? 1.9 : THREE.MathUtils.clamp((fwdHeat - 0.28) * 1.9, 0.2, 1.65);
      } else {
        w.mesh.material = w.baseMat;
      }
    }

    // Flush local-+Z sensor face fracture overlays (SPY-1B, SCANFAR billboards, Top Dome cyclops lens!)
    for (const entry of sensorOverlays) {
      const { spec, mesh } = entry;
      let hp = 1;
      if (spec.faceIndex !== undefined && state.sensorFaceHealth && state.sensorFaceHealth[spec.faceIndex] !== undefined) {
        hp = state.sensorFaceHealth[spec.faceIndex];
      } else if (spec.subsystem && state.subsystemHealth?.has(spec.subsystem)) {
        hp = (state.subsystemHealth.get(spec.subsystem) ?? 100) / 100;
      } else {
        hp = state.hullIntegrity / 100;
      }
      const dmg = state.destroyed ? 1 : THREE.MathUtils.clamp(1 - hp, 0, 1);
      mesh.visible = dmg > 0.18;
      (mesh.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.clamp(dmg * 1.02, 0, 0.96);
    }

    // Authentic Cell-by-Cell Mk 41 & Circular Rotary-Drum S-300F VLS Destruction
    for (const [bankId, entry] of vlsCraters) {
      const subId = entry.subsystem ?? (bankId === "FWD" ? "forwardLauncher" : "aftLauncher");
      const hp = state.subsystemHealth?.get(subId) ?? state.hullIntegrity;
      const dmg = state.destroyed ? 1 : THREE.MathUtils.clamp((75 - hp) / 75, 0, 1);
      const active = dmg > 0.08;

      entry.scorch.visible = active;
      (entry.scorch.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.clamp(dmg * 0.92, 0, 0.92);

      if (entry.style === "mk41-cells" && entry.cellEntries.length > 0) {
        const blownCount = active ? Math.max(2, Math.round(dmg * entry.cellEntries.length)) : 0;
        const syncFns = new Set<() => void>();
        for (const c of entry.cellEntries) {
          const blown = c.rank < blownCount;
          c.pit.visible = blown;
          c.lid.userData.damageBlown = blown;
          if (!blown) {
            c.lid.position.copy(c.savedPos);
            c.lid.rotation.copy(c.savedRot);
            c.lid.visible = c.savedVis;
          } else if (c.rank % 3 === 0) {
            // Lid blown clean off exposing charred missile shaft!
            c.lid.visible = false;
          } else {
            // Violently flipped & warped cell hatch
            c.lid.visible = true;
            c.lid.position.copy(c.savedPos);
            c.lid.position.y += 0.03;
            c.lid.rotation.set(
              c.savedRot.x + (hash1(c.rank * 3.7) - 0.5) * 0.45,
              c.savedRot.y + (hash1(c.rank * 5.3) - 0.5) * 0.35,
              c.savedRot.z + 1.58 + hash1(c.rank * 2.1) * 0.85,
            );
          }
          const fn = c.lid.userData?.vlsWellSync;
          if (typeof fn === "function") syncFns.add(fn as () => void);
        }
        for (const fn of syncFns) fn();
      } else if (entry.style === "rotary-drums" && entry.drumEntries.length > 0) {
        const blownCount = active ? Math.min(5, Math.max(1, Math.ceil(dmg * 5))) : 0;
        for (const d of entry.drumEntries) {
          const blown = d.rank < blownCount;
          d.pit.visible = blown;
          if (!blown) {
            d.cap.position.copy(d.savedPos);
            d.cap.rotation.copy(d.savedRot);
            d.cap.visible = d.savedVis;
          } else if (d.rank % 2 === 0 || state.destroyed) {
            // Circular drum cover blown clean off exposing revolver spider spokes!
            d.cap.visible = false;
          } else {
            // Cover blasted askew beside its steel collar
            d.cap.visible = true;
            d.cap.position.copy(d.savedPos);
            d.cap.position.x += 0.34;
            d.cap.position.y += 0.14;
            d.cap.rotation.set(0.32, 0.25, 0.58);
          }
        }
      }

      for (const f of entry.flames) f.visible = active && dmg > 0.22;
      for (const p of entry.smoke) p.visible = active;
      if (entry.light) {
        entry.light.visible = active && dmg > 0.22;
        entry.light.intensity = active && dmg > 0.22 ? 6.5 * dmg : 0;
      }
    }

    // Extinguish navigation/deck lights when heavily crippled or destroyed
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

    for (const b of breaches) {
      const flicker = 0.82 + Math.sin(time * 13.7 + b.seed * 3) * 0.14 + Math.cos(time * 23.1 + b.seed) * 0.08;
      b.flames.forEach((f, idx) => {
        const active = lastState.fireIntensity > 2 || lastState.hullIntegrity < 95 || lastState.destroyed;
        f.visible = active;
        const fs = (0.7 + fireLevel * 0.6) * (0.85 + Math.sin(time * 11.4 + b.seed + idx * 1.9) * 0.2);
        f.scale.set(fs * 0.9, fs * (0.95 + Math.cos(time * 15.2 + idx) * 0.18), 1);
        (f.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.clamp(0.75 * fireLevel * flicker, 0.25, 0.96);
      });

      b.smoke.forEach((p, idx) => {
        const rate = 0.22 + fireLevel * 0.18;
        const phase = (time * rate + idx / b.smoke.length + b.seed * 0.13) % 1;
        const rise = phase * (8.5 + fireLevel * 6.0) * Math.max(0.55, b.scale);
        const drift = phase * (2.4 * windShear);
        if (b.worldDir.y > 0.7) {
          p.position.set(
            Math.sin(time * 1.1 + idx * 1.7 + b.seed) * (0.45 + phase * 1.4),
            -drift * 0.55,
            rise,
          );
        } else {
          const aftSign = b.worldDir.z < 0 ? 1 : -1;
          p.position.set(
            Math.sin(time * 1.1 + idx * 1.7 + b.seed) * (0.45 + phase * 1.4) + aftSign * drift * 0.5,
            rise,
            rise * 0.24 + Math.cos(b.seed + idx) * phase * 0.8,
          );
        }
        const sc = 0.52 + phase * (2.2 + fireLevel * 1.2);
        p.scale.setScalar(sc);
        p.rotation.z = b.seed + idx + time * 0.35;
        (p.material as THREE.MeshBasicMaterial).opacity = 0.48 * (1 - phase) * (0.5 + fireLevel * 0.5);
      });

      const emberMat = b.emberCore.material as THREE.MeshStandardMaterial;
      emberMat.emissiveIntensity = 1.25 + Math.sin(time * 6.5 + b.seed) * 0.65 * fireLevel;

      const sparkBurst = Math.sin(time * 17.3 + b.seed * 5.7) > (profile.latticeDetailLevel >= 3 ? 0.86 : 0.94);
      (b.spark.material as THREE.MeshBasicMaterial).opacity = sparkBurst ? 0.95 : 0;
      b.spark.scale.setScalar(sparkBurst ? 0.75 + hash1(time * 10 + b.seed) * 0.95 : 0.01);

      if (b.light) {
        b.light.intensity = b.baseLightIntensity * (0.5 + fireLevel * 0.75) * flicker;
      }
    }

    // Animate damaged equipment, pyramidal mast louver, hangar, Bazalt muzzle & funnel smoke plumes
    for (let pi = 0; pi < savedParts.length; pi++) {
      const s = savedParts[pi];
      if (s.ventSmokeGroup?.visible && s.ventSmokePuffs) {
        const isSmall = s.part.mode === "equipment-scorch";
        const riseMax = isSmall ? 4.8 : 9.8;
        s.ventSmokePuffs.forEach((p, idx) => {
          const phase = (time * 0.28 + idx / s.ventSmokePuffs!.length + pi * 0.17) % 1;
          p.position.set(
            -phase * ((isSmall ? 2.2 : 4.2) + speedKnots * 0.18),
            phase * riseMax,
            Math.sin(time * 0.8 + idx * 1.6 + pi) * phase * (isSmall ? 1.1 : 1.9),
          );
          p.scale.setScalar((isSmall ? 0.65 : 0.8) + phase * (isSmall ? 1.9 : 3.0));
          p.rotation.z = idx + time * 0.3;
          (p.material as THREE.MeshBasicMaterial).opacity = (isSmall ? 0.46 : 0.56) * (1 - phase);
        });
      }
      if (s.sparkNode?.visible) {
        const flash = Math.sin(time * 19.7 + pi * 3.1) > 0.88;
        (s.sparkNode.material as THREE.MeshBasicMaterial).opacity = flash ? 0.95 : 0;
        s.sparkNode.scale.setScalar(flash ? 0.9 + hash1(time * 7 + pi) * 0.8 : 0.01);
      }
    }

    // Animate open VLS / S-300F shaft flames, embers & billowing smoke plumes
    for (const entry of vlsCraters.values()) {
      if (!entry.scorch.visible) continue;
      entry.flames.forEach((f, idx) => {
        if (!f.visible) return;
        const fs = 0.8 + Math.sin(time * 12.6 + idx * 2.3) * 0.22;
        f.scale.set(fs * 0.9, fs * (0.95 + Math.cos(time * 16.4 + idx) * 0.2), 1);
        (f.material as THREE.MeshBasicMaterial).opacity = 0.78 + Math.sin(time * 18.1 + idx) * 0.16;
      });
      if (entry.smoke.length > 0 && entry.smoke[0].visible) {
        const origin = entry.scorch.position;
        entry.smoke.forEach((p, idx) => {
          const phase = (time * 0.25 + idx / entry.smoke.length) % 1;
          p.position.set(
            origin.x - phase * (2.6 + speedKnots * 0.16),
            origin.y + 0.35 + phase * 7.8,
            origin.z + Math.sin(time * 0.9 + idx * 1.7) * phase * 1.5,
          );
          p.scale.setScalar(0.55 + phase * 2.1);
          p.rotation.z = idx + time * 0.32;
          (p.material as THREE.MeshBasicMaterial).opacity = 0.5 * (1 - phase);
        });
      }
      if (entry.light?.visible) {
        entry.light.intensity = 5.2 + Math.sin(time * 14.3) * 1.6;
      }
    }

    if (options.onEmitGpuParticles && breaches.length > 0 && time - lastParticleEmit > 0.85 && lastState.fireIntensity > 10) {
      lastParticleEmit = time;
      const b = breaches[Math.floor(Math.abs(Math.sin(time * 3.1)) * breaches.length) % breaches.length];
      model.updateMatrixWorld(true);
      const wp = b.group.getWorldPosition(new THREE.Vector3());
      options.onEmitGpuParticles(wp, "flare", lastState.destroyed ? 60 : 24, 1.45);
    }

    if (lastState.destroyed && !detonationFired) {
      detonationFired = true;
      detonationTime = time;
      ensureOilSlick();
      if (options.onSecondaryDetonation) {
        options.onSecondaryDetonation(model.position.clone().add(new THREE.Vector3(0, 6.2, 0)), 0);
      }
      if (options.onEmitGpuParticles) {
        options.onEmitGpuParticles(model.position.clone().add(new THREE.Vector3(0, 5.8, 0)), "debris", 680, 5.2);
      }
    }
    if (lastState.destroyed && detonationTime >= 0 && options.onSecondaryDetonation) {
      const since = time - detonationTime;
      if (since > 0.9 && since < 1.02) {
        options.onSecondaryDetonation(model.position.clone().add(new THREE.Vector3(8, 5.5, 0)), 1);
      }
    }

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
    for (const ov of fittedOverlays) {
      ov.mesh.visible = false;
      (ov.mesh.material as THREE.MeshBasicMaterial).opacity = 0;
    }
    for (const entry of sensorOverlays) {
      entry.mesh.visible = false;
      (entry.mesh.material as THREE.MeshBasicMaterial).opacity = 0;
    }
    for (const c of vlsCraters.values()) {
      c.scorch.visible = false;
      (c.scorch.material as THREE.MeshBasicMaterial).opacity = 0;
      c.flames.forEach((f) => { f.visible = false; });
      c.smoke.forEach((p) => { p.visible = false; });
      if (c.light) { c.light.visible = false; c.light.intensity = 0; }
      const syncFns = new Set<() => void>();
      for (const ce of c.cellEntries) {
        ce.pit.visible = false;
        ce.lid.userData.damageBlown = false;
        ce.lid.position.copy(ce.savedPos);
        ce.lid.rotation.copy(ce.savedRot);
        ce.lid.visible = ce.savedVis;
        const fn = ce.lid.userData?.vlsWellSync;
        if (typeof fn === "function") syncFns.add(fn as () => void);
      }
      for (const fn of syncFns) fn();
      for (const de of c.drumEntries) {
        de.pit.visible = false;
        de.cap.position.copy(de.savedPos);
        de.cap.rotation.copy(de.savedRot);
        de.cap.visible = de.savedVis;
      }
    }
    for (const s of savedParts) {
      s.part.object.position.copy(s.position);
      s.part.object.rotation.copy(s.rotation);
      s.part.object.quaternion.copy(s.quaternion);
      s.part.object.scale.copy(s.scale);
      for (const b of s.blowOffStates) {
        b.obj.position.copy(b.position);
        b.obj.rotation.copy(b.rotation);
        b.obj.visible = b.visible;
      }
      if (s.ventSmokeGroup) s.ventSmokeGroup.visible = false;
      if (s.sparkNode) s.sparkNode.visible = false;
    }
    for (const w of savedWindows) w.mesh.material = w.baseMat;
    for (const l of savedLights) l.obj.visible = l.visible;
    if (baseHullMat && baseHullColor) baseHullMat.color.copy(baseHullColor);
    if (baseSuperMat && baseSuperColor) baseSuperMat.color.copy(baseSuperColor);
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
    const midY = rig?.midDeckY ?? 3.0;
    const subs = new Map<string, number>();

    if (preset === "light") {
      recordImpact(new THREE.Vector3(len * 0.12, midY - 0.85, -3.5), 34, { isLocal: true, spawnParticles: false, seed: 1.3 });
      subs.set("ecm", 55);
      subs.set("ciws", 62);
      subs.set("point-defense", 62);
      subs.set("electronic-warfare", 58);
      syncDamageState({
        hullIntegrity: 76,
        fireIntensity: 26,
        flooding: 12,
        destroyed: false,
        subsystemHealth: subs,
        sensorFaceHealth: [0.8, 0.45, 1.0, 0.92],
      });
      currentListRad = THREE.MathUtils.degToRad(-2.5);
      model.rotation.x = currentListRad;
      update(showcaseTime, 0);
      return;
    }

    if (preset === "heavy") {
      // Positioned accurately for sleek low-freeboard hulls & deckhouses!
      recordImpact(new THREE.Vector3(len * 0.14, midY + 2.35, -3.2), 54, { isLocal: true, spawnParticles: false, seed: 2.1 });
      recordImpact(new THREE.Vector3(-len * 0.04, midY - 0.8, -3.8), 58, { isLocal: true, spawnParticles: false, seed: 5.4 });
      recordImpact(new THREE.Vector3(-len * 0.22, midY + 0.15, 1.6), 44, { isLocal: true, spawnParticles: false, seed: 8.7 });
      for (const id of [
        "primaryRadar", "secondaryRadar", "fireControl", "forwardLauncher", "aftLauncher",
        "ciws", "ecm", "srboc", "propulsion", "bazalt-canisters", "air-search",
        "surface-search", "strike-control", "point-defense", "electronic-warfare", "countermeasures",
      ]) {
        subs.set(id, id === "primaryRadar" || id === "fireControl" || id === "bazalt-canisters" ? 30 : 42);
      }
      syncDamageState({
        hullIntegrity: 38,
        fireIntensity: 68,
        flooding: 46,
        destroyed: false,
        subsystemHealth: subs,
        sensorFaceHealth: [0.3, 0.18, 0.78, 0.62],
      });
      listBias = -0.68;
      trimBias = 0.35;
      currentListRad = THREE.MathUtils.degToRad(-7.5);
      currentTrimRad = THREE.MathUtils.degToRad(2.2);
      update(showcaseTime, 0);
      return;
    }

    // "destroyed" / critical showcase (capsized & heavily burning without vanishing below gallery floor)
    recordImpact(new THREE.Vector3(len * 0.17, midY + 2.6, -3.2), 72, { isLocal: true, spawnParticles: false, seed: 1.7 });
    recordImpact(new THREE.Vector3(len * 0.02, midY - 0.75, -3.8), 78, { isLocal: true, spawnParticles: false, seed: 4.3 });
    recordImpact(new THREE.Vector3(-len * 0.14, midY + 2.1, -3.4), 68, { isLocal: true, spawnParticles: false, seed: 7.9 });
    recordImpact(new THREE.Vector3(-len * 0.28, midY + 0.15, -2.0), 62, { isLocal: true, spawnParticles: false, seed: 10.5 });
    for (const id of [
      "primaryRadar", "secondaryRadar", "fireControl", "forwardLauncher", "aftLauncher",
      "ciws", "ecm", "srboc", "propulsion", "bazalt-canisters", "air-search",
      "surface-search", "strike-control", "point-defense", "electronic-warfare", "countermeasures",
    ]) {
      subs.set(id, 0);
    }
    syncDamageState({
      hullIntegrity: 0,
      fireIntensity: 96,
      flooding: 95,
      destroyed: true,
      subsystemHealth: subs,
      sensorFaceHealth: [0.05, 0.0, 0.35, 0.2],
    });
    detonationFired = true;
    listBias = -1;
    trimBias = -0.5;
    sinkProgress = 0.28;
    currentListRad = THREE.MathUtils.degToRad(-19);
    currentTrimRad = THREE.MathUtils.degToRad(-3.2);
    currentSinkDepth = 0.85;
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
