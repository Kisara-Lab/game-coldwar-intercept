import {
  LinearFilter,
  NoColorSpace,
  RGBAFormat,
  RepeatWrapping,
  Storage3DTexture,
  StorageTexture,
  UnsignedByteType,
  type PerspectiveCamera,
  type WebGPURenderer,
} from "three/webgpu";
import { createNativeWebGpuOceanSpectrum, type NativeWebGpuOceanSpectrum } from "./webgpu-ocean-spectrum";
import { createNativeWebGpuAtmosphereLuts, type NativeWebGpuAtmosphereLuts } from "./webgpu-atmosphere-luts";
import { createWebGpuFroxelVolume, type WebGpuFroxelVolume } from "./webgpu-froxel-volume";
import { createWebGpuHiZRuntime, type WebGpuHiZRuntime } from "./webgpu-hiz";
import { createNativeWebGpuParticleRuntime, type NativeWebGpuParticleRuntime } from "./webgpu-particles";
import { createNativeWebGpuDynamicSky, type NativeWebGpuDynamicSky } from "./webgpu-dynamic-sky";
import { createNativeWebGpuCelestialSky, type NativeWebGpuCelestialSky } from "./webgpu-celestial-sky";
import { resolveWebGpuComputeFeatures, type WebGpuComputeFeatures } from "./webgpu-features";

const DETAIL_SIZE = 128;
const VOLUME_WIDTH = 64;
const VOLUME_HEIGHT = 32;
const VOLUME_DEPTH = 64;

export interface NativeWebGpuUltraResources {
  readonly preset: "high" | "ultra" | "epic";
  readonly detailSize: number;
  readonly volumeDimensions: readonly [number, number, number];
  readonly particleBudget: number;
  readonly features: WebGpuComputeFeatures;
  readonly detailTexture: StorageTexture;
  readonly volumeTexture: Storage3DTexture;
  readonly oceanSpectrum: NativeWebGpuOceanSpectrum;
  readonly atmosphere: NativeWebGpuAtmosphereLuts;
  readonly dynamicSky: NativeWebGpuDynamicSky;
  readonly celestialSky: NativeWebGpuCelestialSky;
  readonly froxel: WebGpuFroxelVolume;
  readonly particles: NativeWebGpuParticleRuntime;
  hiz: WebGpuHiZRuntime;
  recreateHiZ(width: number, height: number, near: number, far: number): Promise<WebGpuHiZRuntime>;
  dispose(): void;
}

const buildCloudDetailWgsl = (size: number) => `
  @group(0) @binding(0) var outputTexture: texture_storage_2d<rgba8unorm, write>;
  fn hash21(p: vec2<f32>) -> f32 {
    let q = fract(p * vec2<f32>(123.34, 456.21));
    return fract((q.x + q.y) * (q.x + q.y + 45.32));
  }
  fn valueNoise(p: vec2<f32>) -> f32 {
    let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2<f32>(1.0, 0.0)), u.x),
      mix(hash21(i + vec2<f32>(0.0, 1.0)), hash21(i + vec2<f32>(1.0, 1.0)), u.x),
      u.y
    );
  }
  @compute @workgroup_size(8, 8)
  fn main(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= ${size}u || id.y >= ${size}u) { return; }
    var p = vec2<f32>(id.xy) / ${size}.0 * 8.0;
    var n = 0.0; var amplitude = 0.56;
    for (var octave = 0; octave < 5; octave++) {
      n += valueNoise(p) * amplitude;
      p = p * 2.03 + vec2<f32>(7.1, 3.7);
      amplitude *= 0.5;
    }
    let ridge = 1.0 - abs(n * 1.15 - 1.0);
    textureStore(outputTexture, vec2<i32>(id.xy), vec4<f32>(n, ridge, hash21(vec2<f32>(id.xy)), 1.0));
  }
`;

const buildCloudVolumeWgsl = (w: number, h: number, d: number) => `
  @group(0) @binding(0) var volumeTexture: texture_storage_3d<rgba8unorm, write>;
  fn hash31(p: vec3<f32>) -> f32 {
    let q = fract(p * vec3<f32>(127.1, 311.7, 74.7));
    return fract((q.x + q.y + q.z) * (q.x + q.y + q.z + 31.32));
  }
  fn noise(p: vec3<f32>) -> f32 {
    let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
    let a = mix(hash31(i), hash31(i + vec3<f32>(1, 0, 0)), u.x);
    let b = mix(hash31(i + vec3<f32>(0, 1, 0)), hash31(i + vec3<f32>(1, 1, 0)), u.x);
    let c = mix(hash31(i + vec3<f32>(0, 0, 1)), hash31(i + vec3<f32>(1, 0, 1)), u.x);
    let d2 = mix(hash31(i + vec3<f32>(0, 1, 1)), hash31(i + vec3<f32>(1, 1, 1)), u.x);
    return mix(mix(a, b, u.y), mix(c, d2, u.y), u.z);
  }
  fn field(p0: vec3<f32>) -> f32 {
    var p = p0 * vec3<f32>(1.0, 1.35, 1.0);
    var n = 0.0; var a = 0.56;
    for (var i = 0; i < 4; i++) {
      n += noise(p) * a;
      p = p * 2.03 + vec3<f32>(5.3, 7.1, 3.7);
      a *= 0.5;
    }
    let hh = p0.y;
    let shape = smoothstep(0.01, 0.18, hh) * (1.0 - smoothstep(0.7, 0.99, hh));
    return max(0.0, (n - 0.46) * 2.15) * shape;
  }
  @compute @workgroup_size(4, 4, 4)
  fn main(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= ${w}u || id.y >= ${h}u || id.z >= ${d}u) { return; }
    let uv = (vec3<f32>(id) + 0.5) / vec3<f32>(${w}.0, ${h}.0, ${d}.0);
    let p = uv * vec3<f32>(5.0, 2.6, 5.0);
    let density = field(uv);
    let erosion = noise(p * 3.7 + vec3<f32>(9.1, 2.7, 5.4));
    let sunStep = vec3<f32>(0.055, 0.035, -0.04);
    var optical = 0.0;
    for (var s = 1; s <= 5; s++) {
      optical += field(fract(uv + sunStep * f32(s))) * (1.0 - f32(s) * 0.1);
    }
    let light = exp(-optical * 0.9);
    textureStore(volumeTexture, vec3<i32>(id), vec4<f32>(density, erosion, light, 1.0));
  }
`;

export async function initializeNativeWebGpuUltra(
  renderer: WebGPURenderer,
  width: number,
  height: number,
  camera: PerspectiveCamera,
  adapterInfo?: { subgroupMinSize?: number; subgroupMaxSize?: number } | null,
  options?: { preset?: "high" | "ultra" | "epic"; forceOverride?: boolean },
): Promise<NativeWebGpuUltraResources> {
  const backend = renderer.backend as unknown as { device: any; get: (resource: any) => { texture: any } };
  const device = backend.device;
  if (!device) throw new Error("Native WebGPU Ultra requires an initialized WebGPU device");
  const features = resolveWebGpuComputeFeatures(device, adapterInfo);
  const preset: "high" | "ultra" | "epic" =
    options?.preset === "epic" ? "epic" : options?.preset === "high" ? "high" : "ultra";
  const isEpic = preset === "epic";
  const isHighBase = preset === "high";
  const maxDim2D = Number(device?.limits?.maxTextureDimension2D ?? 8192);
  const detailSize = isEpic && (maxDim2D >= 256 || options?.forceOverride) ? 256 : isHighBase ? 64 : DETAIL_SIZE;
  const volW = isEpic ? 128 : VOLUME_WIDTH;
  const volH = isEpic ? 48 : isHighBase ? 24 : VOLUME_HEIGHT;
  const volD = isEpic ? 128 : VOLUME_DEPTH;
  const particleBudget = isEpic ? 262144 : isHighBase ? 32768 : 131072;

  const detailTexture = new StorageTexture(detailSize, detailSize);
  detailTexture.format = RGBAFormat;
  detailTexture.type = UnsignedByteType;
  detailTexture.wrapS = RepeatWrapping;
  detailTexture.wrapT = RepeatWrapping;
  detailTexture.minFilter = LinearFilter;
  detailTexture.magFilter = LinearFilter;
  detailTexture.colorSpace = NoColorSpace;
  detailTexture.generateMipmaps = false;

  const volumeTexture = new Storage3DTexture(volW, volH, volD);
  volumeTexture.format = RGBAFormat;
  volumeTexture.type = UnsignedByteType;
  volumeTexture.wrapS = RepeatWrapping;
  volumeTexture.wrapT = RepeatWrapping;
  volumeTexture.wrapR = RepeatWrapping;
  volumeTexture.minFilter = LinearFilter;
  volumeTexture.magFilter = LinearFilter;
  volumeTexture.colorSpace = NoColorSpace;
  volumeTexture.generateMipmaps = false;

  await Promise.all([
    renderer.initTextureAsync(detailTexture),
    renderer.initTextureAsync(volumeTexture),
  ]);
  const detailGpu = backend.get(detailTexture).texture;
  const volumeGpu = backend.get(volumeTexture).texture;

  const detailModule = device.createShaderModule({ code: buildCloudDetailWgsl(detailSize) });
  const volumeModule = device.createShaderModule({ code: buildCloudVolumeWgsl(volW, volH, volD) });
  const [detailPipeline, volumePipeline] = await Promise.all([
    device.createComputePipelineAsync({ layout: "auto", compute: { module: detailModule, entryPoint: "main" } }),
    device.createComputePipelineAsync({ layout: "auto", compute: { module: volumeModule, entryPoint: "main" } }),
  ]);

  const detailBindGroup = device.createBindGroup({
    layout: detailPipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: detailGpu.createView() }],
  });
  const volumeBindGroup = device.createBindGroup({
    layout: volumePipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: volumeGpu.createView() }],
  });

  const encoder = device.createCommandEncoder();
  const detailPass = encoder.beginComputePass();
  detailPass.setPipeline(detailPipeline);
  detailPass.setBindGroup(0, detailBindGroup);
  detailPass.dispatchWorkgroups(detailSize / 8, detailSize / 8);
  detailPass.end();

  const volumePass = encoder.beginComputePass();
  volumePass.setPipeline(volumePipeline);
  volumePass.setBindGroup(0, volumeBindGroup);
  volumePass.dispatchWorkgroups(volW / 4, volH / 4, volD / 4);
  volumePass.end();
  device.queue.submit([encoder.finish()]);

  const [oceanSpectrum, atmosphere, dynamicSky, celestialSky, froxel, hiz] = await Promise.all([
    createNativeWebGpuOceanSpectrum(renderer, {
      enableF16: features.shaderF16Enabled,
      resolution: isEpic ? 128 : 64,
    }),
    createNativeWebGpuAtmosphereLuts(renderer),
    createNativeWebGpuDynamicSky(renderer, { epic: isEpic }),
    createNativeWebGpuCelestialSky(renderer, {
      epic: isEpic,
      maxTextureDimension2D: maxDim2D,
      forceOverride: Boolean(options?.forceOverride),
    }),
    createWebGpuFroxelVolume(
      renderer,
      isEpic ? 160 : isHighBase ? 64 : 120,
      isEpic ? 90 : isHighBase ? 36 : 68,
      isEpic ? 64 : isHighBase ? 24 : 48,
      { enableF16: features.shaderF16Enabled, maxLights: isEpic ? 32 : isHighBase ? 12 : 24 },
    ),
    createWebGpuHiZRuntime(renderer, Math.max(1, width), Math.max(1, height), camera.near, camera.far, {
      enableSubgroups: features.subgroupsEnabled,
    }),
  ]);
  const particles = createNativeWebGpuParticleRuntime(renderer, particleBudget, {
    enableSubgroups: features.subgroupsEnabled,
  });

  let currentHiZ = hiz;
  const resources: NativeWebGpuUltraResources = {
    preset,
    detailSize,
    volumeDimensions: [volW, volH, volD],
    particleBudget,
    features,
    detailTexture,
    volumeTexture,
    oceanSpectrum,
    atmosphere,
    dynamicSky,
    celestialSky,
    froxel,
    particles,
    get hiz() {
      return currentHiZ;
    },
    set hiz(next) {
      currentHiZ = next;
    },
    async recreateHiZ(nextWidth, nextHeight, near, far) {
      const next = await createWebGpuHiZRuntime(renderer, Math.max(1, nextWidth), Math.max(1, nextHeight), near, far, {
        enableSubgroups: features.subgroupsEnabled,
      });
      const previous = currentHiZ;
      currentHiZ = next;
      previous.dispose();
      return next;
    },
    dispose() {
      detailTexture.dispose();
      volumeTexture.dispose();
      oceanSpectrum.dispose();
      atmosphere.dispose();
      dynamicSky.dispose();
      celestialSky.dispose();
      froxel.dispose();
      particles.dispose();
      currentHiZ.dispose();
    },
  };
  return resources;
}
