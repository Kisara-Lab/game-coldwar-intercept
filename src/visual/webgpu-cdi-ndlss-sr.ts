import {
  LinearFilter,
  NoColorSpace,
  RGBAFormat,
  HalfFloatType,
  StorageTexture,
  type WebGPURenderer,
} from "three/webgpu";
import type { GpuTimestampPassHook } from "./webgpu-profiler";

export const CDI_NDLSS_SR_CIN = 6;
export const CDI_NDLSS_SR_CHID = 16;
export const CDI_NDLSS_SR_COUT = 3;
export const CDI_NDLSS_SR_PARAM_COUNT =
  CDI_NDLSS_SR_CHID * CDI_NDLSS_SR_CIN * 9 +
  CDI_NDLSS_SR_CHID +
  CDI_NDLSS_SR_CHID * CDI_NDLSS_SR_CHID * 9 +
  CDI_NDLSS_SR_CHID +
  CDI_NDLSS_SR_COUT * CDI_NDLSS_SR_CHID * 9 +
  CDI_NDLSS_SR_COUT; // 3635

export interface CdiNdlssSrMeta {
  version: number;
  paramCount: number;
  bytes: number;
  metrics?: {
    valRawPsnrDb: number;
    valRcasPsnrDb: number;
    valCdiNdlssSrPsnrDb: number;
    gainVsRawDb: number;
    gainVsRcasDb: number;
    valRawEdgeMae: number;
    valRcasEdgeMae: number;
    valCdiNdlssSrEdgeMae: number;
  };
}

export interface WebGpuCdiNdlssSrRuntime {
  readonly outputTexture: StorageTexture;
  readonly usesF16: boolean;
  readonly width: number;
  readonly height: number;
  readonly weightsLoaded: boolean;
  readonly weightsSource: "trained-f16-bin" | "fallback-edge-prior";
  readonly meta: CdiNdlssSrMeta | null;
  resize(width: number, height: number): Promise<void>;
  dispatch(
    inputGpuTex: any,
    revealageGpuTex: any | null,
    reactiveStrength: number,
    passTimer?: GpuTimestampPassHook | null,
  ): boolean;
  dispose(): void;
}

function f16ToF32(h: number): number {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7c00) >> 10;
  const m = h & 0x03ff;
  if (e === 0) return (s ? -1 : 1) * Math.pow(2, -14) * (m / 1024);
  if (e === 31) return m ? 0 : (s ? -Infinity : Infinity);
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + m / 1024);
}

/** Deterministic subtle edge-restoration fallback prior used only until cdi-ndlss-sr-f16.bin finishes loading. */
function buildFallbackWeights(): Float32Array {
  const w = new Float32Array(CDI_NDLSS_SR_PARAM_COUNT);
  // Layer 1 (offset 0): pass localContrast (ch 5) -> ch 0 (+), ch 1 (-)
  const w1Base = 0;
  const b1Base = CDI_NDLSS_SR_CHID * CDI_NDLSS_SR_CIN * 9;
  const w2Base = b1Base + CDI_NDLSS_SR_CHID;
  const b2Base = w2Base + CDI_NDLSS_SR_CHID * CDI_NDLSS_SR_CHID * 9;
  const w3Base = b2Base + CDI_NDLSS_SR_CHID;
  // Pass channel 5 center tap
  w[w1Base + (0 * CDI_NDLSS_SR_CIN + 5) * 9 + 4] = 0.45;
  w[w1Base + (1 * CDI_NDLSS_SR_CIN + 5) * 9 + 4] = -0.45;
  // Layer 3 combines ch0 - ch1 into RGB detail residual
  for (let c = 0; c < 3; c++) {
    w[w3Base + (c * CDI_NDLSS_SR_CHID + 0) * 9 + 4] = 0.35;
    w[w3Base + (c * CDI_NDLSS_SR_CHID + 1) * 9 + 4] = -0.35;
  }
  return w;
}

function parseWeightsBin(arrayBuffer: ArrayBuffer): Float32Array | null {
  if (arrayBuffer.byteLength < 16) return null;
  const dv = new DataView(arrayBuffer);
  if (
    dv.getUint8(0) !== 0x4e || // N
    dv.getUint8(1) !== 0x56 || // V
    dv.getUint8(2) !== 0x53 || // S
    dv.getUint8(3) !== 0x52    // R
  ) {
    return null;
  }
  const cIn = dv.getUint16(6, true);
  const cHid = dv.getUint16(8, true);
  const cOut = dv.getUint16(10, true);
  const paramCount = dv.getUint32(12, true);
  if (cIn !== CDI_NDLSS_SR_CIN || cHid !== CDI_NDLSS_SR_CHID || cOut !== CDI_NDLSS_SR_COUT || paramCount !== CDI_NDLSS_SR_PARAM_COUNT) {
    return null;
  }
  if (arrayBuffer.byteLength < 16 + paramCount * 2) return null;
  const out = new Float32Array(paramCount);
  let off = 16;
  for (let i = 0; i < paramCount; i++) {
    out[i] = f16ToF32(dv.getUint16(off, true));
    off += 2;
  }
  return out;
}

// Shared-memory 18x18 halo tiled WGSL compute shaders (packed 2x f16 in u32 for universal WebGPU support + optional f16 ALU).
const buildConv1Wgsl = (useF16: boolean) => `
${useF16 ? "enable f16;" : ""}
struct Params { width: u32, height: u32, reactiveStrength: f32, pad: f32 };
@group(0) @binding(0) var inputTex: texture_2d<f32>;
@group(0) @binding(1) var<storage, read> weights: array<f32>;
@group(0) @binding(2) var<storage, read_write> h1Out: array<vec4<u32>>;
@group(0) @binding(3) var<uniform> params: Params;

var<workgroup> rgbTile: array<vec3<f32>, 324>; // 18x18 halo tile

fn tileIdx(lx: i32, ly: i32) -> i32 {
  return ly * 18 + lx;
}

fn luma(c: vec3<f32>) -> f32 {
  return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}

fn loadRgbClamped(x: i32, y: i32) -> vec3<f32> {
  let cx = clamp(x, 0, i32(params.width) - 1);
  let cy = clamp(y, 0, i32(params.height) - 1);
  let ldr = clamp(textureLoad(inputTex, vec2<i32>(cx, cy), 0).rgb, vec3<f32>(0.0), vec3<f32>(1.0));
  return pow(max(ldr, vec3<f32>(1e-5)), vec3<f32>(1.0 / 2.2));
}

@compute @workgroup_size(16, 16)
fn main(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(workgroup_id) wgid: vec3<u32>,
  @builtin(local_invocation_index) lidx: u32
) {
  // Cooperatively fill 18x18 halo tile (324 texels using 256 threads)
  let baseX = i32(wgid.x * 16u) - 1;
  let baseY = i32(wgid.y * 16u) - 1;
  var t = i32(lidx);
  while (t < 324) {
    let ty = t / 18;
    let tx = t - ty * 18;
    rgbTile[t] = loadRgbClamped(baseX + tx, baseY + ty);
    t += 256;
  }
  workgroupBarrier();

  if (gid.x >= params.width || gid.y >= params.height) { return; }

  // Build 6-channel feature patch centered inside local 18x18 halo (offset +1,+1)
  var feats: array<f32, 54>; // 9 neighbors * 6 channels
  let lx0 = i32(lid.x) + 1;
  let ly0 = i32(lid.y) + 1;
  let w = i32(params.width);
  let h = i32(params.height);
  let gx = i32(gid.x);
  let gy = i32(gid.y);

  for (var ky = -1; ky <= 1; ky++) {
    for (var kx = -1; kx <= 1; kx++) {
      let sx = lx0 + kx;
      let sy = ly0 + ky;
      let c = rgbTile[tileIdx(sx, sy)];
      let lC = luma(c);
      let lL = luma(loadRgbClamped(gx + kx - 1, gy + ky));
      let lR = luma(loadRgbClamped(gx + kx + 1, gy + ky));
      let lU = luma(loadRgbClamped(gx + kx, gy + ky - 1));
      let lD = luma(loadRgbClamped(gx + kx, gy + ky + 1));
      let lUL = luma(loadRgbClamped(gx + kx - 1, gy + ky - 1));
      let lUR = luma(loadRgbClamped(gx + kx + 1, gy + ky - 1));
      let lDL = luma(loadRgbClamped(gx + kx - 1, gy + ky + 1));
      let lDR = luma(loadRgbClamped(gx + kx + 1, gy + ky + 1));
      let avg = (lC + lL + lR + lU + lD + lUL + lUR + lDL + lDR) * (1.0 / 9.0);
      let kIdx = (ky + 1) * 3 + (kx + 1);
      feats[kIdx * 6 + 0] = c.r;
      feats[kIdx * 6 + 1] = c.g;
      feats[kIdx * 6 + 2] = c.b;
      feats[kIdx * 6 + 3] = (lR - lL) * 2.0;
      feats[kIdx * 6 + 4] = (lD - lU) * 2.0;
      feats[kIdx * 6 + 5] = (lC - avg) * 4.0;
    }
  }

  let b1Base = 864u;
  var out16: array<f32, 16>;
  for (var oc = 0u; oc < 16u; oc++) {
    var sum = weights[b1Base + oc];
    let wBase = oc * 54u;
    for (var ic = 0u; ic < 6u; ic++) {
      let icBase = wBase + ic * 9u;
      for (var k = 0u; k < 9u; k++) {
        sum += feats[k * 6u + ic] * weights[icBase + k];
      }
    }
    out16[oc] = select(sum * 0.1, sum, sum >= 0.0);
  }

  let pIdx = (gid.y * params.width + gid.x) * 2u;
  h1Out[pIdx + 0u] = vec4<u32>(
    pack2x16float(vec2<f32>(out16[0], out16[1])),
    pack2x16float(vec2<f32>(out16[2], out16[3])),
    pack2x16float(vec2<f32>(out16[4], out16[5])),
    pack2x16float(vec2<f32>(out16[6], out16[7]))
  );
  h1Out[pIdx + 1u] = vec4<u32>(
    pack2x16float(vec2<f32>(out16[8], out16[9])),
    pack2x16float(vec2<f32>(out16[10], out16[11])),
    pack2x16float(vec2<f32>(out16[12], out16[13])),
    pack2x16float(vec2<f32>(out16[14], out16[15]))
  );
}
`;

const buildConv2Wgsl = (useF16: boolean) => `
${useF16 ? "enable f16;" : ""}
struct Params { width: u32, height: u32, reactiveStrength: f32, pad: f32 };
@group(0) @binding(0) var<storage, read> h1In: array<vec4<u32>>;
@group(0) @binding(1) var<storage, read> weights: array<f32>;
@group(0) @binding(2) var<storage, read_write> h2Out: array<vec4<u32>>;
@group(0) @binding(3) var<uniform> params: Params;

var<workgroup> hTile0: array<vec4<u32>, 324>;
var<workgroup> hTile1: array<vec4<u32>, 324>;

@compute @workgroup_size(16, 16)
fn main(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(workgroup_id) wgid: vec3<u32>,
  @builtin(local_invocation_index) lidx: u32
) {
  let baseX = i32(wgid.x * 16u) - 1;
  let baseY = i32(wgid.y * 16u) - 1;
  var t = i32(lidx);
  while (t < 324) {
    let ty = t / 18;
    let tx = t - ty * 18;
    let cx = clamp(baseX + tx, 0, i32(params.width) - 1);
    let cy = clamp(baseY + ty, 0, i32(params.height) - 1);
    let p = (u32(cy) * params.width + u32(cx)) * 2u;
    hTile0[t] = h1In[p + 0u];
    hTile1[t] = h1In[p + 1u];
    t += 256;
  }
  workgroupBarrier();

  if (gid.x >= params.width || gid.y >= params.height) { return; }
  let lx0 = i32(lid.x) + 1;
  let ly0 = i32(lid.y) + 1;

  // Unpack center skip connection
  let cTile = ly0 * 18 + lx0;
  let cp0 = hTile0[cTile];
  let cp1 = hTile1[cTile];
  var skip: array<f32, 16>;
  var u = unpack2x16float(cp0.x); skip[0] = u.x; skip[1] = u.y;
  u = unpack2x16float(cp0.y); skip[2] = u.x; skip[3] = u.y;
  u = unpack2x16float(cp0.z); skip[4] = u.x; skip[5] = u.y;
  u = unpack2x16float(cp0.w); skip[6] = u.x; skip[7] = u.y;
  u = unpack2x16float(cp1.x); skip[8] = u.x; skip[9] = u.y;
  u = unpack2x16float(cp1.y); skip[10] = u.x; skip[11] = u.y;
  u = unpack2x16float(cp1.z); skip[12] = u.x; skip[13] = u.y;
  u = unpack2x16float(cp1.w); skip[14] = u.x; skip[15] = u.y;

  let w2Base = 880u;
  let b2Base = 3184u;
  var out16: array<f32, 16>;
  for (var oc = 0u; oc < 16u; oc++) {
    out16[oc] = weights[b2Base + oc];
  }

  for (var ky = -1; ky <= 1; ky++) {
    for (var kx = -1; kx <= 1; kx++) {
      let idx = (ly0 + ky) * 18 + (lx0 + kx);
      let p0 = hTile0[idx];
      let p1 = hTile1[idx];
      var v: array<f32, 16>;
      var q = unpack2x16float(p0.x); v[0] = q.x; v[1] = q.y;
      q = unpack2x16float(p0.y); v[2] = q.x; v[3] = q.y;
      q = unpack2x16float(p0.z); v[4] = q.x; v[5] = q.y;
      q = unpack2x16float(p0.w); v[6] = q.x; v[7] = q.y;
      q = unpack2x16float(p1.x); v[8] = q.x; v[9] = q.y;
      q = unpack2x16float(p1.y); v[10] = q.x; v[11] = q.y;
      q = unpack2x16float(p1.z); v[12] = q.x; v[13] = q.y;
      q = unpack2x16float(p1.w); v[14] = q.x; v[15] = q.y;
      let k = u32((ky + 1) * 3 + (kx + 1));
      for (var oc = 0u; oc < 16u; oc++) {
        var acc = out16[oc];
        let ocBase = w2Base + oc * 144u + k;
        for (var ic = 0u; ic < 16u; ic++) {
          acc += v[ic] * weights[ocBase + ic * 9u];
        }
        out16[oc] = acc;
      }
    }
  }

  for (var oc = 0u; oc < 16u; oc++) {
    let s = out16[oc];
    out16[oc] = skip[oc] + select(s * 0.1, s, s >= 0.0);
  }

  let pIdx = (gid.y * params.width + gid.x) * 2u;
  h2Out[pIdx + 0u] = vec4<u32>(
    pack2x16float(vec2<f32>(out16[0], out16[1])),
    pack2x16float(vec2<f32>(out16[2], out16[3])),
    pack2x16float(vec2<f32>(out16[4], out16[5])),
    pack2x16float(vec2<f32>(out16[6], out16[7]))
  );
  h2Out[pIdx + 1u] = vec4<u32>(
    pack2x16float(vec2<f32>(out16[8], out16[9])),
    pack2x16float(vec2<f32>(out16[10], out16[11])),
    pack2x16float(vec2<f32>(out16[12], out16[13])),
    pack2x16float(vec2<f32>(out16[14], out16[15]))
  );
}
`;

const buildConv3Wgsl = (useF16: boolean) => `
${useF16 ? "enable f16;" : ""}
struct Params { width: u32, height: u32, reactiveStrength: f32, pad: f32 };
@group(0) @binding(0) var inputTex: texture_2d<f32>;
@group(0) @binding(1) var revealageTex: texture_2d<f32>;
@group(0) @binding(2) var<storage, read> h2In: array<vec4<u32>>;
@group(0) @binding(3) var<storage, read> weights: array<f32>;
@group(0) @binding(4) var outTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var<uniform> params: Params;

var<workgroup> hTile0: array<vec4<u32>, 324>;
var<workgroup> hTile1: array<vec4<u32>, 324>;

@compute @workgroup_size(16, 16)
fn main(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(workgroup_id) wgid: vec3<u32>,
  @builtin(local_invocation_index) lidx: u32
) {
  let baseX = i32(wgid.x * 16u) - 1;
  let baseY = i32(wgid.y * 16u) - 1;
  var t = i32(lidx);
  while (t < 324) {
    let ty = t / 18;
    let tx = t - ty * 18;
    let cx = clamp(baseX + tx, 0, i32(params.width) - 1);
    let cy = clamp(baseY + ty, 0, i32(params.height) - 1);
    let p = (u32(cy) * params.width + u32(cx)) * 2u;
    hTile0[t] = h2In[p + 0u];
    hTile1[t] = h2In[p + 1u];
    t += 256;
  }
  workgroupBarrier();

  if (gid.x >= params.width || gid.y >= params.height) { return; }
  let lx0 = i32(lid.x) + 1;
  let ly0 = i32(lid.y) + 1;

  let w3Base = 3200u;
  let b3Base = 3632u;
  var out3 = vec3<f32>(weights[b3Base], weights[b3Base + 1u], weights[b3Base + 2u]);

  for (var ky = -1; ky <= 1; ky++) {
    for (var kx = -1; kx <= 1; kx++) {
      let idx = (ly0 + ky) * 18 + (lx0 + kx);
      let p0 = hTile0[idx];
      let p1 = hTile1[idx];
      var v: array<f32, 16>;
      var q = unpack2x16float(p0.x); v[0] = q.x; v[1] = q.y;
      q = unpack2x16float(p0.y); v[2] = q.x; v[3] = q.y;
      q = unpack2x16float(p0.z); v[4] = q.x; v[5] = q.y;
      q = unpack2x16float(p0.w); v[6] = q.x; v[7] = q.y;
      q = unpack2x16float(p1.x); v[8] = q.x; v[9] = q.y;
      q = unpack2x16float(p1.y); v[10] = q.x; v[11] = q.y;
      q = unpack2x16float(p1.z); v[12] = q.x; v[13] = q.y;
      q = unpack2x16float(p1.w); v[14] = q.x; v[15] = q.y;
      let k = u32((ky + 1) * 3 + (kx + 1));
      for (var oc = 0u; oc < 3u; oc++) {
        var acc = out3[oc];
        let ocBase = w3Base + oc * 144u + k;
        for (var ic = 0u; ic < 16u; ic++) {
          acc += v[ic] * weights[ocBase + ic * 9u];
        }
        out3[oc] = acc;
      }
    }
  }

  let basePixel = textureLoad(inputTex, vec2<i32>(i32(gid.x), i32(gid.y)), 0);
  // Reactive Mask from OIT revealage texture attenuates residual sharpening inside dense smoke/flares.
  let revSize = textureDimensions(revealageTex);
  let rx = min(i32(revSize.x) - 1, i32((f32(gid.x) / f32(max(params.width, 1u))) * f32(revSize.x)));
  let ry = min(i32(revSize.y) - 1, i32((f32(gid.y) / f32(max(params.height, 1u))) * f32(revSize.y)));
  let rev = clamp(textureLoad(revealageTex, vec2<i32>(rx, ry), 0).r, 0.0, 1.0);
  let reactive = clamp((1.0 - rev) * params.reactiveStrength, 0.0, 1.0);
  let gain = mix(1.0, 0.22, reactive);

  let residual = vec3<f32>(
    tanh(clamp(out3.x, -8.0, 8.0)) * 0.18,
    tanh(clamp(out3.y, -8.0, 8.0)) * 0.18,
    tanh(clamp(out3.z, -8.0, 8.0)) * 0.18
  ) * gain;

  // Preserve HDR excess above 1.0 untouched so wave sparkles & flares keep full dynamic range into ACES.
  let hdrExcess = max(basePixel.rgb - vec3<f32>(1.0), vec3<f32>(0.0));
  let ldr = clamp(basePixel.rgb, vec3<f32>(0.0), vec3<f32>(1.0));
  let ldrGamma = pow(max(ldr, vec3<f32>(1e-5)), vec3<f32>(1.0 / 2.2));
  let refinedGamma = clamp(ldrGamma + residual, vec3<f32>(0.0), vec3<f32>(1.0));
  let refined = pow(max(refinedGamma, vec3<f32>(1e-5)), vec3<f32>(2.2)) + hdrExcess;
  textureStore(outTex, vec2<i32>(i32(gid.x), i32(gid.y)), vec4<f32>(refined, basePixel.a));
}
`;

export async function createWebGpuCdiNdlssSrRuntime(
  renderer: WebGPURenderer,
  width: number,
  height: number,
  options?: { enableF16?: boolean },
): Promise<WebGpuCdiNdlssSrRuntime> {
  const backend = renderer.backend as unknown as {
    device: any;
    get: (resource: unknown) => { texture?: any };
  };
  const device = backend.device;
  const texUsage = (globalThis as any).GPUTextureUsage;
  const bufUsage = (globalThis as any).GPUBufferUsage;
  const usesF16 = Boolean(options?.enableF16 && device.features.has("shader-f16"));

  let curW = Math.max(1, Math.round(width));
  let curH = Math.max(1, Math.round(height));
  let weightsLoaded = false;
  let weightsSource: "trained-f16-bin" | "fallback-edge-prior" = "fallback-edge-prior";
  let meta: CdiNdlssSrMeta | null = null;
  let disposed = false;

  const outputTexture = new StorageTexture(curW, curH);
  outputTexture.format = RGBAFormat;
  outputTexture.type = HalfFloatType;
  outputTexture.minFilter = LinearFilter;
  outputTexture.magFilter = LinearFilter;
  outputTexture.colorSpace = NoColorSpace;
  outputTexture.generateMipmaps = false;
  await renderer.initTextureAsync(outputTexture);

  const fallbackRevTex = device.createTexture({
    size: [1, 1, 1],
    format: "r8unorm",
    usage: texUsage.TEXTURE_BINDING | texUsage.COPY_DST,
  });
  device.queue.writeTexture({ texture: fallbackRevTex }, new Uint8Array([255]), { bytesPerRow: 1 }, [1, 1, 1]);

  const weightsBuffer = device.createBuffer({
    size: CDI_NDLSS_SR_PARAM_COUNT * 4,
    usage: bufUsage.STORAGE | bufUsage.COPY_DST,
  });
  device.queue.writeBuffer(weightsBuffer, 0, buildFallbackWeights() as unknown as ArrayBufferView);

  const paramsBuffer = device.createBuffer({
    size: 16,
    usage: bufUsage.UNIFORM | bufUsage.COPY_DST,
  });

  const allocateFeatureBuffers = (w: number, h: number) => {
    const byteSize = Math.max(32, w * h * 2 * 16); // 2 vec4<u32> per pixel = 32 B/px
    const h1 = device.createBuffer({ size: byteSize, usage: bufUsage.STORAGE });
    const h2 = device.createBuffer({ size: byteSize, usage: bufUsage.STORAGE });
    return { h1, h2 };
  };
  let { h1: h1Buf, h2: h2Buf } = allocateFeatureBuffers(curW, curH);

  const p1 = device.createComputePipeline({
    layout: "auto",
    compute: { module: device.createShaderModule({ code: buildConv1Wgsl(usesF16) }), entryPoint: "main" },
  });
  const p2 = device.createComputePipeline({
    layout: "auto",
    compute: { module: device.createShaderModule({ code: buildConv2Wgsl(usesF16) }), entryPoint: "main" },
  });
  const p3 = device.createComputePipeline({
    layout: "auto",
    compute: { module: device.createShaderModule({ code: buildConv3Wgsl(usesF16) }), entryPoint: "main" },
  });

  // Load real trained FP16 weights asynchronously without stalling startup
  void (async () => {
    try {
      const [binRes, metaRes] = await Promise.all([
        fetch("./models/cdi-ndlss-sr-f16.bin"),
        fetch("./models/cdi-ndlss-sr-meta.json").catch(() => null),
      ]);
      if (!binRes.ok || disposed) return;
      const parsed = parseWeightsBin(await binRes.arrayBuffer());
      if (!parsed || disposed) return;
      device.queue.writeBuffer(weightsBuffer, 0, parsed as unknown as ArrayBufferView);
      weightsLoaded = true;
      weightsSource = "trained-f16-bin";
      if (metaRes && metaRes.ok) {
        meta = (await metaRes.json()) as CdiNdlssSrMeta;
      }
    } catch {
      /* keep deterministic edge fallback prior */
    }
  })();

  let cachedInTex: any = null;
  let cachedRevTex: any = null;
  let cachedOutTex: any = null;
  let bg1: any = null;
  let bg2: any = null;
  let bg3: any = null;

  const rebuildBindGroups = (inTex: any, revTex: any, outTex: any) => {
    bg1 = device.createBindGroup({
      layout: p1.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: inTex.createView() },
        { binding: 1, resource: { buffer: weightsBuffer } },
        { binding: 2, resource: { buffer: h1Buf } },
        { binding: 3, resource: { buffer: paramsBuffer } },
      ],
    });
    bg2 = device.createBindGroup({
      layout: p2.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: h1Buf } },
        { binding: 1, resource: { buffer: weightsBuffer } },
        { binding: 2, resource: { buffer: h2Buf } },
        { binding: 3, resource: { buffer: paramsBuffer } },
      ],
    });
    bg3 = device.createBindGroup({
      layout: p3.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: inTex.createView() },
        { binding: 1, resource: revTex.createView() },
        { binding: 2, resource: { buffer: h2Buf } },
        { binding: 3, resource: { buffer: weightsBuffer } },
        { binding: 4, resource: outTex.createView() },
        { binding: 5, resource: { buffer: paramsBuffer } },
      ],
    });
    cachedInTex = inTex;
    cachedRevTex = revTex;
    cachedOutTex = outTex;
  };

  const paramsData = new ArrayBuffer(16);
  const paramsU32 = new Uint32Array(paramsData);
  const paramsF32 = new Float32Array(paramsData);

  return {
    outputTexture,
    usesF16,
    get width() { return curW; },
    get height() { return curH; },
    get weightsLoaded() { return weightsLoaded; },
    get weightsSource() { return weightsSource; },
    get meta() { return meta; },
    async resize(w, h) {
      const nw = Math.max(1, Math.round(w));
      const nh = Math.max(1, Math.round(h));
      if (nw === curW && nh === curH) return;
      curW = nw;
      curH = nh;
      outputTexture.setSize(curW, curH, 1);
      outputTexture.needsUpdate = true;
      await renderer.initTextureAsync(outputTexture);
      h1Buf.destroy();
      h2Buf.destroy();
      ({ h1: h1Buf, h2: h2Buf } = allocateFeatureBuffers(curW, curH));
      cachedInTex = null;
      cachedOutTex = null;
    },
    dispatch(inputGpuTex, revealageGpuTex, reactiveStrength, passTimer) {
      if (disposed || !inputGpuTex) return false;
      const outTex = backend.get(outputTexture)?.texture;
      if (!outTex || outTex.width !== curW || outTex.height !== curH) return false;
      const revTex = revealageGpuTex ?? fallbackRevTex;
      if (cachedInTex !== inputGpuTex || cachedRevTex !== revTex || cachedOutTex !== outTex) {
        rebuildBindGroups(inputGpuTex, revTex, outTex);
      }
      if (!bg1 || !bg2 || !bg3) return false;

      paramsU32[0] = curW;
      paramsU32[1] = curH;
      paramsF32[2] = Math.max(0, Math.min(1, reactiveStrength));
      paramsF32[3] = 0;
      device.queue.writeBuffer(paramsBuffer, 0, paramsData);

      const encoder = device.createCommandEncoder();
      const gx = Math.ceil(curW / 16);
      const gy = Math.ceil(curH / 16);

      const pass = encoder.beginComputePass(passTimer ? {
        timestampWrites: {
          querySet: passTimer.querySet,
          beginningOfPassWriteIndex: passTimer.beginIndex,
          endOfPassWriteIndex: passTimer.endIndex,
        },
      } : undefined);
      pass.setPipeline(p1);
      pass.setBindGroup(0, bg1);
      pass.dispatchWorkgroups(gx, gy);

      pass.setPipeline(p2);
      pass.setBindGroup(0, bg2);
      pass.dispatchWorkgroups(gx, gy);

      pass.setPipeline(p3);
      pass.setBindGroup(0, bg3);
      pass.dispatchWorkgroups(gx, gy);
      pass.end();
      if (passTimer) passTimer.commit(encoder);
      device.queue.submit([encoder.finish()]);
      return true;
    },
    dispose() {
      disposed = true;
      h1Buf.destroy();
      h2Buf.destroy();
      weightsBuffer.destroy();
      paramsBuffer.destroy();
      fallbackRevTex.destroy();
      outputTexture.dispose();
    },
  };
}
