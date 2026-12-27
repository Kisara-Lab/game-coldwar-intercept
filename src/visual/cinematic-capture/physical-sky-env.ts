import * as THREE from "three";
import type { CaptureSkyMood } from "./types";

export interface PhysicalSkyEnvOptions {
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  sunIntensity: number;
  isNightOrTwilight: boolean;
  mood?: CaptureSkyMood;
  cloudDensity?: number;
}

export interface SkyMoodPalette {
  zenith: THREE.Vector3;
  midSky: THREE.Vector3;
  horizon: THREE.Vector3;
  sunColor: THREE.Vector3;
  cloudDark: THREE.Vector3;
  cloudLit: THREE.Vector3;
  seaBounce: THREE.Vector3;
  seaRelightTint: THREE.Vector3;
  horizonHaze: THREE.Vector3;
  godRaysColor: THREE.Vector3;
  sunDiskStrength: number;
  mieStrength: number;
  haloStrength: number;
}

function hash2(ix: number, iy: number): number {
  const s = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number, octaves = 5): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(x * freq, y * freq) * amp;
    norm += amp;
    freq *= 2.07;
    amp *= 0.5;
  }
  return sum / Math.max(0.001, norm);
}

export function getSkyMoodPalette(mood: CaptureSkyMood, elevationDeg: number): SkyMoodPalette {
  switch (mood) {
    case "golden-afternoon":
      return {
        zenith: new THREE.Vector3(0.032, 0.135, 0.48),
        midSky: new THREE.Vector3(0.11, 0.28, 0.62),
        horizon: new THREE.Vector3(0.56, 0.44, 0.30),
        sunColor: new THREE.Vector3(1.0, 0.80, 0.48),
        cloudDark: new THREE.Vector3(0.24, 0.30, 0.42),
        cloudLit: new THREE.Vector3(1.0, 0.88, 0.66),
        seaBounce: new THREE.Vector3(0.035, 0.095, 0.165),
        seaRelightTint: new THREE.Vector3(0.92, 0.88, 0.80),
        horizonHaze: new THREE.Vector3(0.56, 0.44, 0.30),
        godRaysColor: new THREE.Vector3(1.0, 0.84, 0.54),
        sunDiskStrength: 24.0,
        mieStrength: 0.34,
        haloStrength: 1.5,
      };
    case "dusk":
      return {
        zenith: new THREE.Vector3(0.025, 0.032, 0.18),
        midSky: new THREE.Vector3(0.24, 0.075, 0.22),
        horizon: new THREE.Vector3(0.76, 0.24, 0.075),
        sunColor: new THREE.Vector3(1.0, 0.44, 0.14),
        cloudDark: new THREE.Vector3(0.075, 0.045, 0.115),
        cloudLit: new THREE.Vector3(1.0, 0.46, 0.16),
        seaBounce: new THREE.Vector3(0.038, 0.038, 0.09),
        seaRelightTint: new THREE.Vector3(0.58, 0.38, 0.52),
        horizonHaze: new THREE.Vector3(0.68, 0.24, 0.10),
        godRaysColor: new THREE.Vector3(1.0, 0.50, 0.20),
        sunDiskStrength: 26.0,
        mieStrength: 0.46,
        haloStrength: 1.9,
      };
    case "dawn":
      return {
        zenith: new THREE.Vector3(0.045, 0.115, 0.34),
        midSky: new THREE.Vector3(0.18, 0.22, 0.44),
        horizon: new THREE.Vector3(0.68, 0.40, 0.38),
        sunColor: new THREE.Vector3(1.0, 0.72, 0.56),
        cloudDark: new THREE.Vector3(0.18, 0.22, 0.36),
        cloudLit: new THREE.Vector3(0.98, 0.72, 0.60),
        seaBounce: new THREE.Vector3(0.045, 0.085, 0.155),
        seaRelightTint: new THREE.Vector3(0.76, 0.76, 0.94),
        horizonHaze: new THREE.Vector3(0.62, 0.39, 0.38),
        godRaysColor: new THREE.Vector3(1.0, 0.78, 0.64),
        sunDiskStrength: 20.0,
        mieStrength: 0.30,
        haloStrength: 1.3,
      };
    case "god-rays":
      return {
        zenith: new THREE.Vector3(0.022, 0.048, 0.115),
        midSky: new THREE.Vector3(0.065, 0.108, 0.185),
        horizon: new THREE.Vector3(0.32, 0.27, 0.22),
        sunColor: new THREE.Vector3(1.0, 0.86, 0.56),
        cloudDark: new THREE.Vector3(0.055, 0.072, 0.115),
        cloudLit: new THREE.Vector3(0.98, 0.86, 0.58),
        seaBounce: new THREE.Vector3(0.022, 0.048, 0.082),
        seaRelightTint: new THREE.Vector3(0.56, 0.60, 0.68),
        horizonHaze: new THREE.Vector3(0.31, 0.26, 0.22),
        godRaysColor: new THREE.Vector3(1.0, 0.86, 0.54),
        sunDiskStrength: 32.0,
        mieStrength: 0.42,
        haloStrength: 2.4,
      };
    default: {
      const daylight = THREE.MathUtils.smoothstep(elevationDeg, -8, 12);
      const z = new THREE.Vector3(0.012, 0.025, 0.065).lerp(new THREE.Vector3(0.048, 0.16, 0.52), daylight);
      const m = new THREE.Vector3(0.032, 0.055, 0.11).lerp(new THREE.Vector3(0.14, 0.28, 0.56), daylight);
      const h = new THREE.Vector3(0.055, 0.085, 0.145).lerp(new THREE.Vector3(0.34, 0.42, 0.52), daylight);
      return {
        zenith: z,
        midSky: m,
        horizon: h,
        sunColor: new THREE.Vector3(1.0, 0.92, 0.8),
        cloudDark: new THREE.Vector3(0.18, 0.22, 0.3),
        cloudLit: new THREE.Vector3(0.84, 0.82, 0.78),
        seaBounce: new THREE.Vector3(0.04, 0.105, 0.165),
        seaRelightTint: new THREE.Vector3(1, 1, 1),
        horizonHaze: h.clone(),
        godRaysColor: new THREE.Vector3(1.0, 0.9, 0.74),
        sunDiskStrength: 20.0,
        mieStrength: 0.22,
        haloStrength: 1.25,
      };
    }
  }
}

export function anglesDegToSunDirection(elevationDeg: number, azimuthDeg: number): THREE.Vector3 {
  const elevRad = THREE.MathUtils.degToRad(Math.max(-12, Math.min(88, elevationDeg)));
  const azimRad = THREE.MathUtils.degToRad(azimuthDeg);
  return new THREE.Vector3(
    Math.cos(elevRad) * Math.sin(azimRad),
    Math.sin(elevRad),
    Math.cos(elevRad) * Math.cos(azimRad),
  ).normalize();
}

/**
 * Generates a rich linear HDR FloatType equirectangular sky + smooth 5-octave FBM
 * volumetric cloud strata (soft density falloff, zero flat grey cutouts) + solar disk
 * + ocean bounce hemisphere for three-gpu-pathtracer.
 */
export function buildPhysicalSkyEnvTexture(opts: PhysicalSkyEnvOptions): THREE.DataTexture {
  const width = 512;
  const height = 256;
  const data = new Float32Array(width * height * 4);

  const mood: CaptureSkyMood = opts.mood ?? "auto";
  const pal = getSkyMoodPalette(mood, opts.sunElevationDeg);
  const sunDir = anglesDegToSunDirection(opts.sunElevationDeg, opts.sunAzimuthDeg);
  const intensityScale = Math.max(0.25, opts.sunIntensity);
  const cloudAmt = THREE.MathUtils.clamp(opts.cloudDensity ?? 0.45, 0, 1);

  const dir = new THREE.Vector3();
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const theta = (v - 0.5) * Math.PI;
    const cosTheta = Math.cos(theta);
    const sinTheta = Math.sin(theta);

    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const phi = (u - 0.5) * Math.PI * 2;
      dir.set(cosTheta * Math.sin(phi), sinTheta, cosTheta * Math.cos(phi));

      let r = 0;
      let g = 0;
      let b = 0;

      if (sinTheta >= 0) {
        // Rich 3-stop Rayleigh sky gradient
        const hToM = THREE.MathUtils.smoothstep(sinTheta, 0.0, 0.22);
        const mToZ = THREE.MathUtils.smoothstep(sinTheta, 0.14, 0.68);
        r = THREE.MathUtils.lerp(pal.horizon.x, pal.midSky.x, hToM);
        g = THREE.MathUtils.lerp(pal.horizon.y, pal.midSky.y, hToM);
        b = THREE.MathUtils.lerp(pal.horizon.z, pal.midSky.z, hToM);
        r = THREE.MathUtils.lerp(r, pal.zenith.x, mToZ);
        g = THREE.MathUtils.lerp(g, pal.zenith.y, mToZ);
        b = THREE.MathUtils.lerp(b, pal.zenith.z, mToZ);

        // Mie forward scattering + solar halo + crisp HDR solar disk
        const cosSun = Math.max(0, dir.dot(sunDir));
        const mieGlow = Math.pow(cosSun, 8) * pal.mieStrength * intensityScale;
        const innerHalo = Math.pow(cosSun, 120) * pal.haloStrength * intensityScale;
        const sunDisk = cosSun > 0.9992 ? pal.sunDiskStrength * intensityScale : 0.0;

        r += pal.sunColor.x * (mieGlow + innerHalo + sunDisk);
        g += pal.sunColor.y * (mieGlow + innerHalo + sunDisk);
        b += pal.sunColor.z * (mieGlow + innerHalo + sunDisk);

        // Smooth perspective-projected 5-octave FBM stratocumulus streaks (zero cutout blobs)
        if (cloudAmt > 0.02) {
          const projScale = 1.0 / Math.max(0.20, sinTheta + 0.16);
          // Stretch horizontally along wind axis for authentic cinematic cloud bands
          const cx = dir.x * projScale * 0.95 + 4.2;
          const cz = dir.z * projScale * 2.15 - 2.3;
          const nBase = fbm(cx, cz, 5);
          const nDetail = fbm(cx * 2.4 + nBase * 1.15 + 7.1, cz * 1.9 - nBase * 0.8 + 3.4, 4);
          const density = nBase * 0.68 + nDetail * 0.32;

          // Wide soft smoothstep avoids hard grey cookie-cutter silhouettes
          const lo = mood === "god-rays" ? 0.36 : 0.44 - cloudAmt * 0.16;
          const hi = lo + 0.36;
          let cloudMask = THREE.MathUtils.smoothstep(density, lo, hi);

          // Fade gracefully near horizon
          cloudMask *= THREE.MathUtils.smoothstep(sinTheta, 0.03, 0.22);

          // Beer-Lambert-like self-shadowing: sample density slightly toward sun
          const sdX = cx + sunDir.x * 0.32;
          const sdZ = cz + sunDir.z * 0.32;
          const sunDensity = fbm(sdX, sdZ, 3);
          const transmittance = Math.exp(-Math.max(0, sunDensity - lo) * (mood === "god-rays" ? 4.4 : 2.8));

          // Soft powdery backlit edge glow (eliminates crisp cutout rings on thick storm clouds)
          const thinEdge = Math.pow(Math.max(0, 1.0 - Math.min(1, cloudMask)), 0.85) * Math.min(1, cloudMask * 2.2);
          const silverLining = thinEdge * (0.24 + 0.95 * Math.pow(cosSun, 4));
          const lit = THREE.MathUtils.clamp(transmittance * (0.5 + 0.5 * Math.pow(cosSun, 2)) + silverLining, 0.10, 1.25);

          const cr = THREE.MathUtils.lerp(pal.cloudDark.x, pal.cloudLit.x, Math.min(1, lit));
          const cg = THREE.MathUtils.lerp(pal.cloudDark.y, pal.cloudLit.y, Math.min(1, lit));
          const cb = THREE.MathUtils.lerp(pal.cloudDark.z, pal.cloudLit.z, Math.min(1, lit));

          const maxOpacity = mood === "god-rays" ? 0.88 : mood === "dusk" ? 0.72 : 0.62;
          const blend = cloudMask * maxOpacity * (0.45 + 0.55 * cloudAmt);
          r = THREE.MathUtils.lerp(r, cr, blend);
          g = THREE.MathUtils.lerp(g, cg, blend);
          b = THREE.MathUtils.lerp(b, cb, blend);
        }
      } else {
        const bt = Math.pow(Math.min(1, -sinTheta), 0.42);
        r = THREE.MathUtils.lerp(pal.horizon.x * 0.45, pal.seaBounce.x, bt);
        g = THREE.MathUtils.lerp(pal.horizon.y * 0.46, pal.seaBounce.y, bt);
        b = THREE.MathUtils.lerp(pal.horizon.z * 0.50, pal.seaBounce.z, bt);
      }

      const idx = (y * width + x) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 1.0;
    }
  }

  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function sunDirectionToAnglesDeg(sunDir: THREE.Vector3): { elevationDeg: number; azimuthDeg: number } {
  const d = sunDir.clone().normalize();
  const elevationDeg = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)));
  const azimuthDeg = THREE.MathUtils.radToDeg(Math.atan2(d.x, d.z));
  return {
    elevationDeg: Math.round(elevationDeg),
    azimuthDeg: Math.round(azimuthDeg),
  };
}
