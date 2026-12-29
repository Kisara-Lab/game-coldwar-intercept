import {
  HalfFloatType,
  LinearFilter,
  NoColorSpace,
  RGBAFormat,
  StorageTexture,
  type WebGPURenderer,
} from "three/webgpu";
import type { GpuTimestampPassHook } from "./webgpu-profiler";

export const CDI_NDLSS2_CIN = 12;
export const CDI_NDLSS2_CTRUNK = 16;
export const CDI_NDLSS2_CGUIDE = 8;
export const CDI_NDLSS2_CSE = 8;
export const CDI_NDLSS2_COUT = 3;

// Every weight/bias array starts on an exact 8-element (vec4<u32> = 16-byte) boundary!
// DW 3x3 weights are spatial-major (9, 16) for contiguous 2-vec4 loads per tap.
export const NDS2_OFF = {
  W_ENC: 0,        B_ENC: 192,
  W_R1A_DW: 208,   B_R1A_DW: 352,  W_R1A_PW: 368,   B_R1A_PW: 624,
  W_R1B_DW: 640,   B_R1B_DW: 784,  W_R1B_PW: 800,   B_R1B_PW: 1056,
  W_R2A_DW: 1072,  B_R2A_DW: 1216, W_R2A_PW: 1232,  B_R2A_PW: 1488,
  W_R2B_DW: 1504,  B_R2B_DW: 1648, W_R2B_PW: 1664,  B_R2B_PW: 1920,
  W_SE1: 1936,     B_SE1: 2064,
  W_SE2: 2072,     B_SE2: 2200,
  W_EG: 2216,
  W_GUIDE: 2232,   B_GUIDE: 2360,
  W_SYNTH1: 2368,  B_SYNTH1: 2624,
  W_SYNTH2: 2640,
  B_TAIL: 2688,    // [B_EG, B_SYNTH2[0], B_SYNTH2[1], B_SYNTH2[2]]
} as const;

export const CDI_NDLSS2_PARAM_COUNT = 2692;
const UNIFORM_VEC4_COUNT = 337; // 337 * 8 = 2696 FP16 elements (5,392 B uniform constant buffer)
const SE_MAX_GROUPS = 256;

export interface CdiNdlss2Meta {
  version: number;
  magic: string;
  paramCount: number;
  bytes: number;
  metrics?: {
    valRawPsnrDb: number;
    valRcasPsnrDb: number;
    valV1PsnrDb?: number;
    valV2PsnrDb: number;
    gainVsRawDb: number;
    gainVsRcasDb: number;
    valRawEdgeMae: number;
    valRcasEdgeMae: number;
    valV2EdgeMae: number;
    highToEpicPsnrDb?: number;
    epicLrToEpicPsnrDb?: number;
  };
}

export interface WebGpuCdiNdlss2Runtime {
  readonly outputTexture: StorageTexture;
  readonly usesF16: boolean;
  readonly width: number;
  readonly height: number;
  readonly paramCount: number;
  readonly weightsLoaded: boolean;
  readonly weightsSource: "trained-f16-bin" | "fallback-identity";
  readonly meta: CdiNdlss2Meta | null;
  resize(width: number, height: number): Promise<void>;
  dispatch(
    inputGpuTex: any,
    depthGpuTex: any | null,
    normalGpuTex: any | null,
    metalRoughGpuTex: any | null,
    revealageGpuTex: any | null,
    nearPlane: number,
    farPlane: number,
    reactiveStrength: number,
    passTimer?: GpuTimestampPassHook | null,
  ): boolean;
  setWeightsOverride(weights: Float32Array): void;
  dispose(): void;
}

const f32Scratch = new Float32Array(1);
const u32Scratch = new Uint32Array(f32Scratch.buffer);

function f32ToF16(val: number): number {
  f32Scratch[0] = Number.isFinite(val) ? Math.max(-65504, Math.min(65504, val)) : 0;
  const x = u32Scratch[0];
  const sign = (x >>> 16) & 0x8000;
  let exp = ((x >>> 23) & 0xff) - 127 + 15;
  let mant = x & 0x007fffff;
  if (exp <= 0) {
    if (exp < -10) return sign;
    mant |= 0x00800000;
    const shift = 14 - exp;
    return sign | ((mant + (1 << (shift - 1))) >>> shift);
  }
  if (exp >= 31) return sign | 0x7bff;
  return sign | (exp << 10) | ((mant + 0x1000) >>> 13);
}

/** Subtle zero-mean detail-preserving prior used only before cdi-ndlss2-f16.bin finishes loading. */
function buildFallbackWeightsU16(): Uint16Array {
  const f = new Float32Array(UNIFORM_VEC4_COUNT * 8);
  // SYNTH1 input layout: [g0..g7 (0..7), c.rgb (8..10), detail.rgb (11..13), edgeX (14), edgeY (15)]
  f[NDS2_OFF.W_SYNTH1 + 0 * 16 + 11] = 1.0;
  f[NDS2_OFF.W_SYNTH1 + 1 * 16 + 12] = 1.0;
  f[NDS2_OFF.W_SYNTH1 + 2 * 16 + 13] = 1.0;
  f[NDS2_OFF.W_SYNTH1 + 3 * 16 + 11] = -1.0;
  f[NDS2_OFF.W_SYNTH1 + 4 * 16 + 12] = -1.0;
  f[NDS2_OFF.W_SYNTH1 + 5 * 16 + 13] = -1.0;
  for (let c = 0; c < 3; c++) {
    f[NDS2_OFF.W_SYNTH2 + c * 16 + c] = 0.14;
    f[NDS2_OFF.W_SYNTH2 + c * 16 + (c + 3)] = -0.14;
  }
  const u16 = new Uint16Array(UNIFORM_VEC4_COUNT * 8);
  for (let i = 0; i < u16.length; i++) u16[i] = f32ToF16(f[i]);
  return u16;
}

function parseNds2Bin(arrayBuffer: ArrayBuffer): Uint16Array | null {
  if (arrayBuffer.byteLength < 32) return null;
  const dv = new DataView(arrayBuffer);
  if (
    dv.getUint8(0) !== 0x4e ||
    dv.getUint8(1) !== 0x44 ||
    dv.getUint8(2) !== 0x53 ||
    dv.getUint8(3) !== 0x32
  ) {
    return null;
  }
  const version = dv.getUint16(4, true);
  const cIn = dv.getUint16(6, true);
  const cTrunk = dv.getUint16(8, true);
  const cGuide = dv.getUint16(10, true);
  const cSe = dv.getUint16(12, true);
  const cOut = dv.getUint16(14, true);
  const paramCount = dv.getUint32(16, true);
  if (
    version !== 3 ||
    cIn !== CDI_NDLSS2_CIN ||
    cTrunk !== CDI_NDLSS2_CTRUNK ||
    cGuide !== CDI_NDLSS2_CGUIDE ||
    cSe !== CDI_NDLSS2_CSE ||
    cOut !== CDI_NDLSS2_COUT ||
    paramCount !== CDI_NDLSS2_PARAM_COUNT
  ) {
    return null;
  }
  if (arrayBuffer.byteLength < 32 + paramCount * 2) return null;
  const out = new Uint16Array(UNIFORM_VEC4_COUNT * 8);
  for (let i = 0; i < paramCount; i++) {
    out[i] = dv.getUint16(32 + i * 2, true);
  }
  return out;
}

function buildCommonWgsl(usesF16: boolean): string {
  const header = usesF16
    ? `enable f16;
alias F = f16;
alias F2 = vec2<f16>;
alias F3 = vec3<f16>;
alias F4 = vec4<f16>;
fn unpackLo(v: vec4<u32>) -> F4 { return F4(bitcast<F2>(v.x), bitcast<F2>(v.y)); }
fn unpackHi(v: vec4<u32>) -> F4 { return F4(bitcast<F2>(v.z), bitcast<F2>(v.w)); }
fn pack8(a: F4, b: F4) -> vec4<u32> {
  return vec4<u32>(bitcast<u32>(a.xy), bitcast<u32>(a.zw), bitcast<u32>(b.xy), bitcast<u32>(b.zw));
}`
    : `alias F = f32;
alias F2 = vec2<f32>;
alias F3 = vec3<f32>;
alias F4 = vec4<f32>;
fn unpackLo(v: vec4<u32>) -> F4 { return F4(unpack2x16float(v.x), unpack2x16float(v.y)); }
fn unpackHi(v: vec4<u32>) -> F4 { return F4(unpack2x16float(v.z), unpack2x16float(v.w)); }
fn pack8(a: F4, b: F4) -> vec4<u32> {
  return vec4<u32>(pack2x16float(a.xy), pack2x16float(a.zw), pack2x16float(b.xy), pack2x16float(b.zw));
}`;

  return `
${header}
struct Params {
  w: u32, h: u32, hw: u32, hh: u32,
  nearP: f32, farP: f32, reactive: f32, seGroups: u32,
};
fn siluF(x: F) -> F {
  let c = clamp(x, F(-10.0), F(10.0));
  return c / (F(1.0) + exp(-c));
}
fn siluF4(v: F4) -> F4 {
  let c = clamp(v, F4(-10.0), F4(10.0));
  return c / (F4(1.0) + exp(-c));
}
fn sigmoidF32(x: f32) -> f32 {
  return 1.0 / (1.0 + exp(-clamp(x, -14.0, 14.0)));
}
fn unpackLo32(v: vec4<u32>) -> vec4<f32> { return vec4<f32>(unpack2x16float(v.x), unpack2x16float(v.y)); }
fn unpackHi32(v: vec4<u32>) -> vec4<f32> { return vec4<f32>(unpack2x16float(v.z), unpack2x16float(v.w)); }
`;
}

// Pass 1: Half-res physical encoder (2x2 box gamma-2.0 RGB + half-res lumaTile Sobel/contrast + G-Buffer -> 16ch SiLU)
function buildEncHalfWgsl(usesF16: boolean): string {
  const Q_W_ENC = NDS2_OFF.W_ENC >> 3;
  const Q_B_ENC = NDS2_OFF.B_ENC >> 3;
  return `
${buildCommonWgsl(usesF16)}
@group(0) @binding(0) var inputTex: texture_2d<f32>;
@group(0) @binding(1) var depthTex: texture_depth_2d;
@group(0) @binding(2) var normalTex: texture_2d<f32>;
@group(0) @binding(3) var mrTex: texture_2d<f32>;
@group(0) @binding(4) var<uniform> weights: array<vec4<u32>, ${UNIFORM_VEC4_COUNT}>;
@group(0) @binding(5) var<storage, read_write> h0Out: array<vec4<u32>>;
@group(0) @binding(6) var<uniform> params: Params;

var<workgroup> lumaTile: array<F, 324>; // 18x18 half-res luma halo

fn loadEncFull(x: i32, y: i32) -> vec3<f32> {
  let cx = clamp(x, 0, i32(params.w) - 1);
  let cy = clamp(y, 0, i32(params.h) - 1);
  let raw = textureLoad(inputTex, vec2<i32>(cx, cy), 0).rgb;
  let clean = clamp(select(vec3<f32>(0.0), raw, raw == raw), vec3<f32>(0.0), vec3<f32>(1.0));
  return sqrt(clean);
}

fn loadHalfRgb(hx: i32, hy: i32) -> F3 {
  let chx = clamp(hx, 0, i32(params.hw) - 1);
  let chy = clamp(hy, 0, i32(params.hh) - 1);
  let x0 = chx * 2;
  let y0 = chy * 2;
  let avg = (
    loadEncFull(x0, y0) + loadEncFull(x0 + 1, y0) +
    loadEncFull(x0, y0 + 1) + loadEncFull(x0 + 1, y0 + 1)
  ) * 0.25;
  return F3(avg);
}

fn lumaF(c: F3) -> F {
  return dot(c, F3(F(0.2126), F(0.7152), F(0.0722)));
}

@compute @workgroup_size(16, 16)
fn main(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(workgroup_id) wgid: vec3<u32>,
  @builtin(local_invocation_index) lidx: u32,
) {
  let baseX = i32(wgid.x * 16u) - 1;
  let baseY = i32(wgid.y * 16u) - 1;
  var t = i32(lidx);
  while (t < 324) {
    let ty = t / 18;
    let tx = t - ty * 18;
    lumaTile[t] = lumaF(loadHalfRgb(baseX + tx, baseY + ty));
    t += 256;
  }
  workgroupBarrier();
  if (gid.x >= params.hw || gid.y >= params.hh) { return; }

  let hx = i32(gid.x);
  let hy = i32(gid.y);
  let c = loadHalfRgb(hx, hy);
  let ri = (i32(lid.y) + 1) * 18 + (i32(lid.x) + 1);
  let lC = lumaTile[ri];
  let lL = lumaTile[ri - 1]; let lR = lumaTile[ri + 1];
  let lU = lumaTile[ri - 18]; let lD = lumaTile[ri + 18];
  let mean9 = (lC + lL + lR + lU + lD + lumaTile[ri - 19] + lumaTile[ri - 17] + lumaTile[ri + 17] + lumaTile[ri + 19]) * F(1.0 / 9.0);

  let u = (f32(hx) + 0.5) / f32(params.hw);
  let v = (f32(hy) + 0.5) / f32(params.hh);

  let ds = textureDimensions(depthTex);
  let rawD = textureLoad(depthTex, vec2<i32>(clamp(i32(u * f32(ds.x)), 0, i32(ds.x) - 1), clamp(i32(v * f32(ds.y)), 0, i32(ds.y) - 1)), 0);
  var normD = 1.0;
  if (rawD < 0.9999 && rawD == rawD) {
    let viewDist = clamp((params.nearP * params.farP) / max(params.farP - rawD * (params.farP - params.nearP), 1e-4), 0.0, params.farP);
    normD = clamp(log2(1.0 + viewDist) / 14.0, 0.0, 1.0);
  }
  let ns = textureDimensions(normalTex);
  var nrm = textureLoad(normalTex, vec2<i32>(clamp(i32(u * f32(ns.x)), 0, i32(ns.x) - 1), clamp(i32(v * f32(ns.y)), 0, i32(ns.y) - 1)), 0).rgb;
  nrm = select(vec3<f32>(0.0), nrm, nrm == nrm);
  let nLen = length(nrm);
  nrm = select(vec3<f32>(0.0), nrm / max(nLen, 1e-4), nLen > 1e-4);
  let ms = textureDimensions(mrTex);
  let mr = textureLoad(mrTex, vec2<i32>(clamp(i32(u * f32(ms.x)), 0, i32(ms.x) - 1), clamp(i32(v * f32(ms.y)), 0, i32(ms.y) - 1)), 0).rg;

  let f0 = F4(c.r, c.g, c.b, (lR - lL) * F(0.5));
  let f1 = F4((lD - lU) * F(0.5), lC - mean9, F(normD), F(nrm.x));
  let f2 = F4(F(nrm.y), F(nrm.z), F(clamp(select(0.5, mr.x, mr.x == mr.x), 0.0, 1.0)), F(clamp(select(0.0, mr.y, mr.y == mr.y), 0.0, 1.0)));

  var outA = array<F, 16>();
  for (var j = 0u; j < 8u; j++) {
    let q = ${Q_W_ENC}u + j * 3u;
    let wA = weights[q]; let wB = weights[q + 1u]; let wC = weights[q + 2u];
    outA[j * 2u]      = dot(unpackLo(wA), f0) + dot(unpackHi(wA), f1) + dot(unpackLo(wB), f2);
    outA[j * 2u + 1u] = dot(unpackHi(wB), f0) + dot(unpackLo(wC), f1) + dot(unpackHi(wC), f2);
  }
  let b0 = weights[${Q_B_ENC}u];
  let b1 = weights[${Q_B_ENC + 1}u];
  let a0 = siluF4(unpackLo(b0) + F4(outA[0], outA[1], outA[2], outA[3]));
  let a1 = siluF4(unpackHi(b0) + F4(outA[4], outA[5], outA[6], outA[7]));
  let a2 = siluF4(unpackLo(b1) + F4(outA[8], outA[9], outA[10], outA[11]));
  let a3 = siluF4(unpackHi(b1) + F4(outA[12], outA[13], outA[14], outA[15]));

  let eb = (gid.y * params.hw + gid.x) * 2u;
  h0Out[eb] = pack8(a0, a1);
  h0Out[eb + 1u] = pack8(a2, a3);
}
`;
}

// Passes 2-5: Half-res 16-ch DW 3x3 (spatial-major) + fused PW 1x1 (16 -> 16), ALL z=1!
function buildTrunkDwSep16Wgsl(
  usesF16: boolean,
  dwW: number, dwB: number, pwW: number, pwB: number,
  dilation: number, useSilu: boolean, useRes: boolean,
): string {
  const tileW = 8 + 2 * dilation;
  const tileArea = tileW * tileW;
  const Q_DW_W = dwW >> 3;
  const Q_DW_B = dwB >> 3;
  const Q_PW_W = pwW >> 3;
  const Q_PW_B = pwB >> 3;

  return `
${buildCommonWgsl(usesF16)}
@group(0) @binding(0) var<storage, read> srcTex: array<vec4<u32>>;
${useRes ? `@group(0) @binding(1) var<storage, read> resSrc: array<vec4<u32>>;` : ""}
@group(0) @binding(2) var<uniform> weights: array<vec4<u32>, ${UNIFORM_VEC4_COUNT}>;
@group(0) @binding(3) var<storage, read_write> dstOut: array<vec4<u32>>;
@group(0) @binding(4) var<uniform> params: Params;

var<workgroup> srcTile: array<vec4<u32>, ${tileArea * 2}>;

fn pwDot(oc: u32, d0: F4, d1: F4, d2: F4, d3: F4) -> F {
  let q = ${Q_PW_W}u + oc * 2u;
  let w0 = weights[q]; let w1 = weights[q + 1u];
  return dot(unpackLo(w0), d0) + dot(unpackHi(w0), d1) + dot(unpackLo(w1), d2) + dot(unpackHi(w1), d3);
}

@compute @workgroup_size(8, 8)
fn main(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(workgroup_id) wgid: vec3<u32>,
  @builtin(local_invocation_index) lidx: u32,
) {
  let maxX = i32(params.hw) - 1;
  let maxY = i32(params.hh) - 1;
  let baseX = i32(wgid.x * 8u) - ${dilation};
  let baseY = i32(wgid.y * 8u) - ${dilation};
  var t = i32(lidx);
  while (t < ${tileArea}) {
    let ty = t / ${tileW};
    let tx = t - ty * ${tileW};
    let sIdx = (u32(clamp(baseY + ty, 0, maxY)) * params.hw + u32(clamp(baseX + tx, 0, maxX))) * 2u;
    let dIdx = u32(t) * 2u;
    srcTile[dIdx] = srcTex[sIdx];
    srcTile[dIdx + 1u] = srcTex[sIdx + 1u];
    t += 64;
  }
  workgroupBarrier();
  if (gid.x >= params.hw || gid.y >= params.hh) { return; }

  let db0 = weights[${Q_DW_B}u];
  let db1 = weights[${Q_DW_B + 1}u];
  var d0 = unpackLo(db0); var d1 = unpackHi(db0);
  var d2 = unpackLo(db1); var d3 = unpackHi(db1);

  for (var ky = 0u; ky < 3u; ky++) {
    let ty = i32(lid.y) + i32(ky) * ${dilation};
    for (var kx = 0u; kx < 3u; kx++) {
      let sIdx = u32(ty * ${tileW} + (i32(lid.x) + i32(kx) * ${dilation})) * 2u;
      let v0 = srcTile[sIdx]; let v1 = srcTile[sIdx + 1u];
      let kq = ${Q_DW_W}u + (ky * 3u + kx) * 2u;
      let w0 = weights[kq]; let w1 = weights[kq + 1u];
      d0 += unpackLo(v0) * unpackLo(w0);
      d1 += unpackHi(v0) * unpackHi(w0);
      d2 += unpackLo(v1) * unpackLo(w1);
      d3 += unpackHi(v1) * unpackHi(w1);
    }
  }

  let pb0 = weights[${Q_PW_B}u];
  let pb1 = weights[${Q_PW_B + 1}u];
  var a0 = unpackLo(pb0) + F4(pwDot(0u, d0,d1,d2,d3), pwDot(1u, d0,d1,d2,d3), pwDot(2u, d0,d1,d2,d3), pwDot(3u, d0,d1,d2,d3));
  var a1 = unpackHi(pb0) + F4(pwDot(4u, d0,d1,d2,d3), pwDot(5u, d0,d1,d2,d3), pwDot(6u, d0,d1,d2,d3), pwDot(7u, d0,d1,d2,d3));
  var a2 = unpackLo(pb1) + F4(pwDot(8u, d0,d1,d2,d3), pwDot(9u, d0,d1,d2,d3), pwDot(10u, d0,d1,d2,d3), pwDot(11u, d0,d1,d2,d3));
  var a3 = unpackHi(pb1) + F4(pwDot(12u, d0,d1,d2,d3), pwDot(13u, d0,d1,d2,d3), pwDot(14u, d0,d1,d2,d3), pwDot(15u, d0,d1,d2,d3));
  ${useSilu ? `a0 = siluF4(a0); a1 = siluF4(a1); a2 = siluF4(a2); a3 = siluF4(a3);` : ""}

  let outIdx = (gid.y * params.hw + gid.x) * 2u;
  ${useRes ? `let r0 = resSrc[outIdx]; let r1 = resSrc[outIdx + 1u]; a0 += unpackLo(r0); a1 += unpackHi(r0); a2 += unpackLo(r1); a3 += unpackHi(r1);` : ""}
  dstOut[outIdx] = pack8(a0, a1);
  dstOut[outIdx + 1u] = pack8(a2, a3);
}
`;
}

// Pass 6: Global Average Pool reduction (strictly f32 to avoid f16 sum overflow)
const SE_SUM_WGSL = `
${buildCommonWgsl(false)}
@group(0) @binding(0) var<storage, read> r2In: array<vec4<u32>>;
@group(0) @binding(1) var<storage, read_write> partials: array<f32>;
@group(0) @binding(2) var<uniform> params: Params;
var<workgroup> sh: array<f32, 256>;

@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wgid: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>) {
  let totalPx = params.hw * params.hh;
  let numGroups = max(1u, params.seGroups);
  if (wgid.x >= numGroups) { return; }
  var s0 = vec4<f32>(0.0); var s1 = vec4<f32>(0.0); var s2 = vec4<f32>(0.0); var s3 = vec4<f32>(0.0);
  let stride = numGroups * 256u;
  var p = wgid.x * 256u + lid.x;
  while (p < totalPx) {
    let b = p * 2u;
    let v0 = r2In[b]; let v1 = r2In[b + 1u];
    s0 += unpackLo32(v0); s1 += unpackHi32(v0);
    s2 += unpackLo32(v1); s3 += unpackHi32(v1);
    p += stride;
  }
  let acc = array<f32, 16>(
    s0.x, s0.y, s0.z, s0.w, s1.x, s1.y, s1.z, s1.w,
    s2.x, s2.y, s2.z, s2.w, s3.x, s3.y, s3.z, s3.w,
  );
  for (var c = 0u; c < 16u; c++) {
    sh[lid.x] = acc[c];
    workgroupBarrier();
    for (var s = 128u; s > 0u; s = s >> 1u) {
      if (lid.x < s) { sh[lid.x] += sh[lid.x + s]; }
      workgroupBarrier();
    }
    if (lid.x == 0u) { partials[wgid.x * 16u + c] = sh[0]; }
    workgroupBarrier();
  }
}
`;

// Pass 7: SE MLP (16 -> 8 SiLU -> 16 Sigmoid, strictly f32)
const SE_MLP_WGSL = `
${buildCommonWgsl(false)}
@group(0) @binding(0) var<storage, read> partials: array<f32>;
@group(0) @binding(1) var<uniform> weights: array<vec4<u32>, ${UNIFORM_VEC4_COUNT}>;
@group(0) @binding(2) var<storage, read_write> seScale: array<f32>;
@group(0) @binding(3) var<uniform> params: Params;
var<workgroup> gap: array<vec4<f32>, 4>;
var<workgroup> hid0: vec4<f32>;
var<workgroup> hid1: vec4<f32>;

@compute @workgroup_size(16)
fn main(@builtin(local_invocation_id) lid: vec3<u32>) {
  let c = lid.x;
  let invN = 1.0 / max(1.0, f32(params.hw * params.hh));
  var s = 0.0;
  for (var g = 0u; g < params.seGroups; g++) { s += partials[g * 16u + c]; }
  let val = s * invN;
  if (c == 0u) { gap[0].x = val; } else if (c == 1u) { gap[0].y = val; } else if (c == 2u) { gap[0].z = val; } else if (c == 3u) { gap[0].w = val; }
  else if (c == 4u) { gap[1].x = val; } else if (c == 5u) { gap[1].y = val; } else if (c == 6u) { gap[1].z = val; } else if (c == 7u) { gap[1].w = val; }
  else if (c == 8u) { gap[2].x = val; } else if (c == 9u) { gap[2].y = val; } else if (c == 10u) { gap[2].z = val; } else if (c == 11u) { gap[2].w = val; }
  else if (c == 12u) { gap[3].x = val; } else if (c == 13u) { gap[3].y = val; } else if (c == 14u) { gap[3].z = val; } else { gap[3].w = val; }
  workgroupBarrier();

  if (c < 8u) {
    let q = ${NDS2_OFF.W_SE1 >> 3}u + c * 2u;
    let w0 = weights[q]; let w1 = weights[q + 1u];
    let bv = weights[${NDS2_OFF.B_SE1 >> 3}u];
    let bs = select(unpackHi32(bv), unpackLo32(bv), c < 4u);
    let bias = bs[c & 3u];
    let h = clamp(bias + dot(unpackLo32(w0), gap[0]) + dot(unpackHi32(w0), gap[1]) + dot(unpackLo32(w1), gap[2]) + dot(unpackHi32(w1), gap[3]), -14.0, 14.0);
    let act = h / (1.0 + exp(-h));
    if (c == 0u) { hid0.x = act; } else if (c == 1u) { hid0.y = act; } else if (c == 2u) { hid0.z = act; } else if (c == 3u) { hid0.w = act; }
    else if (c == 4u) { hid1.x = act; } else if (c == 5u) { hid1.y = act; } else if (c == 6u) { hid1.z = act; } else { hid1.w = act; }
  }
  workgroupBarrier();

  let q2 = ${NDS2_OFF.W_SE2 >> 3}u + c;
  let w2 = weights[q2];
  let bq = ${NDS2_OFF.B_SE2 >> 3}u + (c >> 3u);
  let bv2 = weights[bq];
  let bs2 = select(unpackHi32(bv2), unpackLo32(bv2), (c & 7u) < 4u);
  let o = bs2[c & 3u] + dot(unpackLo32(w2), hid0) + dot(unpackHi32(w2), hid1);
  seScale[c] = sigmoidF32(o);
}
`;

// Pass 8: Spatial Edge Gate + SE Channel Gate + Guide Projection (16 -> 8 SiLU) -> gTex0, gTex1 (rgba16float)
function buildGateGuideWgsl(usesF16: boolean): string {
  const Q_EG = NDS2_OFF.W_EG >> 3;
  const Q_TAIL = NDS2_OFF.B_TAIL >> 3;
  const Q_GUIDE = NDS2_OFF.W_GUIDE >> 3;
  const Q_BGUIDE = NDS2_OFF.B_GUIDE >> 3;
  return `
${buildCommonWgsl(usesF16)}
@group(0) @binding(0) var<storage, read> h1In: array<vec4<u32>>;
@group(0) @binding(1) var<storage, read> r2In: array<vec4<u32>>;
@group(0) @binding(2) var<storage, read> seScale: array<f32>;
@group(0) @binding(3) var<uniform> weights: array<vec4<u32>, ${UNIFORM_VEC4_COUNT}>;
@group(0) @binding(4) var gTex0: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var gTex1: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var<uniform> params: Params;

fn guideDot(oc: u32, d0: F4, d1: F4, d2: F4, d3: F4) -> F {
  let q = ${Q_GUIDE}u + oc * 2u;
  let w0 = weights[q]; let w1 = weights[q + 1u];
  return dot(unpackLo(w0), d0) + dot(unpackHi(w0), d1) + dot(unpackLo(w1), d2) + dot(unpackHi(w1), d3);
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= params.hw || gid.y >= params.hh) { return; }
  let b = (gid.y * params.hw + gid.x) * 2u;
  let rv0 = r2In[b]; let rv1 = r2In[b + 1u];
  let r0 = unpackLo(rv0); let r1 = unpackHi(rv0);
  let r2 = unpackLo(rv1); let r3 = unpackHi(rv1);

  let ew0 = weights[${Q_EG}u]; let ew1 = weights[${Q_EG + 1}u];
  let bEg = unpackLo32(weights[${Q_TAIL}u]).x;
  let egLogit = bEg + f32(dot(r0, unpackLo(ew0)) + dot(r1, unpackHi(ew0)) + dot(r2, unpackLo(ew1)) + dot(r3, unpackHi(ew1)));
  let eg = F(sigmoidF32(egLogit));

  let hv0 = h1In[b]; let hv1 = h1In[b + 1u];
  let d0 = unpackLo(hv0) + r0 * F4(F(seScale[0]), F(seScale[1]), F(seScale[2]), F(seScale[3])) * eg;
  let d1 = unpackHi(hv0) + r1 * F4(F(seScale[4]), F(seScale[5]), F(seScale[6]), F(seScale[7])) * eg;
  let d2 = unpackLo(hv1) + r2 * F4(F(seScale[8]), F(seScale[9]), F(seScale[10]), F(seScale[11])) * eg;
  let d3 = unpackHi(hv1) + r3 * F4(F(seScale[12]), F(seScale[13]), F(seScale[14]), F(seScale[15])) * eg;

  let gb = weights[${Q_BGUIDE}u];
  let g0 = siluF4(unpackLo(gb) + F4(guideDot(0u, d0,d1,d2,d3), guideDot(1u, d0,d1,d2,d3), guideDot(2u, d0,d1,d2,d3), guideDot(3u, d0,d1,d2,d3)));
  let g1 = siluF4(unpackHi(gb) + F4(guideDot(4u, d0,d1,d2,d3), guideDot(5u, d0,d1,d2,d3), guideDot(6u, d0,d1,d2,d3), guideDot(7u, d0,d1,d2,d3)));

  let c = vec2<i32>(i32(gid.x), i32(gid.y));
  textureStore(gTex0, c, vec4<f32>(g0));
  textureStore(gTex1, c, vec4<f32>(g1));
}
`;
}

// Pass 9: Hardware-bilinear Guided Full-Res Detail Synthesizer (16 -> 16 SiLU -> 3, zero bufE1!)
function buildDecSynthWgsl(usesF16: boolean): string {
  const Q_S1 = NDS2_OFF.W_SYNTH1 >> 3;
  const Q_BS1 = NDS2_OFF.B_SYNTH1 >> 3;
  const Q_S2 = NDS2_OFF.W_SYNTH2 >> 3;
  const Q_TAIL = NDS2_OFF.B_TAIL >> 3;
  return `
${buildCommonWgsl(usesF16)}
@group(0) @binding(0) var gTex0: texture_2d<f32>;
@group(0) @binding(1) var gTex1: texture_2d<f32>;
@group(0) @binding(2) var linearSampler: sampler;
@group(0) @binding(3) var inputTex: texture_2d<f32>;
@group(0) @binding(4) var revealageTex: texture_2d<f32>;
@group(0) @binding(5) var<uniform> weights: array<vec4<u32>, ${UNIFORM_VEC4_COUNT}>;
@group(0) @binding(6) var outTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var<uniform> params: Params;

var<workgroup> rgbTile: array<F4, 324>; // 18x18 (r, g, b, luma) gamma-2.0

fn s1Dot(oc: u32, v0: F4, v1: F4, v2: F4, v3: F4) -> F {
  let q = ${Q_S1}u + oc * 2u;
  let w0 = weights[q]; let w1 = weights[q + 1u];
  return dot(unpackLo(w0), v0) + dot(unpackHi(w0), v1) + dot(unpackLo(w1), v2) + dot(unpackHi(w1), v3);
}

fn s2Dot(oc: u32, h0: F4, h1: F4, h2: F4, h3: F4) -> F {
  let q = ${Q_S2}u + oc * 2u;
  let w0 = weights[q]; let w1 = weights[q + 1u];
  return dot(unpackLo(w0), h0) + dot(unpackHi(w0), h1) + dot(unpackLo(w1), h2) + dot(unpackHi(w1), h3);
}

@compute @workgroup_size(16, 16)
fn main(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(workgroup_id) wgid: vec3<u32>,
  @builtin(local_invocation_index) lidx: u32,
) {
  let baseX = i32(wgid.x * 16u) - 1;
  let baseY = i32(wgid.y * 16u) - 1;
  var t = i32(lidx);
  while (t < 324) {
    let ty = t / 18;
    let tx = t - ty * 18;
    let cx = clamp(baseX + tx, 0, i32(params.w) - 1);
    let cy = clamp(baseY + ty, 0, i32(params.h) - 1);
    let raw = textureLoad(inputTex, vec2<i32>(cx, cy), 0).rgb;
    let clean = clamp(select(vec3<f32>(0.0), raw, raw == raw), vec3<f32>(0.0), vec3<f32>(1.0));
    let enc = sqrt(clean);
    let lum = dot(enc, vec3<f32>(0.2126, 0.7152, 0.0722));
    rgbTile[t] = F4(F(enc.r), F(enc.g), F(enc.b), F(lum));
    t += 256;
  }
  workgroupBarrier();
  if (gid.x >= params.w || gid.y >= params.h) { return; }

  let ri = (i32(lid.y) + 1) * 18 + (i32(lid.x) + 1);
  let tC = rgbTile[ri];
  let tL = rgbTile[ri - 1]; let tR = rgbTile[ri + 1];
  let tU = rgbTile[ri - 18]; let tD = rgbTile[ri + 18];
  let mean9 = (tC.xyz + tL.xyz + tR.xyz + tU.xyz + tD.xyz + rgbTile[ri - 19].xyz + rgbTile[ri - 17].xyz + rgbTile[ri + 17].xyz + rgbTile[ri + 19].xyz) * F(1.0 / 9.0);
  let detailRgb = tC.xyz - mean9;
  let edgeX = (tR.w - tL.w) * F(0.5);
  let edgeY = (tD.w - tU.w) * F(0.5);

  let uv = (vec2<f32>(f32(gid.x), f32(gid.y)) + 0.5) / vec2<f32>(f32(params.w), f32(params.h));
  let v0 = F4(textureSampleLevel(gTex0, linearSampler, uv, 0.0));
  let v1 = F4(textureSampleLevel(gTex1, linearSampler, uv, 0.0));
  let v2 = F4(tC.x, tC.y, tC.z, detailRgb.x);
  let v3 = F4(detailRgb.y, detailRgb.z, edgeX, edgeY);

  let sb0 = weights[${Q_BS1}u];
  let sb1 = weights[${Q_BS1 + 1}u];
  let h0 = siluF4(unpackLo(sb0) + F4(s1Dot(0u, v0,v1,v2,v3), s1Dot(1u, v0,v1,v2,v3), s1Dot(2u, v0,v1,v2,v3), s1Dot(3u, v0,v1,v2,v3)));
  let h1 = siluF4(unpackHi(sb0) + F4(s1Dot(4u, v0,v1,v2,v3), s1Dot(5u, v0,v1,v2,v3), s1Dot(6u, v0,v1,v2,v3), s1Dot(7u, v0,v1,v2,v3)));
  let h2 = siluF4(unpackLo(sb1) + F4(s1Dot(8u, v0,v1,v2,v3), s1Dot(9u, v0,v1,v2,v3), s1Dot(10u, v0,v1,v2,v3), s1Dot(11u, v0,v1,v2,v3)));
  let h3 = siluF4(unpackHi(sb1) + F4(s1Dot(12u, v0,v1,v2,v3), s1Dot(13u, v0,v1,v2,v3), s1Dot(14u, v0,v1,v2,v3), s1Dot(15u, v0,v1,v2,v3)));

  let bTail = unpackLo32(weights[${Q_TAIL}u]);
  let acc = vec3<f32>(
    bTail.y + f32(s2Dot(0u, h0,h1,h2,h3)),
    bTail.z + f32(s2Dot(1u, h0,h1,h2,h3)),
    bTail.w + f32(s2Dot(2u, h0,h1,h2,h3)),
  );

  let rs = textureDimensions(revealageTex);
  let rx = clamp(i32((f32(gid.x) + 0.5) / f32(params.w) * f32(rs.x)), 0, i32(rs.x) - 1);
  let ry = clamp(i32((f32(gid.y) + 0.5) / f32(params.h) * f32(rs.y)), 0, i32(rs.y) - 1);
  let rev = clamp(textureLoad(revealageTex, vec2<i32>(rx, ry), 0).r, 0.25, 1.0);
  let mask = mix(1.0, rev, params.reactive);

  let c = vec2<i32>(i32(gid.x), i32(gid.y));
  let inSample = textureLoad(inputTex, c, 0);
  let inLin = select(vec3<f32>(0.0), inSample.rgb, inSample.rgb == inSample.rgb);
  let hdrExcess = max(inLin - vec3<f32>(1.0), vec3<f32>(0.0));
  let inEnc = vec3<f32>(tC.xyz);
  let delta = tanh(clamp(acc, vec3<f32>(-6.0), vec3<f32>(6.0))) * (0.28 * mask);
  let outEnc = clamp(inEnc + delta, vec3<f32>(0.0), vec3<f32>(1.0));
  let outLin = outEnc * outEnc + hdrExcess;
  textureStore(outTex, c, vec4<f32>(outLin, inSample.a));
}
`;
}

export async function createWebGpuCdiNdlss2Runtime(
  renderer: WebGPURenderer,
  width: number,
  height: number,
  options?: { enableF16?: boolean },
): Promise<WebGpuCdiNdlss2Runtime> {
  const backend = renderer.backend as unknown as { device: any; get: (res: any) => { texture?: any } };
  const device = backend.device;
  if (!device) throw new Error("CDI-nDLSS 2 requires an initialized WebGPU device");

  const GPU_BUFFER_USAGE = (globalThis as any).GPUBufferUsage;
  const GPU_TEX_USAGE = (globalThis as any).GPUTextureUsage;
  const usesF16 = Boolean(options?.enableF16 && device.features?.has?.("shader-f16"));

  let w = Math.max(1, Math.round(width));
  let h = Math.max(1, Math.round(height));
  let hw = Math.max(1, Math.ceil(w / 2));
  let hh = Math.max(1, Math.ceil(h / 2));

  const outputTexture = new StorageTexture(w, h);
  outputTexture.format = RGBAFormat;
  outputTexture.type = HalfFloatType;
  outputTexture.minFilter = LinearFilter;
  outputTexture.magFilter = LinearFilter;
  outputTexture.colorSpace = NoColorSpace;
  outputTexture.generateMipmaps = false;
  await renderer.initTextureAsync(outputTexture);

  const fallbackColorGpu = device.createTexture({
    size: [1, 1, 1],
    format: "rgba16float",
    usage: GPU_TEX_USAGE.TEXTURE_BINDING | GPU_TEX_USAGE.COPY_DST,
  });
  const fallbackRevGpu = device.createTexture({
    size: [1, 1, 1],
    format: "rgba8unorm",
    usage: GPU_TEX_USAGE.TEXTURE_BINDING | GPU_TEX_USAGE.COPY_DST,
  });
  device.queue.writeTexture({ texture: fallbackRevGpu }, new Uint8Array([255, 255, 255, 255]), { bytesPerRow: 4 }, [1, 1, 1]);
  const fallbackDepthGpu = device.createTexture({
    size: [1, 1, 1],
    format: "depth32float",
    usage: GPU_TEX_USAGE.TEXTURE_BINDING | GPU_TEX_USAGE.RENDER_ATTACHMENT,
  });
  {
    const enc = device.createCommandEncoder();
    const rp = enc.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: { view: fallbackDepthGpu.createView(), depthClearValue: 1.0, depthLoadOp: "clear", depthStoreOp: "store" },
    });
    rp.end();
    device.queue.submit([enc.finish()]);
  }

  const linearSampler = device.createSampler({
    magFilter: "linear",
    minFilter: "linear",
    addressModeU: "clamp-to-edge",
    addressModeV: "clamp-to-edge",
  });

  // Entire 2,692-param model stored natively in FP16 inside ONE 5,392 B uniform constant buffer!
  const weightsBuf = device.createBuffer({
    size: UNIFORM_VEC4_COUNT * 16,
    usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
  });
  device.queue.writeBuffer(weightsBuf, 0, buildFallbackWeightsU16());
  const paramsBuf = device.createBuffer({ size: 32, usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST });

  const makePipeline = (code: string) =>
    device.createComputePipelineAsync({ layout: "auto", compute: { module: device.createShaderModule({ code }), entryPoint: "main" } });

  const [pEnc, pRes1a, pRes1b, pRes2a, pRes2b, pSeSum, pSeMlp, pGateGuide, pDecSynth] = await Promise.all([
    makePipeline(buildEncHalfWgsl(usesF16)),
    makePipeline(buildTrunkDwSep16Wgsl(usesF16, NDS2_OFF.W_R1A_DW, NDS2_OFF.B_R1A_DW, NDS2_OFF.W_R1A_PW, NDS2_OFF.B_R1A_PW, 1, true, false)),
    makePipeline(buildTrunkDwSep16Wgsl(usesF16, NDS2_OFF.W_R1B_DW, NDS2_OFF.B_R1B_DW, NDS2_OFF.W_R1B_PW, NDS2_OFF.B_R1B_PW, 2, false, true)),
    makePipeline(buildTrunkDwSep16Wgsl(usesF16, NDS2_OFF.W_R2A_DW, NDS2_OFF.B_R2A_DW, NDS2_OFF.W_R2A_PW, NDS2_OFF.B_R2A_PW, 3, true, false)),
    makePipeline(buildTrunkDwSep16Wgsl(usesF16, NDS2_OFF.W_R2B_DW, NDS2_OFF.B_R2B_DW, NDS2_OFF.W_R2B_PW, NDS2_OFF.B_R2B_PW, 1, false, false)),
    makePipeline(SE_SUM_WGSL),
    makePipeline(SE_MLP_WGSL),
    makePipeline(buildGateGuideWgsl(usesF16)),
    makePipeline(buildDecSynthWgsl(usesF16)),
  ]);

  let bufH0: any = null, bufT1: any = null, bufH1: any = null, bufR2: any = null;
  let gTex0: any = null, gTex1: any = null;
  let gTex0View: any = null, gTex1View: any = null;
  const bufSePartials = device.createBuffer({ size: SE_MAX_GROUPS * 16 * 4, usage: GPU_BUFFER_USAGE.STORAGE });
  const bufSeScale = device.createBuffer({ size: 16 * 4, usage: GPU_BUFFER_USAGE.STORAGE });

  // Cached static internal bind groups (rebuilt only on resize)
  let bgR1a: any = null, bgR1b: any = null, bgR2a: any = null, bgR2b: any = null;
  let bgSeSum: any = null, bgSeMlp: any = null, bgGateGuide: any = null;
  // Cached dynamic boundary bind groups (rebuilt only when input/G-buffer GPU texture identity changes)
  let cachedEncKey: { inTex: any; dTex: any; nTex: any; mrTex: any } | null = null;
  let cachedBgEnc: any = null;
  let cachedDecKey: { inTex: any; rTex: any; outTex: any } | null = null;
  let cachedBgDec: any = null;

  const allocScratch = () => {
    bufH0?.destroy(); bufT1?.destroy(); bufH1?.destroy(); bufR2?.destroy();
    gTex0?.destroy(); gTex1?.destroy();
    const halfBytes = Math.max(64, hw * hh * 2 * 16); // 16ch FP16 = 2 * vec4<u32> = 32 B/px at half-res!
    bufH0 = device.createBuffer({ size: halfBytes, usage: GPU_BUFFER_USAGE.STORAGE });
    bufT1 = device.createBuffer({ size: halfBytes, usage: GPU_BUFFER_USAGE.STORAGE });
    bufH1 = device.createBuffer({ size: halfBytes, usage: GPU_BUFFER_USAGE.STORAGE });
    bufR2 = device.createBuffer({ size: halfBytes, usage: GPU_BUFFER_USAGE.STORAGE });

    gTex0 = device.createTexture({
      size: [hw, hh, 1],
      format: "rgba16float",
      usage: GPU_TEX_USAGE.TEXTURE_BINDING | GPU_TEX_USAGE.STORAGE_BINDING,
    });
    gTex1 = device.createTexture({
      size: [hw, hh, 1],
      format: "rgba16float",
      usage: GPU_TEX_USAGE.TEXTURE_BINDING | GPU_TEX_USAGE.STORAGE_BINDING,
    });
    gTex0View = gTex0.createView();
    gTex1View = gTex1.createView();

    bgR1a = device.createBindGroup({
      layout: pRes1a.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: bufH0 } },
        { binding: 2, resource: { buffer: weightsBuf } },
        { binding: 3, resource: { buffer: bufT1 } },
        { binding: 4, resource: { buffer: paramsBuf } },
      ],
    });
    bgR1b = device.createBindGroup({
      layout: pRes1b.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: bufT1 } },
        { binding: 1, resource: { buffer: bufH0 } },
        { binding: 2, resource: { buffer: weightsBuf } },
        { binding: 3, resource: { buffer: bufH1 } },
        { binding: 4, resource: { buffer: paramsBuf } },
      ],
    });
    bgR2a = device.createBindGroup({
      layout: pRes2a.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: bufH1 } },
        { binding: 2, resource: { buffer: weightsBuf } },
        { binding: 3, resource: { buffer: bufT1 } },
        { binding: 4, resource: { buffer: paramsBuf } },
      ],
    });
    bgR2b = device.createBindGroup({
      layout: pRes2b.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: bufT1 } },
        { binding: 2, resource: { buffer: weightsBuf } },
        { binding: 3, resource: { buffer: bufR2 } },
        { binding: 4, resource: { buffer: paramsBuf } },
      ],
    });
    bgSeSum = device.createBindGroup({
      layout: pSeSum.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: bufR2 } },
        { binding: 1, resource: { buffer: bufSePartials } },
        { binding: 2, resource: { buffer: paramsBuf } },
      ],
    });
    bgSeMlp = device.createBindGroup({
      layout: pSeMlp.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: bufSePartials } },
        { binding: 1, resource: { buffer: weightsBuf } },
        { binding: 2, resource: { buffer: bufSeScale } },
        { binding: 3, resource: { buffer: paramsBuf } },
      ],
    });
    bgGateGuide = device.createBindGroup({
      layout: pGateGuide.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: bufH1 } },
        { binding: 1, resource: { buffer: bufR2 } },
        { binding: 2, resource: { buffer: bufSeScale } },
        { binding: 3, resource: { buffer: weightsBuf } },
        { binding: 4, resource: gTex0View },
        { binding: 5, resource: gTex1View },
        { binding: 6, resource: { buffer: paramsBuf } },
      ],
    });
    cachedEncKey = null;
    cachedBgEnc = null;
    cachedDecKey = null;
    cachedBgDec = null;
  };
  allocScratch();

  let weightsLoaded = false;
  let weightsSource: "trained-f16-bin" | "fallback-identity" = "fallback-identity";
  let meta: CdiNdlss2Meta | null = null;
  let disposed = false;

  void (async () => {
    try {
      const [binRes, metaRes] = await Promise.all([
        fetch("/models/cdi-ndlss2-f16.bin"),
        fetch("/models/cdi-ndlss2-meta.json").catch(() => null),
      ]);
      if (disposed || !binRes.ok) return;
      const parsed = parseNds2Bin(await binRes.arrayBuffer());
      if (!parsed || disposed) return;
      device.queue.writeBuffer(weightsBuf, 0, parsed);
      weightsLoaded = true;
      weightsSource = "trained-f16-bin";
      if (metaRes?.ok) meta = (await metaRes.json()) as CdiNdlss2Meta;
    } catch { /* keep fallback */ }
  })();

  const paramsView = new ArrayBuffer(32);
  const paramsU32 = new Uint32Array(paramsView);
  const paramsF32 = new Float32Array(paramsView);

  return {
    outputTexture,
    usesF16,
    get width() { return w; },
    get height() { return h; },
    paramCount: CDI_NDLSS2_PARAM_COUNT,
    get weightsLoaded() { return weightsLoaded; },
    get weightsSource() { return weightsSource; },
    get meta() { return meta; },
    setWeightsOverride(weights: Float32Array) {
      if (weights.length !== CDI_NDLSS2_PARAM_COUNT) return;
      const u16 = new Uint16Array(UNIFORM_VEC4_COUNT * 8);
      for (let i = 0; i < CDI_NDLSS2_PARAM_COUNT; i++) u16[i] = f32ToF16(weights[i]);
      device.queue.writeBuffer(weightsBuf, 0, u16);
      weightsLoaded = true;
      weightsSource = "trained-f16-bin";
    },
    async resize(nextW: number, nextH: number) {
      const nw = Math.max(1, Math.round(nextW));
      const nh = Math.max(1, Math.round(nextH));
      if (nw === w && nh === h) return;
      w = nw; h = nh;
      hw = Math.max(1, Math.ceil(w / 2));
      hh = Math.max(1, Math.ceil(h / 2));
      outputTexture.setSize(w, h, 1);
      outputTexture.needsUpdate = true;
      await renderer.initTextureAsync(outputTexture);
      allocScratch();
    },
    dispatch(inputGpuTex, depthGpuTex, normalGpuTex, metalRoughGpuTex, revealageGpuTex, nearPlane, farPlane, reactiveStrength, passTimer) {
      if (disposed || !inputGpuTex) return false;
      const outGpuTex = backend.get(outputTexture)?.texture;
      if (!outGpuTex) return false;
      const dTex = depthGpuTex ?? fallbackDepthGpu;
      const nTex = normalGpuTex ?? fallbackColorGpu;
      const mrTex = metalRoughGpuTex ?? fallbackColorGpu;
      const rTex = revealageGpuTex ?? fallbackRevGpu;

      const seGroups = Math.min(SE_MAX_GROUPS, Math.max(1, Math.ceil((hw * hh) / 256)));
      paramsU32[0] = w; paramsU32[1] = h; paramsU32[2] = hw; paramsU32[3] = hh;
      paramsF32[4] = Math.max(0.01, nearPlane); paramsF32[5] = Math.max(nearPlane + 1, farPlane);
      paramsF32[6] = Math.max(0, Math.min(1, reactiveStrength)); paramsU32[7] = seGroups;
      device.queue.writeBuffer(paramsBuf, 0, paramsView);

      if (
        !cachedBgEnc || !cachedEncKey ||
        cachedEncKey.inTex !== inputGpuTex || cachedEncKey.dTex !== dTex ||
        cachedEncKey.nTex !== nTex || cachedEncKey.mrTex !== mrTex
      ) {
        cachedEncKey = { inTex: inputGpuTex, dTex, nTex, mrTex };
        cachedBgEnc = device.createBindGroup({
          layout: pEnc.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: inputGpuTex.createView() },
            { binding: 1, resource: dTex.createView({ aspect: "depth-only" }) },
            { binding: 2, resource: nTex.createView() },
            { binding: 3, resource: mrTex.createView() },
            { binding: 4, resource: { buffer: weightsBuf } },
            { binding: 5, resource: { buffer: bufH0 } },
            { binding: 6, resource: { buffer: paramsBuf } },
          ],
        });
      }

      if (
        !cachedBgDec || !cachedDecKey ||
        cachedDecKey.inTex !== inputGpuTex || cachedDecKey.rTex !== rTex ||
        cachedDecKey.outTex !== outGpuTex
      ) {
        cachedDecKey = { inTex: inputGpuTex, rTex, outTex: outGpuTex };
        cachedBgDec = device.createBindGroup({
          layout: pDecSynth.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: gTex0View },
            { binding: 1, resource: gTex1View },
            { binding: 2, resource: linearSampler },
            { binding: 3, resource: inputGpuTex.createView() },
            { binding: 4, resource: rTex.createView() },
            { binding: 5, resource: { buffer: weightsBuf } },
            { binding: 6, resource: outGpuTex.createView() },
            { binding: 7, resource: { buffer: paramsBuf } },
          ],
        });
      }

      const gx16 = Math.ceil(w / 16), gy16 = Math.ceil(h / 16);
      const hgx16 = Math.ceil(hw / 16), hgy16 = Math.ceil(hh / 16);
      const hgx8 = Math.ceil(hw / 8), hgy8 = Math.ceil(hh / 8);

      const enc = device.createCommandEncoder({ label: "cdi-ndlss2-v3-f16" });
      const runPass = (pipeline: any, bg: any, x: number, y = 1, z = 1, first = false, last = false) => {
        let tw: any = undefined;
        if (passTimer) {
          if (first && last) tw = { querySet: passTimer.querySet, beginningOfPassWriteIndex: passTimer.beginIndex, endOfPassWriteIndex: passTimer.endIndex };
          else if (first) tw = { querySet: passTimer.querySet, beginningOfPassWriteIndex: passTimer.beginIndex };
          else if (last) tw = { querySet: passTimer.querySet, endOfPassWriteIndex: passTimer.endIndex };
        }
        const cp = tw ? enc.beginComputePass({ timestampWrites: tw }) : enc.beginComputePass();
        cp.setPipeline(pipeline); cp.setBindGroup(0, bg); cp.dispatchWorkgroups(x, y, z); cp.end();
      };

      runPass(pEnc, cachedBgEnc, hgx16, hgy16, 1, true, false);
      runPass(pRes1a, bgR1a, hgx8, hgy8, 1);
      runPass(pRes1b, bgR1b, hgx8, hgy8, 1);
      runPass(pRes2a, bgR2a, hgx8, hgy8, 1);
      runPass(pRes2b, bgR2b, hgx8, hgy8, 1);
      runPass(pSeSum, bgSeSum, seGroups);
      runPass(pSeMlp, bgSeMlp, 1);
      runPass(pGateGuide, bgGateGuide, hgx16, hgy16, 1);
      runPass(pDecSynth, cachedBgDec, gx16, gy16, 1, false, true);

      if (passTimer) passTimer.commit(enc);
      device.queue.submit([enc.finish()]);
      return true;
    },
    dispose() {
      disposed = true;
      bufH0?.destroy(); bufT1?.destroy(); bufH1?.destroy(); bufR2?.destroy();
      gTex0?.destroy(); gTex1?.destroy();
      bufSePartials.destroy(); bufSeScale.destroy();
      weightsBuf.destroy(); paramsBuf.destroy();
      fallbackColorGpu.destroy(); fallbackRevGpu.destroy(); fallbackDepthGpu.destroy();
      outputTexture.dispose();
    },
  };
}
