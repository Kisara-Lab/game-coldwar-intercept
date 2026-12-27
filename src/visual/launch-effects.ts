import * as THREE from "three";
import { getShipDetailProfile, type ShipModelQuality } from "../models/ship-detail-config.js";

export type LaunchEffectKind =
  | "mk41-vls"
  | "mk10-rail"
  | "harpoon-canister"
  | "bazalt-canister";

export interface LaunchEffectSpawnSpec {
  kind: LaunchEffectKind;
  origin: THREE.Vector3;
  direction?: THREE.Vector3;
  quality?: ShipModelQuality;
}

export interface LaunchEffectsManagerOptions {
  onEmitGpuParticles?: (
    worldPos: THREE.Vector3,
    kind: "debris" | "spray" | "flare",
    count: number,
    energy: number,
  ) => void;
}

interface LaunchTexturePack {
  smoke: THREE.CanvasTexture;
  flame: THREE.CanvasTexture;
  ring: THREE.CanvasTexture;
}

let cachedPack: LaunchTexturePack | null = null;
let sharedCapBodyGeo: THREE.CylinderGeometry | null = null;
let sharedCapRimGeo: THREE.TorusGeometry | null = null;
let sharedCapMat: THREE.MeshStandardMaterial | null = null;
let sharedCapRimMat: THREE.MeshStandardMaterial | null = null;
let sharedAmbientSmokeTex: THREE.CanvasTexture | null = null;

function hash1(n: number) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/** Shared soft alpha-feathered radial exhaust puff texture for continuous ship funnel smoke. */
export function getSoftExhaustTexture(): THREE.CanvasTexture {
  if (sharedAmbientSmokeTex) return sharedAmbientSmokeTex;
  const size = 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, size, size);
  for (let i = 0; i < 6; i++) {
    const cx = size * 0.5 + (hash1(i * 4.3) - 0.5) * size * 0.24;
    const cy = size * 0.5 + (hash1(i * 7.1 + 1.2) - 0.5) * size * 0.24;
    const r = size * (0.24 + hash1(i * 2.9) * 0.16);
    const g = ctx.createRadialGradient(cx, cy, r * 0.1, cx, cy, r);
    g.addColorStop(0, "rgba(218,226,232,0.58)");
    g.addColorStop(0.5, "rgba(182,192,200,0.28)");
    g.addColorStop(1, "rgba(155,166,174,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  sharedAmbientSmokeTex = tex;
  return tex;
}

function getLaunchTextures(): LaunchTexturePack {
  if (cachedPack) return cachedPack;

  // 1. Soft billowing rocket exhaust cloud (no faceted spheres!)
  const sCanvas = document.createElement("canvas");
  sCanvas.width = 128;
  sCanvas.height = 128;
  const sctx = sCanvas.getContext("2d")!;
  sctx.clearRect(0, 0, 128, 128);
  for (let i = 0; i < 9; i++) {
    const cx = 64 + (hash1(i * 5.3 + 1.1) - 0.5) * 40;
    const cy = 64 + (hash1(i * 3.1 + 4.7) - 0.5) * 40;
    const r = 24 + hash1(i * 7.7) * 24;
    const g = sctx.createRadialGradient(cx, cy, r * 0.1, cx, cy, r);
    const shade = Math.round(210 + hash1(i * 2.3) * 35);
    g.addColorStop(0, `rgba(${shade},${shade - 2},${shade - 6},0.72)`);
    g.addColorStop(0.52, `rgba(${shade - 26},${shade - 26},${shade - 24},0.38)`);
    g.addColorStop(1, "rgba(150,154,158,0)");
    sctx.fillStyle = g;
    sctx.beginPath();
    sctx.arc(cx, cy, r, 0, Math.PI * 2);
    sctx.fill();
  }
  const smoke = new THREE.CanvasTexture(sCanvas);
  smoke.colorSpace = THREE.SRGBColorSpace;

  // 2. Intense feathered rocket core plume
  const fCanvas = document.createElement("canvas");
  fCanvas.width = 128;
  fCanvas.height = 256;
  const fctx = fCanvas.getContext("2d")!;
  fctx.clearRect(0, 0, 128, 256);
  const fg = fctx.createLinearGradient(64, 240, 64, 10);
  fg.addColorStop(0, "rgba(255,252,224,0.98)");
  fg.addColorStop(0.22, "rgba(255,214,112,0.9)");
  fg.addColorStop(0.56, "rgba(255,112,28,0.52)");
  fg.addColorStop(1, "rgba(220,42,0,0)");
  fctx.save();
  fctx.translate(64, 130);
  fctx.scale(0.66, 1.0);
  fctx.fillStyle = fg;
  fctx.beginPath();
  fctx.ellipse(0, 0, 74, 118, 0, 0, Math.PI * 2);
  fctx.fill();
  fctx.restore();
  const flame = new THREE.CanvasTexture(fCanvas);
  flame.colorSpace = THREE.SRGBColorSpace;

  // 3. Horizontal expanding VLS deck shock-ring wave
  const rCanvas = document.createElement("canvas");
  rCanvas.width = 256;
  rCanvas.height = 256;
  const rctx = rCanvas.getContext("2d")!;
  rctx.clearRect(0, 0, 256, 256);
  const rg = rctx.createRadialGradient(128, 128, 36, 128, 128, 124);
  rg.addColorStop(0, "rgba(255,210,120,0)");
  rg.addColorStop(0.45, "rgba(255,190,104,0.34)");
  rg.addColorStop(0.68, "rgba(225,222,216,0.78)");
  rg.addColorStop(0.86, "rgba(182,188,192,0.38)");
  rg.addColorStop(1, "rgba(155,162,168,0)");
  rctx.fillStyle = rg;
  rctx.fillRect(0, 0, 256, 256);
  const ring = new THREE.CanvasTexture(rCanvas);
  ring.colorSpace = THREE.SRGBColorSpace;

  cachedPack = { smoke, flame, ring };
  return cachedPack;
}

function getCapAssets() {
  if (!sharedCapBodyGeo) sharedCapBodyGeo = new THREE.CylinderGeometry(0.66, 0.66, 0.08, 16);
  if (!sharedCapRimGeo) sharedCapRimGeo = new THREE.TorusGeometry(0.67, 0.045, 6, 16);
  if (!sharedCapMat) sharedCapMat = new THREE.MeshStandardMaterial({ color: 0xcfd6dc, metalness: 0.16, roughness: 0.44 });
  if (!sharedCapRimMat) sharedCapRimMat = new THREE.MeshStandardMaterial({ color: 0x222c34, metalness: 0.42, roughness: 0.56 });
  return { sharedCapBodyGeo, sharedCapRimGeo, sharedCapMat, sharedCapRimMat };
}

interface ActiveSmokePuff {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  baseScale: number;
  growRate: number;
  baseOpacity: number;
  rotSpeed: number;
}

interface ActiveFlameCard {
  mesh: THREE.Mesh;
  baseScale: THREE.Vector3;
  baseOpacity: number;
  fadeRate: number;
}

interface FlyingBlastCap {
  group: THREE.Group;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
}

interface ActiveLaunchEffect {
  kind: LaunchEffectKind;
  group: THREE.Group;
  age: number;
  duration: number;
  flames: ActiveFlameCard[];
  smokes: ActiveSmokePuff[];
  ring?: THREE.Mesh;
  light: THREE.PointLight;
  baseLightIntensity: number;
  lightFadeRate: number;
  cap?: FlyingBlastCap;
}

function disposeTempObject(root: THREE.Object3D) {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.geometry !== sharedCapBodyGeo && obj.geometry !== sharedCapRimGeo) {
      obj.geometry?.dispose?.();
    }
    const mat = obj.material;
    if (Array.isArray(mat)) {
      mat.forEach((m) => {
        if (m !== sharedCapMat && m !== sharedCapRimMat) m.dispose?.();
      });
    } else if (mat && mat !== sharedCapMat && mat !== sharedCapRimMat) {
      mat.dispose?.();
    }
  });
}

function makeFlameCard(
  tex: THREE.CanvasTexture,
  w: number,
  h: number,
  color: number,
  opacity: number,
  fadeRate: number,
): ActiveFlameCard {
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  return {
    mesh,
    baseScale: new THREE.Vector3(1, 1, 1),
    baseOpacity: opacity,
    fadeRate,
  };
}

function makeSmokePuff(
  tex: THREE.CanvasTexture,
  size: number,
  color: number,
  pos: THREE.Vector3,
  vel: THREE.Vector3,
  baseScale: number,
  growRate: number,
  baseOpacity: number,
  seed: number,
): ActiveSmokePuff {
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    color,
    transparent: true,
    opacity: baseOpacity,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
  mesh.position.copy(pos);
  mesh.rotation.z = seed * Math.PI * 2;
  return {
    mesh,
    vel,
    baseScale,
    growRate,
    baseOpacity,
    rotSpeed: (hash1(seed + 4.1) - 0.5) * 0.9,
  };
}

export interface LaunchEffectsManager {
  readonly activeCount: number;
  spawn(spec: LaunchEffectSpawnSpec): void;
  update(dt: number): void;
  clear(): void;
  dispose(): void;
}

export function createLaunchEffectsManager(
  scene: THREE.Scene,
  options: LaunchEffectsManagerOptions = {},
): LaunchEffectsManager {
  const effects: ActiveLaunchEffect[] = [];

  const spawn = (spec: LaunchEffectSpawnSpec) => {
    const tex = getLaunchTextures();
    const profile = getShipDetailProfile(spec.quality);
    const dl = profile.latticeDetailLevel;
    const dir = (spec.direction ? spec.direction.clone() : new THREE.Vector3(0, 1, 0)).normalize();

    const group = new THREE.Group();
    group.name = `launch-fx-${spec.kind}`;
    group.position.copy(spec.origin);
    // Align local +Y with launch direction
    group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);

    const flames: ActiveFlameCard[] = [];
    const smokes: ActiveSmokePuff[] = [];
    let ring: THREE.Mesh | undefined;
    let cap: FlyingBlastCap | undefined;
    let duration = 4.2;
    let baseLightIntensity = 12;
    let lightFadeRate = 5.5;
    let lightColor = 0xff9b45;
    let lightRange = 46;

    if (spec.kind === "mk41-vls") {
      duration = 4.6;
      baseLightIntensity = 18;
      lightFadeRate = 8.0;
      lightColor = 0xffa64a;
      lightRange = 54;

      // Crossed vertical orange-white core ignition plume
      for (let i = 0; i < (dl >= 2 ? 3 : 2); i++) {
        const fc = makeFlameCard(tex.flame, 1.9, 5.4, 0xffd578, 0.96, 1.15);
        fc.mesh.position.set(0, 2.2, 0);
        fc.mesh.rotation.y = (i * Math.PI) / (dl >= 2 ? 3 : 2);
        group.add(fc.mesh);
        flames.push(fc);
      }

      // 360° deck-hugging expanding exhaust shock ring!
      ring = new THREE.Mesh(
        new THREE.PlaneGeometry(2.6, 2.6),
        new THREE.MeshBasicMaterial({
          map: tex.ring,
          transparent: true,
          opacity: 0.88,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -3,
          side: THREE.DoubleSide,
        }),
      );
      ring.rotation.x = -Math.PI * 0.5;
      ring.position.y = 0.08;
      group.add(ring);

      // Rising soft vertical rocket smoke column + deck-skimming puffs
      const count = dl >= 3 ? 20 : dl >= 2 ? 15 : dl >= 1 ? 11 : 7;
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2;
        const isDeckRing = i < Math.floor(count * 0.45);
        const pos = new THREE.Vector3(Math.sin(a) * 0.35, isDeckRing ? 0.35 : 0.6 + i * 0.14, Math.cos(a) * 0.35);
        const vel = isDeckRing
          ? new THREE.Vector3(Math.sin(a) * (3.1 + hash1(i) * 1.4), 0.35 + hash1(i + 2) * 0.4, Math.cos(a) * (3.1 + hash1(i) * 1.4))
          : new THREE.Vector3(Math.sin(a) * 0.85, 2.2 + hash1(i + 5) * 1.8, Math.cos(a) * 0.85);
        const puff = makeSmokePuff(
          tex.smoke,
          isDeckRing ? 1.9 : 2.1,
          isDeckRing ? 0xe0e4e8 : 0xc6ccd2,
          pos,
          vel,
          0.55,
          isDeckRing ? 1.35 : 1.55,
          isDeckRing ? 0.42 : 0.38,
          i * 0.17,
        );
        group.add(puff.mesh);
        smokes.push(puff);
      }

      options.onEmitGpuParticles?.(spec.origin, "flare", dl >= 3 ? 180 : 110, 3.6);
      options.onEmitGpuParticles?.(spec.origin, "debris", dl >= 3 ? 120 : 60, 2.8);
    } else if (spec.kind === "mk10-rail") {
      duration = 3.2;
      baseLightIntensity = 12;
      lightFadeRate = 9.0;
      lightColor = 0xffbe6a;
      lightRange = 38;

      // Booster flame streaking backward behind the Mk 10 rail tail (-Y local)!
      for (let i = 0; i < 2; i++) {
        const fc = makeFlameCard(tex.flame, 1.15, 3.8, 0xffe296, 0.94, 1.85);
        fc.mesh.position.set(0, -1.7, 0);
        fc.mesh.rotation.z = Math.PI;
        fc.mesh.rotation.y = (i * Math.PI) / 2;
        group.add(fc.mesh);
        flames.push(fc);
      }
      // Subtle forward ignition flash
      const fwdFlash = makeFlameCard(tex.flame, 0.95, 1.4, 0xfff0c2, 0.72, 2.8);
      fwdFlash.mesh.position.set(0, 0.45, 0);
      group.add(fwdFlash.mesh);
      flames.push(fwdFlash);

      const count = dl >= 3 ? 12 : dl >= 2 ? 9 : 6;
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2;
        const pos = new THREE.Vector3(Math.sin(a) * 0.16, -0.5 - i * 0.22, Math.cos(a) * 0.16);
        const vel = new THREE.Vector3(Math.sin(a) * 1.1, -3.4 - hash1(i * 3.3) * 2.2, Math.cos(a) * 1.1);
        const puff = makeSmokePuff(tex.smoke, 1.5, 0xd8dfe6, pos, vel, 0.45, 1.4, 0.4, i * 0.23);
        group.add(puff.mesh);
        smokes.push(puff);
      }

      options.onEmitGpuParticles?.(spec.origin.clone().addScaledVector(dir, -1.2), "flare", dl >= 2 ? 95 : 55, 3.1);
    } else if (spec.kind === "harpoon-canister") {
      duration = 3.0;
      baseLightIntensity = 10;
      lightFadeRate = 9.5;
      lightColor = 0xffae52;
      lightRange = 32;

      // Forward muzzle ignition flash (+Y)
      const muzzle = makeFlameCard(tex.flame, 1.1, 2.4, 0xffd27a, 0.92, 2.4);
      muzzle.mesh.position.set(0, 0.9, 0);
      group.add(muzzle.mesh);
      flames.push(muzzle);

      // Rear canister backblast jet (-Y, offset -2.7 behind Mk 141 muzzle!)
      const back = makeFlameCard(tex.flame, 1.0, 2.8, 0xff9d42, 0.88, 2.1);
      back.mesh.position.set(0, -3.6, 0);
      back.mesh.rotation.z = Math.PI;
      group.add(back.mesh);
      flames.push(back);

      const count = dl >= 2 ? 10 : 6;
      for (let i = 0; i < count; i++) {
        const isRear = i >= Math.floor(count * 0.4);
        const a = (i / count) * Math.PI * 2;
        const pos = new THREE.Vector3(Math.sin(a) * 0.2, isRear ? -2.9 : 0.3, Math.cos(a) * 0.2);
        const vel = isRear
          ? new THREE.Vector3(Math.sin(a) * 1.4, -3.8 - hash1(i) * 1.8, Math.cos(a) * 1.4)
          : new THREE.Vector3(Math.sin(a) * 0.9, 1.8 + hash1(i) * 1.0, Math.cos(a) * 0.9);
        const puff = makeSmokePuff(tex.smoke, 1.45, isRear ? 0xbfc6cc : 0xe0e6ea, pos, vel, 0.45, 1.45, 0.42, i * 0.31);
        group.add(puff.mesh);
        smokes.push(puff);
      }

      options.onEmitGpuParticles?.(spec.origin, "flare", dl >= 2 ? 75 : 40, 2.6);
    } else {
      // Dramatic Project 1164 Moskva P-500 Bazalt double-ended heavy tube launch!
      duration = 4.6;
      baseLightIntensity = 22;
      lightFadeRate = 6.5;
      lightColor = 0xff8b2e;
      lightRange = 64;

      // Blinding forward muzzle orange-white flame jet
      for (let i = 0; i < 2; i++) {
        const fc = makeFlameCard(tex.flame, 2.4, 6.2, 0xffcc62, 0.96, 1.45);
        fc.mesh.position.set(0, 2.5, 0);
        fc.mesh.rotation.y = (i * Math.PI) / 2;
        group.add(fc.mesh);
        flames.push(fc);
      }
      // Violent rear tube backblast flame out the back (-6.7 units along tube axis!)
      for (let i = 0; i < 2; i++) {
        const bc = makeFlameCard(tex.flame, 2.1, 5.4, 0xff8e36, 0.92, 1.35);
        bc.mesh.position.set(0, -8.8, 0);
        bc.mesh.rotation.z = Math.PI;
        bc.mesh.rotation.y = (i * Math.PI) / 2;
        group.add(bc.mesh);
        flames.push(bc);
      }

      const count = dl >= 3 ? 20 : dl >= 2 ? 14 : 9;
      for (let i = 0; i < count; i++) {
        const isRear = i >= Math.floor(count * 0.42);
        const a = (i / count) * Math.PI * 2;
        const pos = new THREE.Vector3(
          Math.sin(a) * 0.35,
          isRear ? -6.9 - hash1(i) * 0.9 : 0.4 + hash1(i) * 0.8,
          Math.cos(a) * 0.35,
        );
        const vel = isRear
          ? new THREE.Vector3(Math.sin(a) * 2.2, -5.0 - hash1(i + 3) * 2.8, Math.cos(a) * 2.2)
          : new THREE.Vector3(Math.sin(a) * 1.4, 2.6 + hash1(i + 7) * 2.2, Math.cos(a) * 1.4);
        const puff = makeSmokePuff(
          tex.smoke,
          isRear ? 2.5 : 2.2,
          isRear ? 0x62666b : 0xd0d4d8,
          pos,
          vel,
          0.6,
          1.75,
          isRear ? 0.56 : 0.44,
          i * 0.19,
        );
        group.add(puff.mesh);
        smokes.push(puff);
      }

      // Physics-animated flying & tumbling off-white P-500 nose blast cap!
      const { sharedCapBodyGeo, sharedCapRimGeo, sharedCapMat, sharedCapRimMat } = getCapAssets();
      const capGroup = new THREE.Group();
      const capBody = new THREE.Mesh(sharedCapBodyGeo, sharedCapMat);
      const capRim = new THREE.Mesh(sharedCapRimGeo, sharedCapRimMat);
      capRim.rotation.x = Math.PI * 0.5;
      capGroup.add(capBody, capRim);
      capGroup.position.set(0, 0.25, 0);
      group.add(capGroup);
      // Launch cap forward/upward in container local coords (transformed out gently)
      cap = {
        group: capGroup,
        vel: new THREE.Vector3((hash1(spec.origin.x) - 0.5) * 4.5, 9.5 + hash1(spec.origin.z) * 2.5, (hash1(spec.origin.y) - 0.5) * 4.0),
        angVel: new THREE.Vector3(6.5, 4.2, -5.8),
      };

      options.onEmitGpuParticles?.(spec.origin, "flare", dl >= 3 ? 220 : 140, 4.2);
      options.onEmitGpuParticles?.(spec.origin.clone().addScaledVector(dir, -6.7), "debris", dl >= 3 ? 160 : 90, 3.8);
    }

    const light = new THREE.PointLight(lightColor, baseLightIntensity, lightRange, 1.4);
    light.position.set(0, spec.kind === "mk10-rail" ? -1.4 : 0.8, 0);
    group.add(light);

    scene.add(group);
    effects.push({
      kind: spec.kind,
      group,
      age: 0,
      duration,
      flames,
      smokes,
      ring,
      light,
      baseLightIntensity,
      lightFadeRate,
      cap,
    });
  };

  const update = (dt: number) => {
    const safeDt = Math.max(0, Math.min(0.1, dt));
    for (let i = effects.length - 1; i >= 0; i--) {
      const fx = effects[i];
      fx.age += safeDt;
      const t = fx.age;

      // Flickering fast-decay rocket core plumes
      for (let f = 0; f < fx.flames.length; f++) {
        const fc = fx.flames[f];
        const op = Math.max(0, fc.baseOpacity * (1 - t * fc.fadeRate));
        (fc.mesh.material as THREE.MeshBasicMaterial).opacity = op;
        fc.mesh.visible = op > 0.01;
        const flick = 0.85 + Math.sin(t * 42 + f * 2.1) * 0.16;
        fc.mesh.scale.set(
          fc.baseScale.x * (0.9 + t * 0.65) * flick,
          fc.baseScale.y * Math.max(0.15, 1 - t * (fc.fadeRate * 0.45)),
          1,
        );
      }

      // Expanding 360° VLS deck smoke shock ring
      if (fx.ring) {
        const rt = Math.min(1, t / 1.45);
        const sc = 1 + rt * 5.2;
        fx.ring.scale.set(sc, sc, 1);
        (fx.ring.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.84 * (1 - rt * rt));
        fx.ring.visible = rt < 1;
      }

      // Soft expanding exhaust clouds
      for (const p of fx.smokes) {
        p.mesh.position.addScaledVector(p.vel, safeDt);
        p.vel.multiplyScalar(Math.max(0.8, 1 - safeDt * 1.4));
        const life = t / fx.duration;
        const sc = p.baseScale + t * p.growRate;
        p.mesh.scale.setScalar(sc);
        p.mesh.rotation.z += p.rotSpeed * safeDt;
        (p.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, p.baseOpacity * (1 - life));
      }

      // Tumbling white P-500 Bazalt blast cap physics
      if (fx.cap) {
        fx.cap.vel.y -= 9.8 * safeDt * 0.65;
        fx.cap.group.position.addScaledVector(fx.cap.vel, safeDt);
        fx.cap.group.rotation.x += fx.cap.angVel.x * safeDt;
        fx.cap.group.rotation.y += fx.cap.angVel.y * safeDt;
        fx.cap.group.rotation.z += fx.cap.angVel.z * safeDt;
      }

      fx.light.intensity = Math.max(0, fx.baseLightIntensity - t * fx.lightFadeRate);

      if (t >= fx.duration) {
        scene.remove(fx.group);
        disposeTempObject(fx.group);
        effects.splice(i, 1);
      }
    }
  };

  const clear = () => {
    while (effects.length > 0) {
      const fx = effects.pop()!;
      scene.remove(fx.group);
      disposeTempObject(fx.group);
    }
  };

  return {
    get activeCount() {
      return effects.length;
    },
    spawn,
    update,
    clear,
    dispose: clear,
  };
}
