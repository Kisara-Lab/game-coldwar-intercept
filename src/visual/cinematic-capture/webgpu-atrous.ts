/**
 * Optional WebGPU Compute accelerator for multi-iteration edge-stopping
 * À-Trous wavelet ray reconstruction (guided by normal + linear depth).
 * Gracefully returns null when WebGPU is unavailable or fails to initialize.
 */
export interface WebGpuAtrousAccelerator {
  denoise(
    colorRgba: Uint8ClampedArray,
    normalDepthRgba: Uint8ClampedArray,
    width: number,
    height: number,
    iterations?: number,
  ): Promise<Uint8ClampedArray | null>;
  dispose(): void;
}

const ATROUS_WGSL = /* wgsl */ `
struct Params {
  width: u32,
  height: u32,
  stepWidth: i32,
  sigmaColor: f32,
  sigmaNormal: f32,
  sigmaDepth: f32,
  _pad0: f32,
  _pad1: f32,
};

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> srcColor: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> gbuf: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> dstColor: array<vec4<f32>>;

fn loadIndex(x: i32, y: i32) -> u32 {
  let cx = clamp(x, 0, i32(params.width) - 1);
  let cy = clamp(y, 0, i32(params.height) - 1);
  return u32(cy) * params.width + u32(cx);
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= params.width || gid.y >= params.height) {
    return;
  }
  let x = i32(gid.x);
  let y = i32(gid.y);
  let cIdx = loadIndex(x, y);
  let cVal = srcColor[cIdx];
  let cG = gbuf[cIdx];
  let cNorm = normalize(cG.xyz * 2.0 - vec3<f32>(1.0));
  let cDepth = cG.w;

  let kernel = array<f32, 5>(0.0625, 0.25, 0.375, 0.25, 0.0625);
  var sum = vec4<f32>(0.0);
  var wSum = 0.0;

  for (var dy: i32 = -2; dy <= 2; dy = dy + 1) {
    for (var dx: i32 = -2; dx <= 2; dx = dx + 1) {
      let sIdx = loadIndex(x + dx * params.stepWidth, y + dy * params.stepWidth);
      let sVal = srcColor[sIdx];
      let sG = gbuf[sIdx];
      let sNorm = normalize(sG.xyz * 2.0 - vec3<f32>(1.0));
      let sDepth = sG.w;

      let dc = sVal.rgb - cVal.rgb;
      let wColor = exp(-dot(dc, dc) / max(0.0001, params.sigmaColor * params.sigmaColor));

      let nd = max(0.0, dot(cNorm, sNorm));
      let wNorm = pow(nd, params.sigmaNormal);

      let dd = abs(sDepth - cDepth);
      let wDepth = exp(-dd / max(0.0001, params.sigmaDepth));

      let k = kernel[dx + 2] * kernel[dy + 2];
      let w = k * wColor * wNorm * wDepth;
      sum = sum + sVal * w;
      wSum = wSum + w;
    }
  }

  dstColor[cIdx] = select(cVal, sum / wSum, wSum > 0.0001);
}
`;

export async function tryCreateWebGpuAtrous(): Promise<WebGpuAtrousAccelerator | null> {
  const gpu = (navigator as Navigator & { gpu?: any }).gpu;
  if (!gpu) return null;
  try {
    const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) return null;
    const device = await adapter.requestDevice();
    const shaderModule = device.createShaderModule({ code: ATROUS_WGSL });
    const pipeline = device.createComputePipeline({
      layout: "auto",
      compute: { module: shaderModule, entryPoint: "main" },
    });

    const bufferUsage = (globalThis as any).GPUBufferUsage;
    const mapMode = (globalThis as any).GPUMapMode;

    return {
      async denoise(colorRgba, normalDepthRgba, width, height, iterations = 3) {
        const count = width * height;
        const floatCount = count * 4;
        const byteLength = floatCount * 4;

        const colorF32 = new Float32Array(floatCount);
        const gbufF32 = new Float32Array(floatCount);
        for (let i = 0; i < floatCount; i++) {
          colorF32[i] = colorRgba[i] / 255;
          gbufF32[i] = normalDepthRgba[i] / 255;
        }

        const bufA = device.createBuffer({
          size: byteLength,
          usage: bufferUsage.STORAGE | bufferUsage.COPY_DST | bufferUsage.COPY_SRC,
        });
        const bufB = device.createBuffer({
          size: byteLength,
          usage: bufferUsage.STORAGE | bufferUsage.COPY_DST | bufferUsage.COPY_SRC,
        });
        const bufG = device.createBuffer({
          size: byteLength,
          usage: bufferUsage.STORAGE | bufferUsage.COPY_DST,
        });
        const bufParams = device.createBuffer({
          size: 32,
          usage: bufferUsage.UNIFORM | bufferUsage.COPY_DST,
        });
        const bufRead = device.createBuffer({
          size: byteLength,
          usage: bufferUsage.COPY_DST | bufferUsage.MAP_READ,
        });

        try {
          device.queue.writeBuffer(bufA, 0, colorF32);
          device.queue.writeBuffer(bufG, 0, gbufF32);

          let src = bufA;
          let dst = bufB;
          for (let iter = 0; iter < iterations; iter++) {
            const stepWidth = 1 << iter;
            const sigmaColor = 0.24 * Math.pow(0.72, iter);
            const paramData = new ArrayBuffer(32);
            const u32 = new Uint32Array(paramData);
            const i32 = new Int32Array(paramData);
            const f32 = new Float32Array(paramData);
            u32[0] = width;
            u32[1] = height;
            i32[2] = stepWidth;
            f32[3] = sigmaColor;
            f32[4] = 28.0;
            f32[5] = 0.045;
            device.queue.writeBuffer(bufParams, 0, paramData);

            const bindGroup = device.createBindGroup({
              layout: pipeline.getBindGroupLayout(0),
              entries: [
                { binding: 0, resource: { buffer: bufParams } },
                { binding: 1, resource: { buffer: src } },
                { binding: 2, resource: { buffer: bufG } },
                { binding: 3, resource: { buffer: dst } },
              ],
            });
            const encoder = device.createCommandEncoder();
            const pass = encoder.beginComputePass();
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, bindGroup);
            pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8), 1);
            pass.end();
            device.queue.submit([encoder.finish()]);

            const tmp = src;
            src = dst;
            dst = tmp;
          }

          const readEncoder = device.createCommandEncoder();
          readEncoder.copyBufferToBuffer(src, 0, bufRead, 0, byteLength);
          device.queue.submit([readEncoder.finish()]);
          await bufRead.mapAsync(mapMode.READ);
          const mapped = new Float32Array(bufRead.getMappedRange().slice(0));
          bufRead.unmap();

          const out = new Uint8ClampedArray(floatCount);
          for (let i = 0; i < floatCount; i++) {
            out[i] = Math.max(0, Math.min(255, Math.round(mapped[i] * 255)));
          }
          return out;
        } catch {
          return null;
        } finally {
          bufA.destroy();
          bufB.destroy();
          bufG.destroy();
          bufParams.destroy();
          bufRead.destroy();
        }
      },
      dispose() {
        try { device.destroy?.(); } catch { /* ignore */ }
      },
    };
  } catch {
    return null;
  }
}
