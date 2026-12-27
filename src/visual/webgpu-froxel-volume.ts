import {
  HalfFloatType,
  LinearFilter,
  Matrix4,
  PerspectiveCamera,
  PointLight,
  RGBAFormat,
  Storage3DTexture,
  Vector3,
} from "three/webgpu";

import type { GpuTimestampPassHook } from "./webgpu-profiler";

export interface WebGpuFroxelVolume {
  readonly texture: Storage3DTexture;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly slices: number;
  readonly usesF16: boolean;
  update(
    camera: PerspectiveCamera,
    lights: readonly PointLight[],
    timeSeconds: number,
    sunDirection?: Vector3,
    passTimer?: GpuTimestampPassHook | null,
    atmosphere?: { sunColorHex?: number; ambientColorHex?: number; mistScale?: number; nightMix?: number },
  ): void;
  readCenter(): Promise<Float32Array>;
  dispose(): void;
}

const MAX_LIGHTS = 24;
const PARAM_FLOATS = 56;
const LIGHT_FLOATS = 8;
const worldPosition = new Vector3();

export async function createWebGpuFroxelVolume(
  renderer: any,
  width = 120,
  height = 68,
  depth = 48,
  options?: { enableF16?: boolean; maxLights?: number },
): Promise<WebGpuFroxelVolume> {
  const device = renderer.backend.device;
  const maxLights = Math.max(8, Math.min(64, Math.round(options?.maxLights ?? MAX_LIGHTS)));
  const usesF16 = Boolean(options?.enableF16 && device?.features?.has?.("shader-f16"));
  const volume = new Storage3DTexture(width, height, depth);
  volume.format = RGBAFormat;
  volume.type = HalfFloatType;
  volume.minFilter = LinearFilter;
  volume.magFilter = LinearFilter;
  let paramsBuffer: any = null;
  let lightsBuffer: any = null;
  try {
    await renderer.initTextureAsync(volume);
    const gpuTexture = renderer.backend.get(volume).texture;
    if (!gpuTexture || gpuTexture.dimension !== "3d" || gpuTexture.format !== "rgba16float") {
      throw new Error(`Froxel Storage3DTexture initialization failed: ${gpuTexture?.dimension}/${gpuTexture?.format}`);
    }

    const usage = (globalThis as any).GPUBufferUsage;
    paramsBuffer = device.createBuffer({
      size: PARAM_FLOATS * Float32Array.BYTES_PER_ELEMENT,
      usage: usage.UNIFORM | usage.COPY_DST,
    });
    lightsBuffer = device.createBuffer({
      size: maxLights * LIGHT_FLOATS * Float32Array.BYTES_PER_ELEMENT,
      usage: usage.STORAGE | usage.COPY_DST,
    });
    const shaderModule = device.createShaderModule({ code: `
    ${usesF16 ? "enable f16;" : ""}
    struct Params {
      inverseProjection: mat4x4<f32>,
      cameraWorld: mat4x4<f32>,
      cameraPositionTime: vec4<f32>,
      clipSunXSunY: vec4<f32>,
      sunZLightCount: vec4<f32>,
      sunColorMist: vec4<f32>,
      ambientColorNight: vec4<f32>,
    };
    struct Light {
      positionRange: vec4<f32>,
      colorIntensity: vec4<f32>,
    };
    @group(0) @binding(0) var volume: texture_storage_3d<rgba16float, write>;
    @group(0) @binding(1) var<uniform> params: Params;
    @group(0) @binding(2) var<storage, read> lights: array<Light>;

    fn hash31(p: vec3<f32>) -> f32 {
      var q = fract(p * vec3<f32>(0.1031, 0.1030, 0.0973));
      q += dot(q, q.yzx + 33.33);
      return fract((q.x + q.y) * q.z);
    }

    fn hgPhase(cosTheta: f32, g: f32) -> f32 {
      let g2 = g * g;
      return (1.0 - g2) / max(0.001, 12.56637 * pow(1.0 + g2 - 2.0 * g * cosTheta, 1.5));
    }

    @compute @workgroup_size(4, 4, 4)
    fn main(@builtin(global_invocation_id) id: vec3<u32>) {
      if (id.x >= ${width}u || id.y >= ${height}u || id.z >= ${depth}u) { return; }

      let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(${width}.0, ${height}.0);
      let ndc = uv * 2.0 - 1.0;
      let farViewH = params.inverseProjection * vec4<f32>(ndc, 1.0, 1.0);
      let farView = farViewH.xyz / max(0.0001, farViewH.w);
      let rayView = normalize(farView);
      let rayWorld = normalize((params.cameraWorld * vec4<f32>(rayView, 0.0)).xyz);
      let nearPlane = params.clipSunXSunY.x;
      let farPlane = params.clipSunXSunY.y;
      let slice = (f32(id.z) + 0.5) / ${depth}.0;
      let viewDistance = nearPlane * pow(farPlane / nearPlane, slice);
      let cameraPosition = params.cameraPositionTime.xyz;
      let world = cameraPosition + rayWorld * viewDistance;

      let seaFog = exp(-max(world.y, 0.0) * 0.115) * (0.00018 + 0.00020 * smoothstep(55.0, 360.0, viewDistance));
      let marineLayer = exp(-abs(world.y - 3.0) * 0.32) * 0.00010;
      let cloudBase = smoothstep(22.0, 25.0, world.y) * (1.0 - smoothstep(36.0, 43.0, world.y));
      let windPosition = world * vec3<f32>(0.055, 0.11, 0.055) + vec3<f32>(params.cameraPositionTime.w * 0.012, 0.0, params.cameraPositionTime.w * 0.006);
      let cloudNoise = hash31(floor(windPosition)) * 0.52 + hash31(floor(windPosition * 2.07)) * 0.31 + hash31(floor(windPosition * 4.13)) * 0.17;
      let cloudDensity = cloudBase * smoothstep(0.48, 0.76, cloudNoise) * 0.00070;
      let mistScale = max(0.35, params.sunColorMist.w);
      var density = (seaFog + marineLayer) * mistScale + cloudDensity;

      let lightCount = min(u32(params.sunZLightCount.y), ${maxLights}u);
      for (var smokeIndex = 0u; smokeIndex < lightCount; smokeIndex++) {
        let smokeLight = lights[smokeIndex];
        let warmSource = smokeLight.colorIntensity.r > smokeLight.colorIntensity.b * 1.2;
        let smokeRadius = max(smokeLight.positionRange.w * 1.25, 0.001);
        let smokeDistance = distance(smokeLight.positionRange.xyz, world);
        let smokeFalloff = pow(max(0.0, 1.0 - smokeDistance / smokeRadius), 2.0);
        density += select(0.0, smokeFalloff * 0.00035 * smokeLight.colorIntensity.a, warmSource);
      }
      density = clamp(density, 0.0, 0.012);

      let sunDirection = normalize(vec3<f32>(params.clipSunXSunY.zw, params.sunZLightCount.x));
      let viewToCamera = -rayWorld;
      let nightBoost = 1.0 + params.ambientColorNight.w * 0.25;
      let sunTint = params.sunColorMist.rgb;
      let ambTint = params.ambientColorNight.rgb;
      ${usesF16 ? `
      let sunPhase = f16(hgPhase(dot(viewToCamera, sunDirection), 0.62));
      let d16 = f16(density);
      var inscattering = d16 * (vec3<f16>(ambTint) * 0.62h + vec3<f16>(sunTint) * sunPhase * f16(2.8 * (1.0 - params.ambientColorNight.w * 0.82)));

      for (var lightIndex = 0u; lightIndex < lightCount; lightIndex++) {
        let light = lights[lightIndex];
        let offset = light.positionRange.xyz - world;
        let distanceToLight = length(offset);
        let range = max(light.positionRange.w * 1.4, 0.001);
        let attenuation = f16(pow(max(0.0, 1.0 - distanceToLight / range), 2.0));
        let lightDirection = offset / max(distanceToLight, 0.001);
        let phase = f16(hgPhase(dot(viewToCamera, lightDirection), 0.35));
        let cappedInt = f16(min(light.colorIntensity.a, 3.0));
        inscattering += d16 * vec3<f16>(light.colorIntensity.rgb) * cappedInt * attenuation * phase * f16(0.95 * nightBoost);
      }

      textureStore(volume, vec3<i32>(id), vec4<f32>(min(vec3<f32>(inscattering), vec3<f32>(0.65)), density));
      ` : `
      let sunPhase = hgPhase(dot(viewToCamera, sunDirection), 0.62);
      var inscattering = density * (ambTint * 0.62 + sunTint * sunPhase * 2.8 * (1.0 - params.ambientColorNight.w * 0.82));

      for (var lightIndex = 0u; lightIndex < lightCount; lightIndex++) {
        let light = lights[lightIndex];
        let offset = light.positionRange.xyz - world;
        let distanceToLight = length(offset);
        let range = max(light.positionRange.w * 1.4, 0.001);
        let attenuation = pow(max(0.0, 1.0 - distanceToLight / range), 2.0);
        let lightDirection = offset / max(distanceToLight, 0.001);
        let phase = hgPhase(dot(viewToCamera, lightDirection), 0.35);
        let cappedInt = min(light.colorIntensity.a, 3.0);
        inscattering += density * light.colorIntensity.rgb * cappedInt * attenuation * phase * 0.95 * nightBoost;
      }

      textureStore(volume, vec3<i32>(id), vec4<f32>(min(inscattering, vec3<f32>(0.65)), density));
      `}
    }`,
    });
    const compilationInfo = await shaderModule.getCompilationInfo();
    const compilationErrors = compilationInfo.messages.filter((message: any) => message.type === "error");
    if (compilationErrors.length) {
      throw new Error(compilationErrors.map((message: any) => `${message.lineNum}:${message.linePos} ${message.message}`).join(" | "));
    }
    const pipeline = await device.createComputePipelineAsync({
      layout: "auto",
      compute: { module: shaderModule, entryPoint: "main" },
    });
    const bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: gpuTexture.createView({ baseMipLevel: 0, mipLevelCount: 1 }) },
        { binding: 1, resource: { buffer: paramsBuffer } },
        { binding: 2, resource: { buffer: lightsBuffer } },
      ],
    });
    const params = new Float32Array(PARAM_FLOATS);
    const lightData = new Float32Array(maxLights * LIGHT_FLOATS);
    const inverseProjection = new Matrix4();

    return {
      texture: volume,
      width,
      height,
      depth,
      slices: depth,
      usesF16,
      update(camera, lights, timeSeconds, sunDirection, passTimer, atmosphere) {
        camera.updateMatrixWorld();
        inverseProjection.copy(camera.projectionMatrix).invert();
        params.set(inverseProjection.elements, 0);
        params.set(camera.matrixWorld.elements, 16);
        params.set([camera.position.x, camera.position.y, camera.position.z, timeSeconds], 32);
        const sunLength = sunDirection ? Math.max(sunDirection.length(), 1e-5) : Math.hypot(-20, 30, 18);
        const sx = (sunDirection ? sunDirection.x : -20) / sunLength;
        const sy = (sunDirection ? sunDirection.y : 30) / sunLength;
        const sz = (sunDirection ? sunDirection.z : 18) / sunLength;
        params.set([camera.near, camera.far, sx, sy], 36);
        params.set([sz, Math.min(lights.length, maxLights), 0, 0], 40);
        const sunHex = atmosphere?.sunColorHex ?? 0xffa052;
        const ambHex = atmosphere?.ambientColorHex ?? 0x1c2938;
        const sr = ((sunHex >> 16) & 0xff) / 255;
        const sg = ((sunHex >> 8) & 0xff) / 255;
        const sb = (sunHex & 0xff) / 255;
        const ar = ((ambHex >> 16) & 0xff) / 255 * 0.42;
        const ag = ((ambHex >> 8) & 0xff) / 255 * 0.42;
        const ab = (ambHex & 0xff) / 255 * 0.42;
        params.set([sr, sg, sb, atmosphere?.mistScale ?? 1.0], 44);
        params.set([ar, ag, ab, atmosphere?.nightMix ?? 0.0], 48);
        lightData.fill(0);
        lights.slice(0, maxLights).forEach((light, index) => {
          light.getWorldPosition(worldPosition);
          const offset = index * LIGHT_FLOATS;
          lightData.set([worldPosition.x, worldPosition.y, worldPosition.z, light.distance], offset);
          lightData.set([light.color.r, light.color.g, light.color.b, light.intensity], offset + 4);
        });
        device.queue.writeBuffer(paramsBuffer, 0, params);
        device.queue.writeBuffer(lightsBuffer, 0, lightData);
        const encoder = device.createCommandEncoder();
        const computePass = encoder.beginComputePass(passTimer ? {
          timestampWrites: {
            querySet: passTimer.querySet,
            beginningOfPassWriteIndex: passTimer.beginIndex,
            endOfPassWriteIndex: passTimer.endIndex,
          },
        } : undefined);
        computePass.setPipeline(pipeline);
        computePass.setBindGroup(0, bindGroup);
        computePass.dispatchWorkgroups(Math.ceil(width / 4), Math.ceil(height / 4), Math.ceil(depth / 4));
        computePass.end();
        if (passTimer) passTimer.commit(encoder);
        device.queue.submit([encoder.finish()]);
      },
      async readCenter() {
        const mapMode = (globalThis as any).GPUMapMode;
        const buffer = device.createBuffer({ size: 256, usage: usage.COPY_DST | usage.MAP_READ });
        let mapped = false;
        try {
          const encoder = device.createCommandEncoder();
          encoder.copyTextureToBuffer(
            { texture: gpuTexture, origin: [Math.floor(width / 2), Math.floor(height / 2), Math.floor(depth / 2)] },
            { buffer, bytesPerRow: 256, rowsPerImage: 1 },
            [1, 1, 1],
          );
          device.queue.submit([encoder.finish()]);
          await buffer.mapAsync(mapMode.READ);
          mapped = true;
          const half = new Uint16Array(buffer.getMappedRange(), 0, 4);
          const convert = (value: number) => {
            const sign = (value & 0x8000) ? -1 : 1;
            const exponent = (value >> 10) & 0x1f;
            const fraction = value & 0x3ff;
            if (exponent === 0) return sign * 2 ** -14 * (fraction / 1024);
            if (exponent === 31) return fraction ? NaN : sign * Infinity;
            return sign * 2 ** (exponent - 15) * (1 + fraction / 1024);
          };
          return new Float32Array(Array.from(half, convert));
        } finally {
          if (mapped) {
            try { buffer.unmap(); } catch {}
          }
          buffer.destroy();
        }
      },
      dispose() {
        paramsBuffer.destroy();
        lightsBuffer.destroy();
        volume.dispose();
      },
    };
  } catch (error) {
    paramsBuffer?.destroy();
    lightsBuffer?.destroy();
    volume.dispose();
    throw error;
  }
}
