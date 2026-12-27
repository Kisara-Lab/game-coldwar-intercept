import * as THREE from "three";
import {
  ClampToEdgeWrapping,
  EquirectangularReflectionMapping,
  HalfFloatType,
  LinearFilter,
  NoColorSpace,
  RGBAFormat,
  RepeatWrapping,
  StorageTexture,
} from "three/webgpu";
import type { LightingEnvironmentPreset } from "./environment-presets.js";

const SKY_VIEW_W = 192;
const SKY_VIEW_H = 108;
const IBL_W = 128;
const IBL_H = 64;
const PARAM_FLOATS = 32; // 8 × vec4<f32>

export interface NativeWebGpuDynamicSky {
  readonly skyViewLut: StorageTexture;
  readonly iblTexture: StorageTexture;
  readonly backend: "COMPUTE_SKY_VIEW_AND_IBL_ZERO_READBACK";
  update(preset: LightingEnvironmentPreset, timeSeconds: number, force?: boolean): boolean;
  getUpdateCount(): number;
  dispose(): void;
}

const buildSkyViewWgsl = (w: number, h: number, epic: boolean) => `
  struct SkyParams {
    sunDirAlt: vec4<f32>,
    moonDirAlt: vec4<f32>,
    sunColorInt: vec4<f32>,
    moonColorInt: vec4<f32>,
    skyTopNight: vec4<f32>,
    skyHorizonAurora: vec4<f32>,
    oceanDeepTime: vec4<f32>,
    oceanShallowExposure: vec4<f32>,
  };

  @group(0) @binding(0) var skyViewOut: texture_storage_2d<rgba16float, write>;
  @group(0) @binding(1) var<uniform> params: SkyParams;

  const PI = 3.14159265359;
  const BETA_R = vec3<f32>(0.005802, 0.013558, 0.033100);
  const BETA_M = vec3<f32>(0.003996, 0.003996, 0.003996);
  const BETA_OZONE = vec3<f32>(0.000650, 0.001881, 0.000085);

  fn hash21(p: vec2<f32>) -> f32 {
    let q = fract(p * vec2<f32>(127.1, 311.7));
    return fract((q.x + q.y) * (q.x + q.y + 34.7));
  }

  fn noise2(p: vec2<f32>) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2<f32>(1.0, 0.0)), u.x),
      mix(hash21(i + vec2<f32>(0.0, 1.0)), hash21(i + vec2<f32>(1.0, 1.0)), u.x),
      u.y,
    );
  }

  fn dirFromSkyViewUv(uv: vec2<f32>) -> vec3<f32> {
    let azimuth = (uv.x - 0.5) * 2.0 * PI;
    let signedV = uv.y * 2.0 - 1.0;
    let absV = abs(signedV);
    let elev = sign(signedV) * absV * absV * (PI * 0.5);
    let cosE = cos(elev);
    return normalize(vec3<f32>(sin(azimuth) * cosE, sin(elev), cos(azimuth) * cosE));
  }

  fn rayleighPhase(mu: f32) -> f32 {
    return 0.75 * (1.0 + mu * mu);
  }

  fn miePhase(mu: f32, g: f32) -> f32 {
    let g2 = g * g;
    return (1.0 - g2) / max(0.02, 4.0 * PI * pow(max(0.025, 1.0 + g2 - 2.0 * g * mu), 1.5));
  }

  fn evalAtmosphericSky(dir: vec3<f32>) -> vec3<f32> {
    let sunDir = normalize(params.sunDirAlt.xyz);
    let moonDir = normalize(params.moonDirAlt.xyz);
    let nightMix = params.skyTopNight.w;
    let auroraAuto = params.skyHorizonAurora.w;
    let time = params.oceanDeepTime.w;

    let upY = max(dir.y, -0.05);
    let altFactor = clamp(dir.y, 0.0, 1.0);
    let horizonBand = exp(-abs(dir.y) * 6.5);
    let wideHorizon = exp(-abs(dir.y) * 2.4);

    let viewOptical = 1.0 / max(0.14, upY + 0.14);
    let sunOptical = 1.0 / max(0.08, max(sunDir.y, -0.06) + 0.18);
    let extinction = exp(-(BETA_R * 22.0 + BETA_M * 14.0 + BETA_OZONE * 38.0) * sunOptical * 0.42);
    let ozoneTint = exp(-BETA_OZONE * 58.0 * clamp(sunOptical * 0.25 + viewOptical * 0.18, 0.2, 2.2));

    let baseGrad = mix(params.skyHorizonAurora.rgb, params.skyTopNight.rgb, smoothstep(0.0, 0.68, altFactor));
    let sunMu = dot(dir, sunDir);
    let sunPosMu = max(sunMu, 0.0);

    let dayFactor = 1.0 - smoothstep(0.08, 0.92, nightMix);
    let twilightWeight = smoothstep(-0.22, 0.03, sunDir.y) * (1.0 - smoothstep(0.12, 0.42, sunDir.y));
    let sunsetAzGlow = pow(max(0.0, sunMu * 0.5 + 0.5), 3.2);
    let rayleigh = BETA_R * 42.0 * rayleighPhase(sunMu) * ozoneTint * dayFactor;
    let mie = params.sunColorInt.rgb * miePhase(sunMu, 0.78) * (0.14 + 0.52 * horizonBand) * smoothstep(-0.12, 0.16, sunDir.y) * dayFactor;

    var skyCol = baseGrad * (0.62 + 0.38 * ozoneTint * dayFactor)
      + rayleigh * (0.10 + 0.14 * wideHorizon)
      + mie * 0.22 * max(0.08, params.sunColorInt.w * 0.22);

    let crimsonBelt = extinction * vec3<f32>(1.25, 0.38, 0.22) * horizonBand * (0.28 + 0.95 * sunsetAzGlow) * twilightWeight;
    let blueHourWeight = smoothstep(-0.22, -0.06, sunDir.y) * (1.0 - smoothstep(-0.02, 0.10, sunDir.y));
    let blueHourBoost = vec3<f32>(0.04, 0.08, 0.26) * (0.45 + 0.55 * altFactor) * blueHourWeight;
    skyCol = skyCol + crimsonBelt * 0.48 + blueHourBoost * 0.55;

    let sunVisible = smoothstep(-0.05, 0.04, sunDir.y);
    skyCol = skyCol + params.sunColorInt.rgb * pow(sunPosMu, 16.0) * (0.16 + 0.26 * horizonBand) * sunVisible * dayFactor;

    let moonMu = max(dot(dir, moonDir), 0.0);
    let moonVisible = smoothstep(-0.05, 0.08, moonDir.y);
    skyCol = skyCol + params.moonColorInt.rgb * params.moonColorInt.w
      * (pow(moonMu, 24.0) * 0.16 + pow(moonMu, 4.0) * 0.024 * (0.5 + 0.5 * horizonBand))
      * moonVisible * nightMix;

    if (auroraAuto > 0.01 && dir.y > 0.02) {
      let aUv = dir.xz / max(0.22, dir.y + 0.15);
      let warp = noise2(aUv * 1.4 + vec2<f32>(time * 0.018, -time * 0.011)) * 1.6;
      let band1 = pow(max(0.0, sin(aUv.x * 2.1 + warp + time * 0.02) * 0.5 + 0.5), 5.0);
      let band2 = pow(max(0.0, cos(aUv.y * 1.7 - warp * 0.7) * 0.5 + 0.5), 6.0);
      let vertFade = smoothstep(0.04, 0.22, dir.y) * (1.0 - smoothstep(0.55, 0.90, dir.y));
      ${epic ? `
      // Dual-curtain EPIC Observatory aurora: emerald oxygen lower curtain -> crimson/violet upper emission
      let warp2 = noise2(aUv * 2.3 + vec2<f32>(-time * 0.014, time * 0.016)) * 1.9;
      let curtain2 = pow(max(0.0, sin(aUv.x * 3.1 - warp2 + time * 0.025 + 1.2) * 0.5 + 0.5), 6.0);
      let upperMask = smoothstep(0.24, 0.52, dir.y) * (1.0 - smoothstep(0.68, 0.94, dir.y));
      let lowCol = mix(vec3<f32>(0.05, 0.90, 0.50), vec3<f32>(0.18, 0.45, 0.98), band2);
      let highCol = mix(vec3<f32>(0.56, 0.20, 0.92), vec3<f32>(0.88, 0.24, 0.54), band1);
      skyCol = skyCol + lowCol * band1 * vertFade * auroraAuto * 0.88 + highCol * curtain2 * upperMask * auroraAuto * 0.62;
      ` : `
      let aCol = mix(vec3<f32>(0.06, 0.82, 0.48), vec3<f32>(0.22, 0.40, 0.95), band2);
      skyCol = skyCol + aCol * band1 * vertFade * auroraAuto * 0.78;
      `}
    }

    if (dir.y < 0.0) {
      let oceanT = clamp(-dir.y * 3.5, 0.0, 1.0);
      let seaCol = mix(params.oceanShallowExposure.rgb, params.oceanDeepTime.rgb, oceanT);
      let horizCol = max(skyCol, vec3<f32>(0.0));
      skyCol = mix(horizCol * 0.65, seaCol * (0.55 + 0.45 * (1.0 - nightMix)), smoothstep(0.0, 0.35, -dir.y));
    }

    return clamp(skyCol, vec3<f32>(0.0), vec3<f32>(2.4));
  }

  @compute @workgroup_size(8, 8)
  fn main(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= ${w}u || id.y >= ${h}u) { return; }
    let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(${w}.0, ${h}.0);
    let dir = dirFromSkyViewUv(uv);
    let col = evalAtmosphericSky(dir);
    textureStore(skyViewOut, vec2<i32>(id.xy), vec4<f32>(col, 1.0));
  }
`;

const buildIblWgsl = (w: number, h: number, epic: boolean) => `
  struct SkyParams {
    sunDirAlt: vec4<f32>,
    moonDirAlt: vec4<f32>,
    sunColorInt: vec4<f32>,
    moonColorInt: vec4<f32>,
    skyTopNight: vec4<f32>,
    skyHorizonAurora: vec4<f32>,
    oceanDeepTime: vec4<f32>,
    oceanShallowExposure: vec4<f32>,
  };

  @group(0) @binding(0) var skyViewIn: texture_2d<f32>;
  @group(0) @binding(1) var skySampler: sampler;
  @group(0) @binding(2) var iblOut: texture_storage_2d<rgba16float, write>;
  @group(0) @binding(3) var<uniform> params: SkyParams;

  const PI = 3.14159265359;

  fn skyViewUvFromDir(dir: vec3<f32>) -> vec2<f32> {
    let az = atan2(dir.x, dir.z);
    let u = fract(az / (2.0 * PI) + 0.5);
    let elev = asin(clamp(dir.y, -1.0, 1.0)) / (PI * 0.5);
    let v = sign(elev) * sqrt(abs(elev)) * 0.5 + 0.5;
    return clamp(vec2<f32>(u, v), vec2<f32>(0.002), vec2<f32>(0.998));
  }

  fn dirFromEquirect(uv: vec2<f32>) -> vec3<f32> {
    let az = (uv.x - 0.5) * 2.0 * PI;
    let elev = (uv.y - 0.5) * PI;
    let c = cos(elev);
    return normalize(vec3<f32>(sin(az) * c, sin(elev), cos(az) * c));
  }

  @compute @workgroup_size(8, 8)
  fn main(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= ${w}u || id.y >= ${h}u) { return; }
    let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(${w}.0, ${h}.0);
    let n = dirFromEquirect(uv);

    let basisUp = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(n.y) < 0.92);
    let t = normalize(cross(basisUp, n));
    let b = cross(n, t);
    let spread = 0.24;
    ${epic ? `
    var acc = textureSampleLevel(skyViewIn, skySampler, skyViewUvFromDir(n), 0.0).rgb * 0.22;
    for (var k = 0; k < 12; k++) {
      let ang = f32(k) * 0.5235988;
      let ring = select(spread * 0.55, spread, (k & 1) == 0);
      let d = normalize(n + (t * cos(ang) + b * sin(ang)) * ring);
      acc = acc + textureSampleLevel(skyViewIn, skySampler, skyViewUvFromDir(d), 0.0).rgb * 0.065;
    }
    ` : `
    var acc = textureSampleLevel(skyViewIn, skySampler, skyViewUvFromDir(n), 0.0).rgb * 0.34;
    acc = acc + textureSampleLevel(skyViewIn, skySampler, skyViewUvFromDir(normalize(n + t * spread)), 0.0).rgb * 0.11;
    acc = acc + textureSampleLevel(skyViewIn, skySampler, skyViewUvFromDir(normalize(n - t * spread)), 0.0).rgb * 0.11;
    acc = acc + textureSampleLevel(skyViewIn, skySampler, skyViewUvFromDir(normalize(n + b * spread)), 0.0).rgb * 0.11;
    acc = acc + textureSampleLevel(skyViewIn, skySampler, skyViewUvFromDir(normalize(n - b * spread)), 0.0).rgb * 0.11;
    acc = acc + textureSampleLevel(skyViewIn, skySampler, skyViewUvFromDir(normalize(n + (t + b) * (spread * 0.7))), 0.0).rgb * 0.11;
    acc = acc + textureSampleLevel(skyViewIn, skySampler, skyViewUvFromDir(normalize(n - (t + b) * (spread * 0.7))), 0.0).rgb * 0.11;
    `}

    let sunDir = normalize(params.sunDirAlt.xyz);
    let moonDir = normalize(params.moonDirAlt.xyz);
    let sunLobe = pow(max(dot(n, sunDir), 0.0), 16.0) * smoothstep(-0.04, 0.08, sunDir.y) * 1.45;
    let moonLobe = pow(max(dot(n, moonDir), 0.0), 18.0) * smoothstep(-0.04, 0.08, moonDir.y) * 0.45 * params.skyTopNight.w;
    acc = acc + params.sunColorInt.rgb * sunLobe + params.moonColorInt.rgb * moonLobe;

    textureStore(iblOut, vec2<i32>(id.xy), vec4<f32>(clamp(acc, vec3<f32>(0.0), vec3<f32>(4.0)), 1.0));
  }
`;

export async function createNativeWebGpuDynamicSky(
  renderer: any,
  options?: { epic?: boolean },
): Promise<NativeWebGpuDynamicSky> {
  const device = renderer.backend.device;
  const usage = (globalThis as any).GPUBufferUsage;
  const isEpic = Boolean(options?.epic);
  const skyW = isEpic ? 384 : SKY_VIEW_W;
  const skyH = isEpic ? 216 : SKY_VIEW_H;
  const iblW = isEpic ? 256 : IBL_W;
  const iblH = isEpic ? 128 : IBL_H;

  const skyViewLut = new StorageTexture(skyW, skyH);
  skyViewLut.format = RGBAFormat;
  skyViewLut.type = HalfFloatType;
  skyViewLut.minFilter = LinearFilter;
  skyViewLut.magFilter = LinearFilter;
  skyViewLut.wrapS = RepeatWrapping;
  skyViewLut.wrapT = ClampToEdgeWrapping;
  skyViewLut.colorSpace = NoColorSpace;
  skyViewLut.generateMipmaps = false;
  skyViewLut.name = isEpic ? "EPIC WebGPU Sky-View LUT (384x216)" : "Dynamic WebGPU Sky-View LUT";

  const iblTexture = new StorageTexture(iblW, iblH);
  iblTexture.format = RGBAFormat;
  iblTexture.type = HalfFloatType;
  iblTexture.minFilter = LinearFilter;
  iblTexture.magFilter = LinearFilter;
  iblTexture.wrapS = RepeatWrapping;
  iblTexture.wrapT = ClampToEdgeWrapping;
  iblTexture.mapping = EquirectangularReflectionMapping;
  iblTexture.colorSpace = NoColorSpace;
  iblTexture.generateMipmaps = false;
  iblTexture.name = "Dynamic WebGPU Sky IBL";

  await Promise.all([
    renderer.initTextureAsync(skyViewLut),
    renderer.initTextureAsync(iblTexture),
  ]);

  const skyViewGpu = renderer.backend.get(skyViewLut).texture;
  const iblGpu = renderer.backend.get(iblTexture).texture;
  if (!skyViewGpu || !iblGpu) {
    throw new Error("Failed to allocate Dynamic Sky StorageTextures");
  }

  const paramsData = new Float32Array(PARAM_FLOATS);
  const paramsBuffer = device.createBuffer({
    size: paramsData.byteLength,
    usage: usage.UNIFORM | usage.COPY_DST,
  });

  const skyModule = device.createShaderModule({ code: buildSkyViewWgsl(skyW, skyH, isEpic) });
  const iblModule = device.createShaderModule({ code: buildIblWgsl(iblW, iblH, isEpic) });
  const [skyInfo, iblInfo] = await Promise.all([
    skyModule.getCompilationInfo(),
    iblModule.getCompilationInfo(),
  ]);
  const errs = [...skyInfo.messages, ...iblInfo.messages].filter((m: any) => m.type === "error");
  if (errs.length) {
    throw new Error(`Dynamic Sky WGSL error: ${errs.map((m: any) => `${m.lineNum}:${m.linePos} ${m.message}`).join(" | ")}`);
  }

  let skyPipeline: any;
  let iblPipeline: any;
  let validationErr: any = null;
  device.pushErrorScope("validation");
  try {
    [skyPipeline, iblPipeline] = await Promise.all([
      device.createComputePipelineAsync({ layout: "auto", compute: { module: skyModule, entryPoint: "main" } }),
      device.createComputePipelineAsync({ layout: "auto", compute: { module: iblModule, entryPoint: "main" } }),
    ]);
  } finally {
    validationErr = await device.popErrorScope().catch(() => null);
  }
  if (validationErr) {
    throw new Error(`Dynamic Sky pipeline validation: ${validationErr.message}`);
  }

  const sampler = device.createSampler({
    magFilter: "linear",
    minFilter: "linear",
    addressModeU: "repeat",
    addressModeV: "clamp-to-edge",
  });

  const skyBindGroup = device.createBindGroup({
    layout: skyPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: skyViewGpu.createView() },
      { binding: 1, resource: { buffer: paramsBuffer } },
    ],
  });

  const iblBindGroup = device.createBindGroup({
    layout: iblPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: skyViewGpu.createView() },
      { binding: 1, resource: sampler },
      { binding: 2, resource: iblGpu.createView() },
      { binding: 3, resource: { buffer: paramsBuffer } },
    ],
  });

  let updateCount = 0;
  let lastSunDir = new THREE.Vector3(99, 99, 99);
  let lastAurora = -1;
  let lastTimeBucket = -1;
  const _col = new THREE.Color();
  const _moonDirFallback = new THREE.Vector3(0.4, 0.5, 0.7).normalize();

  function update(preset: LightingEnvironmentPreset, timeSeconds: number, force = false): boolean {
    const auroraAuto = preset.auroraAutoIntensity ?? 0;
    const sunMoved = preset.sunDirection.distanceTo(lastSunDir) > 0.003;
    const auroraChanged = Math.abs(auroraAuto - lastAurora) > 0.02;
    const timeBucket = auroraAuto > 0.01 ? Math.floor(timeSeconds * 4) : -1;
    if (!force && !sunMoved && !auroraChanged && timeBucket === lastTimeBucket) {
      return false;
    }

    lastSunDir.copy(preset.sunDirection);
    lastAurora = auroraAuto;
    lastTimeBucket = timeBucket;

    const moonDir = preset.moonDirection ?? _moonDirFallback;
    // 0: sunDirAlt
    paramsData[0] = preset.sunDirection.x;
    paramsData[1] = preset.sunDirection.y;
    paramsData[2] = preset.sunDirection.z;
    paramsData[3] = preset.sunAltitudeDeg;
    // 1: moonDirAlt
    paramsData[4] = moonDir.x;
    paramsData[5] = moonDir.y;
    paramsData[6] = moonDir.z;
    paramsData[7] = preset.moonAltitudeDeg ?? -20;
    // 2: sunColorInt
    _col.setHex(preset.sunColor);
    paramsData[8] = _col.r;
    paramsData[9] = _col.g;
    paramsData[10] = _col.b;
    paramsData[11] = preset.sunIntensityHigh;
    // 3: moonColorInt
    _col.setHex(preset.moonColor ?? 0xbcd8f5);
    paramsData[12] = _col.r;
    paramsData[13] = _col.g;
    paramsData[14] = _col.b;
    paramsData[15] = preset.moonIntensity ?? 0;
    // 4: skyTopNight
    _col.setHex(preset.skyTopColor);
    paramsData[16] = _col.r;
    paramsData[17] = _col.g;
    paramsData[18] = _col.b;
    paramsData[19] = preset.nightMix;
    // 5: skyHorizonAurora
    _col.setHex(preset.skyHorizonColor);
    paramsData[20] = _col.r;
    paramsData[21] = _col.g;
    paramsData[22] = _col.b;
    paramsData[23] = auroraAuto;
    // 6: oceanDeepTime
    _col.setHex(preset.oceanDeepColor);
    paramsData[24] = _col.r;
    paramsData[25] = _col.g;
    paramsData[26] = _col.b;
    paramsData[27] = timeSeconds;
    // 7: oceanShallowExposure
    _col.setHex(preset.oceanShallowColor);
    paramsData[28] = _col.r;
    paramsData[29] = _col.g;
    paramsData[30] = _col.b;
    paramsData[31] = preset.exposure;

    device.queue.writeBuffer(paramsBuffer, 0, paramsData);

    const encoder = device.createCommandEncoder();
    const skyPass = encoder.beginComputePass();
    skyPass.setPipeline(skyPipeline);
    skyPass.setBindGroup(0, skyBindGroup);
    skyPass.dispatchWorkgroups(Math.ceil(skyW / 8), Math.ceil(skyH / 8));
    skyPass.end();

    const iblPass = encoder.beginComputePass();
    iblPass.setPipeline(iblPipeline);
    iblPass.setBindGroup(0, iblBindGroup);
    iblPass.dispatchWorkgroups(Math.ceil(iblW / 8), Math.ceil(iblH / 8));
    iblPass.end();

    device.queue.submit([encoder.finish()]);
    updateCount++;
    return true;
  }

  return {
    skyViewLut,
    iblTexture,
    backend: "COMPUTE_SKY_VIEW_AND_IBL_ZERO_READBACK",
    update,
    getUpdateCount: () => updateCount,
    dispose() {
      skyViewLut.dispose();
      iblTexture.dispose();
      paramsBuffer?.destroy?.();
    },
  };
}
