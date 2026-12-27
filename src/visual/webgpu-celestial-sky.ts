import {
  ClampToEdgeWrapping,
  HalfFloatType,
  LinearFilter,
  NoColorSpace,
  RGBAFormat,
  RepeatWrapping,
  StorageTexture,
} from "three/webgpu";

const CELESTIAL_W = 2048;
const CELESTIAL_H = 1024;

export interface BrightStarEntry {
  readonly name: string;
  readonly raHours: number;
  readonly decDeg: number;
  readonly mag: number;
  readonly bv: number;
}

/**
 * Curated J2000 catalog of ~108 prominent northern-hemisphere & equatorial stars
 * (Ursa Minor, Big Dipper, Cassiopeia, Cygnus, Summer Triangle, Orion, Taurus/Pleiades,
 * Auriga, Perseus, Gemini, Bootes, Draco, Cepheus, Pegasus, Andromeda, Leo, Virgo, Canis Major/Minor, Scorpius).
 */
export const NORTHERN_BRIGHT_STARS: readonly BrightStarEntry[] = [
  // Ursa Minor (Polaris at ~62°N due north)
  { name: "Polaris", raHours: 2.530, decDeg: 89.264, mag: 1.98, bv: 0.60 },
  { name: "Kochab", raHours: 14.845, decDeg: 74.156, mag: 2.07, bv: 1.47 },
  { name: "Pherkad", raHours: 15.345, decDeg: 71.834, mag: 3.00, bv: 0.05 },
  { name: "Yildun", raHours: 17.537, decDeg: 86.586, mag: 4.35, bv: 0.02 },
  { name: "Urodelus", raHours: 16.766, decDeg: 82.037, mag: 4.21, bv: 0.90 },
  { name: "Zeta UMi", raHours: 15.734, decDeg: 77.795, mag: 4.29, bv: 0.04 },
  { name: "Eta UMi", raHours: 16.292, decDeg: 75.755, mag: 4.95, bv: 0.37 },

  // Ursa Major (Big Dipper)
  { name: "Dubhe", raHours: 11.062, decDeg: 61.751, mag: 1.79, bv: 1.07 },
  { name: "Merak", raHours: 11.031, decDeg: 56.382, mag: 2.37, bv: -0.02 },
  { name: "Phecda", raHours: 11.897, decDeg: 53.695, mag: 2.44, bv: 0.00 },
  { name: "Megrez", raHours: 12.257, decDeg: 57.033, mag: 3.31, bv: 0.08 },
  { name: "Alioth", raHours: 12.900, decDeg: 55.960, mag: 1.77, bv: -0.02 },
  { name: "Mizar", raHours: 13.399, decDeg: 54.925, mag: 2.23, bv: 0.02 },
  { name: "Alkaid", raHours: 13.792, decDeg: 49.313, mag: 1.86, bv: -0.19 },
  { name: "Muscida", raHours: 8.504, decDeg: 60.718, mag: 3.35, bv: 0.84 },
  { name: "Talitha", raHours: 8.987, decDeg: 48.042, mag: 3.12, bv: 0.19 },
  { name: "Alula Borealis", raHours: 11.307, decDeg: 33.094, mag: 3.48, bv: 1.40 },

  // Cassiopeia (W)
  { name: "Caph", raHours: 0.153, decDeg: 59.150, mag: 2.28, bv: 0.34 },
  { name: "Schedar", raHours: 0.675, decDeg: 56.537, mag: 2.24, bv: 1.17 },
  { name: "Gamma Cas", raHours: 0.945, decDeg: 60.717, mag: 2.15, bv: -0.15 },
  { name: "Ruchbah", raHours: 1.430, decDeg: 60.235, mag: 2.68, bv: 0.13 },
  { name: "Segin", raHours: 1.907, decDeg: 63.670, mag: 3.35, bv: -0.15 },

  // Cygnus (Northern Cross)
  { name: "Deneb", raHours: 20.691, decDeg: 45.280, mag: 1.25, bv: 0.09 },
  { name: "Sadr", raHours: 20.370, decDeg: 40.257, mag: 2.23, bv: 0.67 },
  { name: "Gienah Cyg", raHours: 20.770, decDeg: 33.970, mag: 2.48, bv: 1.03 },
  { name: "Fawaris", raHours: 19.750, decDeg: 45.131, mag: 2.86, bv: -0.03 },
  { name: "Albireo", raHours: 19.512, decDeg: 27.960, mag: 3.05, bv: 1.13 },
  { name: "Zeta Cyg", raHours: 21.216, decDeg: 30.227, mag: 3.21, bv: 0.99 },

  // Lyra & Aquila (Summer Triangle)
  { name: "Vega", raHours: 18.616, decDeg: 38.784, mag: 0.03, bv: 0.00 },
  { name: "Sheliak", raHours: 18.835, decDeg: 33.363, mag: 3.52, bv: 0.00 },
  { name: "Sulafat", raHours: 18.982, decDeg: 32.690, mag: 3.25, bv: -0.05 },
  { name: "Altair", raHours: 19.846, decDeg: 8.868, mag: 0.77, bv: 0.22 },
  { name: "Tarazed", raHours: 19.771, decDeg: 10.613, mag: 2.72, bv: 1.52 },
  { name: "Alshain", raHours: 19.922, decDeg: 6.407, mag: 3.71, bv: 0.86 },

  // Orion
  { name: "Betelgeuse", raHours: 5.919, decDeg: 7.407, mag: 0.45, bv: 1.85 },
  { name: "Rigel", raHours: 5.242, decDeg: -8.202, mag: 0.12, bv: -0.03 },
  { name: "Bellatrix", raHours: 5.419, decDeg: 6.350, mag: 1.64, bv: -0.22 },
  { name: "Alnitak", raHours: 5.679, decDeg: -1.943, mag: 1.77, bv: -0.21 },
  { name: "Alnilam", raHours: 5.603, decDeg: -1.202, mag: 1.69, bv: -0.18 },
  { name: "Mintaka", raHours: 5.533, decDeg: -0.299, mag: 2.23, bv: -0.22 },
  { name: "Saiph", raHours: 5.796, decDeg: -9.670, mag: 2.09, bv: -0.17 },

  // Taurus & Pleiades (M45)
  { name: "Aldebaran", raHours: 4.599, decDeg: 16.509, mag: 0.87, bv: 1.54 },
  { name: "Elnath", raHours: 5.438, decDeg: 28.608, mag: 1.65, bv: -0.13 },
  { name: "Tianguan", raHours: 5.627, decDeg: 21.143, mag: 2.97, bv: -0.18 },
  { name: "Alcyone", raHours: 3.791, decDeg: 24.105, mag: 2.87, bv: -0.09 },
  { name: "Atlas", raHours: 3.819, decDeg: 24.053, mag: 3.63, bv: -0.09 },
  { name: "Electra", raHours: 3.748, decDeg: 24.113, mag: 3.70, bv: -0.12 },
  { name: "Maia", raHours: 3.764, decDeg: 24.368, mag: 3.87, bv: -0.07 },
  { name: "Merope", raHours: 3.772, decDeg: 23.948, mag: 4.18, bv: -0.06 },
  { name: "Taygeta", raHours: 3.753, decDeg: 24.467, mag: 4.30, bv: -0.11 },
  { name: "Pleione", raHours: 3.820, decDeg: 24.137, mag: 5.05, bv: -0.08 },

  // Auriga
  { name: "Capella", raHours: 5.278, decDeg: 45.998, mag: 0.08, bv: 0.80 },
  { name: "Menkalinan", raHours: 5.992, decDeg: 44.947, mag: 1.90, bv: 0.03 },
  { name: "Mahasim", raHours: 5.995, decDeg: 37.213, mag: 2.65, bv: -0.08 },
  { name: "Hassaleh", raHours: 4.950, decDeg: 33.166, mag: 2.69, bv: 1.53 },

  // Perseus
  { name: "Mirfak", raHours: 3.405, decDeg: 49.861, mag: 1.79, bv: 0.48 },
  { name: "Algol", raHours: 3.136, decDeg: 40.956, mag: 2.12, bv: -0.05 },
  { name: "Zeta Per", raHours: 3.902, decDeg: 31.884, mag: 2.85, bv: 0.12 },
  { name: "Epsilon Per", raHours: 3.964, decDeg: 40.010, mag: 2.90, bv: -0.18 },
  { name: "Delta Per", raHours: 3.716, decDeg: 47.788, mag: 3.01, bv: -0.12 },
  { name: "Gamma Per", raHours: 3.080, decDeg: 53.506, mag: 2.91, bv: 0.70 },

  // Gemini
  { name: "Pollux", raHours: 7.755, decDeg: 28.026, mag: 1.14, bv: 1.00 },
  { name: "Castor", raHours: 7.577, decDeg: 31.888, mag: 1.58, bv: 0.03 },
  { name: "Alhena", raHours: 6.629, decDeg: 16.399, mag: 1.93, bv: 0.00 },
  { name: "Tejat", raHours: 6.383, decDeg: 22.514, mag: 2.87, bv: 1.64 },
  { name: "Mebsuta", raHours: 6.732, decDeg: 25.131, mag: 3.06, bv: 1.40 },

  // Bootes & Corona Borealis
  { name: "Arcturus", raHours: 14.261, decDeg: 19.182, mag: -0.05, bv: 1.23 },
  { name: "Izar", raHours: 14.750, decDeg: 27.074, mag: 2.35, bv: 0.97 },
  { name: "Muphrid", raHours: 13.911, decDeg: 18.398, mag: 2.68, bv: 0.58 },
  { name: "Seginus", raHours: 14.535, decDeg: 38.308, mag: 3.04, bv: 0.19 },
  { name: "Alphecca", raHours: 15.578, decDeg: 26.715, mag: 2.22, bv: -0.02 },

  // Hercules & Draco & Cepheus
  { name: "Kornephoros", raHours: 16.504, decDeg: 21.490, mag: 2.78, bv: 0.94 },
  { name: "Zeta Her", raHours: 16.688, decDeg: 31.603, mag: 2.81, bv: 0.65 },
  { name: "Rasalgethi", raHours: 17.244, decDeg: 14.390, mag: 3.37, bv: 1.45 },
  { name: "Eltanin", raHours: 17.943, decDeg: 51.489, mag: 2.24, bv: 1.52 },
  { name: "Rastaban", raHours: 17.507, decDeg: 52.301, mag: 2.79, bv: 0.98 },
  { name: "Thuban", raHours: 14.073, decDeg: 64.376, mag: 3.67, bv: -0.05 },
  { name: "Athebyne", raHours: 16.399, decDeg: 61.514, mag: 2.73, bv: 0.91 },
  { name: "Alderamin", raHours: 21.310, decDeg: 62.586, mag: 2.45, bv: 0.22 },
  { name: "Alfirk", raHours: 21.477, decDeg: 70.561, mag: 3.23, bv: -0.22 },
  { name: "Errai", raHours: 23.656, decDeg: 77.632, mag: 3.21, bv: 1.03 },

  // Pegasus & Andromeda & Aries
  { name: "Enif", raHours: 21.736, decDeg: 9.875, mag: 2.38, bv: 1.53 },
  { name: "Markab", raHours: 23.079, decDeg: 15.205, mag: 2.49, bv: -0.04 },
  { name: "Scheat", raHours: 23.063, decDeg: 28.083, mag: 2.44, bv: 1.67 },
  { name: "Algenib", raHours: 0.221, decDeg: 15.184, mag: 2.83, bv: -0.23 },
  { name: "Alpheratz", raHours: 0.140, decDeg: 29.091, mag: 2.07, bv: -0.11 },
  { name: "Mirach", raHours: 1.162, decDeg: 35.621, mag: 2.07, bv: 1.58 },
  { name: "Almach", raHours: 2.065, decDeg: 42.330, mag: 2.10, bv: 1.37 },
  { name: "Hamal", raHours: 2.120, decDeg: 23.462, mag: 2.01, bv: 1.15 },
  { name: "Sheratan", raHours: 1.911, decDeg: 20.808, mag: 2.64, bv: 0.13 },

  // Leo & Virgo & Canis Major/Minor & Scorpius & Piscis Austrinus & Ophiuchus
  { name: "Regulus", raHours: 10.140, decDeg: 11.967, mag: 1.36, bv: -0.11 },
  { name: "Denebola", raHours: 11.818, decDeg: 14.572, mag: 2.14, bv: 0.09 },
  { name: "Algieba", raHours: 10.333, decDeg: 19.842, mag: 2.01, bv: 1.15 },
  { name: "Zosma", raHours: 11.235, decDeg: 20.524, mag: 2.56, bv: 0.12 },
  { name: "Spica", raHours: 13.420, decDeg: -11.161, mag: 0.98, bv: -0.23 },
  { name: "Vindemiatrix", raHours: 13.036, decDeg: 10.960, mag: 2.85, bv: 0.94 },
  { name: "Sirius", raHours: 6.752, decDeg: -16.716, mag: -1.46, bv: 0.00 },
  { name: "Procyon", raHours: 7.655, decDeg: 5.225, mag: 0.34, bv: 0.42 },
  { name: "Antares", raHours: 16.490, decDeg: -26.432, mag: 1.06, bv: 1.83 },
  { name: "Rasalhague", raHours: 17.582, decDeg: 12.560, mag: 2.08, bv: 0.15 },
  { name: "Unukalhai", raHours: 15.738, decDeg: 6.426, mag: 2.63, bv: 1.17 },
  { name: "Fomalhaut", raHours: 22.961, decDeg: -29.622, mag: 1.16, bv: 0.09 },
  { name: "Diphda", raHours: 0.727, decDeg: -17.987, mag: 2.04, bv: 1.02 },
  { name: "Alphard", raHours: 9.460, decDeg: -8.659, mag: 1.98, bv: 1.44 },
  { name: "Sadalsuud", raHours: 21.526, decDeg: -5.571, mag: 2.90, bv: 0.83 },
  { name: "Sadalmelik", raHours: 22.096, decDeg: -0.320, mag: 2.95, bv: 0.98 },
  { name: "Markeb", raHours: 15.345, decDeg: 40.391, mag: 3.46, bv: -0.17 },
  { name: "Alcor", raHours: 13.420, decDeg: 54.988, mag: 3.99, bv: 0.16 },
];

/**
 * Converts stellar B-V color index to pleasing linear RGB via Ballesteros blackbody curve.
 */
function bvToRgb(bv: number): [number, number, number] {
  const c = Math.max(-0.35, Math.min(2.0, bv));
  const t = 4600 * (1 / (0.92 * c + 1.7) + 1 / (0.92 * c + 0.62));
  let r: number;
  let g: number;
  let b: number;
  if (t >= 10000) {
    r = 0.66;
    g = 0.80;
    b = 1.0;
  } else if (t >= 6800) {
    const k = (t - 6800) / 3200;
    r = 0.95 - 0.29 * k;
    g = 0.96 - 0.16 * k;
    b = 1.0;
  } else if (t >= 5200) {
    const k = (t - 5200) / 1600;
    r = 1.0 - 0.05 * k;
    g = 0.88 + 0.08 * k;
    b = 0.72 + 0.28 * k;
  } else {
    const k = Math.max(0, Math.min(1, (t - 3200) / 2000));
    r = 1.0;
    g = 0.62 + 0.26 * k;
    b = 0.36 + 0.36 * k;
  }
  return [r, g, b];
}

function packBrightStars(stars: readonly BrightStarEntry[]): Float32Array {
  const data = new Float32Array(stars.length * 8);
  for (let i = 0; i < stars.length; i++) {
    const s = stars[i];
    const ra = (s.raHours / 24) * Math.PI * 2;
    const dec = (s.decDeg * Math.PI) / 180;
    const cosDec = Math.cos(dec);
    const x = cosDec * Math.cos(ra);
    const y = cosDec * Math.sin(ra);
    const z = Math.sin(dec);
    // Keep core radius ultra-crisp (razor-sharp astrophotography pinpoints on 2048x1024 sphere)
    const magClamped = Math.max(-1.5, Math.min(5.2, s.mag));
    const coreRadius = Math.max(0.00145, Math.min(0.0034, 0.0024 - (magClamped - 1.0) * 0.00026));
    // Smooth magnitude curve keeping Milky Way unbloomed and only top stars gently sparkling
    const lum = Math.max(0.32, Math.min(2.35, Math.pow(10, -0.28 * (magClamped - 1.35)) * 1.25));
    const [r, g, b] = bvToRgb(s.bv);
    const base = i * 8;
    data[base + 0] = x;
    data[base + 1] = y;
    data[base + 2] = z;
    data[base + 3] = coreRadius;
    data[base + 4] = r;
    data[base + 5] = g;
    data[base + 6] = b;
    data[base + 7] = lum;
  }
  return data;
}

export interface NativeWebGpuCelestialSky {
  readonly texture: StorageTexture;
  readonly width: number;
  readonly height: number;
  readonly starCount: number;
  readonly backend:
    | "COMPUTE_CELESTIAL_2048X1024_HDR_ZERO_READBACK"
    | "COMPUTE_CELESTIAL_4096X2048_EPIC_OBSERVATORY_ZERO_READBACK";
  dispose(): void;
}

const buildCelestialWgsl = (starCount: number, width: number, height: number, epic: boolean) => `
  struct BrightStar {
    dirRadius: vec4<f32>,
    colorLum: vec4<f32>,
  };

  @group(0) @binding(0) var skyOut: texture_storage_2d<rgba16float, write>;
  @group(0) @binding(1) var<storage, read> stars: array<BrightStar>;

  const PI = 3.14159265359;
  const TAU = 6.28318530718;
  const STAR_COUNT: u32 = ${starCount}u;

  fn hash31(p: vec3<f32>) -> f32 {
    var q = fract(p * vec3<f32>(0.1031, 0.1030, 0.0973));
    q = q + dot(q, q.yxz + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  fn hash33(p: vec3<f32>) -> vec3<f32> {
    var q = fract(p * vec3<f32>(0.1031, 0.1030, 0.0973));
    q = q + dot(q, q.yxz + 33.33);
    return fract((q.xxy + q.yxx) * q.zyx);
  }

  fn noise3(p: vec3<f32>) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    let a = mix(hash31(i), hash31(i + vec3<f32>(1.0, 0.0, 0.0)), u.x);
    let b = mix(hash31(i + vec3<f32>(0.0, 1.0, 0.0)), hash31(i + vec3<f32>(1.0, 1.0, 0.0)), u.x);
    let c = mix(hash31(i + vec3<f32>(0.0, 0.0, 1.0)), hash31(i + vec3<f32>(1.0, 0.0, 1.0)), u.x);
    let d = mix(hash31(i + vec3<f32>(0.0, 1.0, 1.0)), hash31(i + vec3<f32>(1.0, 1.0, 1.0)), u.x);
    return mix(mix(a, b, u.y), mix(c, d, u.y), u.z);
  }

  fn fbm3(p0: vec3<f32>) -> f32 {
    var p = p0;
    var acc = 0.0;
    var amp = 0.52;
    for (var i = 0; i < 5; i++) {
      acc = acc + noise3(p) * amp;
      p = p * 2.04 + vec3<f32>(13.1, 7.7, 5.3);
      amp = amp * 0.5;
    }
    return acc;
  }

  fn ridgedFbm3(p0: vec3<f32>) -> f32 {
    var p = p0;
    var acc = 0.0;
    var amp = 0.55;
    for (var i = 0; i < 4; i++) {
      let n = noise3(p) * 2.0 - 1.0;
      acc = acc + (1.0 - abs(n)) * amp;
      p = p * 2.11 + vec3<f32>(4.9, 11.3, 8.7);
      amp = amp * 0.48;
    }
    return acc;
  }

  fn starTintFromRand(r: f32) -> vec3<f32> {
    if (r < 0.22) {
      return vec3<f32>(0.68, 0.82, 1.0); // O/B blue-white
    } else if (r < 0.58) {
      return vec3<f32>(0.94, 0.96, 1.0); // A/F crisp white
    } else if (r < 0.84) {
      return vec3<f32>(1.0, 0.91, 0.76); // G warm cream
    }
    return vec3<f32>(1.0, 0.70, 0.46); // K/M amber-orange
  }

  fn evalProceduralStarLayer(eqDir: vec3<f32>, scale: f32, densityThresh: f32, radius: f32, intensity: f32, seed: f32) -> vec3<f32> {
    let sp = eqDir * scale;
    let cell = floor(sp);
    var acc = vec3<f32>(0.0);
    // Check 3x3x3 neighborhood only around quantized cell center would be slow;
    // single cell + smooth jitter keeps exact spherical pinpoints at zero seam cost.
    let rnd = hash33(cell + vec3<f32>(seed));
    let spawn = hash31(cell + vec3<f32>(seed * 3.17 + 19.3));
    if (spawn > densityThresh) {
      let center = normalize((cell + 0.18 + rnd * 0.64) / scale);
      let d = length(eqDir - center);
      let magRand = fract(spawn * 137.41);
      let lum = pow(magRand, 2.2) * intensity;
      let core = exp(-0.5 * (d * d) / (radius * radius));
      let halo = exp(-0.5 * (d * d) / (radius * radius * 9.0)) * 0.06;
      acc = starTintFromRand(rnd.x) * (core + halo) * lum;
    }
    return acc;
  }

  @compute @workgroup_size(8, 8)
  fn main(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= ${width}u || id.y >= ${height}u) { return; }
    let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(${width}.0, ${height}.0);
    let ra = uv.x * TAU;
    let dec = (uv.y - 0.5) * PI;
    let cosDec = cos(dec);
    let eqDir = normalize(vec3<f32>(cosDec * cos(ra), cosDec * sin(ra), sin(dec)));

    // Exact J2000 IAU Equatorial -> Galactic coordinate transform
    let galX = -0.05487556 * eqDir.x - 0.87343709 * eqDir.y - 0.48383502 * eqDir.z;
    let galY =  0.49410943 * eqDir.x - 0.44482963 * eqDir.y + 0.74698224 * eqDir.z;
    let galZ = -0.86766615 * eqDir.x - 0.19807637 * eqDir.y + 0.45598378 * eqDir.z;
    let galDir = normalize(vec3<f32>(galX, galY, galZ));

    // Galactic longitude & latitude structure
    let galLon = atan2(galY, galX); // 0 = Galactic Center (Sagittarius), ~1.4 rad = Cygnus, ~2.3 = Cassiopeia
    let absB = abs(galZ);
    let coreWeight = exp(-pow(abs(galLon) / 0.82, 2.0));
    let cygnusWeight = exp(-pow((galLon - 1.38) / 0.62, 2.0));
    let outerArmWeight = 0.42 + 0.58 * exp(-pow((abs(galLon) - 2.25) / 1.1, 2.0));

    // 3D seam-free Milky Way star clouds
    let cloudWarp = vec3<f32>(
      fbm3(galDir * 3.8 + vec3<f32>(1.2, 3.4, 5.6)),
      fbm3(galDir * 3.8 + vec3<f32>(7.1, 2.3, 4.1)),
      fbm3(galDir * 3.8 + vec3<f32>(2.9, 8.2, 1.5)),
    ) - 0.5;
    let mwCloudA = fbm3(galDir * 5.2 + cloudWarp * 0.45);
    let mwCloudB = fbm3(galDir * 11.4 + cloudWarp * 0.75);
    let bandWidth = mix(0.20, 0.34, coreWeight * 0.65 + cygnusWeight * 0.45);
    let mwBand = exp(-pow(absB / bandWidth, 1.85));
    let mwCoreBulge = exp(-pow(absB / 0.32, 2.0)) * coreWeight * 0.58;

    // Great Rift / Cygnus dark absorbing dust lane right down the midplane
    let riftNoise = ridgedFbm3(galDir * 7.6 + cloudWarp * 0.85);
    let riftMid = exp(-pow((galZ + (mwCloudA - 0.5) * 0.08) / 0.072, 2.0));
    let riftStrength = smoothstep(0.30, 0.86, riftNoise) * riftMid * (0.48 + 0.52 * max(coreWeight, cygnusWeight));
    let dustTrans = exp(-riftStrength * 2.45);

    // Subtle galactic color palette: golden-ivory core, silver-blue arms, faint H-II rose wisps
    let coreCol = vec3<f32>(0.98, 0.83, 0.66);
    let armCol = vec3<f32>(0.54, 0.72, 0.98);
    let mwCol = mix(armCol, coreCol, clamp(coreWeight * 0.85 + (1.0 - absB * 3.0) * 0.25, 0.0, 1.0));
    let starCloudDensity = clamp((mwCloudA * 0.62 + mwCloudB * 0.52 - 0.21) * 1.52, 0.0, 1.35);
    var rgb = mwCol * (mwBand * starCloudDensity * 0.36 + mwCoreBulge * 0.25) * dustTrans * (0.58 + 0.42 * outerArmWeight);

    // Faint H-II emission wisps along Cygnus / Orion plane
    let h2Mask = smoothstep(0.62, 0.88, mwCloudB) * smoothstep(0.54, 0.85, mwCloudA) * exp(-pow(absB / 0.14, 2.0));
    let h2Color = mix(vec3<f32>(0.88, 0.34, 0.50), vec3<f32>(0.38, 0.70, 0.95), smoothstep(0.3, 0.8, abs(galLon) / PI));
    rgb = rgb + h2Color * h2Mask * dustTrans * 0.13;

    // Andromeda Galaxy (M31) soft tilted elliptical glow (RA 0.712h = 0.1864 rad, Dec +41.27°)
    let m31Dir = normalize(vec3<f32>(0.7385, 0.1392, 0.6596));
    let m31Delta = eqDir - m31Dir;
    let m31U = dot(m31Delta, vec3<f32>(-0.18, 0.98, 0.0));
    let m31V = dot(m31Delta, vec3<f32>(-0.65, -0.12, 0.75));
    let m31Dist = length(vec2<f32>(m31U / 0.036, m31V / 0.013));
    let m31Glow = exp(-m31Dist * m31Dist * 1.8) * 0.34 + exp(-m31Dist * 2.2) * 0.12;
    rgb = rgb + vec3<f32>(0.98, 0.90, 0.78) * m31Glow;

    // Pleiades (M45) delicate sapphire reflection haze (RA 3.79h, Dec +24.1°)
    let m45Dir = normalize(vec3<f32>(0.4997, 0.7640, 0.4083));
    let m45D = length(eqDir - m45Dir);
    rgb = rgb + vec3<f32>(0.38, 0.62, 1.0) * exp(-m45D * m45D / (0.017 * 0.017)) * ${epic ? "0.22" : "0.16"};

    ${epic ? `
    // EPIC Observatory deep-sky Messier nebulae: Orion M42, Double Cluster h/χ Persei, Lagoon/Trifid M8/M20
    let m42Dir = normalize(vec3<f32>(0.1072, 0.9898, -0.0939));
    let m42D = length(eqDir - m42Dir);
    let m42Outer = exp(-m42D * m42D / (0.019 * 0.019)) * 0.30;
    let m42Core = exp(-m42D * m42D / (0.0075 * 0.0075)) * 0.34;
    rgb = rgb + vec3<f32>(0.94, 0.34, 0.58) * m42Outer + vec3<f32>(0.58, 0.88, 0.98) * m42Core;

    let hPerDir = normalize(vec3<f32>(0.4465, 0.3095, 0.8400));
    let hPerD = length(eqDir - hPerDir);
    rgb = rgb + vec3<f32>(0.68, 0.82, 1.0) * exp(-hPerD * hPerD / (0.016 * 0.016)) * 0.24;

    let m8Dir = normalize(vec3<f32>(0.0143, -0.9113, -0.4115));
    let m8D = length(eqDir - m8Dir);
    rgb = rgb + vec3<f32>(0.95, 0.42, 0.36) * exp(-m8D * m8D / (0.024 * 0.024)) * 0.24;

    // 4 tiers of ultra-fine 4K pinpoint stars
    let s1 = evalProceduralStarLayer(eqDir, 86.0, 0.975, 0.00120, 1.12, 11.3);
    let s2 = evalProceduralStarLayer(eqDir, 156.0, 0.956, 0.00086, 0.78, 47.9);
    let dustBoost = 0.26 + mwBand * dustTrans * 1.75;
    let s3 = evalProceduralStarLayer(eqDir, 248.0, 0.912, 0.00068, 0.58, 93.7) * dustBoost;
    let s4 = evalProceduralStarLayer(eqDir, 326.0, 0.892, 0.00052, 0.42, 141.2) * (0.14 + mwBand * dustTrans * 1.85);
    rgb = rgb + s1 + s2 + s3 + s4;
    ` : `
    // 3 tiers of razor-sharp circular jittered pinpoint field & galactic star-dust stars (zero squares!)
    let s1 = evalProceduralStarLayer(eqDir, 84.0, 0.976, 0.00145, 1.05, 11.3);
    let s2 = evalProceduralStarLayer(eqDir, 148.0, 0.958, 0.00105, 0.72, 47.9);
    let dustBoost = 0.24 + mwBand * dustTrans * 1.55;
    let s3 = evalProceduralStarLayer(eqDir, 236.0, 0.916, 0.00085, 0.52, 93.7) * dustBoost;
    rgb = rgb + s1 + s2 + s3;
    `}

    // Real J2000 bright-star catalog (sharp circular Airy disk + delicate optical halo${epic ? " + 4-point diffraction spikes" : ""})
    var brightMask = clamp(dot(s1, vec3<f32>(0.333)) * 1.35, 0.0, 0.65);
    for (var i = 0u; i < STAR_COUNT; i++) {
      let s = stars[i];
      let delta = eqDir - s.dirRadius.xyz;
      let d = length(delta);
      let r = s.dirRadius.w * ${epic ? "0.86" : "1.0"};
      if (d < r * ${epic ? "12.0" : "6.4"}) {
        let core = exp(-0.5 * (d * d) / (r * r));
        let halo = exp(-0.5 * (d * d) / (r * r * 16.0)) * 0.10;
        ${epic ? `
        var spikes = 0.0;
        if (s.colorLum.w > 1.18) {
          let sDir = s.dirRadius.xyz;
          let bUp = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 0.0, 1.0), abs(sDir.z) < 0.9);
          let tAxis = normalize(cross(bUp, sDir));
          let bAxis = cross(sDir, tAxis);
          let dt = dot(delta, tAxis);
          let db = dot(delta, bAxis);
          let spikeW = r * 0.52;
          let spikeL = r * 5.6;
          spikes = (exp(-abs(dt) / spikeW) * exp(-abs(db) / spikeL)
            + exp(-abs(db) / spikeW) * exp(-abs(dt) / spikeL)) * 0.22;
        }
        let contrib = (core + halo + spikes) * s.colorLum.w;
        ` : `
        let contrib = (core + halo) * s.colorLum.w;
        `}
        rgb = rgb + s.colorLum.rgb * contrib;
        brightMask = max(brightMask, clamp(core * 1.25 + halo * 3.0, 0.0, 1.0));
      }
    }

    textureStore(skyOut, vec2<i32>(id.xy), vec4<f32>(clamp(rgb, vec3<f32>(0.0), vec3<f32>(6.0)), brightMask));
  }
`;

export async function createNativeWebGpuCelestialSky(
  renderer: any,
  options?: { epic?: boolean; maxTextureDimension2D?: number; forceOverride?: boolean },
): Promise<NativeWebGpuCelestialSky> {
  const device = renderer.backend.device;
  const usage = (globalThis as any).GPUBufferUsage;
  const wantsEpic = Boolean(options?.epic);
  const maxDim = Number(options?.maxTextureDimension2D ?? device?.limits?.maxTextureDimension2D ?? 8192);
  const attemptEpic = wantsEpic && (maxDim >= 4096 || Boolean(options?.forceOverride));

  const bakeAt = async (useEpic: boolean): Promise<NativeWebGpuCelestialSky> => {
    const width = useEpic ? 4096 : CELESTIAL_W;
    const height = useEpic ? 2048 : CELESTIAL_H;

    const texture = new StorageTexture(width, height);
    texture.format = RGBAFormat;
    texture.type = HalfFloatType;
    texture.minFilter = LinearFilter;
    texture.magFilter = LinearFilter;
    texture.wrapS = RepeatWrapping;
    texture.wrapT = ClampToEdgeWrapping;
    texture.colorSpace = NoColorSpace;
    texture.generateMipmaps = false;
    texture.name = useEpic
      ? "WebGPU EPIC 4K 62N HDR Celestial Observatory"
      : "WebGPU 62N HDR Celestial Sphere & Milky Way";

    const starData = packBrightStars(NORTHERN_BRIGHT_STARS);
    const starBuffer = device.createBuffer({
      size: starData.byteLength,
      usage: usage.STORAGE | usage.COPY_DST,
    });
    device.queue.writeBuffer(starBuffer, 0, starData);

    await renderer.initTextureAsync(texture);
    const skyGpu = renderer.backend.get(texture).texture;
    if (!skyGpu) {
      starBuffer.destroy();
      texture.dispose();
      throw new Error("Failed to allocate native WebGPU celestial sky StorageTexture");
    }

    let scopeOpen = false;
    try {
      device.pushErrorScope("validation");
      scopeOpen = true;
      const module = device.createShaderModule({
        code: buildCelestialWgsl(NORTHERN_BRIGHT_STARS.length, width, height, useEpic),
      });
      const pipeline = await device.createComputePipelineAsync({
        layout: "auto",
        compute: { module, entryPoint: "main" },
      });
      const bindGroup = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: skyGpu.createView() },
          { binding: 1, resource: { buffer: starBuffer } },
        ],
      });
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.dispatchWorkgroups(width / 8, height / 8);
      pass.end();
      device.queue.submit([encoder.finish()]);
      await device.queue.onSubmittedWorkDone();
      scopeOpen = false;
      const validationError = await device.popErrorScope();
      if (validationError) {
        throw new Error(`Native WebGPU celestial sky validation failed: ${validationError.message}`);
      }
      texture.userData.zeroReadback = true;
      return {
        texture,
        width,
        height,
        starCount: NORTHERN_BRIGHT_STARS.length,
        backend: useEpic
          ? "COMPUTE_CELESTIAL_4096X2048_EPIC_OBSERVATORY_ZERO_READBACK"
          : "COMPUTE_CELESTIAL_2048X1024_HDR_ZERO_READBACK",
        dispose() {
          texture.dispose();
        },
      };
    } catch (err) {
      texture.dispose();
      throw err;
    } finally {
      if (scopeOpen) {
        await device.popErrorScope().catch(() => null);
      }
      starBuffer.destroy();
    }
  };

  if (attemptEpic) {
    try {
      return await bakeAt(true);
    } catch (err) {
      console.warn(
        "EPIC 4096x2048 celestial sky allocation/validation failed under force override; retrying at 2048x1024:",
        err,
      );
      return await bakeAt(false);
    }
  }
  return await bakeAt(false);
}
