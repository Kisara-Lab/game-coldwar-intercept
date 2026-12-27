import {
  FloatType,
  NearestFilter,
  NearestMipmapNearestFilter,
  RGFormat,
  StorageTexture,
} from "three/webgpu";

import type { GpuTimestampPassHook } from "./webgpu-profiler";

export interface WebGpuHiZRuntime {
  readonly levels: number;
  readonly width: number;
  readonly height: number;
  readonly near: number;
  readonly far: number;
  readonly texture: StorageTexture;
  readonly usesSubgroups: boolean;
  update(sourceDepth: any, sampleCount?: number, passTimer?: GpuTimestampPassHook | null): void;
  readLastMinimum(): Promise<number>;
  readLastRange(): Promise<{ minimum: number; maximum: number }>;
  readBaseCenter(): Promise<number>;
  dispose(): void;
}

export async function createWebGpuHiZRuntime(
  renderer: any,
  width: number,
  height: number,
  near = 0.1,
  far = 1000,
  options?: { enableSubgroups?: boolean },
): Promise<WebGpuHiZRuntime> {
  const device = renderer.backend.device;
  const usesSubgroups = Boolean(options?.enableSubgroups && device?.features?.has?.("subgroups"));
  const levels = Math.floor(Math.log2(Math.max(width, height))) + 1;
  if (!(near > 0 && far > near)) throw new Error(`Invalid Hi-Z projection range: ${near}..${far}`);
  const storageTexture = new StorageTexture(width, height);
  storageTexture.format = RGFormat;
  storageTexture.type = FloatType;
  storageTexture.magFilter = NearestFilter;
  storageTexture.minFilter = NearestMipmapNearestFilter;
  storageTexture.generateMipmaps = true;
  try {
    await renderer.initTextureAsync(storageTexture);
    const texture = renderer.backend.get(storageTexture).texture;
    if (!texture || texture.mipLevelCount !== levels) {
      throw new Error(`Hi-Z storage texture initialization failed: expected ${levels} mip levels`);
    }
    // Allocation needs the full chain, but only the min-reduction compute pass may populate it.
    storageTexture.generateMipmaps = false;
    const module = device.createShaderModule({ code: `
    ${usesSubgroups ? "enable subgroups;" : ""}
    fn viewDistance(depth: f32) -> f32 {
      let viewZ = (${near} * ${far}) / ((${far} - ${near}) * depth - ${far});
      return -viewZ;
    }
    @group(0) @binding(0) var sourceDepth: texture_depth_multisampled_2d;
    @group(0) @binding(1) var destinationDepth: texture_storage_2d<rg32float, write>;
    @compute @workgroup_size(8, 8)
    fn copyDepth(@builtin(global_invocation_id) id: vec3<u32>) {
      let size = textureDimensions(destinationDepth);
      if (id.x >= size.x || id.y >= size.y) { return; }
      let coordinate = vec2<i32>(id.xy);
      let d0 = textureLoad(sourceDepth, coordinate, 0);
      let d1 = textureLoad(sourceDepth, coordinate, 1);
      let d2 = textureLoad(sourceDepth, coordinate, 2);
      let d3 = textureLoad(sourceDepth, coordinate, 3);
      let v0 = viewDistance(d0);
      let v1 = viewDistance(d1);
      let v2 = viewDistance(d2);
      let v3 = viewDistance(d3);
      let minimumDepth = min(min(v0, v1), min(v2, v3));
      let maximumDepth = max(max(v0, v1), max(v2, v3));
      textureStore(destinationDepth, coordinate, vec4<f32>(minimumDepth, maximumDepth, 0.0, 1.0));
    }
    @group(2) @binding(0) var sourceDepthSingle: texture_depth_2d;
    @group(2) @binding(1) var destinationDepthSingle: texture_storage_2d<rg32float, write>;
    @compute @workgroup_size(8, 8)
    fn copyDepthSingle(@builtin(global_invocation_id) id: vec3<u32>) {
      let size = textureDimensions(destinationDepthSingle);
      if (id.x >= size.x || id.y >= size.y) { return; }
      let coordinate = vec2<i32>(id.xy);
      let depth = textureLoad(sourceDepthSingle, coordinate, 0);
      let distance = viewDistance(depth);
      textureStore(destinationDepthSingle, coordinate, vec4<f32>(distance, distance, 0.0, 1.0));
    }
    @group(1) @binding(0) var sourceMin: texture_2d<f32>;
    @group(1) @binding(1) var destinationMin: texture_storage_2d<rg32float, write>;
    @compute @workgroup_size(8, 8)
    fn reduceMin(@builtin(global_invocation_id) id: vec3<u32>) {
      let destinationSize = textureDimensions(destinationMin);
      let inBounds = id.x < destinationSize.x && id.y < destinationSize.y;
      let clampedId = min(id.xy, max(destinationSize, vec2<u32>(1u)) - vec2<u32>(1u));
      let sourceSize = textureDimensions(sourceMin);
      let base = vec2<i32>(clampedId * 2u);
      let maximum = vec2<i32>(sourceSize) - vec2<i32>(1);
      let d0 = textureLoad(sourceMin, min(base, maximum), 0).rg;
      let d1 = textureLoad(sourceMin, min(base + vec2<i32>(1, 0), maximum), 0).rg;
      let d2 = textureLoad(sourceMin, min(base + vec2<i32>(0, 1), maximum), 0).rg;
      let d3 = textureLoad(sourceMin, min(base + vec2<i32>(1, 1), maximum), 0).rg;
      ${usesSubgroups ? `
      let localMin = min(min(d0.x, d1.x), min(d2.x, d3.x));
      let localMax = max(max(d0.y, d1.y), max(d2.y, d3.y));
      let sgMin = subgroupMin(localMin);
      let sgMax = subgroupMax(localMax);
      let minimumDepth = max(localMin, sgMin);
      let maximumDepth = min(localMax, sgMax);
      ` : `
      let minimumDepth = min(min(d0.x, d1.x), min(d2.x, d3.x));
      let maximumDepth = max(max(d0.y, d1.y), max(d2.y, d3.y));
      `}
      if (inBounds) {
        textureStore(destinationMin, vec2<i32>(clampedId), vec4<f32>(minimumDepth, maximumDepth, 0.0, 1.0));
      }
    }`,
    });
    const copyPipeline = device.createComputePipeline({ layout: "auto", compute: { module, entryPoint: "copyDepth" } });
    const copySinglePipeline = device.createComputePipeline({ layout: "auto", compute: { module, entryPoint: "copyDepthSingle" } });
    const reducePipeline = device.createComputePipeline({ layout: "auto", compute: { module, entryPoint: "reduceMin" } });
    const mipViews = Array.from({ length: levels }, (_, level) => texture.createView({ baseMipLevel: level, mipLevelCount: 1 }));
    const reduceLayout = reducePipeline.getBindGroupLayout(1);
    const reduceBindGroups = Array.from({ length: Math.max(0, levels - 1) }, (_, index) =>
      device.createBindGroup({
        layout: reduceLayout,
        entries: [
          { binding: 0, resource: mipViews[index] },
          { binding: 1, resource: mipViews[index + 1] },
        ],
      }),
    );
    const copyGroupCache = new WeakMap<object, Map<number, any>>();

    const readBuffer = async (copySetup: (encoder: any, buffer: any) => void) => {
      const bufferUsage = (globalThis as any).GPUBufferUsage;
      const mapMode = (globalThis as any).GPUMapMode;
      const buffer = device.createBuffer({ size: 256, usage: bufferUsage.COPY_DST | bufferUsage.MAP_READ });
      let mapped = false;
      try {
        const encoder = device.createCommandEncoder();
        copySetup(encoder, buffer);
        device.queue.submit([encoder.finish()]);
        await buffer.mapAsync(mapMode.READ);
        mapped = true;
        return new Float32Array(buffer.getMappedRange(), 0, 2).slice();
      } finally {
        if (mapped) {
          try { buffer.unmap(); } catch {}
        }
        buffer.destroy();
      }
    };

    return {
      levels,
      width,
      height,
      near,
      far,
      texture: storageTexture,
      usesSubgroups,
      update(sourceDepth, sampleCount = 4, passTimer) {
        const encoder = device.createCommandEncoder();
        let pass = encoder.beginComputePass(passTimer ? {
          timestampWrites: {
            querySet: passTimer.querySet,
            beginningOfPassWriteIndex: passTimer.beginIndex,
            endOfPassWriteIndex: passTimer.endIndex,
          },
        } : undefined);
        const isMultisampled = sampleCount > 1;
        const activeCopyPipeline = isMultisampled ? copyPipeline : copySinglePipeline;
        const copyGroupIndex = isMultisampled ? 0 : 2;
        const cacheKey = isMultisampled ? 4 : 1;
        let bySample = copyGroupCache.get(sourceDepth);
        if (!bySample) {
          bySample = new Map<number, any>();
          copyGroupCache.set(sourceDepth, bySample);
        }
        let copyGroup = bySample.get(cacheKey);
        if (!copyGroup) {
          copyGroup = device.createBindGroup({
            layout: activeCopyPipeline.getBindGroupLayout(copyGroupIndex),
            entries: [
              { binding: 0, resource: sourceDepth.createView() },
              { binding: 1, resource: mipViews[0] },
            ],
          });
          bySample.set(cacheKey, copyGroup);
        }
        pass.setPipeline(activeCopyPipeline);
        pass.setBindGroup(copyGroupIndex, copyGroup);
        pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
        pass.end();
        for (let level = 1; level < levels; level++) {
          const mipWidth = Math.max(1, width >> level);
          const mipHeight = Math.max(1, height >> level);
          pass = encoder.beginComputePass();
          pass.setPipeline(reducePipeline);
          pass.setBindGroup(1, reduceBindGroups[level - 1]);
          pass.dispatchWorkgroups(Math.ceil(mipWidth / 8), Math.ceil(mipHeight / 8));
          pass.end();
        }
        if (passTimer) passTimer.commit(encoder);
        device.queue.submit([encoder.finish()]);
      },
      async readLastMinimum() {
        const values = await readBuffer((encoder, buffer) => {
          encoder.copyTextureToBuffer(
            { texture, mipLevel: levels - 1 },
            { buffer, bytesPerRow: 256, rowsPerImage: 1 },
            [1, 1, 1],
          );
        });
        return values[0];
      },
      async readLastRange() {
        const values = await readBuffer((encoder, buffer) => {
          encoder.copyTextureToBuffer(
            { texture, mipLevel: levels - 1 },
            { buffer, bytesPerRow: 256, rowsPerImage: 1 },
            [1, 1, 1],
          );
        });
        return { minimum: values[0], maximum: values[1] };
      },
      async readBaseCenter() {
        const values = await readBuffer((encoder, buffer) => {
          encoder.copyTextureToBuffer(
            { texture, mipLevel: 0, origin: [Math.floor(width / 2), Math.floor(height / 2), 0] },
            { buffer, bytesPerRow: 256, rowsPerImage: 1 },
            [1, 1, 1],
          );
        });
        return values[0];
      },
      dispose() {
        storageTexture.dispose();
      },
    };
  } catch (error) {
    storageTexture.dispose();
    throw error;
  }
}
