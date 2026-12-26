import * as THREE from "three";

export interface PhysicalSkyEnvOptions {
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  sunIntensity: number;
  isNightOrTwilight: boolean;
  turbidity?: number;
}

/**
 * Generates a linear HDR FloatType equirectangular sky + solar disk + sea-bounce
 * environment texture for three-gpu-pathtracer. Real Monte Carlo rays sample the
 * bright solar disk for crisp/soft directional shadows and the azure sky dome /
 * deep ocean bounce hemisphere for authentic multi-bounce GI.
 */
export function buildPhysicalSkyEnvTexture(opts: PhysicalSkyEnvOptions): THREE.DataTexture {
  const width = 512;
  const height = 256;
  const data = new Float32Array(width * height * 4);

  const elevRad = THREE.MathUtils.degToRad(Math.max(-12, Math.min(88, opts.sunElevationDeg)));
  const azimRad = THREE.MathUtils.degToRad(opts.sunAzimuthDeg);
  const sunDir = new THREE.Vector3(
    Math.cos(elevRad) * Math.sin(azimRad),
    Math.sin(elevRad),
    Math.cos(elevRad) * Math.cos(azimRad),
  ).normalize();

  const horizonWarm = THREE.MathUtils.clamp(1.0 - Math.max(0, elevRad) / 0.55, 0, 1);
  const daylight = THREE.MathUtils.smoothstep(opts.sunElevationDeg, -8, 12);
  const intensityScale = Math.max(0.25, opts.sunIntensity);

  // Sky zenith / horizon / ocean bounce colors in balanced linear HDR (prevents horizon white-out)
  const zenithDay = new THREE.Vector3(0.055, 0.18, 0.56);
  const horizonDay = new THREE.Vector3(0.26 + horizonWarm * 0.24, 0.36 + horizonWarm * 0.08, 0.52 - horizonWarm * 0.14);
  const zenithNight = new THREE.Vector3(0.012, 0.025, 0.065);
  const horizonNight = new THREE.Vector3(0.055, 0.085, 0.145);
  const seaDay = new THREE.Vector3(0.04, 0.105, 0.165);
  const seaNight = new THREE.Vector3(0.008, 0.018, 0.032);

  const zenith = zenithNight.clone().lerp(zenithDay, daylight);
  const horizon = horizonNight.clone().lerp(horizonDay, daylight);
  const sea = seaNight.clone().lerp(seaDay, daylight);

  const sunColorDay = new THREE.Vector3(1.0, 0.9 - horizonWarm * 0.24, 0.78 - horizonWarm * 0.38);
  const sunColorNight = new THREE.Vector3(0.95, 0.58, 0.32);
  const sunColor = sunColorNight.clone().lerp(sunColorDay, daylight);

  const dir = new THREE.Vector3();
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    // v = 0 bottom (-pi/2), v = 1 top (+pi/2)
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
        const t = Math.pow(Math.max(0, sinTheta), 0.48);
        r = THREE.MathUtils.lerp(horizon.x, zenith.x, t);
        g = THREE.MathUtils.lerp(horizon.y, zenith.y, t);
        b = THREE.MathUtils.lerp(horizon.z, zenith.z, t);

        // Restrained Mie glow around the sun (preserves rich blue-gold sky gradient)
        const cosSun = Math.max(0, dir.dot(sunDir));
        const mieGlow = Math.pow(cosSun, 16) * 0.26 * (0.35 + horizonWarm * 0.85) * intensityScale;
        const innerHalo = Math.pow(cosSun, 160) * 1.45 * intensityScale;
        // High-energy physical solar disk (angular radius ~1.6 deg for soft pleasing penumbra)
        const sunDisk = cosSun > 0.9993 ? 22.0 * intensityScale : 0.0;

        r += sunColor.x * (mieGlow + innerHalo + sunDisk);
        g += sunColor.y * (mieGlow + innerHalo + sunDisk);
        b += sunColor.z * (mieGlow + innerHalo + sunDisk);

        // Subtle high-altitude cirrus streaks for richer metallic sky reflections
        const cloudUvX = dir.x / Math.max(0.18, sinTheta + 0.14);
        const cloudUvZ = dir.z / Math.max(0.18, sinTheta + 0.14);
        const band =
          Math.sin(cloudUvX * 1.45 + Math.cos(cloudUvZ * 0.85) * 1.1) *
          Math.cos(cloudUvZ * 1.1 - Math.sin(cloudUvX * 0.65) * 0.9);
        const cloudMask = THREE.MathUtils.smoothstep(band, 0.25, 0.88) * THREE.MathUtils.smoothstep(sinTheta, 0.05, 0.35);
        const cloudLight = (0.3 + 0.7 * Math.pow(cosSun, 4)) * (0.28 + 0.72 * daylight);
        r = THREE.MathUtils.lerp(r, sunColor.x * 0.74 * cloudLight + horizon.x * 0.35, cloudMask * 0.42);
        g = THREE.MathUtils.lerp(g, sunColor.y * 0.70 * cloudLight + horizon.y * 0.35, cloudMask * 0.42);
        b = THREE.MathUtils.lerp(b, sunColor.z * 0.66 * cloudLight + horizon.z * 0.35, cloudMask * 0.42);
      } else {
        // Sea bounce hemisphere (slightly brighter near horizon)
        const bt = Math.pow(Math.min(1, -sinTheta), 0.42);
        r = THREE.MathUtils.lerp(horizon.x * 0.38, sea.x, bt);
        g = THREE.MathUtils.lerp(horizon.y * 0.42, sea.y, bt);
        b = THREE.MathUtils.lerp(horizon.z * 0.46, sea.z, bt);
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
