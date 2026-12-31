import * as THREE from "three";
import { getShipDetailProfile } from "../models/ship-detail-config.js";

export type SurfaceFinish =
  | "painted-metal"
  | "hull-side"
  | "hull-boot-wet"
  | "dark-metal"
  | "weather-deck"
  | "missile-skin"
  | "charred-metal"
  | "burnt-interior";

interface FinishSettings {
  seed: number;
  grain: number;
  seam: number;
  normalStrength: number;
  wrapT: THREE.Wrapping;
}

const settings: Record<SurfaceFinish, FinishSettings> = {
  "painted-metal": { seed: 11, grain: 0.11, seam: 0.15, normalStrength: 2.6, wrapT: THREE.RepeatWrapping },
  "hull-side": { seed: 17, grain: 0.12, seam: 0.16, normalStrength: 3.1, wrapT: THREE.ClampToEdgeWrapping },
  "hull-boot-wet": { seed: 29, grain: 0.09, seam: 0.08, normalStrength: 2.1, wrapT: THREE.ClampToEdgeWrapping },
  "dark-metal": { seed: 23, grain: 0.15, seam: 0.12, normalStrength: 2.8, wrapT: THREE.RepeatWrapping },
  "weather-deck": { seed: 37, grain: 0.22, seam: 0.20, normalStrength: 3.4, wrapT: THREE.RepeatWrapping },
  "missile-skin": { seed: 53, grain: 0.07, seam: 0.10, normalStrength: 1.65, wrapT: THREE.RepeatWrapping },
  "charred-metal": { seed: 71, grain: 0.34, seam: 0.26, normalStrength: 3.8, wrapT: THREE.RepeatWrapping },
  "burnt-interior": { seed: 89, grain: 0.42, seam: 0.32, normalStrength: 4.2, wrapT: THREE.RepeatWrapping },
};

const mapCache = new Map<
  string,
  { colorMap: THREE.DataTexture; roughnessMap: THREE.DataTexture; normalMap: THREE.DataTexture }
>();

function hash2i(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

/** Seamless periodic bilinear value noise in [0, 1]. */
function periodicNoise2D(u: number, v: number, periodX: number, periodY: number, seed: number): number {
  const x = u * periodX;
  const y = v * periodY;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const wrap = (n: number, p: number) => ((n % p) + p) % p;
  const ix0 = wrap(x0, periodX);
  const iy0 = wrap(y0, periodY);
  const ix1 = wrap(x0 + 1, periodX);
  const iy1 = wrap(y0 + 1, periodY);
  const a = hash2i(ix0, iy0, seed);
  const b = hash2i(ix1, iy0, seed);
  const c = hash2i(ix0, iy1, seed);
  const d = hash2i(ix1, iy1, seed);
  const ab = a + (b - a) * sx;
  const cd = c + (d - c) * sx;
  return ab + (cd - ab) * sy;
}

function periodicFbm(u: number, v: number, baseFreqX: number, baseFreqY: number, seed: number): number {
  let sum = 0;
  let amp = 0.52;
  let norm = 0;
  let fx = baseFreqX;
  let fy = baseFreqY;
  for (let i = 0; i < 4; i++) {
    sum += periodicNoise2D(u, v, fx, fy, seed + i * 31) * amp;
    norm += amp;
    fx *= 2;
    fy *= 2;
    amp *= 0.5;
  }
  return sum / norm;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Staggered welded steel plate height + subtle oil-canning frame pillowing. */
function plateMetrics(u: number, v: number, cols: number, rows: number, seed: number) {
  const ry = v * rows;
  const row = Math.floor(ry);
  const py = ry - row;
  const stagger = (row % 2) * 0.5;
  const rx = (u * cols + stagger) % cols;
  const col = Math.floor(rx);
  const px = rx - col;

  // Welded seam groove (soft bevel edge, looks sharp at 512/1024 without aliasing)
  const edgeX = Math.min(px, 1 - px) * 2;
  const edgeY = Math.min(py, 1 - py) * 2;
  const seamX = 1 - smoothstep(0.0, 0.055, edgeX);
  const seamY = 1 - smoothstep(0.0, 0.075, edgeY);
  const seam = Math.max(seamX, seamY);

  // Welded armor oil-canning pillowing (subtle inward sag between internal ribs/frames)
  const pillowX = Math.sin(px * Math.PI);
  const pillowY = Math.sin(py * Math.PI);
  const subRib = Math.sin(px * Math.PI * 2);
  const oilCan = pillowX * pillowY * 0.036 + subRib * pillowY * 0.014;

  // Tiny subtle rivets/weld beads near edges
  const rivet =
    (Math.abs(px - 0.055) < 0.016 || Math.abs(px - 0.945) < 0.016) && Math.abs((py * 6) % 1 - 0.5) < 0.14
      ? 0.042
      : 0;

  const plateTone = (hash2i(col % cols, row % rows, seed + 41) - 0.5) * 0.065;
  return { seam, oilCan, rivet, plateTone, col, row, px, py };
}

function heightAt(finishName: SurfaceFinish, u: number, v: number, finish: FinishSettings): number {
  const wu = ((u % 1) + 1) % 1;
  const wv = finish.wrapT === THREE.ClampToEdgeWrapping ? THREE.MathUtils.clamp(v, 0, 1) : ((v % 1) + 1) % 1;
  const n = periodicFbm(wu, wv, 8, 8, finish.seed);
  const fine = periodicNoise2D(wu, wv, 48, 48, finish.seed + 101);

  if (finishName === "hull-side") {
    const pm = plateMetrics(wu, wv, 6, 8, finish.seed);
    // Faint vertical armor strake weld line + stronger plate oil-canning below sheer
    const freeboardWeight = smoothstep(0.2, 0.42, wv);
    const sheerEdge = smoothstep(0.955, 0.99, wv) * 0.06;
    const scupperPort =
      wv > 0.855 && wv < 0.905 && Math.abs(((wu * 6) % 1) - 0.5) < 0.022 ? -0.065 : 0;
    return (
      (n - 0.5) * finish.grain * 0.85 +
      (fine - 0.5) * 0.032 -
      pm.seam * finish.seam * 0.58 +
      pm.oilCan * (0.45 + 0.85 * freeboardWeight) +
      pm.rivet * 0.42 +
      sheerEdge +
      scupperPort
    );
  }

  if (finishName === "hull-boot-wet") {
    const waveLine = periodicFbm(wu, wv, 10, 4, finish.seed + 13);
    const pm = plateMetrics(wu, wv, 6, 2, finish.seed);
    return (n - 0.5) * finish.grain + (waveLine - 0.5) * 0.06 - pm.seam * finish.seam * 0.65 + pm.oilCan * 0.6;
  }

  if (finishName === "painted-metal") {
    const pm = plateMetrics(wu, wv, 4, 8, finish.seed);
    return (
      (n - 0.5) * finish.grain +
      (fine - 0.5) * 0.03 -
      pm.seam * finish.seam * 0.72 +
      pm.oilCan * 0.85 +
      pm.rivet * 0.65
    );
  }

  if (finishName === "weather-deck") {
    const pm = plateMetrics(wu, wv, 8, 6, finish.seed);
    const grit = (periodicNoise2D(wu, wv, 96, 96, finish.seed + 77) - 0.5) * 0.14;
    const diamond = (Math.sin((wu + wv) * Math.PI * 64) * Math.sin((wu - wv) * Math.PI * 64)) * 0.025;
    const padeye =
      Math.hypot(((wu * 4) % 1) - 0.5, ((wv * 4) % 1) - 0.5) < 0.04 ? 0.14 : 0;
    return (n - 0.5) * finish.grain * 0.8 + grit + diamond - pm.seam * finish.seam * 0.8 + padeye;
  }

  if (finishName === "dark-metal") {
    const rib = Math.sin(wv * Math.PI * 48) * 0.038;
    const pm = plateMetrics(wu, wv, 8, 4, finish.seed);
    return (n - 0.5) * finish.grain + (fine - 0.5) * 0.035 + rib - pm.seam * finish.seam * 0.75;
  }

  if (finishName === "charred-metal") {
    const pit = Math.pow(periodicNoise2D(wu, wv, 24, 24, finish.seed + 31), 3) * -0.42;
    const blister = Math.sin(wu * Math.PI * 22 + n * 4.5) * Math.cos(wv * Math.PI * 20 - n * 3.8) * 0.12;
    const crack = Math.abs(Math.sin((wu + wv * 0.7) * Math.PI * 14 + n * 2.2)) < 0.08 ? -0.2 : 0;
    return (n - 0.5) * finish.grain + pit + blister + crack;
  }

  if (finishName === "burnt-interior") {
    const rib = ((wu * 12) % 1) < 0.16 ? 0.24 : -0.07;
    const pipe = ((wv * 8) % 1) < 0.08 ? 0.16 : 0;
    return (n - 0.5) * finish.grain + rib + pipe;
  }

  // missile-skin
  const pm = plateMetrics(wu, wv, 8, 4, finish.seed);
  return (n - 0.5) * finish.grain + (fine - 0.5) * 0.018 - pm.seam * finish.seam * 0.65;
}

function buildMaps(finishName: SurfaceFinish, size: 256 | 512 | 1024) {
  const finish = settings[finishName];
  const color = new Uint8Array(size * size * 4);
  const roughness = new Uint8Array(size * size * 4);
  const normal = new Uint8Array(size * size * 4);
  const du = 1 / size;
  const dv = 1 / size;
  const scaleFactor = size / 256;

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) * dv;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) * du;
      const offset = (y * size + x) * 4;
      const h = heightAt(finishName, u, v, finish);
      const dx =
        (heightAt(finishName, u + du, v, finish) - heightAt(finishName, u - du, v, finish)) *
        finish.normalStrength *
        (0.85 + 0.25 * Math.log2(scaleFactor + 1));
      const dy =
        (heightAt(finishName, u, v + dv, finish) - heightAt(finishName, u, v - dv, finish)) *
        finish.normalStrength *
        (0.85 + 0.25 * Math.log2(scaleFactor + 1));
      const invLen = 1 / Math.hypot(-dx, -dy, 1);
      const nx = -dx * invLen;
      const ny = -dy * invLen;
      const nz = invLen;

      const broadTone = periodicFbm(u, v, 4, 4, finish.seed + 7);
      const streakSeed = periodicNoise2D(u, 0.25, 24, 2, finish.seed + 91);
      const salt = periodicFbm(u, v, 10, 6, finish.seed + 133);

      let r = 0.94;
      let g = 0.94;
      let b = 0.93;
      let rough = 0.62;

      if (finishName === "hull-side") {
        const pm = plateMetrics(u, v, 6, 8, finish.seed);
        // v = 0 near keel, v = 1 at deck sheer
        const wetLineNoise = (periodicFbm(u, 0.1, 8, 2, finish.seed + 55) - 0.5) * 0.045;
        const wetMask = 1 - smoothstep(0.18 + wetLineNoise, 0.30 + wetLineNoise, v);
        const saltBand = Math.exp(-Math.pow((v - (0.31 + wetLineNoise)) / 0.085, 2)) * (0.45 + 0.55 * salt);
        // Soft, realistic brown-rust drips from upper scuppers (never harsh black vertical stripes)
        const scupperAlign = Math.exp(-Math.pow((((u * 6) % 1) - 0.5) / 0.03, 2));
        const rustDrip =
          scupperAlign *
          smoothstep(0.68, 0.88, v) *
          (1 - smoothstep(0.88, 0.92, v)) *
          Math.max(0, streakSeed - 0.48) *
          0.55;
        const randomStreak =
          Math.max(0, streakSeed - 0.74) * Math.exp(-Math.pow((1 - v) / 0.28, 1.5)) * 0.36;
        const sheerAO = 1 - smoothstep(0.95, 1.0, v) * 0.06;
        const seamDark = pm.seam * 0.052;

        const base = THREE.MathUtils.clamp(
          (0.96 + pm.plateTone + (broadTone - 0.5) * 0.075 - randomStreak * 0.09 - seamDark) * sheerAO +
            saltBand * 0.05,
          0.62,
          1.0,
        );
        // Dark wet steel near waterline + subtle warm rust drips near scuppers
        const wetDark = 1 - wetMask * 0.38;
        r = THREE.MathUtils.clamp((base + rustDrip * 0.18) * wetDark, 0, 1);
        g = THREE.MathUtils.clamp((base - rustDrip * 0.07 + wetMask * 0.01) * wetDark, 0, 1);
        b = THREE.MathUtils.clamp((base - 0.012 - rustDrip * 0.19 + saltBand * 0.02 + wetMask * 0.03) * wetDark, 0, 1);

        // Wet waterline glossy sheen (0.20..0.32), matte salt spray band (0.72), painted armor (0.50..0.64)
        const baseRough = 0.54 + h * 1.1 + randomStreak * 0.16 + rustDrip * 0.24 + saltBand * 0.18 + pm.seam * 0.12;
        rough = THREE.MathUtils.clamp(THREE.MathUtils.lerp(baseRough, 0.22 + (broadTone - 0.5) * 0.08, wetMask), 0.18, 0.96);
      } else if (finishName === "hull-boot-wet") {
        const algae = Math.max(0, 1 - v * 1.8) * (0.4 + 0.6 * broadTone);
        const base = THREE.MathUtils.clamp(0.76 + (broadTone - 0.5) * 0.14 - algae * 0.18, 0.42, 0.94);
        r = THREE.MathUtils.clamp(base * 0.92, 0, 1);
        g = THREE.MathUtils.clamp(base * (0.95 + algae * 0.08), 0, 1);
        b = THREE.MathUtils.clamp(base * 0.96, 0, 1);
        rough = THREE.MathUtils.clamp(0.24 + (1 - v) * -0.06 + (broadTone - 0.5) * 0.12, 0.14, 0.52);
      } else if (finishName === "painted-metal") {
        const pm = plateMetrics(u, v, 4, 8, finish.seed);
        const bottomAO = smoothstep(0.0, 0.08, v) * 0.06 + 0.94;
        const randomStreak = Math.max(0, streakSeed - 0.72) * Math.exp(-((v * 2.5) % 1) * 1.4) * 0.35;
        const rustSpot = Math.max(0, periodicFbm(u, v, 12, 12, finish.seed + 151) - 0.76) * 1.45;
        const base = THREE.MathUtils.clamp(
          (0.96 + pm.plateTone + (broadTone - 0.5) * 0.07 - randomStreak * 0.06 - pm.seam * 0.065) * bottomAO +
            (salt > 0.72 ? 0.025 : 0),
          0.68,
          1.0,
        );
        r = THREE.MathUtils.clamp(base + rustSpot * 0.11, 0, 1);
        g = THREE.MathUtils.clamp(base - rustSpot * 0.06, 0, 1);
        b = THREE.MathUtils.clamp(base - 0.012 - rustSpot * 0.14, 0, 1);
        rough = THREE.MathUtils.clamp(0.55 + h * 1.05 + randomStreak * 0.15 + rustSpot * 0.22 + pm.seam * 0.12, 0.28, 0.96);
      } else if (finishName === "weather-deck") {
        const pm = plateMetrics(u, v, 8, 6, finish.seed);
        const walkwayWear = Math.exp(-Math.pow((v - 0.5) / 0.22, 2)) * 0.075;
        const base = THREE.MathUtils.clamp(
          0.86 + (broadTone - 0.5) * 0.09 + walkwayWear - pm.seam * 0.085 + (salt > 0.75 ? 0.03 : 0),
          0.64,
          0.99,
        );
        r = base;
        g = base * 0.985;
        b = base * 0.965;
        rough = THREE.MathUtils.clamp(0.84 + h * 0.85 - walkwayWear * 1.5, 0.45, 0.98);
      } else if (finishName === "dark-metal") {
        const pm = plateMetrics(u, v, 8, 4, finish.seed);
        const base = THREE.MathUtils.clamp(0.9 + (broadTone - 0.5) * 0.1 - pm.seam * 0.08, 0.68, 1.0);
        r = base;
        g = base;
        b = base * 1.02;
        rough = THREE.MathUtils.clamp(0.48 + h * 1.15 + (salt > 0.76 ? 0.12 : 0), 0.22, 0.92);
      } else if (finishName === "charred-metal") {
        const rustMask = Math.max(0, broadTone - 0.48) * 1.3;
        const soot = THREE.MathUtils.clamp(0.24 + (broadTone - 0.5) * 0.18 - h * 0.25, 0.08, 0.44);
        r = THREE.MathUtils.clamp(soot + rustMask * 0.28, 0, 1);
        g = THREE.MathUtils.clamp(soot * 0.86 + rustMask * 0.08, 0, 1);
        b = THREE.MathUtils.clamp(soot * 0.78, 0, 1);
        rough = THREE.MathUtils.clamp(0.88 + (broadTone - 0.5) * 0.18, 0.65, 1.0);
      } else if (finishName === "burnt-interior") {
        const ribTone = ((u * 12) % 1) < 0.16 ? 0.28 : 0.11;
        const soot = THREE.MathUtils.clamp(ribTone + (broadTone - 0.5) * 0.12, 0.05, 0.4);
        r = soot * 1.08;
        g = soot * 0.82;
        b = soot * 0.72;
        rough = THREE.MathUtils.clamp(0.9 + (broadTone - 0.5) * 0.12, 0.72, 1.0);
      } else {
        const band = ((v * 4) % 1) < 0.04 ? -0.11 : 0;
        const base = THREE.MathUtils.clamp(0.96 + (broadTone - 0.5) * 0.05 + band, 0.74, 1.0);
        r = base;
        g = base;
        b = base;
        rough = THREE.MathUtils.clamp(0.42 + h * 0.85, 0.22, 0.82);
      }

      roughness[offset] = roughness[offset + 1] = roughness[offset + 2] = Math.round(rough * 255);
      roughness[offset + 3] = 255;
      color[offset] = Math.round(r * 255);
      color[offset + 1] = Math.round(g * 255);
      color[offset + 2] = Math.round(b * 255);
      color[offset + 3] = 255;
      normal[offset] = Math.round((nx * 0.5 + 0.5) * 255);
      normal[offset + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normal[offset + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normal[offset + 3] = 255;
    }
  }

  const colorMap = new THREE.DataTexture(color, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  const roughnessMap = new THREE.DataTexture(roughness, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  const normalMap = new THREE.DataTexture(normal, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  for (const texture of [colorMap, roughnessMap, normalMap]) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = finish.wrapT;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = true;
    texture.colorSpace = THREE.NoColorSpace;
    texture.needsUpdate = true;
  }
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.name = `${finishName}-${size}-color`;
  roughnessMap.name = `${finishName}-${size}-roughness`;
  normalMap.name = `${finishName}-${size}-normal`;
  return { colorMap, roughnessMap, normalMap };
}

export interface SurfaceDetailOptions {
  resolution?: 256 | 512 | 1024 | 2048;
  anisotropy?: number;
}

export function applySurfaceDetail(
  material: THREE.MeshStandardMaterial,
  finish: SurfaceFinish,
  normalScale = 0.34,
  options?: SurfaceDetailOptions,
) {
  const profile = getShipDetailProfile();
  const reqRes = options?.resolution ?? profile.textureResolution;
  const resolution: 256 | 512 | 1024 = reqRes === 2048 ? 1024 : reqRes;
  const anisotropy = options?.anisotropy ?? profile.textureAnisotropy;
  const key = `${finish}:${resolution}`;
  let maps = mapCache.get(key);
  if (!maps) {
    maps = buildMaps(finish, resolution);
    mapCache.set(key, maps);
  }
  maps.colorMap.anisotropy = Math.max(maps.colorMap.anisotropy, anisotropy);
  maps.normalMap.anisotropy = Math.max(maps.normalMap.anisotropy, anisotropy);
  maps.roughnessMap.anisotropy = Math.max(maps.roughnessMap.anisotropy, anisotropy);
  material.map = maps.colorMap;
  material.roughnessMap = maps.roughnessMap;
  material.normalMap = maps.normalMap;
  material.normalScale.setScalar(normalScale);
  material.needsUpdate = true;
  return material;
}
