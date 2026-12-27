import * as THREE from "three";

export type SurfaceFinish =
  | "painted-metal"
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
  size: number;
}

const settings: Record<SurfaceFinish, FinishSettings> = {
  "painted-metal": { seed: 11, grain: 0.12, seam: 0.16, normalStrength: 2.35, size: 256 },
  "dark-metal": { seed: 23, grain: 0.18, seam: 0.12, normalStrength: 2.6, size: 256 },
  "weather-deck": { seed: 37, grain: 0.24, seam: 0.22, normalStrength: 3.1, size: 256 },
  "missile-skin": { seed: 53, grain: 0.08, seam: 0.11, normalStrength: 1.55, size: 256 },
  "charred-metal": { seed: 71, grain: 0.34, seam: 0.26, normalStrength: 3.8, size: 256 },
  "burnt-interior": { seed: 89, grain: 0.42, seam: 0.32, normalStrength: 4.2, size: 256 },
};

const mapCache = new Map<
  SurfaceFinish,
  { colorMap: THREE.DataTexture; roughnessMap: THREE.DataTexture; normalMap: THREE.DataTexture }
>();

function hash(x: number, y: number, seed: number) {
  const value = Math.sin(x * 12.9898 + y * 78.233 + seed * 17.17) * 43758.5453;
  return value - Math.floor(value);
}

function fbmNoise(x: number, y: number, seed: number) {
  const fine = hash(x, y, seed);
  const mid = hash(Math.floor(x / 3), Math.floor(y / 3), seed + 7);
  const broad = hash(Math.floor(x / 12), Math.floor(y / 12), seed + 19);
  return fine * 0.42 + mid * 0.34 + broad * 0.24;
}

function heightAt(finishName: SurfaceFinish, x: number, y: number, finish: FinishSettings, size: number) {
  const wx = (x + size) % size;
  const wy = (y + size) % size;
  const n = fbmNoise(wx, wy, finish.seed);

  if (finishName === "painted-metal") {
    // Staggered welded steel armor plates with corner rivets & recessed vertical seams.
    const row = Math.floor(wy / 32);
    const staggerX = (wx + (row % 2) * 32) % 64;
    const plateY = wy % 32;
    const seamX = staggerX === 0 || staggerX === 63 ? -finish.seam : 0;
    const seamY = plateY === 0 || plateY === 31 ? -finish.seam * 0.85 : 0;
    const rivet =
      (staggerX === 3 || staggerX === 60) && (plateY % 8 === 4)
        ? 0.09
        : (plateY === 3 || plateY === 28) && (staggerX % 12 === 6)
          ? 0.08
          : 0;
    const plateStep = (hash(Math.floor((wx + (row % 2) * 32) / 64), row, finish.seed + 41) - 0.5) * 0.05;
    return (n - 0.5) * finish.grain + seamX + seamY + rivet + plateStep;
  }

  if (finishName === "weather-deck") {
    // Non-skid grit + rectangular deck plate seams + raised padeye dots.
    const seamX = wx % 32 === 0 ? -finish.seam : 0;
    const seamY = wy % 48 === 0 ? -finish.seam * 0.85 : 0;
    const diamond = ((wx + wy) % 4 === 0 || (wx - wy + size) % 4 === 0) ? 0.055 : -0.025;
    const padeye = wx % 64 === 16 && wy % 64 === 16 ? 0.18 : 0;
    return (n - 0.5) * finish.grain + diamond + seamX + seamY + padeye;
  }

  if (finishName === "dark-metal") {
    // Machinery gunmetal with subtle louver ribbing & bolt strips.
    const rib = wy % 8 === 0 ? -0.1 : wy % 8 === 1 ? 0.05 : 0;
    const seamX = wx % 32 === 0 ? -finish.seam : 0;
    return (n - 0.5) * finish.grain + rib + seamX;
  }

  if (finishName === "charred-metal") {
    // Blistered warped carbonized steel with jagged blast pits.
    const pit = Math.pow(hash(Math.floor(wx / 5), Math.floor(wy / 5), finish.seed + 31), 3) * -0.45;
    const blister = Math.sin(wx * 0.28 + n * 4.5) * Math.cos(wy * 0.26 - n * 3.8) * 0.14;
    const crack = Math.abs(Math.sin((wx + wy * 0.7) * 0.15 + n * 2.2)) < 0.055 ? -0.22 : 0;
    return (n - 0.5) * finish.grain + pit + blister + crack;
  }

  if (finishName === "burnt-interior") {
    // Exposed vertical frame ribs & soot-darkened bulkhead cavities.
    const rib = wx % 24 < 4 ? 0.26 : -0.08;
    const pipe = wy % 36 < 3 ? 0.18 : 0;
    return (n - 0.5) * finish.grain + rib + pipe;
  }

  // missile-skin
  const seamX = wx % 32 === 0 ? -finish.seam : 0;
  const seamY = wy % 64 === 0 ? -finish.seam * 0.75 : 0;
  return (n - 0.5) * finish.grain + seamX + seamY;
}

function buildMaps(finishName: SurfaceFinish) {
  const finish = settings[finishName];
  const size = finish.size;
  const color = new Uint8Array(size * size * 4);
  const roughness = new Uint8Array(size * size * 4);
  const normal = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const offset = (y * size + x) * 4;
      const height = heightAt(finishName, x, y, finish, size);
      const dx =
        (heightAt(finishName, x + 1, y, finish, size) -
          heightAt(finishName, x - 1, y, finish, size)) *
        finish.normalStrength;
      const dy =
        (heightAt(finishName, x, y + 1, finish, size) -
          heightAt(finishName, x, y - 1, finish, size)) *
        finish.normalStrength;
      const vector = new THREE.Vector3(-dx, -dy, 1).normalize();

      const row = Math.floor(y / 32);
      const plateVar =
        finishName === "painted-metal"
          ? (hash(Math.floor((x + (row % 2) * 32) / 64), row, finish.seed + 41) - 0.5) * 0.08
          : 0;
      const broadTone = hash(Math.floor(x / 8), Math.floor(y / 8), finish.seed + 7);
      const streak = hash(Math.floor(x / 4), 0, finish.seed + 91) * Math.exp(-((y % 128) / 36));
      const rustMask =
        finishName === "painted-metal"
          ? Math.max(0, hash(Math.floor(x / 6), Math.floor(y / 12), finish.seed + 151) - 0.84) * 3.0 * Math.exp(-((y % 64) / 22))
          : finishName === "charred-metal"
            ? Math.max(0, hash(Math.floor(x / 7), Math.floor(y / 7), finish.seed + 173) - 0.55) * 1.4
            : 0;
      const salt = hash(Math.floor(x / 12), Math.floor(y / 10), finish.seed + 133);

      let r = 0.94;
      let g = 0.94;
      let b = 0.93;
      let rough = 0.68;

      if (finishName === "painted-metal") {
        const base = THREE.MathUtils.clamp(
          0.95 + plateVar + (broadTone - 0.5) * 0.08 - streak * 0.065 + (salt > 0.9 ? 0.04 : 0),
          0.74,
          1.0,
        );
        r = THREE.MathUtils.clamp(base + rustMask * 0.14, 0, 1);
        g = THREE.MathUtils.clamp(base - rustMask * 0.08, 0, 1);
        b = THREE.MathUtils.clamp(base - 0.015 - rustMask * 0.18, 0, 1);
        rough = THREE.MathUtils.clamp(0.58 + height * 1.15 + streak * 0.18 + rustMask * 0.25, 0.28, 0.98);
      } else if (finishName === "weather-deck") {
        const wear = Math.exp(-Math.pow(((y % 128) - 64) / 26, 2)) * 0.07;
        const base = THREE.MathUtils.clamp(
          0.86 + (broadTone - 0.5) * 0.09 - streak * 0.04 + wear + (salt > 0.92 ? 0.03 : 0),
          0.7,
          0.98,
        );
        r = base;
        g = base * 0.985;
        b = base * 0.965;
        rough = THREE.MathUtils.clamp(0.84 + height * 0.95 - wear * 1.2, 0.48, 1.0);
      } else if (finishName === "dark-metal") {
        const base = THREE.MathUtils.clamp(0.9 + (broadTone - 0.5) * 0.1 - streak * 0.04, 0.72, 1.0);
        r = base;
        g = base;
        b = base * 1.01;
        rough = THREE.MathUtils.clamp(0.52 + height * 1.25 + (salt > 0.88 ? 0.14 : 0), 0.24, 0.95);
      } else if (finishName === "charred-metal") {
        const soot = THREE.MathUtils.clamp(0.24 + (broadTone - 0.5) * 0.18 - height * 0.25, 0.08, 0.44);
        r = THREE.MathUtils.clamp(soot + rustMask * 0.28, 0, 1);
        g = THREE.MathUtils.clamp(soot * 0.86 + rustMask * 0.08, 0, 1);
        b = THREE.MathUtils.clamp(soot * 0.78, 0, 1);
        rough = THREE.MathUtils.clamp(0.88 + (broadTone - 0.5) * 0.18, 0.65, 1.0);
      } else if (finishName === "burnt-interior") {
        const ribTone = x % 24 < 4 ? 0.28 : 0.11;
        const soot = THREE.MathUtils.clamp(ribTone + (broadTone - 0.5) * 0.12, 0.05, 0.4);
        r = soot * 1.08;
        g = soot * 0.82;
        b = soot * 0.72;
        rough = THREE.MathUtils.clamp(0.9 + (broadTone - 0.5) * 0.12, 0.72, 1.0);
      } else {
        const band = y % 64 < 3 ? -0.14 : 0;
        const base = THREE.MathUtils.clamp(0.96 + (broadTone - 0.5) * 0.05 + band, 0.74, 1.0);
        r = base;
        g = base;
        b = base;
        rough = THREE.MathUtils.clamp(0.45 + height * 0.9, 0.24, 0.85);
      }

      roughness[offset] = roughness[offset + 1] = roughness[offset + 2] = Math.round(rough * 255);
      roughness[offset + 3] = 255;
      color[offset] = Math.round(r * 255);
      color[offset + 1] = Math.round(g * 255);
      color[offset + 2] = Math.round(b * 255);
      color[offset + 3] = 255;
      normal[offset] = Math.round((vector.x * 0.5 + 0.5) * 255);
      normal[offset + 1] = Math.round((vector.y * 0.5 + 0.5) * 255);
      normal[offset + 2] = Math.round((vector.z * 0.5 + 0.5) * 255);
      normal[offset + 3] = 255;
    }
  }

  const colorMap = new THREE.DataTexture(color, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  const roughnessMap = new THREE.DataTexture(roughness, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  const normalMap = new THREE.DataTexture(normal, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  for (const texture of [colorMap, roughnessMap, normalMap]) {
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = true;
    texture.colorSpace = THREE.NoColorSpace;
    texture.needsUpdate = true;
  }
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.anisotropy = 8;
  colorMap.name = `${finishName}-color`;
  roughnessMap.name = `${finishName}-roughness`;
  normalMap.name = `${finishName}-normal`;
  return { colorMap, roughnessMap, normalMap };
}

export function applySurfaceDetail(
  material: THREE.MeshStandardMaterial,
  finish: SurfaceFinish,
  normalScale = 0.34,
) {
  let maps = mapCache.get(finish);
  if (!maps) {
    maps = buildMaps(finish);
    mapCache.set(finish, maps);
  }
  material.map = maps.colorMap;
  material.roughnessMap = maps.roughnessMap;
  material.normalMap = maps.normalMap;
  material.normalScale.setScalar(normalScale);
  material.needsUpdate = true;
  return material;
}
