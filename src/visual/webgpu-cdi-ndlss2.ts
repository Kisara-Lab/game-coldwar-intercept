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
export const CDI_NDLSS2_CENC = 16;
export const CDI_NDLSS2_CTRUNK = 32;
export const CDI_NDLSS2_CSE = 8;
export const CDI_NDLSS2_COUT = 3;

export const NDS2_OFF = {
  W_ENC1: 0,      B_ENC1: 192,
  W_DOWN_DW: 208, B_DOWN_DW: 352, W_DOWN_PW: 368, B_DOWN_PW: 880,
  W_R1A_DW: 912,  B_R1A_DW: 1200, W_R1A_PW: 1232, B_R1A_PW: 2256,
  W_R1B_DW: 2288, B_R1B_DW: 2576, W_R1B_PW: 2608, B_R1B_PW: 3632,
  W_R2A_DW: 3664, B_R2A_DW: 3952, W_R2A_PW: 3984, B_R2A_PW: 5008,
  W_R2B_DW: 5040, B_R2B_DW: 5328, W_R2B_PW: 5360, B_R2B_PW: 6384,
  W_SE1: 6416,    B_SE1: 6672,
  W_SE2: 6680,    B_SE2: 6936,
  W_EG: 6968,     B_EG: 7000,
  W_FUSE: 7001,   B_FUSE: 7769,
  W_OUT: 7785,    B_OUT: 7833,
} as const;

export const CDI_NDLSS2_PARAM_COUNT = 7836;
const UNIFORM_VEC4_COUNT = 1960; // 1960 * 4 = 7840 floats (31,360 B < 64 KB uniform limit)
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

function f16ToF32(h: number): number {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7c00) >> 10;
  const m = h & 0x03ff;
  if (e === 0) return (s ? -1 : 1) * Math.pow(2, -14) * (m / 1024);
  if (e === 31) return m ? 0 : s ? -Infinity : Infinity;
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + m / 1024);
}

/** Subtle edge-preserving fallback prior used only before cdi-ndlss2-f16.bin finishes loading. */
function buildFallbackWeights(): Float32Array {
  const w = new Float32Array(UNIFORM_VEC4_COUNT * 4);
  w[NDS2_OFF.W_ENC1 + 0 * 12 + 5] = 0.35;
  w[NDS2_OFF.W_ENC1 + 1 * 12 + 5] = -0.35;
  w[NDS2_OFF.W_FUSE + 0 * 48 + 32 + 0] = 0.5;
  w[NDS2_OFF.W_FUSE + 1 * 48 + 32 + 1] = 0.5;
  for (let c = 0; c < 3; c++) {
    w[NDS2_OFF.W_OUT + c * 16 + 0] = 0.12;
    w[NDS2_OFF.W_OUT + c * 16 + 1] = -0.12;
  }
  return w;
}

function parseNds2Bin(arrayBuffer: ArrayBuffer): Float32Array | null {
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
  const cEnc = dv.getUint16(8, true);
  const cTrunk = dv.getUint16(10, true);
  const cSe = dv.getUint16(12, true);
  const cOut = dv.getUint16(14, true);
  const paramCount = dv.getUint32(16, true);
  if (
    version !== 2 ||
    cIn !== CDI_NDLSS2_CIN ||
    cEnc !== CDI_NDLSS2_CENC ||
    cTrunk !== CDI_NDLSS2_CTRUNK ||
    cSe !== CDI_NDLSS2_CSE ||
    cOut !== CDI_NDLSS2_COUT ||
    paramCount !== CDI_NDLSS2_PARAM_COUNT
  ) {
    return null;
  }
  if (arrayBuffer.byteLength < 32 + paramCount * 2) return null;
  const out = new Float32Array(UNIFORM_VEC4_COUNT * 4);
  let off = 32;
  for (let i = 0; i < paramCount; i++) {
    out[i] = f16ToF32(dv.getUint16(off, true));
    off += 2;
  }
  return out;
}

// Shared uniform-constant-buffer WGSL helpers (100% L0 constant-cache broadcast on 40 CU RDNA 3.5)
const WGSL_COMMON = `
struct Params {
  w: u32, h: u32, hw: u32, hh: u32,
  nearP: f32, farP: f32, reactive: f32, seGroups: u32,
};
fn wf(w: ptr<uniform, array<vec4<f32>, ${UNIFORM_VEC4_COUNT}>>, i: u32) -> f32 {
  return (*w)[i >> 2u][i & 3u];
}
fn silu(x: f32) -> f32 { return x / (1.0 + exp(-clamp(x, -16.0, 16.0))); }
fn silu4(v: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(silu(v.x), silu(v.y), silu(v.z), silu(v.w));
}
fn sigmoid(x: f32) -> f32 { return 1.0 / (1.0 + exp(-clamp(x, -16.0, 16.0))); }
fn pack8(a: vec4<f32>, b: vec4<f32>) -> vec4<u32> {
  return vec4<u32>(pack2x16float(a.xy), pack2x16float(a.zw), pack2x16float(b.xy), pack2x16float(b.zw));
}
fn unpackLo(v: vec4<u32>) -> vec4<f32> { return vec4<f32>(unpack2x16float(v.x), unpack2x16float(v.y)); }
fn unpackHi(v: vec4<u32>) -> vec4<f32> { return vec4<f32>(unpack2x16float(v.z), unpack2x16float(v.w)); }
`;

// Pass 1: Shared 18x18 rgbTile -> 12ch physical features -> 1x1 conv_enc1 (12 -> 16, SiLU) -> E1
const ENC1_WGSL = `
${WGSL_COMMON}
@group(0) @binding(0) var inputTex: texture_2d<f32>;
@group(0) @binding(1) var depthTex: texture_depth_2d;
@group(0) @binding(2) var normalTex: texture_2d<f32>;
@group(0) @binding(3) var mrTex: texture_2d<f32>;
@group(0) @binding(4) var<uniform> weights: array<vec4<f32>, ${UNIFORM_VEC4_COUNT}>;
@group(0) @binding(5) var<storage, read_write> e1Out: array<vec4<u32>>;
@group(0) @binding(6) var<uniform> params: Params;

var<workgroup> lumaTile: array<f32, 324>; // 18x18

fn loadEncRgb(x: i32, y: i32) -> vec3<f32> {
  let cx = clamp(x, 0, i32(params.w) - 1);
  let cy = clamp(y, 0, i32(params.h) - 1);
  let raw = textureLoad(inputTex, vec2<i32>(cx, cy), 0).rgb;
  let clean = clamp(select(vec3<f32>(0.0), raw, raw == raw), vec3<f32>(0.0), vec3<f32>(1.0));
  return pow(max(clean, vec3<f32>(1e-5)), vec3<f32>(1.0 / 2.2));
}
fn luma(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }

fn dot12(oc: u32, f0: vec4<f32>, f1: vec4<f32>, f2: vec4<f32>) -> f32 {
  let q = (${NDS2_OFF.W_ENC1}u + oc * 12u) >> 2u;
  return dot(weights[q], f0) + dot(weights[q + 1u], f1) + dot(weights[q + 2u], f2);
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
    lumaTile[t] = luma(loadEncRgb(baseX + (t - ty * 18), baseY + ty));
    t += 256;
  }
  workgroupBarrier();
  if (gid.x >= params.w || gid.y >= params.h) { return; }

  let cx = i32(gid.x); let cy = i32(gid.y);
  let c = loadEncRgb(cx, cy);
  let ri = (i32(lid.y) + 1) * 18 + (i32(lid.x) + 1);
  let lC = lumaTile[ri];
  let lL = lumaTile[ri - 1]; let lR = lumaTile[ri + 1];
  let lU = lumaTile[ri - 18]; let lD = lumaTile[ri + 18];
  let mean9 = (lC + lL + lR + lU + lD + lumaTile[ri - 19] + lumaTile[ri - 17] + lumaTile[ri + 17] + lumaTile[ri + 19]) * (1.0 / 9.0);

  let ds = textureDimensions(depthTex);
  let rawD = textureLoad(depthTex, vec2<i32>(clamp(i32((f32(cx)+0.5)/f32(params.w)*f32(ds.x)),0,i32(ds.x)-1), clamp(i32((f32(cy)+0.5)/f32(params.h)*f32(ds.y)),0,i32(ds.y)-1)), 0);
  var normD = 1.0;
  if (rawD < 0.9999 && rawD == rawD) {
    let viewDist = clamp((params.nearP * params.farP) / max(params.farP - rawD * (params.farP - params.nearP), 1e-4), 0.0, params.farP);
    normD = clamp(log2(1.0 + viewDist) / 14.0, 0.0, 1.0);
  }
  let ns = textureDimensions(normalTex);
  var nrm = textureLoad(normalTex, vec2<i32>(clamp(i32((f32(cx)+0.5)/f32(params.w)*f32(ns.x)),0,i32(ns.x)-1), clamp(i32((f32(cy)+0.5)/f32(params.h)*f32(ns.y)),0,i32(ns.y)-1)), 0).rgb;
  nrm = select(vec3<f32>(0.0), nrm, nrm == nrm);
  let nLen = length(nrm);
  nrm = select(vec3<f32>(0.0), nrm / max(nLen, 1e-4), nLen > 1e-4);
  let ms = textureDimensions(mrTex);
  let mr = textureLoad(mrTex, vec2<i32>(clamp(i32((f32(cx)+0.5)/f32(params.w)*f32(ms.x)),0,i32(ms.x)-1), clamp(i32((f32(cy)+0.5)/f32(params.h)*f32(ms.y)),0,i32(ms.y)-1)), 0).rg;

  let f0 = vec4<f32>(c.r, c.g, c.b, (lR - lL) * 0.5);
  let f1 = vec4<f32>((lD - lU) * 0.5, lC - mean9, normD, nrm.x);
  let f2 = vec4<f32>(nrm.y, nrm.z, clamp(select(0.5, mr.x, mr.x == mr.x), 0.0, 1.0), clamp(select(0.0, mr.y, mr.y == mr.y), 0.0, 1.0));

  let oc0 = 0u;
  var a0 = weights[${NDS2_OFF.B_ENC1 >> 2}u] + vec4<f32>(dot12(0u, f0, f1, f2), dot12(1u, f0, f1, f2), dot12(2u, f0, f1, f2), dot12(3u, f0, f1, f2));
  var a1 = weights[${(NDS2_OFF.B_ENC1 >> 2) + 1}u] + vec4<f32>(dot12(4u, f0, f1, f2), dot12(5u, f0, f1, f2), dot12(6u, f0, f1, f2), dot12(7u, f0, f1, f2));
  var a2 = weights[${(NDS2_OFF.B_ENC1 >> 2) + 2}u] + vec4<f32>(dot12(8u, f0, f1, f2), dot12(9u, f0, f1, f2), dot12(10u, f0, f1, f2), dot12(11u, f0, f1, f2));
  var a3 = weights[${(NDS2_OFF.B_ENC1 >> 2) + 3}u] + vec4<f32>(dot12(12u, f0, f1, f2), dot12(13u, f0, f1, f2), dot12(14u, f0, f1, f2), dot12(15u, f0, f1, f2));
  let eb = (gid.y * params.w + gid.x) * 2u;
  e1Out[eb] = pack8(silu4(a0), silu4(a1));
  e1Out[eb + 1u] = pack8(silu4(a2), silu4(a3));
  _ = oc0;
}
`;

// Pass 2: Stride-2 DW 3x3 (16ch) + fused PW 1x1 (16 -> 32, SiLU) -> D0 (zero-spill, z=0..3)
const DOWN_WGSL = `
${WGSL_COMMON}
@group(0) @binding(0) var<storage, read> e1In: array<vec4<u32>>;
@group(0) @binding(1) var<uniform> weights: array<vec4<f32>, ${UNIFORM_VEC4_COUNT}>;
@group(0) @binding(2) var<storage, read_write> d0Out: array<vec4<u32>>;
@group(0) @binding(3) var<uniform> params: Params;

fn dot16(oc: u32, a: vec4<f32>, b: vec4<f32>, c: vec4<f32>, d: vec4<f32>) -> f32 {
  let q = (${NDS2_OFF.W_DOWN_PW}u + oc * 16u) >> 2u;
  return dot(weights[q], a) + dot(weights[q + 1u], b) + dot(weights[q + 2u], c) + dot(weights[q + 3u], d);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(workgroup_id) wgid: vec3<u32>) {
  if (gid.x >= params.hw || gid.y >= params.hh) { return; }
  let sx0 = i32(gid.x * 2u);
  let sy0 = i32(gid.y * 2u);
  let bq = ${NDS2_OFF.B_DOWN_DW}u >> 2u;
  var d0 = weights[bq]; var d1 = weights[bq + 1u]; var d2 = weights[bq + 2u]; var d3 = weights[bq + 3u];

  for (var ky = 0u; ky < 3u; ky++) {
    let sy = clamp(sy0 + i32(ky) - 1, 0, i32(params.h) - 1);
    for (var kx = 0u; kx < 3u; kx++) {
      let sx = clamp(sx0 + i32(kx) - 1, 0, i32(params.w) - 1);
      let idx = (u32(sy) * params.w + u32(sx)) * 2u;
      let v0 = e1In[idx]; let v1 = e1In[idx + 1u];
      let k = ky * 3u + kx;
      let w0 = vec4<f32>(wf(&weights, ${NDS2_OFF.W_DOWN_DW}u + 0u*9u+k), wf(&weights, ${NDS2_OFF.W_DOWN_DW}u + 1u*9u+k), wf(&weights, ${NDS2_OFF.W_DOWN_DW}u + 2u*9u+k), wf(&weights, ${NDS2_OFF.W_DOWN_DW}u + 3u*9u+k));
      let w1 = vec4<f32>(wf(&weights, ${NDS2_OFF.W_DOWN_DW}u + 4u*9u+k), wf(&weights, ${NDS2_OFF.W_DOWN_DW}u + 5u*9u+k), wf(&weights, ${NDS2_OFF.W_DOWN_DW}u + 6u*9u+k), wf(&weights, ${NDS2_OFF.W_DOWN_DW}u + 7u*9u+k));
      let w2 = vec4<f32>(wf(&weights, ${NDS2_OFF.W_DOWN_DW}u + 8u*9u+k), wf(&weights, ${NDS2_OFF.W_DOWN_DW}u + 9u*9u+k), wf(&weights, ${NDS2_OFF.W_DOWN_DW}u + 10u*9u+k), wf(&weights, ${NDS2_OFF.W_DOWN_DW}u + 11u*9u+k));
      let w3 = vec4<f32>(wf(&weights, ${NDS2_OFF.W_DOWN_DW}u + 12u*9u+k), wf(&weights, ${NDS2_OFF.W_DOWN_DW}u + 13u*9u+k), wf(&weights, ${NDS2_OFF.W_DOWN_DW}u + 14u*9u+k), wf(&weights, ${NDS2_OFF.W_DOWN_DW}u + 15u*9u+k));
      d0 += unpackLo(v0) * w0; d1 += unpackHi(v0) * w1;
      d2 += unpackLo(v1) * w2; d3 += unpackHi(v1) * w3;
    }
  }
  let oc0 = wgid.z * 8u;
  let pbq = (${NDS2_OFF.B_DOWN_PW}u + oc0) >> 2u;
  let a0 = weights[pbq] + vec4<f32>(dot16(oc0, d0, d1, d2, d3), dot16(oc0+1u, d0, d1, d2, d3), dot16(oc0+2u, d0, d1, d2, d3), dot16(oc0+3u, d0, d1, d2, d3));
  let a1 = weights[pbq+1u] + vec4<f32>(dot16(oc0+4u, d0, d1, d2, d3), dot16(oc0+5u, d0, d1, d2, d3), dot16(oc0+6u, d0, d1, d2, d3), dot16(oc0+7u, d0, d1, d2, d3));
  d0Out[(gid.y * params.hw + gid.x) * 4u + wgid.z] = pack8(silu4(a0), silu4(a1));
}
`;

// Half-res DW 3x3 (32ch, dil=1 or 2) + fused PW 1x1 (32 -> 32) with shared-memory halo tile (z=0..3)
const buildTrunkDwSepWgsl = (
  dwW: number, dwB: number, pwW: number, pwB: number,
  dilation: number, useSilu: boolean, useRes: boolean,
) => {
  const tileW = 8 + 2 * dilation;
  const tileArea = tileW * tileW;
  return `
${WGSL_COMMON}
@group(0) @binding(0) var<storage, read> srcTex: array<vec4<u32>>;
${useRes ? `@group(0) @binding(1) var<storage, read> resSrc: array<vec4<u32>>;` : ""}
@group(0) @binding(2) var<uniform> weights: array<vec4<f32>, ${UNIFORM_VEC4_COUNT}>;
@group(0) @binding(3) var<storage, read_write> dstOut: array<vec4<u32>>;
@group(0) @binding(4) var<uniform> params: Params;

var<workgroup> srcTile: array<vec4<u32>, ${tileArea * 4}>;

fn dot32(oc: u32, d0: vec4<f32>, d1: vec4<f32>, d2: vec4<f32>, d3: vec4<f32>, d4: vec4<f32>, d5: vec4<f32>, d6: vec4<f32>, d7: vec4<f32>) -> f32 {
  let q = (${pwW}u + oc * 32u) >> 2u;
  return dot(weights[q], d0) + dot(weights[q+1u], d1) + dot(weights[q+2u], d2) + dot(weights[q+3u], d3)
       + dot(weights[q+4u], d4) + dot(weights[q+5u], d5) + dot(weights[q+6u], d6) + dot(weights[q+7u], d7);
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
    let sIdx = (u32(clamp(baseY + ty, 0, maxY)) * params.hw + u32(clamp(baseX + (t - ty * ${tileW}), 0, maxX))) * 4u;
    let dIdx = u32(t) * 4u;
    srcTile[dIdx] = srcTex[sIdx]; srcTile[dIdx+1u] = srcTex[sIdx+1u];
    srcTile[dIdx+2u] = srcTex[sIdx+2u]; srcTile[dIdx+3u] = srcTex[sIdx+3u];
    t += 64;
  }
  workgroupBarrier();
  if (gid.x >= params.hw || gid.y >= params.hh) { return; }

  let dbq = ${dwB}u >> 2u;
  var d0 = weights[dbq]; var d1 = weights[dbq+1u]; var d2 = weights[dbq+2u]; var d3 = weights[dbq+3u];
  var d4 = weights[dbq+4u]; var d5 = weights[dbq+5u]; var d6 = weights[dbq+6u]; var d7 = weights[dbq+7u];

  for (var ky = 0u; ky < 3u; ky++) {
    let ty = i32(lid.y) + i32(ky) * ${dilation};
    for (var kx = 0u; kx < 3u; kx++) {
      let sIdx = u32(ty * ${tileW} + (i32(lid.x) + i32(kx) * ${dilation})) * 4u;
      let k = ky * 3u + kx;
      let v0 = srcTile[sIdx]; let v1 = srcTile[sIdx+1u]; let v2 = srcTile[sIdx+2u]; let v3 = srcTile[sIdx+3u];
      d0 += unpackLo(v0) * vec4<f32>(wf(&weights, ${dwW}u+0u*9u+k), wf(&weights, ${dwW}u+1u*9u+k), wf(&weights, ${dwW}u+2u*9u+k), wf(&weights, ${dwW}u+3u*9u+k));
      d1 += unpackHi(v0) * vec4<f32>(wf(&weights, ${dwW}u+4u*9u+k), wf(&weights, ${dwW}u+5u*9u+k), wf(&weights, ${dwW}u+6u*9u+k), wf(&weights, ${dwW}u+7u*9u+k));
      d2 += unpackLo(v1) * vec4<f32>(wf(&weights, ${dwW}u+8u*9u+k), wf(&weights, ${dwW}u+9u*9u+k), wf(&weights, ${dwW}u+10u*9u+k), wf(&weights, ${dwW}u+11u*9u+k));
      d3 += unpackHi(v1) * vec4<f32>(wf(&weights, ${dwW}u+12u*9u+k), wf(&weights, ${dwW}u+13u*9u+k), wf(&weights, ${dwW}u+14u*9u+k), wf(&weights, ${dwW}u+15u*9u+k));
      d4 += unpackLo(v2) * vec4<f32>(wf(&weights, ${dwW}u+16u*9u+k), wf(&weights, ${dwW}u+17u*9u+k), wf(&weights, ${dwW}u+18u*9u+k), wf(&weights, ${dwW}u+19u*9u+k));
      d5 += unpackHi(v2) * vec4<f32>(wf(&weights, ${dwW}u+20u*9u+k), wf(&weights, ${dwW}u+21u*9u+k), wf(&weights, ${dwW}u+22u*9u+k), wf(&weights, ${dwW}u+23u*9u+k));
      d6 += unpackLo(v3) * vec4<f32>(wf(&weights, ${dwW}u+24u*9u+k), wf(&weights, ${dwW}u+25u*9u+k), wf(&weights, ${dwW}u+26u*9u+k), wf(&weights, ${dwW}u+27u*9u+k));
      d7 += unpackHi(v3) * vec4<f32>(wf(&weights, ${dwW}u+28u*9u+k), wf(&weights, ${dwW}u+29u*9u+k), wf(&weights, ${dwW}u+30u*9u+k), wf(&weights, ${dwW}u+31u*9u+k));
    }
  }
  let oc0 = wgid.z * 8u;
  let pbq = (${pwB}u + oc0) >> 2u;
  var a0 = weights[pbq] + vec4<f32>(dot32(oc0, d0,d1,d2,d3,d4,d5,d6,d7), dot32(oc0+1u, d0,d1,d2,d3,d4,d5,d6,d7), dot32(oc0+2u, d0,d1,d2,d3,d4,d5,d6,d7), dot32(oc0+3u, d0,d1,d2,d3,d4,d5,d6,d7));
  var a1 = weights[pbq+1u] + vec4<f32>(dot32(oc0+4u, d0,d1,d2,d3,d4,d5,d6,d7), dot32(oc0+5u, d0,d1,d2,d3,d4,d5,d6,d7), dot32(oc0+6u, d0,d1,d2,d3,d4,d5,d6,d7), dot32(oc0+7u, d0,d1,d2,d3,d4,d5,d6,d7));
  ${useSilu ? `a0 = silu4(a0); a1 = silu4(a1);` : ""}
  let outIdx = (gid.y * params.hw + gid.x) * 4u + wgid.z;
  ${useRes ? `let rv = resSrc[outIdx]; a0 += unpackLo(rv); a1 += unpackHi(rv);` : ""}
  dstOut[outIdx] = pack8(a0, a1);
}
`;
};

const SE_SUM_WGSL = `
${WGSL_COMMON}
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
  var s4 = vec4<f32>(0.0); var s5 = vec4<f32>(0.0); var s6 = vec4<f32>(0.0); var s7 = vec4<f32>(0.0);
  let stride = numGroups * 256u;
  var p = wgid.x * 256u + lid.x;
  while (p < totalPx) {
    let b = p * 4u;
    let v0 = r2In[b]; let v1 = r2In[b+1u]; let v2 = r2In[b+2u]; let v3 = r2In[b+3u];
    s0 += unpackLo(v0); s1 += unpackHi(v0); s2 += unpackLo(v1); s3 += unpackHi(v1);
    s4 += unpackLo(v2); s5 += unpackHi(v2); s6 += unpackLo(v3); s7 += unpackHi(v3);
    p += stride;
  }
  let acc = array<f32, 32>(
    s0.x,s0.y,s0.z,s0.w, s1.x,s1.y,s1.z,s1.w, s2.x,s2.y,s2.z,s2.w, s3.x,s3.y,s3.z,s3.w,
    s4.x,s4.y,s4.z,s4.w, s5.x,s5.y,s5.z,s5.w, s6.x,s6.y,s6.z,s6.w, s7.x,s7.y,s7.z,s7.w,
  );
  for (var c = 0u; c < 32u; c++) {
    sh[lid.x] = acc[c];
    workgroupBarrier();
    for (var s = 128u; s > 0u; s = s >> 1u) {
      if (lid.x < s) { sh[lid.x] += sh[lid.x + s]; }
      workgroupBarrier();
    }
    if (lid.x == 0u) { partials[wgid.x * 32u + c] = sh[0]; }
    workgroupBarrier();
  }
}
`;

const SE_MLP_WGSL = `
${WGSL_COMMON}
@group(0) @binding(0) var<storage, read> partials: array<f32>;
@group(0) @binding(1) var<uniform> weights: array<vec4<f32>, ${UNIFORM_VEC4_COUNT}>;
@group(0) @binding(2) var<storage, read_write> seScale: array<f32>;
@group(0) @binding(3) var<uniform> params: Params;
var<workgroup> gap: array<f32, 32>;
var<workgroup> hid: array<f32, 8>;
@compute @workgroup_size(32)
fn main(@builtin(local_invocation_id) lid: vec3<u32>) {
  let c = lid.x;
  let invN = 1.0 / max(1.0, f32(params.hw * params.hh));
  var s = 0.0;
  for (var g = 0u; g < params.seGroups; g++) { s += partials[g * 32u + c]; }
  gap[c] = s * invN;
  workgroupBarrier();
  if (c < 8u) {
    var h = wf(&weights, ${NDS2_OFF.B_SE1}u + c);
    let b = ${NDS2_OFF.W_SE1}u + c * 32u;
    for (var i = 0u; i < 32u; i++) { h += wf(&weights, b + i) * gap[i]; }
    hid[c] = silu(h);
  }
  workgroupBarrier();
  var o = wf(&weights, ${NDS2_OFF.B_SE2}u + c);
  let b2 = ${NDS2_OFF.W_SE2}u + c * 8u;
  for (var i = 0u; i < 8u; i++) { o += wf(&weights, b2 + i) * hid[i]; }
  seScale[c] = sigmoid(o);
}
`;

const APPLY_GATE_WGSL = `
${WGSL_COMMON}
@group(0) @binding(0) var<storage, read> d1In: array<vec4<u32>>;
@group(0) @binding(1) var<storage, read> r2In: array<vec4<u32>>;
@group(0) @binding(2) var<storage, read> seScale: array<f32>;
@group(0) @binding(3) var<uniform> weights: array<vec4<f32>, ${UNIFORM_VEC4_COUNT}>;
@group(0) @binding(4) var<storage, read_write> d2Out: array<vec4<u32>>;
@group(0) @binding(5) var<uniform> params: Params;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= params.hw || gid.y >= params.hh) { return; }
  let b = (gid.y * params.hw + gid.x) * 4u;
  let r0 = r2In[b]; let r1 = r2In[b+1u]; let r2 = r2In[b+2u]; let r3 = r2In[b+3u];
  let l0 = unpackLo(r0); let h0 = unpackHi(r0);
  let l1 = unpackLo(r1); let h1 = unpackHi(r1);
  let l2 = unpackLo(r2); let h2 = unpackHi(r2);
  let l3 = unpackLo(r3); let h3 = unpackHi(r3);
  let eq = ${NDS2_OFF.W_EG}u >> 2u;
  let eg = sigmoid(
    wf(&weights, ${NDS2_OFF.B_EG}u) +
    dot(l0, weights[eq]) + dot(h0, weights[eq+1u]) +
    dot(l1, weights[eq+2u]) + dot(h1, weights[eq+3u]) +
    dot(l2, weights[eq+4u]) + dot(h2, weights[eq+5u]) +
    dot(l3, weights[eq+6u]) + dot(h3, weights[eq+7u])
  );
  let d0 = d1In[b]; let d1 = d1In[b+1u]; let d2 = d1In[b+2u]; let d3 = d1In[b+3u];
  d2Out[b]    = pack8(unpackLo(d0) + l0 * vec4<f32>(seScale[0],seScale[1],seScale[2],seScale[3]) * eg,
                      unpackHi(d0) + h0 * vec4<f32>(seScale[4],seScale[5],seScale[6],seScale[7]) * eg);
  d2Out[b+1u] = pack8(unpackLo(d1) + l1 * vec4<f32>(seScale[8],seScale[9],seScale[10],seScale[11]) * eg,
                      unpackHi(d1) + h1 * vec4<f32>(seScale[12],seScale[13],seScale[14],seScale[15]) * eg);
  d2Out[b+2u] = pack8(unpackLo(d2) + l2 * vec4<f32>(seScale[16],seScale[17],seScale[18],seScale[19]) * eg,
                      unpackHi(d2) + h2 * vec4<f32>(seScale[20],seScale[21],seScale[22],seScale[23]) * eg);
  d2Out[b+3u] = pack8(unpackLo(d3) + l3 * vec4<f32>(seScale[24],seScale[25],seScale[26],seScale[27]) * eg,
                      unpackHi(d3) + h3 * vec4<f32>(seScale[28],seScale[29],seScale[30],seScale[31]) * eg);
}
`;

// Fused Full-Res Decoder: bilinear upsample D2 (32) + skip E1 (16) -> 1x1 fuse (48->16 SiLU) -> 1x1 out (16->3)
// Eliminates bufF entirely and executes in ONE pass at 16x16!
const DEC_FUSE_OUT_WGSL = `
${WGSL_COMMON}
@group(0) @binding(0) var<storage, read> d2In: array<vec4<u32>>;
@group(0) @binding(1) var<storage, read> e1In: array<vec4<u32>>;
@group(0) @binding(2) var inputTex: texture_2d<f32>;
@group(0) @binding(3) var revealageTex: texture_2d<f32>;
@group(0) @binding(4) var<uniform> weights: array<vec4<f32>, ${UNIFORM_VEC4_COUNT}>;
@group(0) @binding(5) var outTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var<uniform> params: Params;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= params.w || gid.y >= params.h) { return; }
  let fx = clamp((f32(gid.x) + 0.5) * 0.5 - 0.5, 0.0, f32(params.hw - 1u));
  let fy = clamp((f32(gid.y) + 0.5) * 0.5 - 0.5, 0.0, f32(params.hh - 1u));
  let x0 = u32(floor(fx)); let y0 = u32(floor(fy));
  let x1 = min(x0 + 1u, params.hw - 1u); let y1 = min(y0 + 1u, params.hh - 1u);
  let tx = fx - f32(x0); let ty = fy - f32(y0);
  let i00 = (y0 * params.hw + x0) * 4u; let i10 = (y0 * params.hw + x1) * 4u;
  let i01 = (y1 * params.hw + x0) * 4u; let i11 = (y1 * params.hw + x1) * 4u;

  let u0 = mix(mix(unpackLo(d2In[i00]),    unpackLo(d2In[i10]),    tx), mix(unpackLo(d2In[i01]),    unpackLo(d2In[i11]),    tx), ty);
  let u1 = mix(mix(unpackHi(d2In[i00]),    unpackHi(d2In[i10]),    tx), mix(unpackHi(d2In[i01]),    unpackHi(d2In[i11]),    tx), ty);
  let u2 = mix(mix(unpackLo(d2In[i00+1u]), unpackLo(d2In[i10+1u]), tx), mix(unpackLo(d2In[i01+1u]), unpackLo(d2In[i11+1u]), tx), ty);
  let u3 = mix(mix(unpackHi(d2In[i00+1u]), unpackHi(d2In[i10+1u]), tx), mix(unpackHi(d2In[i01+1u]), unpackHi(d2In[i11+1u]), tx), ty);
  let u4 = mix(mix(unpackLo(d2In[i00+2u]), unpackLo(d2In[i10+2u]), tx), mix(unpackLo(d2In[i01+2u]), unpackLo(d2In[i11+2u]), tx), ty);
  let u5 = mix(mix(unpackHi(d2In[i00+2u]), unpackHi(d2In[i10+2u]), tx), mix(unpackHi(d2In[i01+2u]), unpackHi(d2In[i11+2u]), tx), ty);
  let u6 = mix(mix(unpackLo(d2In[i00+3u]), unpackLo(d2In[i10+3u]), tx), mix(unpackLo(d2In[i01+3u]), unpackLo(d2In[i11+3u]), tx), ty);
  let u7 = mix(mix(unpackHi(d2In[i00+3u]), unpackHi(d2In[i10+3u]), tx), mix(unpackHi(d2In[i01+3u]), unpackHi(d2In[i11+3u]), tx), ty);

  let eb = (gid.y * params.w + gid.x) * 2u;
  let ev0 = e1In[eb]; let ev1 = e1In[eb + 1u];
  let e0 = unpackLo(ev0); let e1 = unpackHi(ev0); let e2 = unpackLo(ev1); let e3 = unpackHi(ev1);

  // Note: W_FUSE starts at 7001 (offset 1 mod 4), so read 12-vec4 rows via fast shifted dot4 helper!
  var acc = vec3<f32>(wf(&weights, ${NDS2_OFF.B_OUT}u), wf(&weights, ${NDS2_OFF.B_OUT}u+1u), wf(&weights, ${NDS2_OFF.B_OUT}u+2u));
  let qBase0 = ${NDS2_OFF.W_FUSE}u;
  let oBase0 = ${NDS2_OFF.W_OUT}u;
  for (var h = 0u; h < 16u; h++) {
    let fb = qBase0 + h * 48u;
    let q0 = fb >> 2u;
    let vA = weights[q0];   let vB = weights[q0+1u]; let vC = weights[q0+2u]; let vD = weights[q0+3u];
    let vE = weights[q0+4u]; let vF = weights[q0+5u]; let vG = weights[q0+6u]; let vH = weights[q0+7u];
    let vI = weights[q0+8u]; let vJ = weights[q0+9u]; let vK = weights[q0+10u]; let vL = weights[q0+11u];
    let vM = weights[q0+12u];
    var s = wf(&weights, ${NDS2_OFF.B_FUSE}u + h);
    s += dot(u0, vec4<f32>(vA.yzw, vB.x)) + dot(u1, vec4<f32>(vB.yzw, vC.x));
    s += dot(u2, vec4<f32>(vC.yzw, vD.x)) + dot(u3, vec4<f32>(vD.yzw, vE.x));
    s += dot(u4, vec4<f32>(vE.yzw, vF.x)) + dot(u5, vec4<f32>(vF.yzw, vG.x));
    s += dot(u6, vec4<f32>(vG.yzw, vH.x)) + dot(u7, vec4<f32>(vH.yzw, vI.x));
    s += dot(e0, vec4<f32>(vI.yzw, vJ.x)) + dot(e1, vec4<f32>(vJ.yzw, vK.x));
    s += dot(e2, vec4<f32>(vK.yzw, vL.x)) + dot(e3, vec4<f32>(vL.yzw, vM.x));
    let act = silu(s);
    acc.x += wf(&weights, oBase0 + h) * act;
    acc.y += wf(&weights, oBase0 + 16u + h) * act;
    acc.z += wf(&weights, oBase0 + 32u + h) * act;
  }

  let rs = textureDimensions(revealageTex);
  let rx = clamp(i32((f32(gid.x) + 0.5) / f32(params.w) * f32(rs.x)), 0, i32(rs.x) - 1);
  let ry = clamp(i32((f32(gid.y) + 0.5) / f32(params.h) * f32(rs.y)), 0, i32(rs.y) - 1);
  let rev = clamp(textureLoad(revealageTex, vec2<i32>(rx, ry), 0).r, 0.25, 1.0);
  let mask = mix(1.0, rev, params.reactive);
  let c = vec2<i32>(i32(gid.x), i32(gid.y));
  let inSample = textureLoad(inputTex, c, 0);
  let inLin = select(vec3<f32>(0.0), inSample.rgb, inSample.rgb == inSample.rgb);
  let hdrExcess = max(inLin - vec3<f32>(1.0), vec3<f32>(0.0));
  let inEnc = pow(max(clamp(inLin, vec3<f32>(0.0), vec3<f32>(1.0)), vec3<f32>(1e-5)), vec3<f32>(1.0 / 2.2));
  let delta = tanh(clamp(acc, vec3<f32>(-8.0), vec3<f32>(8.0))) * (0.28 * mask);
  let outEnc = clamp(inEnc + delta, vec3<f32>(0.0), vec3<f32>(1.0));
  let outLin = pow(max(outEnc, vec3<f32>(1e-5)), vec3<f32>(2.2)) + hdrExcess;
  textureStore(outTex, c, vec4<f32>(outLin, inSample.a));
}
`;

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
  const usesF16 = Boolean(options?.enableF16);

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

  const fallbackColorGpu = device.createTexture({ size: [1, 1, 1], format: "rgba16float", usage: GPU_TEX_USAGE.TEXTURE_BINDING | GPU_TEX_USAGE.COPY_DST });
  const fallbackRevGpu = device.createTexture({ size: [1, 1, 1], format: "rgba8unorm", usage: GPU_TEX_USAGE.TEXTURE_BINDING | GPU_TEX_USAGE.COPY_DST });
  device.queue.writeTexture({ texture: fallbackRevGpu }, new Uint8Array([255, 255, 255, 255]), { bytesPerRow: 4 }, [1, 1, 1]);
  const fallbackDepthGpu = device.createTexture({ size: [1, 1, 1], format: "depth32float", usage: GPU_TEX_USAGE.TEXTURE_BINDING | GPU_TEX_USAGE.RENDER_ATTACHMENT });
  {
    const enc = device.createCommandEncoder();
    const rp = enc.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: { view: fallbackDepthGpu.createView(), depthClearValue: 1.0, depthLoadOp: "clear", depthStoreOp: "store" },
    });
    rp.end();
    device.queue.submit([enc.finish()]);
  }

  // Entire 7,836-param model fits inside ONE 31 KB uniform constant buffer!
  const weightsBuf = device.createBuffer({
    size: UNIFORM_VEC4_COUNT * 16,
    usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
  });
  device.queue.writeBuffer(weightsBuf, 0, buildFallbackWeights());
  const paramsBuf = device.createBuffer({ size: 32, usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST });

  const makePipeline = (code: string) =>
    device.createComputePipelineAsync({ layout: "auto", compute: { module: device.createShaderModule({ code }), entryPoint: "main" } });

  const [pEnc1, pDown, pRes1a, pRes1b, pRes2a, pRes2b, pSeSum, pSeMlp, pGate, pFuseOut] = await Promise.all([
    makePipeline(ENC1_WGSL),
    makePipeline(DOWN_WGSL),
    makePipeline(buildTrunkDwSepWgsl(NDS2_OFF.W_R1A_DW, NDS2_OFF.B_R1A_DW, NDS2_OFF.W_R1A_PW, NDS2_OFF.B_R1A_PW, 1, true, false)),
    makePipeline(buildTrunkDwSepWgsl(NDS2_OFF.W_R1B_DW, NDS2_OFF.B_R1B_DW, NDS2_OFF.W_R1B_PW, NDS2_OFF.B_R1B_PW, 1, false, true)),
    makePipeline(buildTrunkDwSepWgsl(NDS2_OFF.W_R2A_DW, NDS2_OFF.B_R2A_DW, NDS2_OFF.W_R2A_PW, NDS2_OFF.B_R2A_PW, 2, true, false)),
    makePipeline(buildTrunkDwSepWgsl(NDS2_OFF.W_R2B_DW, NDS2_OFF.B_R2B_DW, NDS2_OFF.W_R2B_PW, NDS2_OFF.B_R2B_PW, 1, false, false)),
    makePipeline(SE_SUM_WGSL),
    makePipeline(SE_MLP_WGSL),
    makePipeline(APPLY_GATE_WGSL),
    makePipeline(DEC_FUSE_OUT_WGSL),
  ]);

  let bufE1: any = null, bufD0: any = null, bufD1: any = null, bufT1: any = null, bufR2: any = null, bufD2: any = null;
  const bufSePartials = device.createBuffer({ size: SE_MAX_GROUPS * 32 * 4, usage: GPU_BUFFER_USAGE.STORAGE });
  const bufSeScale = device.createBuffer({ size: 32 * 4, usage: GPU_BUFFER_USAGE.STORAGE });

  const allocScratch = () => {
    bufE1?.destroy(); bufD0?.destroy(); bufD1?.destroy(); bufT1?.destroy(); bufR2?.destroy(); bufD2?.destroy();
    const fullBytes = Math.max(32, w * h * 2 * 16);
    const halfBytes = Math.max(64, hw * hh * 4 * 16);
    bufE1 = device.createBuffer({ size: fullBytes, usage: GPU_BUFFER_USAGE.STORAGE });
    bufD0 = device.createBuffer({ size: halfBytes, usage: GPU_BUFFER_USAGE.STORAGE });
    bufD1 = device.createBuffer({ size: halfBytes, usage: GPU_BUFFER_USAGE.STORAGE });
    bufT1 = device.createBuffer({ size: halfBytes, usage: GPU_BUFFER_USAGE.STORAGE });
    bufR2 = device.createBuffer({ size: halfBytes, usage: GPU_BUFFER_USAGE.STORAGE });
    bufD2 = device.createBuffer({ size: halfBytes, usage: GPU_BUFFER_USAGE.STORAGE });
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
      const padded = new Float32Array(UNIFORM_VEC4_COUNT * 4);
      padded.set(weights);
      device.queue.writeBuffer(weightsBuf, 0, padded);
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

      const bgEnc1 = device.createBindGroup({
        layout: pEnc1.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: inputGpuTex.createView() },
          { binding: 1, resource: dTex.createView({ aspect: "depth-only" }) },
          { binding: 2, resource: nTex.createView() },
          { binding: 3, resource: mrTex.createView() },
          { binding: 4, resource: { buffer: weightsBuf } },
          { binding: 5, resource: { buffer: bufE1 } },
          { binding: 6, resource: { buffer: paramsBuf } },
        ],
      });
      const bgDown = device.createBindGroup({
        layout: pDown.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: bufE1 } },
          { binding: 1, resource: { buffer: weightsBuf } },
          { binding: 2, resource: { buffer: bufD0 } },
          { binding: 3, resource: { buffer: paramsBuf } },
        ],
      });
      const bgRes1a = device.createBindGroup({
        layout: pRes1a.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: bufD0 } },
          { binding: 2, resource: { buffer: weightsBuf } },
          { binding: 3, resource: { buffer: bufT1 } },
          { binding: 4, resource: { buffer: paramsBuf } },
        ],
      });
      const bgRes1b = device.createBindGroup({
        layout: pRes1b.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: bufT1 } },
          { binding: 1, resource: { buffer: bufD0 } },
          { binding: 2, resource: { buffer: weightsBuf } },
          { binding: 3, resource: { buffer: bufD1 } },
          { binding: 4, resource: { buffer: paramsBuf } },
        ],
      });
      const bgRes2a = device.createBindGroup({
        layout: pRes2a.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: bufD1 } },
          { binding: 2, resource: { buffer: weightsBuf } },
          { binding: 3, resource: { buffer: bufT1 } },
          { binding: 4, resource: { buffer: paramsBuf } },
        ],
      });
      const bgRes2b = device.createBindGroup({
        layout: pRes2b.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: bufT1 } },
          { binding: 2, resource: { buffer: weightsBuf } },
          { binding: 3, resource: { buffer: bufR2 } },
          { binding: 4, resource: { buffer: paramsBuf } },
        ],
      });
      const bgSeSum = device.createBindGroup({
        layout: pSeSum.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: bufR2 } },
          { binding: 1, resource: { buffer: bufSePartials } },
          { binding: 2, resource: { buffer: paramsBuf } },
        ],
      });
      const bgSeMlp = device.createBindGroup({
        layout: pSeMlp.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: bufSePartials } },
          { binding: 1, resource: { buffer: weightsBuf } },
          { binding: 2, resource: { buffer: bufSeScale } },
          { binding: 3, resource: { buffer: paramsBuf } },
        ],
      });
      const bgGate = device.createBindGroup({
        layout: pGate.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: bufD1 } },
          { binding: 1, resource: { buffer: bufR2 } },
          { binding: 2, resource: { buffer: bufSeScale } },
          { binding: 3, resource: { buffer: weightsBuf } },
          { binding: 4, resource: { buffer: bufD2 } },
          { binding: 5, resource: { buffer: paramsBuf } },
        ],
      });
      const bgFuseOut = device.createBindGroup({
        layout: pFuseOut.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: bufD2 } },
          { binding: 1, resource: { buffer: bufE1 } },
          { binding: 2, resource: inputGpuTex.createView() },
          { binding: 3, resource: rTex.createView() },
          { binding: 4, resource: { buffer: weightsBuf } },
          { binding: 5, resource: outGpuTex.createView() },
          { binding: 6, resource: { buffer: paramsBuf } },
        ],
      });

      const gx16 = Math.ceil(w / 16), gy16 = Math.ceil(h / 16);
      const hgx = Math.ceil(hw / 8), hgy = Math.ceil(hh / 8);

      const enc = device.createCommandEncoder({ label: "cdi-ndlss2-dwsep" });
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

      runPass(pEnc1, bgEnc1, gx16, gy16, 1, true, false);
      runPass(pDown, bgDown, hgx, hgy, 4);
      runPass(pRes1a, bgRes1a, hgx, hgy, 4);
      runPass(pRes1b, bgRes1b, hgx, hgy, 4);
      runPass(pRes2a, bgRes2a, hgx, hgy, 4);
      runPass(pRes2b, bgRes2b, hgx, hgy, 4);
      runPass(pSeSum, bgSeSum, seGroups);
      runPass(pSeMlp, bgSeMlp, 1);
      runPass(pGate, bgGate, hgx, hgy);
      runPass(pFuseOut, bgFuseOut, gx16, gy16, 1, false, true);

      if (passTimer) passTimer.commit(enc);
      device.queue.submit([enc.finish()]);
      return true;
    },
    dispose() {
      disposed = true;
      bufE1?.destroy(); bufD0?.destroy(); bufD1?.destroy(); bufT1?.destroy(); bufR2?.destroy(); bufD2?.destroy();
      bufSePartials.destroy(); bufSeScale.destroy();
      weightsBuf.destroy(); paramsBuf.destroy();
      fallbackColorGpu.destroy(); fallbackRevGpu.destroy(); fallbackDepthGpu.destroy();
      outputTexture.dispose();
    },
  };
}
