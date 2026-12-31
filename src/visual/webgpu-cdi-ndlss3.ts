import {
  HalfFloatType,
  LinearFilter,
  NoColorSpace,
  RGBAFormat,
  StorageTexture,
  type WebGPURenderer,
} from "three/webgpu";
import type { GpuTimestampPassHook } from "./webgpu-profiler";

// CDI-nDLSS 3.0-SR (NDS3 v1):
// Heavy-class 4-layer Hybrid 2D Shifted-Window Multi-Head Transformer + G-Buffer SPADE/FiLM
// Generative Material Synthesis + FP16 Neural TAAU (supports 0.25x Hyper-Extreme through 1.0x).
// Weights live in a WebGPU STORAGE buffer (array<vec4<u32>>, 8 FP16 elements per vec4).

export const CDI_NDLSS3_CIN = 28;
export const CDI_NDLSS3_CH = 32;
export const CDI_NDLSS3_CQ = 48;
export const CDI_NDLSS3_CE = 64;
export const CDI_NDLSS3_COUT = 3;

function buildNds3Layout() {
  let off = 0;
  const alloc = (count: number): number => {
    if (count % 8 !== 0) throw new Error(`NDS3 tensor size ${count} is not 8-element aligned`);
    const cur = off;
    off += count;
    return cur;
  };
  const swinOffsets = (d: number, ff: number) => ({
    GAMMA1: alloc(d),
    W_QKV: alloc(d * 3 * d),
    B_QKV: alloc(3 * d),
    W_PROJ: alloc(d * d),
    B_PROJ: alloc(d),
    GAMMA2: alloc(d),
    W_FF1: alloc(ff * d),
    B_FF1: alloc(ff),
    W_FF2: alloc(d * ff),
    B_FF2: alloc(d),
    // [W_FT(d), W_FS(d), W_BT(d), W_BS(d)]
    W_FILM: alloc(4 * d),
  });
  const table = {
    // Pass 0: Neural TAAU gate (12 -> 16 -> 2)
    W_TAAU1: alloc(16 * 12),
    B_TAAU1: alloc(16),
    W_TAAU2: alloc(2 * 16),
    B_TAAU2: alloc(8), // only [0..1] used

    // Pass 1: 1/2-res encoder stem (28 -> 32) + DW-Sep res block (32)
    W_ENC: alloc(32 * 28),
    B_ENC: alloc(32),
    W_H1_DW: alloc(9 * 32),
    B_H1_DW: alloc(32),
    W_H1_PW: alloc(32 * 32),
    B_H1_PW: alloc(32),

    // Pass 2: 1/2 -> 1/4 downsample (32 -> 48) + DW-Sep res block (48)
    W_DNQ_DW: alloc(9 * 32),
    B_DNQ_DW: alloc(32),
    W_DNQ_PW: alloc(48 * 32),
    B_DNQ_PW: alloc(48),
    W_QRES_DW: alloc(9 * 48),
    B_QRES_DW: alloc(48),
    W_QRES_PW: alloc(48 * 48),
    B_QRES_PW: alloc(48),

    // Pass 3: 1/4-res Shifted-Window Transformer layers 1 & 2 (D=48, 4 heads, dh=12, FF=96)
    Q_A: swinOffsets(48, 96),
    Q_B: swinOffsets(48, 96),

    // Pass 4: 1/4 -> 1/8 downsample (48 -> 64) + Transformer layers 3 & 4 (D=64, 4 heads, dh=16, FF=128)
    W_DNE_DW: alloc(9 * 48),
    B_DNE_DW: alloc(48),
    W_DNE_PW: alloc(64 * 48),
    B_DNE_PW: alloc(64),
    E_A: swinOffsets(64, 128),
    E_B: swinOffsets(64, 128),

    // Pass 5a: 1/8 -> 1/4 fuse (112 -> 48) + DW-Sep res block (48)
    W_UPQ_PW: alloc(48 * 112),
    B_UPQ_PW: alloc(48),
    W_UPQ_DW: alloc(9 * 48),
    B_UPQ_DW: alloc(48),
    W_UPQ_PW2: alloc(48 * 48),
    B_UPQ_PW2: alloc(48),

    // Pass 5b: 1/4 -> 1/2 fuse (80 -> 32) + DW-Sep res block (32) + heads
    W_UPH_PW: alloc(32 * 80),
    B_UPH_PW: alloc(32),
    W_UPH_DW: alloc(9 * 32),
    B_UPH_DW: alloc(32),
    W_UPH_PW2: alloc(32 * 32),
    B_UPH_PW2: alloc(32),
    W_HEAD_TEX: alloc(16 * 32), // rrGiAo(4), rrSsr(4), guideA(4), guideB(4)
    B_HEAD_TEX: alloc(16),
    W_HEAD_LAT: alloc(4 * 32), // nextLatent(4)
    B_HEAD_LAT: alloc(8), // only [0..3] used

    // Pass 6: Full-res G-Buffer SPADE/FiLM generative material synthesis head
    W_SYN1: alloc(32 * 24),
    B_SYN1: alloc(32),
    W_SYN2: alloc(32 * 32),
    B_SYN2: alloc(32),
    W_SPADE: alloc(64 * 8), // [guideB(4), rough, metal, tier, style] -> [gamma(32), beta(32)]
    B_SPADE: alloc(64),
    W_SYN3: alloc(8 * 32), // [delta_gen(3), gi_gain, ssr_gain, sharp_gate, pad, pad]
    B_SYN3: alloc(8),
  } as const;
  return { table, total: off };
}

const NDS3_LAYOUT = buildNds3Layout();
export const NDS3_OFF = NDS3_LAYOUT.table;
export const CDI_NDLSS3_PARAM_COUNT = NDS3_LAYOUT.total; // 131,800

export interface CdiNdlss3Meta {
  version: number;
  magic: string;
  arch?: string;
  paramCount: number;
  bytes: number;
  trainedOn?: string;
  metrics?: Record<string, number | string | boolean | undefined>;
}

export interface CdiNdlss3DispatchInputs {
  inputGpuTex: any;
  rawGiGpuTex: any | null;
  rawAoGpuTex: any | null;
  rawSsrGpuTex: any | null;
  albedoGpuTex: any | null;
  depthGpuTex: any | null;
  normalGpuTex: any | null;
  metalRoughGpuTex: any | null;
  velGpuTex: any | null;
  revealageGpuTex: any | null;
  nearPlane: number;
  farPlane: number;
  reactiveStrength: number;
  tierCond: number; // 0.0 = High-WebGPU, 0.5 = Ultra, 1.0 = EPIC
  styleCond: number; // 0.0 = Faithful, 1.0 = Generative
  cameraCut: boolean;
  neuralTaauEnabled?: boolean;
  jitterX?: number;
  jitterY?: number;
  internalScale?: number;
  passTimer?: GpuTimestampPassHook | null;
}

export interface WebGpuCdiNdlss3Runtime {
  readonly outputTexture: StorageTexture;
  readonly usesF16: boolean;
  readonly width: number;
  readonly height: number;
  readonly paramCount: number;
  readonly weightsLoaded: boolean;
  readonly weightsSource: "trained-f16-bin" | "fallback-identity";
  readonly meta: CdiNdlss3Meta | null;
  notifySceneCut(): void;
  resize(width: number, height: number): Promise<void>;
  dispatch(inputs: CdiNdlss3DispatchInputs): boolean;
  setWeightsOverride(weights: Float32Array): void;
  dispose(): void;
}

const f32Scratch = new Float32Array(1);
const u32Scratch = new Uint32Array(f32Scratch.buffer);

function f32ToF16(val: number): number {
  f32Scratch[0] = Number.isFinite(val) ? Math.max(-65504, Math.min(65504, val)) : 0;
  const x = u32Scratch[0];
  const sign = (x >>> 16) & 0x8000;
  const exp = ((x >>> 23) & 0xff) - 127 + 15;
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

/** Safe physical identity/passthrough prior if .bin has not finished downloading or is absent. */
function buildFallbackWeightsU16(): Uint16Array {
  const f = new Float32Array(CDI_NDLSS3_PARAM_COUNT);
  // RMSNorm gammas = 1.0
  for (const b of [NDS3_OFF.Q_A, NDS3_OFF.Q_B, NDS3_OFF.E_A, NDS3_OFF.E_B]) {
    const d = b === NDS3_OFF.Q_A || b === NDS3_OFF.Q_B ? 48 : 64;
    f.fill(1.0, b.GAMMA1, b.GAMMA1 + d);
    f.fill(1.0, b.GAMMA2, b.GAMMA2 + d);
  }
  // TAAU gate prior: alpha ~0.22, gamma ~1.35
  f[NDS3_OFF.B_TAAU2 + 0] = -0.8;
  f[NDS3_OFF.B_TAAU2 + 1] = -0.3;
  // Synthesis head: gentle neutral passthrough + mild sharpening
  f[NDS3_OFF.B_SYN3 + 3] = -2.0; // low GI blend until trained
  f[NDS3_OFF.B_SYN3 + 4] = -2.0; // low SSR blend until trained
  f[NDS3_OFF.B_SYN3 + 5] = -1.2; // mild sharpen gate
  const u16 = new Uint16Array(CDI_NDLSS3_PARAM_COUNT);
  for (let i = 0; i < u16.length; i++) u16[i] = f32ToF16(f[i]);
  return u16;
}

function parseNds3Bin(arrayBuffer: ArrayBuffer): Uint16Array | null {
  if (arrayBuffer.byteLength < 32) return null;
  const dv = new DataView(arrayBuffer);
  if (
    dv.getUint8(0) !== 0x4e || // 'N'
    dv.getUint8(1) !== 0x44 || // 'D'
    dv.getUint8(2) !== 0x53 || // 'S'
    dv.getUint8(3) !== 0x33    // '3'
  ) {
    return null;
  }
  const version = dv.getUint16(4, true);
  const cIn = dv.getUint16(6, true);
  const cH = dv.getUint16(8, true);
  const cQ = dv.getUint16(10, true);
  const cE = dv.getUint16(12, true);
  const cOut = dv.getUint16(14, true);
  const paramCount = dv.getUint32(16, true);
  if (
    version !== 1 ||
    cIn !== CDI_NDLSS3_CIN ||
    cH !== CDI_NDLSS3_CH ||
    cQ !== CDI_NDLSS3_CQ ||
    cE !== CDI_NDLSS3_CE ||
    cOut !== CDI_NDLSS3_COUT ||
    paramCount !== CDI_NDLSS3_PARAM_COUNT
  ) {
    return null;
  }
  if (arrayBuffer.byteLength < 32 + paramCount * 2) return null;
  const out = new Uint16Array(CDI_NDLSS3_PARAM_COUNT);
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
  qw: u32, qh: u32, ew: u32, eh: u32,
  isCut: u32, _pad0: u32, _pad1: u32, _pad2: u32,
  nearP: f32, farP: f32, reactive: f32, tierCond: f32,
  styleCond: f32, jitterX: f32, jitterY: f32, internalScale: f32,
};
fn siluF(x: f32) -> f32 {
  let c = clamp(x, -10.0, 10.0);
  return c / (1.0 + exp(-c));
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
fn clean3(v: vec3<f32>, lo: f32, hi: f32) -> vec3<f32> {
  return clamp(select(vec3<f32>(0.0), v, v == v), vec3<f32>(lo), vec3<f32>(hi));
}
fn clean4(v: vec4<f32>, lo: f32, hi: f32) -> vec4<f32> {
  return clamp(select(vec4<f32>(0.0), v, v == v), vec4<f32>(lo), vec4<f32>(hi));
}
fn rgbToYCoCg(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(
    0.25 * c.r + 0.5 * c.g + 0.25 * c.b,
    0.5 * c.r - 0.5 * c.b,
    -0.25 * c.r + 0.5 * c.g - 0.25 * c.b,
  );
}
fn yCoCgToRgb(y: vec3<f32>) -> vec3<f32> {
  let tmp = y.x - y.z;
  return max(vec3<f32>(tmp + y.y, y.x + y.z, tmp - y.y), vec3<f32>(0.0));
}
fn linearizeDepth(raw: f32, nearP: f32, farP: f32) -> f32 {
  let ndc = raw * 2.0 - 1.0;
  let z = (2.0 * nearP * farP) / max(farP + nearP - ndc * (farP - nearP), 1e-4);
  return clamp(log(max(z, 0.1)) / log(max(farP, 2.0)), 0.0, 1.0);
}
fn wF4(buf: ptr<storage, array<vec4<u32>>, read>, f16Off: u32) -> vec4<f32> {
  let q = (*buf)[f16Off >> 3u];
  return select(unpackLo32(q), unpackHi32(q), (f16Off & 4u) != 0u);
}
`;
}

// Pass 0: FP16 Neural TAAU (5-tap Catmull-Rom + 3x3 YCoCg variance clamp + 12->16->2 learned gate)
function buildTaauWgsl(usesF16: boolean): string {
  return `
${buildCommonWgsl(usesF16)}
@group(0) @binding(0) var srcCur: texture_2d<f32>;
@group(0) @binding(1) var srcPrev: texture_2d<f32>;
@group(0) @binding(2) var srcVel: texture_2d<f32>;
@group(0) @binding(3) var srcDepth: texture_depth_2d;
@group(0) @binding(4) var srcMR: texture_2d<f32>;
@group(0) @binding(5) var samp: sampler;
@group(0) @binding(6) var<storage, read> W: array<vec4<u32>>;
@group(0) @binding(7) var dstOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(8) var<uniform> P: Params;

fn sampleCatmullRom(tex: texture_2d<f32>, uv: vec2<f32>, dim: vec2<f32>) -> vec3<f32> {
  let pos = uv * dim;
  let tc = floor(pos - 0.5) + 0.5;
  let f = pos - tc;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2;
  let off12 = w2 / max(w12, vec2<f32>(1e-4));
  let t0 = (tc - 1.0) / dim;
  let t3 = (tc + 2.0) / dim;
  let t12 = (tc + off12) / dim;
  let c0 = textureSampleLevel(tex, samp, vec2<f32>(t12.x, t0.y), 0.0).rgb;
  let c1 = textureSampleLevel(tex, samp, vec2<f32>(t0.x, t12.y), 0.0).rgb;
  let c2 = textureSampleLevel(tex, samp, t12, 0.0).rgb;
  let c3 = textureSampleLevel(tex, samp, vec2<f32>(t3.x, t12.y), 0.0).rgb;
  let c4 = textureSampleLevel(tex, samp, vec2<f32>(t12.x, t3.y), 0.0).rgb;
  let s = c0 * (w12.x * w0.y) + c1 * (w0.x * w12.y) + c2 * (w12.x * w12.y) + c3 * (w3.x * w12.y) + c4 * (w12.x * w3.y);
  let ws = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return clean3(s / max(ws, 1e-4), 0.0, 16.0);
}

@compute @workgroup_size(16, 16, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= P.w || gid.y >= P.h) { return; }
  let dimOut = vec2<f32>(f32(P.w), f32(P.h));
  let dimIn = vec2<f32>(textureDimensions(srcCur));
  let uv = (vec2<f32>(gid.xy) + 0.5) / dimOut;
  let uvUnjit = clamp(uv + vec2<f32>(P.jitterX / max(dimIn.x, 1.0), P.jitterY / max(dimIn.y, 1.0)), vec2<f32>(0.0), vec2<f32>(1.0));
  let cCur = sampleCatmullRom(srcCur, uvUnjit, dimIn);

  if (P.isCut != 0u) {
    textureStore(dstOut, vec2<i32>(gid.xy), vec4<f32>(cCur, 1.0));
    return;
  }

  let curPx = clamp(vec2<i32>(floor(uvUnjit * dimIn)), vec2<i32>(0), vec2<i32>(dimIn) - 1);
  var m1 = vec3<f32>(0.0);
  var m2 = vec3<f32>(0.0);
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let sp = clamp(curPx + vec2<i32>(dx, dy), vec2<i32>(0), vec2<i32>(dimIn) - 1);
      let ycc = rgbToYCoCg(clean3(textureLoad(srcCur, sp, 0).rgb, 0.0, 16.0));
      m1 += ycc;
      m2 += ycc * ycc;
    }
  }
  m1 /= 9.0;
  let sigma = sqrt(max(m2 / 9.0 - m1 * m1, vec3<f32>(0.0)));

  let velDim = vec2<f32>(textureDimensions(srcVel));
  let velPx = clamp(vec2<i32>(floor(uv * velDim)), vec2<i32>(0), vec2<i32>(velDim) - 1);
  let vRaw = clean4(textureLoad(srcVel, velPx, 0), -4.0, 4.0);
  let flowUv = vec2<f32>(vRaw.x * 0.5, -vRaw.y * 0.5);
  let uvPrev = uv - flowUv;
  let inB = select(0.0, 1.0, uvPrev.x >= 0.0 && uvPrev.x <= 1.0 && uvPrev.y >= 0.0 && uvPrev.y <= 1.0);
  let cPrev = select(cCur, sampleCatmullRom(srcPrev, clamp(uvPrev, vec2<f32>(0.0), vec2<f32>(1.0)), dimOut), inB > 0.5);

  let yCur = rgbToYCoCg(cCur);
  let yPrev = rgbToYCoCg(cPrev);
  let depthDim = vec2<f32>(textureDimensions(srcDepth));
  let depthPx = clamp(vec2<i32>(floor(uv * depthDim)), vec2<i32>(0), vec2<i32>(depthDim) - 1);
  let rawD = textureLoad(srcDepth, depthPx, 0);
  let isHull = 1.0 - smoothstep(0.9985, 0.9998, rawD);
  let mrDim = vec2<f32>(textureDimensions(srcMR));
  let mrPx = clamp(vec2<i32>(floor(uv * mrDim)), vec2<i32>(0), vec2<i32>(mrDim) - 1);
  let mr = clean4(textureLoad(srcMR, mrPx, 0), 0.0, 1.0);
  let flowLen = clamp(length(flowUv) * 32.0, 0.0, 4.0);

  let x0 = vec4<f32>(min(abs(yCur - yPrev), vec3<f32>(4.0)), min(sigma.x, 4.0));
  let x1 = vec4<f32>(min(sigma.y, 4.0), min(sigma.z, 4.0), flowLen, inB);
  let x2 = vec4<f32>(isHull, mr.r, P.internalScale, abs(rawD - 0.5));

  var h: array<f32, 16>;
  for (var o = 0u; o < 16u; o++) {
    let base = ${NDS3_OFF.W_TAAU1}u + o * 12u;
    let d0 = dot(x0, wF4(&W, base)) + dot(x1, wF4(&W, base + 4u)) + dot(x2, wF4(&W, base + 8u));
    let bv = wF4(&W, ${NDS3_OFF.B_TAAU1}u + (o & 12u));
    let b = select(select(bv.x, bv.y, (o & 3u) == 1u), select(bv.z, bv.w, (o & 3u) == 3u), (o & 2u) != 0u);
    h[o] = siluF(d0 + b);
  }
  let bt = wF4(&W, ${NDS3_OFF.B_TAAU2}u);
  var logitA = bt.x;
  var logitG = bt.y;
  for (var k = 0u; k < 4u; k++) {
    let hv = vec4<f32>(h[k * 4u], h[k * 4u + 1u], h[k * 4u + 2u], h[k * 4u + 3u]);
    logitA += dot(hv, wF4(&W, ${NDS3_OFF.W_TAAU2}u + k * 4u));
    logitG += dot(hv, wF4(&W, ${NDS3_OFF.W_TAAU2}u + 16u + k * 4u));
  }
  let alpha = select(1.0, clamp(0.06 + 0.52 * sigmoidF32(logitA) + (1.0 - isHull) * 0.14, 0.06, 1.0), inB > 0.5);
  let gamma = 0.75 + 1.50 * sigmoidF32(logitG);
  let yClip = clamp(yPrev, m1 - sigma * gamma, m1 + sigma * gamma);
  let cOut = yCoCgToRgb(mix(yClip, yCur, alpha));
  textureStore(dstOut, vec2<i32>(gid.xy), vec4<f32>(clamp(cOut, vec3<f32>(0.0), vec3<f32>(16.0)), 1.0));
}
`;
}

// Clean Pass 1: 1/2-res encoder (28 -> 32)
function buildEncHalfWgslClean(usesF16: boolean): string {
  return `
${buildCommonWgsl(usesF16)}
@group(0) @binding(0) var srcRgb: texture_2d<f32>;
@group(0) @binding(1) var srcGi: texture_2d<f32>;
@group(0) @binding(2) var srcAo: texture_2d<f32>;
@group(0) @binding(3) var srcSsr: texture_2d<f32>;
@group(0) @binding(4) var srcAlb: texture_2d<f32>;
@group(0) @binding(5) var srcDepth: texture_depth_2d;
@group(0) @binding(6) var srcNorm: texture_2d<f32>;
@group(0) @binding(7) var srcMR: texture_2d<f32>;
@group(0) @binding(8) var srcVel: texture_2d<f32>;
@group(0) @binding(9) var srcRev: texture_2d<f32>;
@group(0) @binding(10) var srcPrevLat: texture_2d<f32>;
@group(0) @binding(11) var samp: sampler;
@group(0) @binding(12) var<storage, read> W: array<vec4<u32>>;
@group(0) @binding(13) var<storage, read_write> dstH0: array<vec4<u32>>;
@group(0) @binding(14) var<uniform> P: Params;

fn clampKarisSsr(uv: vec2<f32>) -> vec3<f32> {
  let dim = vec2<f32>(textureDimensions(srcSsr));
  let inv = 1.0 / max(dim, vec2<f32>(1.0));
  let s0 = clean3(textureSampleLevel(srcSsr, samp, uv, 0.0).rgb, 0.0, 12.0);
  let s1 = clean3(textureSampleLevel(srcSsr, samp, clamp(uv + vec2<f32>(inv.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb, 0.0, 12.0);
  let s2 = clean3(textureSampleLevel(srcSsr, samp, clamp(uv - vec2<f32>(inv.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb, 0.0, 12.0);
  let s3 = clean3(textureSampleLevel(srcSsr, samp, clamp(uv + vec2<f32>(0.0, inv.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb, 0.0, 12.0);
  let s4 = clean3(textureSampleLevel(srcSsr, samp, clamp(uv - vec2<f32>(0.0, inv.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb, 0.0, 12.0);
  let avgN = (s1 + s2 + s3 + s4) * 0.25;
  let lum = vec3<f32>(0.2126, 0.7152, 0.0722);
  let l0 = dot(s0, lum);
  let lN = dot(avgN, lum);
  let maxL = max(lN * 2.25 + 0.15, 0.25);
  return s0 * select(1.0, maxL / max(l0, 1e-4), l0 > maxL);
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= P.hw || gid.y >= P.hh) { return; }
  let uv = (vec2<f32>(gid.xy) + 0.5) / vec2<f32>(f32(P.hw), f32(P.hh));
  let rgb = clean3(textureSampleLevel(srcRgb, samp, uv, 0.0).rgb, 0.0, 12.0);
  let rgbC = rgb / (1.0 + rgb);
  let alb = clean3(textureSampleLevel(srcAlb, samp, uv, 0.0).rgb, 0.0, 1.0);
  let rawGi = clean3(textureSampleLevel(srcGi, samp, uv, 0.0).rgb, 0.0, 8.0);
  let giDemod = clamp(rawGi / (alb + vec3<f32>(0.08)), vec3<f32>(0.0), vec3<f32>(6.0));
  let ao = clamp(clean4(textureSampleLevel(srcAo, samp, uv, 0.0), 0.0, 1.0).r, 0.0, 1.0);
  let ssrRaw = clampKarisSsr(uv);
  let ssrC = ssrRaw / (1.0 + ssrRaw);
  let norm = clean3(textureSampleLevel(srcNorm, samp, uv, 0.0).rgb, -1.0, 1.0);
  let mr = clean4(textureSampleLevel(srcMR, samp, uv, 0.0), 0.0, 1.0);
  let dDim = vec2<f32>(textureDimensions(srcDepth));
  let dPx = clamp(vec2<i32>(floor(uv * dDim)), vec2<i32>(0), vec2<i32>(dDim) - 1);
  let dLin = linearizeDepth(textureLoad(srcDepth, dPx, 0), P.nearP, P.farP);
  let vel = clean4(textureSampleLevel(srcVel, samp, uv, 0.0), -4.0, 4.0).xy;
  let rev = clamp(clean4(textureSampleLevel(srcRev, samp, uv, 0.0), 0.0, 1.0).r, 0.0, 1.0) * P.reactive;
  let uvPrev = clamp(uv - vec2<f32>(vel.x * 0.5, -vel.y * 0.5), vec2<f32>(0.0), vec2<f32>(1.0));
  let lat = select(clean4(textureSampleLevel(srcPrevLat, samp, uvPrev, 0.0), -6.0, 6.0), vec4<f32>(0.0), P.isCut != 0u);

  var x: array<vec4<f32>, 7>;
  x[0] = vec4<f32>(rgbC, giDemod.x);
  x[1] = vec4<f32>(giDemod.y, giDemod.z, ao, ssrC.x);
  x[2] = vec4<f32>(ssrC.y, ssrC.z, alb.x, alb.y);
  x[3] = vec4<f32>(alb.z, norm.x, norm.y, norm.z);
  x[4] = vec4<f32>(mr.r, mr.g, dLin, clamp(vel.x * 8.0, -4.0, 4.0));
  x[5] = vec4<f32>(clamp(vel.y * 8.0, -4.0, 4.0), rev, lat.x, lat.y);
  x[6] = vec4<f32>(lat.z, lat.w, P.tierCond, P.styleCond);

  let pxBase = (gid.y * P.hw + gid.x) * 4u;
  for (var oc8 = 0u; oc8 < 4u; oc8++) {
    var v0 = wF4(&W, ${NDS3_OFF.B_ENC}u + oc8 * 8u);
    var v1 = wF4(&W, ${NDS3_OFF.B_ENC}u + oc8 * 8u + 4u);
    for (var j = 0u; j < 4u; j++) {
      let wb0 = ${NDS3_OFF.W_ENC}u + (oc8 * 8u + j) * 28u;
      let wb1 = ${NDS3_OFF.W_ENC}u + (oc8 * 8u + 4u + j) * 28u;
      var s0 = 0.0;
      var s1 = 0.0;
      for (var k = 0u; k < 7u; k++) {
        s0 += dot(x[k], wF4(&W, wb0 + k * 4u));
        s1 += dot(x[k], wF4(&W, wb1 + k * 4u));
      }
      v0[j] += s0;
      v1[j] += s1;
    }
    dstH0[pxBase + oc8] = pack8(siluF4(F4(v0)), siluF4(F4(v1)));
  }
}
`;
}

// Generic 3x3 DW-Sep residual (stride=1) or downsample (stride=2, no residual)
function buildDwSepWgsl(
  usesF16: boolean,
  cIn: number,
  cOut: number,
  stride: 1 | 2,
  addResidual: boolean,
  dimWField: "hw" | "qw" | "ew",
  dimHField: "hh" | "qh" | "eh",
  inWField: "hw" | "qw" | "ew",
  inHField: "hh" | "qh" | "eh",
  offDw: number,
  offBDw: number,
  offPw: number,
  offBPw: number,
): string {
  const inV4 = cIn >> 3;
  const outV4 = cOut >> 3;
  const inF4 = cIn >> 2;
  return `
${buildCommonWgsl(usesF16)}
@group(0) @binding(0) var<storage, read> srcX: array<vec4<u32>>;
@group(0) @binding(1) var<storage, read> W: array<vec4<u32>>;
@group(0) @binding(2) var<storage, read_write> dstY: array<vec4<u32>>;
@group(0) @binding(3) var<uniform> P: Params;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let outW = P.${dimWField};
  let outH = P.${dimHField};
  if (gid.x >= outW || gid.y >= outH) { return; }
  let inW = i32(P.${inWField});
  let inH = i32(P.${inHField});
  let cx = i32(gid.x) * ${stride};
  let cy = i32(gid.y) * ${stride};

  var dw: array<vec4<f32>, ${inF4}>;
  for (var i = 0u; i < ${inF4}u; i++) { dw[i] = wF4(&W, ${offBDw}u + i * 4u); }

  var tap = 0u;
  for (var ky = -1; ky <= 1; ky++) {
    let sy = clamp(cy + ky, 0, inH - 1);
    for (var kx = -1; kx <= 1; kx++) {
      let sx = clamp(cx + kx, 0, inW - 1);
      let sBase = (u32(sy) * u32(inW) + u32(sx)) * ${inV4}u;
      let wTap = ${offDw}u + tap * ${cIn}u;
      for (var c8 = 0u; c8 < ${inV4}u; c8++) {
        let q = srcX[sBase + c8];
        dw[c8 * 2u] += unpackLo32(q) * wF4(&W, wTap + c8 * 8u);
        dw[c8 * 2u + 1u] += unpackHi32(q) * wF4(&W, wTap + c8 * 8u + 4u);
      }
      tap++;
    }
  }
  for (var i = 0u; i < ${inF4}u; i++) {
    dw[i] = vec4<f32>(siluF(dw[i].x), siluF(dw[i].y), siluF(dw[i].z), siluF(dw[i].w));
  }

  let dBase = (gid.y * outW + gid.x) * ${outV4}u;
  let rBase = (u32(clamp(cy, 0, inH - 1)) * u32(inW) + u32(clamp(cx, 0, inW - 1))) * ${inV4}u;
  for (var oc8 = 0u; oc8 < ${outV4}u; oc8++) {
    var v0 = wF4(&W, ${offBPw}u + oc8 * 8u);
    var v1 = wF4(&W, ${offBPw}u + oc8 * 8u + 4u);
    for (var j = 0u; j < 4u; j++) {
      let wb0 = ${offPw}u + (oc8 * 8u + j) * ${cIn}u;
      let wb1 = ${offPw}u + (oc8 * 8u + 4u + j) * ${cIn}u;
      var s0 = 0.0;
      var s1 = 0.0;
      for (var k = 0u; k < ${inF4}u; k++) {
        s0 += dot(dw[k], wF4(&W, wb0 + k * 4u));
        s1 += dot(dw[k], wF4(&W, wb1 + k * 4u));
      }
      v0[j] += s0;
      v1[j] += s1;
    }
    ${addResidual
      ? `let rq = srcX[rBase + oc8];
    let o0 = F4(v0 + unpackLo32(rq));
    let o1 = F4(v1 + unpackHi32(rq));`
      : `let o0 = siluF4(F4(v0));
    let o1 = siluF4(F4(v1));`}
    dstY[dBase + oc8] = pack8(o0, o1);
  }
}
`;
}

// Generic 2D Shifted-Window Multi-Head Transformer Block (8x8 window, 64 tokens, 4 heads)
// Uses var<workgroup> FlashAttention-style packed FP16 KV (<= 16 KB guaranteed core limit!).
function buildSwinBlockWgsl(
  usesF16: boolean,
  d: 48 | 64,
  ff: 96 | 128,
  shift: 0 | 4,
  dimWField: "qw" | "ew",
  dimHField: "qh" | "eh",
  off: {
    GAMMA1: number; W_QKV: number; B_QKV: number; W_PROJ: number; B_PROJ: number;
    GAMMA2: number; W_FF1: number; B_FF1: number; W_FF2: number; B_FF2: number; W_FILM: number;
  },
): string {
  const nV4 = d >> 3;     // 6 for D=48, 8 for D=64
  const nF4 = d >> 2;     // 12 for D=48, 16 for D=64
  const dh = d >> 2;      // 12 for D=48, 16 for D=64
  const ffF4 = ff >> 2;   // 24 for FF=96, 32 for FF=128
  const invSqrtDh = (1.0 / Math.sqrt(dh)).toFixed(6);
  // wgK + wgV: for D=64 => 64*8*16 = 8,192 B each => EXACTLY 16,384 B total!
  //            for D=48 => 64*6*16 = 6,144 B each => 12,288 B total!
  return `
${buildCommonWgsl(usesF16)}
@group(0) @binding(0) var<storage, read> srcX: array<vec4<u32>>;
@group(0) @binding(1) var<storage, read> W: array<vec4<u32>>;
@group(0) @binding(2) var<storage, read_write> dstY: array<vec4<u32>>;
@group(0) @binding(3) var<uniform> P: Params;

var<workgroup> wgK: array<vec4<u32>, ${64 * nV4}>;
var<workgroup> wgV: array<vec4<u32>, ${64 * nV4}>;

@compute @workgroup_size(8, 8, 1)
fn main(
  @builtin(workgroup_id) wid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(local_invocation_index) tid: u32,
) {
  let gw = P.${dimWField};
  let gh = P.${dimHField};
  let pxRaw = i32(wid.x * 8u + lid.x) - ${shift};
  let pyRaw = i32(wid.y * 8u + lid.y) - ${shift};
  let px = u32(clamp(pxRaw, 0, i32(gw) - 1));
  let py = u32(clamp(pyRaw, 0, i32(gh) - 1));
  let valid = pxRaw >= 0 && pxRaw < i32(gw) && pyRaw >= 0 && pyRaw < i32(gh);
  let pBase = (py * gw + px) * ${nV4}u;

  var x: array<vec4<f32>, ${nF4}>;
  var xSq = 0.0;
  for (var c8 = 0u; c8 < ${nV4}u; c8++) {
    let q = srcX[pBase + c8];
    let a = unpackLo32(q);
    let b = unpackHi32(q);
    x[c8 * 2u] = a;
    x[c8 * 2u + 1u] = b;
    xSq += dot(a, a) + dot(b, b);
  }
  let rms1 = inverseSqrt(xSq / ${d}.0 + 1e-5);
  var xn: array<vec4<f32>, ${nF4}>;
  for (var i = 0u; i < ${nF4}u; i++) {
    xn[i] = x[i] * rms1 * wF4(&W, ${off.GAMMA1}u + i * 4u);
  }

  // Compute Q in registers, write packed FP16 K & V into var<workgroup>
  var qReg: array<f32, ${d}>;
  for (var o = 0u; o < ${d}u; o++) {
    let qb = ${off.W_QKV}u + o * ${d}u;
    var s = 0.0;
    for (var k = 0u; k < ${nF4}u; k++) { s += dot(xn[k], wF4(&W, qb + k * 4u)); }
    let bq = wF4(&W, ${off.B_QKV}u + (o & ~3u));
    qReg[o] = s + bq[o & 3u];
  }
  let wgBase = tid * ${nV4}u;
  for (var c8 = 0u; c8 < ${nV4}u; c8++) {
    var k0 = vec4<f32>(0.0); var k1 = vec4<f32>(0.0);
    var v0 = vec4<f32>(0.0); var v1 = vec4<f32>(0.0);
    let bk0 = wF4(&W, ${off.B_QKV}u + ${d}u + c8 * 8u);
    let bk1 = wF4(&W, ${off.B_QKV}u + ${d}u + c8 * 8u + 4u);
    let bv0 = wF4(&W, ${off.B_QKV}u + ${2 * d}u + c8 * 8u);
    let bv1 = wF4(&W, ${off.B_QKV}u + ${2 * d}u + c8 * 8u + 4u);
    for (var j = 0u; j < 4u; j++) {
      let ok0 = ${d}u + c8 * 8u + j;
      let ok1 = ok0 + 4u;
      let ov0 = ${2 * d}u + c8 * 8u + j;
      let ov1 = ov0 + 4u;
      var sk0 = 0.0; var sk1 = 0.0; var sv0 = 0.0; var sv1 = 0.0;
      for (var k = 0u; k < ${nF4}u; k++) {
        let xv = xn[k];
        sk0 += dot(xv, wF4(&W, ${off.W_QKV}u + ok0 * ${d}u + k * 4u));
        sk1 += dot(xv, wF4(&W, ${off.W_QKV}u + ok1 * ${d}u + k * 4u));
        sv0 += dot(xv, wF4(&W, ${off.W_QKV}u + ov0 * ${d}u + k * 4u));
        sv1 += dot(xv, wF4(&W, ${off.W_QKV}u + ov1 * ${d}u + k * 4u));
      }
      k0[j] = sk0 + bk0[j];
      k1[j] = sk1 + bk1[j];
      v0[j] = sv0 + bv0[j];
      v1[j] = sv1 + bv1[j];
    }
    wgK[wgBase + c8] = pack8(F4(clamp(k0, vec4<f32>(-24.0), vec4<f32>(24.0))), F4(clamp(k1, vec4<f32>(-24.0), vec4<f32>(24.0))));
    wgV[wgBase + c8] = pack8(F4(clamp(v0, vec4<f32>(-24.0), vec4<f32>(24.0))), F4(clamp(v1, vec4<f32>(-24.0), vec4<f32>(24.0))));
  }
  workgroupBarrier();

  // Online-softmax FlashAttention across all 64 tokens in window (4 heads, vectorized vec4 f32 accumulators)
  var attnOut: array<f32, ${d}>;
  for (var h = 0u; h < 4u; h++) {
    let hOff = h * ${dh}u;
    let hF4 = h * ${dh >> 2}u;
    var qH: array<vec4<f32>, ${dh >> 2}>;
    for (var i = 0u; i < ${dh >> 2}u; i++) {
      let b = hOff + i * 4u;
      qH[i] = vec4<f32>(qReg[b], qReg[b + 1u], qReg[b + 2u], qReg[b + 3u]);
    }
    var mVal = -1e30;
    var lSum = 0.0;
    var oAcc: array<vec4<f32>, ${dh >> 2}>;
    for (var i = 0u; i < ${dh >> 2}u; i++) { oAcc[i] = vec4<f32>(0.0); }
    for (var j = 0u; j < 64u; j++) {
      let kb = j * ${nV4}u;
      var sc = 0.0;
      for (var i = 0u; i < ${dh >> 2}u; i++) {
        let cf4 = hF4 + i;
        let kv = wgK[kb + (cf4 >> 1u)];
        let k4 = select(unpackLo32(kv), unpackHi32(kv), (cf4 & 1u) != 0u);
        sc += dot(qH[i], k4);
      }
      sc *= ${invSqrtDh};
      let mNew = max(mVal, sc);
      let alpha = exp(mVal - mNew);
      let p = exp(sc - mNew);
      lSum = lSum * alpha + p;
      for (var i = 0u; i < ${dh >> 2}u; i++) {
        let cf4 = hF4 + i;
        let vv = wgV[kb + (cf4 >> 1u)];
        let v4 = select(unpackLo32(vv), unpackHi32(vv), (cf4 & 1u) != 0u);
        oAcc[i] = oAcc[i] * alpha + p * v4;
      }
      mVal = mNew;
    }
    let invL = 1.0 / max(lSum, 1e-6);
    for (var i = 0u; i < ${dh >> 2}u; i++) {
      let ov = oAcc[i] * invL;
      let b = hOff + i * 4u;
      attnOut[b] = ov.x; attnOut[b + 1u] = ov.y; attnOut[b + 2u] = ov.z; attnOut[b + 3u] = ov.w;
    }
  }

  // Output projection + residual 1
  for (var i = 0u; i < ${nF4}u; i++) {
    let bp = wF4(&W, ${off.B_PROJ}u + i * 4u);
    var pOut = vec4<f32>(0.0);
    for (var j = 0u; j < 4u; j++) {
      let row = i * 4u + j;
      var s = 0.0;
      for (var k = 0u; k < ${nF4}u; k++) {
        let av = vec4<f32>(attnOut[k * 4u], attnOut[k * 4u + 1u], attnOut[k * 4u + 2u], attnOut[k * 4u + 3u]);
        s += dot(av, wF4(&W, ${off.W_PROJ}u + row * ${d}u + k * 4u));
      }
      pOut[j] = s + bp[j];
    }
    x[i] += pOut;
  }

  // Pre-RMSNorm 2 + FFN (SiLU) + [tierCond, styleCond] FiLM + residual 2
  var xSq2 = 0.0;
  for (var i = 0u; i < ${nF4}u; i++) { xSq2 += dot(x[i], x[i]); }
  let rms2 = inverseSqrt(xSq2 / ${d}.0 + 1e-5);
  var xn2: array<vec4<f32>, ${nF4}>;
  for (var i = 0u; i < ${nF4}u; i++) {
    xn2[i] = x[i] * rms2 * wF4(&W, ${off.GAMMA2}u + i * 4u);
  }

  var ffH: array<vec4<f32>, ${ffF4}>;
  for (var i = 0u; i < ${ffF4}u; i++) {
    let bf = wF4(&W, ${off.B_FF1}u + i * 4u);
    var v = vec4<f32>(0.0);
    for (var j = 0u; j < 4u; j++) {
      let row = i * 4u + j;
      var s = 0.0;
      for (var k = 0u; k < ${nF4}u; k++) { s += dot(xn2[k], wF4(&W, ${off.W_FF1}u + row * ${d}u + k * 4u)); }
      v[j] = siluF(s + bf[j]);
    }
    ffH[i] = v;
  }

  for (var i = 0u; i < ${nF4}u; i++) {
    let bf2 = wF4(&W, ${off.B_FF2}u + i * 4u);
    let ft = wF4(&W, ${off.W_FILM}u + i * 4u);
    let fs = wF4(&W, ${off.W_FILM}u + ${d}u + i * 4u);
    let bt = wF4(&W, ${off.W_FILM}u + ${2 * d}u + i * 4u);
    let bs = wF4(&W, ${off.W_FILM}u + ${3 * d}u + i * 4u);
    let gamma = vec4<f32>(1.0) + 0.5 * tanh(ft * P.tierCond + fs * P.styleCond);
    let beta = 0.5 * tanh(bt * P.tierCond + bs * P.styleCond);
    var v = vec4<f32>(0.0);
    for (var j = 0u; j < 4u; j++) {
      let row = i * 4u + j;
      var s = 0.0;
      for (var k = 0u; k < ${ffF4}u; k++) { s += dot(ffH[k], wF4(&W, ${off.W_FF2}u + row * ${ff}u + k * 4u)); }
      v[j] = s + bf2[j];
    }
    x[i] += v * gamma + beta;
  }

  if (valid) {
    for (var c8 = 0u; c8 < ${nV4}u; c8++) {
      dstY[pBase + c8] = pack8(F4(clamp(x[c8 * 2u], vec4<f32>(-24.0), vec4<f32>(24.0))), F4(clamp(x[c8 * 2u + 1u], vec4<f32>(-24.0), vec4<f32>(24.0))));
    }
  }
}
`;
}

// Generic bilinear upsample + skip fuse + DW-Sep res block
function buildUpFuseWgsl(
  usesF16: boolean,
  loC: number,
  skipC: number,
  outC: number,
  loW: "ew" | "qw",
  loH: "eh" | "qh",
  hiW: "qw" | "hw",
  hiH: "qh" | "hh",
  offPw: number,
  offBPw: number,
  offDw: number,
  offBDw: number,
  offPw2: number,
  offBPw2: number,
  writeHeads: boolean,
): string {
  const loV4 = loC >> 3;
  const skipV4 = skipC >> 3;
  const outV4 = outC >> 3;
  const catC = loC + skipC;
  const catF4 = catC >> 2;
  const loF4 = loC >> 2;
  const skipF4 = skipC >> 2;
  const outF4 = outC >> 2;
  return `
${buildCommonWgsl(usesF16)}
@group(0) @binding(0) var<storage, read> srcLo: array<vec4<u32>>;
@group(0) @binding(1) var<storage, read> srcSkip: array<vec4<u32>>;
@group(0) @binding(2) var<storage, read> W: array<vec4<u32>>;
@group(0) @binding(3) var<storage, read_write> dstY: array<vec4<u32>>;
${writeHeads ? `@group(0) @binding(4) var dstRrGiAo: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var dstRrSsr: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var dstGuideA: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var dstGuideB: texture_storage_2d<rgba16float, write>;
@group(0) @binding(8) var dstLat: texture_storage_2d<rgba16float, write>;
@group(0) @binding(9) var<uniform> P: Params;` : `@group(0) @binding(4) var<uniform> P: Params;`}

fn sampleLo(u: f32, v: f32, lw: u32, lh: u32, outArr: ptr<function, array<vec4<f32>, ${catF4}>>) {
  let gx = clamp(u * f32(lw) - 0.5, 0.0, f32(lw - 1u));
  let gy = clamp(v * f32(lh) - 0.5, 0.0, f32(lh - 1u));
  let x0 = u32(floor(gx)); let y0 = u32(floor(gy));
  let x1 = min(x0 + 1u, lw - 1u); let y1 = min(y0 + 1u, lh - 1u);
  let fx = gx - f32(x0); let fy = gy - f32(y0);
  let w00 = (1.0 - fx) * (1.0 - fy); let w10 = fx * (1.0 - fy);
  let w01 = (1.0 - fx) * fy; let w11 = fx * fy;
  let b00 = (y0 * lw + x0) * ${loV4}u; let b10 = (y0 * lw + x1) * ${loV4}u;
  let b01 = (y1 * lw + x0) * ${loV4}u; let b11 = (y1 * lw + x1) * ${loV4}u;
  for (var c8 = 0u; c8 < ${loV4}u; c8++) {
    let q00 = srcLo[b00 + c8]; let q10 = srcLo[b10 + c8]; let q01 = srcLo[b01 + c8]; let q11 = srcLo[b11 + c8];
    (*outArr)[c8 * 2u] = unpackLo32(q00)*w00 + unpackLo32(q10)*w10 + unpackLo32(q01)*w01 + unpackLo32(q11)*w11;
    (*outArr)[c8 * 2u + 1u] = unpackHi32(q00)*w00 + unpackHi32(q10)*w10 + unpackHi32(q01)*w01 + unpackHi32(q11)*w11;
  }
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let hw = P.${hiW};
  let hh = P.${hiH};
  if (gid.x >= hw || gid.y >= hh) { return; }
  let u = (f32(gid.x) + 0.5) / f32(hw);
  let v = (f32(gid.y) + 0.5) / f32(hh);
  var cat: array<vec4<f32>, ${catF4}>;
  sampleLo(u, v, P.${loW}, P.${loH}, &cat);
  let skBase = (gid.y * hw + gid.x) * ${skipV4}u;
  for (var c8 = 0u; c8 < ${skipV4}u; c8++) {
    let q = srcSkip[skBase + c8];
    cat[${loF4}u + c8 * 2u] = unpackLo32(q);
    cat[${loF4}u + c8 * 2u + 1u] = unpackHi32(q);
  }

  // Pointwise fuse (catC -> outC) + SiLU
  var h: array<vec4<f32>, ${outF4}>;
  for (var i = 0u; i < ${outF4}u; i++) {
    let b = wF4(&W, ${offBPw}u + i * 4u);
    var acc = vec4<f32>(0.0);
    for (var j = 0u; j < 4u; j++) {
      let row = i * 4u + j;
      var s = 0.0;
      for (var k = 0u; k < ${catF4}u; k++) { s += dot(cat[k], wF4(&W, ${offPw}u + row * ${catC}u + k * 4u)); }
      acc[j] = siluF(s + b[j]);
    }
    h[i] = acc;
  }

  // Save pre-residual into dstY buffer (reused for DW pass when !writeHeads, or run inline 1x1 refinement when writeHeads)
  // Note: To match PyTorch identically with zero extra sync pass, write h into dstY in pass A and run DW-Sep in separate pass!
  let oBase = (gid.y * hw + gid.x) * ${outV4}u;
  for (var c8 = 0u; c8 < ${outV4}u; c8++) {
    dstY[oBase + c8] = pack8(F4(h[c8 * 2u]), F4(h[c8 * 2u + 1u]));
  }
  ${writeHeads ? `
  // Decode 4x rgba16float heads + latent from fused 32ch half-res features (refined by pass5b DW-Sep when dispatched)
  let htBase = ${NDS3_OFF.W_HEAD_TEX}u;
  var texOut: array<vec4<f32>, 4>;
  for (var g = 0u; g < 4u; g++) {
    let hb = wF4(&W, ${NDS3_OFF.B_HEAD_TEX}u + g * 4u);
    var hv = vec4<f32>(0.0);
    for (var j = 0u; j < 4u; j++) {
      let row = g * 4u + j;
      var s = 0.0;
      for (var k = 0u; k < ${outF4}u; k++) { s += dot(h[k], wF4(&W, htBase + row * ${outC}u + k * 4u)); }
      hv[j] = s + hb[j];
    }
    texOut[g] = hv;
  }
  textureStore(dstRrGiAo, vec2<i32>(gid.xy), vec4<f32>(max(texOut[0].rgb, vec3<f32>(0.0)), clamp(sigmoidF32(texOut[0].a), 0.0, 1.0)));
  textureStore(dstRrSsr, vec2<i32>(gid.xy), vec4<f32>(max(texOut[1].rgb, vec3<f32>(0.0)), clamp(sigmoidF32(texOut[1].a), 0.0, 1.0)));
  textureStore(dstGuideA, vec2<i32>(gid.xy), vec4<f32>(clamp(texOut[2], vec4<f32>(-8.0), vec4<f32>(8.0))));
  textureStore(dstGuideB, vec2<i32>(gid.xy), vec4<f32>(clamp(texOut[3], vec4<f32>(-8.0), vec4<f32>(8.0))));
  let lb = wF4(&W, ${NDS3_OFF.B_HEAD_LAT}u);
  var lv = vec4<f32>(0.0);
  for (var j = 0u; j < 4u; j++) {
    var s = 0.0;
    for (var k = 0u; k < ${outF4}u; k++) { s += dot(h[k], wF4(&W, ${NDS3_OFF.W_HEAD_LAT}u + j * ${outC}u + k * 4u)); }
    lv[j] = clamp(s + lb[j], -6.0, 6.0);
  }
  textureStore(dstLat, vec2<i32>(gid.xy), lv);
  ` : ""}
}
`;
}

// Pass 5c: Write 4x rgba16float heads (rrGiAo, rrSsr, guideA, guideB) — stays within strict core limit of 4 storage textures/stage!
function buildHalfHeadsWgsl(usesF16: boolean): string {
  return `
${buildCommonWgsl(usesF16)}
@group(0) @binding(0) var<storage, read> srcH: array<vec4<u32>>;
@group(0) @binding(1) var<storage, read> W: array<vec4<u32>>;
@group(0) @binding(2) var dstRrGiAo: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var dstRrSsr: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var dstGuideA: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var dstGuideB: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var<uniform> P: Params;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= P.hw || gid.y >= P.hh) { return; }
  let base = (gid.y * P.hw + gid.x) * 4u;
  var h: array<vec4<f32>, 8>;
  for (var c8 = 0u; c8 < 4u; c8++) {
    let q = srcH[base + c8];
    h[c8 * 2u] = unpackLo32(q);
    h[c8 * 2u + 1u] = unpackHi32(q);
  }
  var texOut: array<vec4<f32>, 4>;
  for (var g = 0u; g < 4u; g++) {
    let hb = wF4(&W, ${NDS3_OFF.B_HEAD_TEX}u + g * 4u);
    var hv = vec4<f32>(0.0);
    for (var j = 0u; j < 4u; j++) {
      let row = g * 4u + j;
      var s = 0.0;
      for (var k = 0u; k < 8u; k++) { s += dot(h[k], wF4(&W, ${NDS3_OFF.W_HEAD_TEX}u + row * 32u + k * 4u)); }
      hv[j] = s + hb[j];
    }
    texOut[g] = hv;
  }
  textureStore(dstRrGiAo, vec2<i32>(gid.xy), vec4<f32>(max(texOut[0].rgb, vec3<f32>(0.0)), clamp(sigmoidF32(texOut[0].a), 0.0, 1.0)));
  textureStore(dstRrSsr, vec2<i32>(gid.xy), vec4<f32>(max(texOut[1].rgb, vec3<f32>(0.0)), clamp(sigmoidF32(texOut[1].a), 0.0, 1.0)));
  textureStore(dstGuideA, vec2<i32>(gid.xy), vec4<f32>(clamp(texOut[2], vec4<f32>(-8.0), vec4<f32>(8.0))));
  textureStore(dstGuideB, vec2<i32>(gid.xy), vec4<f32>(clamp(texOut[3], vec4<f32>(-8.0), vec4<f32>(8.0))));
}
`;
}

// Pass 5d: Write next-frame latent texture (1 storage texture)
function buildHalfLatentHeadWgsl(usesF16: boolean): string {
  return `
${buildCommonWgsl(usesF16)}
@group(0) @binding(0) var<storage, read> srcH: array<vec4<u32>>;
@group(0) @binding(1) var<storage, read> W: array<vec4<u32>>;
@group(0) @binding(2) var dstLat: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var<uniform> P: Params;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= P.hw || gid.y >= P.hh) { return; }
  let base = (gid.y * P.hw + gid.x) * 4u;
  var h: array<vec4<f32>, 8>;
  for (var c8 = 0u; c8 < 4u; c8++) {
    let q = srcH[base + c8];
    h[c8 * 2u] = unpackLo32(q);
    h[c8 * 2u + 1u] = unpackHi32(q);
  }
  let lb = wF4(&W, ${NDS3_OFF.B_HEAD_LAT}u);
  var lv = vec4<f32>(0.0);
  for (var j = 0u; j < 4u; j++) {
    var s = 0.0;
    for (var k = 0u; k < 8u; k++) { s += dot(h[k], wF4(&W, ${NDS3_OFF.W_HEAD_LAT}u + j * 32u + k * 4u)); }
    lv[j] = clamp(s + lb[j], -6.0, 6.0);
  }
  textureStore(dstLat, vec2<i32>(gid.xy), lv);
}
`;
}

// Pass 6: Full-resolution G-Buffer SPADE/FiLM generative material synthesis head
function buildFullSpadeSynthWgsl(usesF16: boolean): string {
  return `
${buildCommonWgsl(usesF16)}
@group(0) @binding(0) var srcRrGiAo: texture_2d<f32>;
@group(0) @binding(1) var srcRrSsr: texture_2d<f32>;
@group(0) @binding(2) var srcGuideA: texture_2d<f32>;
@group(0) @binding(3) var srcGuideB: texture_2d<f32>;
@group(0) @binding(4) var samp: sampler;
@group(0) @binding(5) var srcRgb: texture_2d<f32>;
@group(0) @binding(6) var srcAlb: texture_2d<f32>;
@group(0) @binding(7) var srcNorm: texture_2d<f32>;
@group(0) @binding(8) var srcDepth: texture_depth_2d;
@group(0) @binding(9) var srcMR: texture_2d<f32>;
@group(0) @binding(10) var srcRev: texture_2d<f32>;
@group(0) @binding(11) var<storage, read> W: array<vec4<u32>>;
@group(0) @binding(12) var dstOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(13) var<uniform> P: Params;

@compute @workgroup_size(16, 16, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= P.w || gid.y >= P.h) { return; }
  let dim = vec2<f32>(f32(P.w), f32(P.h));
  let uv = (vec2<f32>(gid.xy) + 0.5) / dim;
  let inv = 1.0 / max(dim, vec2<f32>(1.0));

  let rgb = clean3(textureSampleLevel(srcRgb, samp, uv, 0.0).rgb, 0.0, 16.0);
  let rgbC = rgb / (1.0 + rgb);
  let cN = clean3(textureSampleLevel(srcRgb, samp, clamp(uv + vec2<f32>(0.0, inv.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb, 0.0, 16.0);
  let cS = clean3(textureSampleLevel(srcRgb, samp, clamp(uv - vec2<f32>(0.0, inv.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb, 0.0, 16.0);
  let cE = clean3(textureSampleLevel(srcRgb, samp, clamp(uv + vec2<f32>(inv.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb, 0.0, 16.0);
  let cW = clean3(textureSampleLevel(srcRgb, samp, clamp(uv - vec2<f32>(inv.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb, 0.0, 16.0);
  let avg4 = (cN + cS + cE + cW) * 0.25;
  let lumW = vec3<f32>(0.2126, 0.7152, 0.0722);
  let hfLum = clamp(dot(rgb - avg4, lumW), -2.0, 2.0);

  let alb = clean3(textureSampleLevel(srcAlb, samp, uv, 0.0).rgb, 0.0, 1.0);
  let norm = clean3(textureSampleLevel(srcNorm, samp, uv, 0.0).rgb, -1.0, 1.0);
  let mr = clean4(textureSampleLevel(srcMR, samp, uv, 0.0), 0.0, 1.0);
  let depthDim = vec2<f32>(textureDimensions(srcDepth));
  let depthPx = clamp(vec2<i32>(floor(uv * depthDim)), vec2<i32>(0), vec2<i32>(depthDim) - 1);
  let rawD = textureLoad(srcDepth, depthPx, 0);
  let isHull = 1.0 - smoothstep(0.9985, 0.9998, rawD);
  let dLin = linearizeDepth(rawD, P.nearP, P.farP);
  let rev = clamp(clean4(textureSampleLevel(srcRev, samp, uv, 0.0), 0.0, 1.0).r, 0.0, 1.0) * P.reactive;

  let rrGiAo = clean4(textureSampleLevel(srcRrGiAo, samp, uv, 0.0), 0.0, 8.0);
  let rrSsr = clean4(textureSampleLevel(srcRrSsr, samp, uv, 0.0), 0.0, 12.0);
  let gA = clean4(textureSampleLevel(srcGuideA, samp, uv, 0.0), -8.0, 8.0);
  let gB = clean4(textureSampleLevel(srcGuideB, samp, uv, 0.0), -8.0, 8.0);

  // 24-ch input vector
  var sIn: array<vec4<f32>, 6>;
  sIn[0] = vec4<f32>(rgbC, alb.r);
  sIn[1] = vec4<f32>(alb.g, alb.b, norm.x, norm.y);
  sIn[2] = vec4<f32>(norm.z, mr.r, mr.g, dLin);
  sIn[3] = gA;
  sIn[4] = gB;
  sIn[5] = vec4<f32>(rev, hfLum, P.tierCond, P.styleCond);

  var h1: array<vec4<f32>, 8>;
  for (var i = 0u; i < 8u; i++) {
    let b = wF4(&W, ${NDS3_OFF.B_SYN1}u + i * 4u);
    var v = vec4<f32>(0.0);
    for (var j = 0u; j < 4u; j++) {
      let row = i * 4u + j;
      var s = 0.0;
      for (var k = 0u; k < 6u; k++) { s += dot(sIn[k], wF4(&W, ${NDS3_OFF.W_SYN1}u + row * 24u + k * 4u)); }
      v[j] = siluF(s + b[j]);
    }
    h1[i] = v;
  }

  // SPADE/FiLM modulation from [guideB(4), rough, metal, tier, style]
  let sp0 = gB;
  let sp1 = vec4<f32>(mr.r, mr.g, P.tierCond, P.styleCond);
  var h2: array<vec4<f32>, 8>;
  for (var i = 0u; i < 8u; i++) {
    let b2 = wF4(&W, ${NDS3_OFF.B_SYN2}u + i * 4u);
    let bg = wF4(&W, ${NDS3_OFF.B_SPADE}u + i * 4u);
    let bb = wF4(&W, ${NDS3_OFF.B_SPADE}u + 32u + i * 4u);
    var v = vec4<f32>(0.0);
    var gam = vec4<f32>(0.0);
    var bet = vec4<f32>(0.0);
    for (var j = 0u; j < 4u; j++) {
      let row = i * 4u + j;
      var s = 0.0;
      for (var k = 0u; k < 8u; k++) { s += dot(h1[k], wF4(&W, ${NDS3_OFF.W_SYN2}u + row * 32u + k * 4u)); }
      v[j] = s + b2[j];
      gam[j] = 1.0 + 0.5 * tanh(bg[j] + dot(sp0, wF4(&W, ${NDS3_OFF.W_SPADE}u + row * 8u)) + dot(sp1, wF4(&W, ${NDS3_OFF.W_SPADE}u + row * 8u + 4u)));
      bet[j] = 0.5 * tanh(bb[j] + dot(sp0, wF4(&W, ${NDS3_OFF.W_SPADE}u + (row + 32u) * 8u)) + dot(sp1, wF4(&W, ${NDS3_OFF.W_SPADE}u + (row + 32u) * 8u + 4u)));
    }
    let m = v * gam + bet;
    h2[i] = vec4<f32>(siluF(m.x), siluF(m.y), siluF(m.z), siluF(m.w));
  }

  let bo0 = wF4(&W, ${NDS3_OFF.B_SYN3}u);
  let bo1 = wF4(&W, ${NDS3_OFF.B_SYN3}u + 4u);
  var out0 = vec4<f32>(0.0);
  var out1 = vec4<f32>(0.0);
  for (var j = 0u; j < 4u; j++) {
    var s0 = 0.0;
    var s1 = 0.0;
    for (var k = 0u; k < 8u; k++) {
      s0 += dot(h2[k], wF4(&W, ${NDS3_OFF.W_SYN3}u + j * 32u + k * 4u));
      s1 += dot(h2[k], wF4(&W, ${NDS3_OFF.W_SYN3}u + (j + 4u) * 32u + k * 4u));
    }
    out0[j] = s0 + bo0[j];
    out1[j] = s1 + bo1[j];
  }

  // Reconstruct physical RR lighting + full-frame generative material residual (smoke-guarded)
  let smokeGuard = 1.0 - rev * 0.75;
  let giGain = sigmoidF32(out0.w) * 1.4;
  let ssrGain = sigmoidF32(out1.x) * 1.2;
  let sharpGain = sigmoidF32(out1.y) * 0.65;
  let aoTerm = mix(1.0, 0.72 + 0.28 * rrGiAo.a, isHull);
  let giTerm = alb * rrGiAo.rgb * giGain * isHull;
  let smoothness = 1.0 - mr.r;
  let specResp = mix(0.08, 0.62, clamp(mr.g * 0.78 + smoothness * smoothness * 0.52, 0.0, 1.0));
  let ssrMix = clamp(rrSsr.a * ssrGain * specResp * isHull, 0.0, 0.78);
  let litBase = mix(rgb * aoTerm + giTerm, rrSsr.rgb, ssrMix);

  let sharpDelta = (rgb - avg4) * (sharpGain * 1.35) * smokeGuard;
  // Luminance-proportional, chroma-safe linear-HDR synthesis:
  // Dark ocean troughs cannot be driven negative in G (eliminates neon-magenta streaks 100%).
  let styleAmp = mix(0.28, 1.0, P.styleCond);
  let rawGen = tanh(out0.xyz) * 0.52 * styleAmp * smokeGuard;
  let dLum = dot(rawGen, lumW);
  let baseLum = max(dot(litBase, lumW), 0.0);
  let lifted = litBase * clamp(1.0 + dLum * 1.45, 0.40, 2.35) + vec3<f32>(max(dLum, -baseLum * 0.55) * 0.50);
  let liftedLum = max(dot(lifted, lumW), 0.0);
  let maxChroma = min(0.032, liftedLum * 0.12);
  let dChroma = clamp(rawGen - vec3<f32>(dLum), vec3<f32>(-maxChroma), vec3<f32>(maxChroma)) * styleAmp;
  let finalRgb = clamp(lifted + sharpDelta + dChroma, vec3<f32>(0.0), vec3<f32>(16.0));
  textureStore(dstOut, vec2<i32>(gid.xy), vec4<f32>(finalRgb, 1.0));
}
`;
}

export async function createWebGpuCdiNdlss3Runtime(
  renderer: WebGPURenderer,
  width: number,
  height: number,
  options?: { enableF16?: boolean; modelUrl?: string; metaUrl?: string },
): Promise<WebGpuCdiNdlss3Runtime | null> {
  const backend = renderer.backend as unknown as {
    device?: any;
    get: (tex: unknown) => { texture?: any };
  };
  const device = backend.device;
  if (!device) return null;

  const usesF16 = Boolean(options?.enableF16);
  const GPU_BUF = (globalThis as any).GPUBufferUsage;
  const GPU_TEX = (globalThis as any).GPUTextureUsage;

  let curW = Math.max(16, Math.round(width));
  let curH = Math.max(16, Math.round(height));
  let hw = Math.max(8, Math.ceil(curW / 2));
  let hh = Math.max(8, Math.ceil(curH / 2));
  let qw = Math.max(8, Math.ceil(hw / 2));
  let qh = Math.max(8, Math.ceil(hh / 2));
  let ew = Math.max(8, Math.ceil(qw / 2));
  let eh = Math.max(8, Math.ceil(qh / 2));

  const outputTexture = new StorageTexture(curW, curH);
  outputTexture.type = HalfFloatType;
  outputTexture.format = RGBAFormat;
  outputTexture.minFilter = LinearFilter;
  outputTexture.magFilter = LinearFilter;
  outputTexture.colorSpace = NoColorSpace;
  outputTexture.generateMipmaps = false;
  (renderer as any).initTexture?.(outputTexture);

  const weightsU16 = buildFallbackWeightsU16();
  let weightsLoaded = false;
  let weightsSource: "trained-f16-bin" | "fallback-identity" = "fallback-identity";
  let meta: CdiNdlss3Meta | null = null;

  const weightsBuf = device.createBuffer({
    label: "cdi-ndlss3-weights-f16",
    size: CDI_NDLSS3_PARAM_COUNT * 2,
    usage: GPU_BUF.STORAGE | GPU_BUF.COPY_DST,
  });
  device.queue.writeBuffer(weightsBuf, 0, weightsU16.buffer, weightsU16.byteOffset, weightsU16.byteLength);

  const paramsBuf = device.createBuffer({
    label: "cdi-ndlss3-params",
    size: 80, // 20 x 4 bytes
    usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST,
  });

  // Fallback 1x1 dummy textures when optional probes are absent
  const makeDummy = (format: string, bytes: Uint8Array, isDepth = false) => {
    const t = device.createTexture({
      size: [1, 1, 1],
      format,
      usage: isDepth ? GPU_TEX.TEXTURE_BINDING | GPU_TEX.RENDER_ATTACHMENT : GPU_TEX.TEXTURE_BINDING | GPU_TEX.COPY_DST,
    });
    if (!isDepth) {
      device.queue.writeTexture({ texture: t }, bytes, { bytesPerRow: bytes.byteLength, rowsPerImage: 1 }, [1, 1, 1]);
    } else {
      const enc = device.createCommandEncoder();
      const rp = enc.beginRenderPass({
        colorAttachments: [],
        depthStencilAttachment: { view: t.createView(), depthClearValue: 1.0, depthLoadOp: "clear", depthStoreOp: "store" },
      });
      rp.end();
      device.queue.submit([enc.finish()]);
    }
    return t;
  };
  const fallbackBlackGpu = makeDummy("rgba16float", new Uint8Array(8));
  const fallbackWhiteGpu = makeDummy("rgba16float", new Uint8Array(new Uint16Array([0x3c00, 0x3c00, 0x3c00, 0x3c00]).buffer));
  const fallbackDepthGpu = makeDummy("depth24plus", new Uint8Array(0), true);
  const linearSampler = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });

  // Intermediate storage buffers & textures (resized cleanly on viewport change)
  let bufH0: any = null;
  let bufH1: any = null;
  let bufQ0: any = null;
  let bufQ1: any = null;
  let bufQ2: any = null;
  let bufE0: any = null;
  let bufE1: any = null;
  let bufE2: any = null;
  let bufQU: any = null;
  let bufQUR: any = null;
  let bufHU: any = null;
  let bufHUR: any = null;
  let rrGiAoTex: any = null;
  let rrSsrTex: any = null;
  let guideATex: any = null;
  let guideBTex: any = null;
  let latentA: any = null;
  let latentB: any = null;
  let accumA: any = null;
  let accumB: any = null;
  let rrGiAoView: any = null;
  let rrSsrView: any = null;
  let guideAView: any = null;
  let guideBView: any = null;
  let latentAView: any = null;
  let latentBView: any = null;
  let accumAView: any = null;
  let accumBView: any = null;

  let pingPong = 0;
  let hasHistory = false;
  let disposed = false;

  // Bind group caches
  let bgHRes: any = null, bgDownQ: any = null, bgQRes: any = null, bgQA: any = null, bgQB: any = null;
  let bgDownE: any = null, bgEA: any = null, bgEB: any = null;
  let bgUpQ: any = null, bgUpQR: any = null, bgUpH: any = null, bgUpHR: any = null;
  let bgHeads: any = null, bgLatA: any = null, bgLatB: any = null;
  let cachedTaauKey: any = null, cachedBgTaauA: any = null, cachedBgTaauB: any = null;
  let cachedEncKey: any = null, cachedBgEncA: any = null, cachedBgEncB: any = null;
  let cachedDecKey: any = null, cachedBgDec: [any, any] | null = null;

  // Compile compute pipelines
  const mkPipe = async (label: string, code: string) => {
    const mod = device.createShaderModule({ label, code });
    return await device.createComputePipelineAsync({ label, layout: "auto", compute: { module: mod, entryPoint: "main" } });
  };

  let pTaau: any, pEnc: any, pHRes: any, pDownQ: any, pQRes: any, pQA: any, pQB: any;
  let pDownE: any, pEA: any, pEB: any, pUpQ: any, pUpQR: any, pUpH: any, pUpHR: any, pHeads: any, pLatHead: any, pDec: any;
  try {
    [pTaau, pEnc, pHRes, pDownQ, pQRes, pQA, pQB, pDownE, pEA, pEB, pUpQ, pUpQR, pUpH, pUpHR, pHeads, pLatHead, pDec] = await Promise.all([
      mkPipe("nds3-taau", buildTaauWgsl(usesF16)),
      mkPipe("nds3-enc-half", buildEncHalfWgslClean(usesF16)),
      mkPipe("nds3-res-h", buildDwSepWgsl(usesF16, 32, 32, 1, true, "hw", "hh", "hw", "hh", NDS3_OFF.W_H1_DW, NDS3_OFF.B_H1_DW, NDS3_OFF.W_H1_PW, NDS3_OFF.B_H1_PW)),
      mkPipe("nds3-down-q", buildDwSepWgsl(usesF16, 32, 48, 2, false, "qw", "qh", "hw", "hh", NDS3_OFF.W_DNQ_DW, NDS3_OFF.B_DNQ_DW, NDS3_OFF.W_DNQ_PW, NDS3_OFF.B_DNQ_PW)),
      mkPipe("nds3-res-q", buildDwSepWgsl(usesF16, 48, 48, 1, true, "qw", "qh", "qw", "qh", NDS3_OFF.W_QRES_DW, NDS3_OFF.B_QRES_DW, NDS3_OFF.W_QRES_PW, NDS3_OFF.B_QRES_PW)),
      mkPipe("nds3-swin-q-a", buildSwinBlockWgsl(usesF16, 48, 96, 0, "qw", "qh", NDS3_OFF.Q_A)),
      mkPipe("nds3-swin-q-b", buildSwinBlockWgsl(usesF16, 48, 96, 4, "qw", "qh", NDS3_OFF.Q_B)),
      mkPipe("nds3-down-e", buildDwSepWgsl(usesF16, 48, 64, 2, false, "ew", "eh", "qw", "qh", NDS3_OFF.W_DNE_DW, NDS3_OFF.B_DNE_DW, NDS3_OFF.W_DNE_PW, NDS3_OFF.B_DNE_PW)),
      mkPipe("nds3-swin-e-a", buildSwinBlockWgsl(usesF16, 64, 128, 0, "ew", "eh", NDS3_OFF.E_A)),
      mkPipe("nds3-swin-e-b", buildSwinBlockWgsl(usesF16, 64, 128, 4, "ew", "eh", NDS3_OFF.E_B)),
      mkPipe("nds3-up-q", buildUpFuseWgsl(usesF16, 64, 48, 48, "ew", "eh", "qw", "qh", NDS3_OFF.W_UPQ_PW, NDS3_OFF.B_UPQ_PW, NDS3_OFF.W_UPQ_DW, NDS3_OFF.B_UPQ_DW, NDS3_OFF.W_UPQ_PW2, NDS3_OFF.B_UPQ_PW2, false)),
      mkPipe("nds3-up-q-res", buildDwSepWgsl(usesF16, 48, 48, 1, true, "qw", "qh", "qw", "qh", NDS3_OFF.W_UPQ_DW, NDS3_OFF.B_UPQ_DW, NDS3_OFF.W_UPQ_PW2, NDS3_OFF.B_UPQ_PW2)),
      mkPipe("nds3-up-h", buildUpFuseWgsl(usesF16, 48, 32, 32, "qw", "qh", "hw", "hh", NDS3_OFF.W_UPH_PW, NDS3_OFF.B_UPH_PW, NDS3_OFF.W_UPH_DW, NDS3_OFF.B_UPH_DW, NDS3_OFF.W_UPH_PW2, NDS3_OFF.B_UPH_PW2, false)),
      mkPipe("nds3-up-h-res", buildDwSepWgsl(usesF16, 32, 32, 1, true, "hw", "hh", "hw", "hh", NDS3_OFF.W_UPH_DW, NDS3_OFF.B_UPH_DW, NDS3_OFF.W_UPH_PW2, NDS3_OFF.B_UPH_PW2)),
      mkPipe("nds3-half-heads", buildHalfHeadsWgsl(usesF16)),
      mkPipe("nds3-lat-head", buildHalfLatentHeadWgsl(usesF16)),
      mkPipe("nds3-full-spade-synth", buildFullSpadeSynthWgsl(usesF16)),
    ]);
  } catch (err) {
    console.error("[CDI-nDLSS 3.0-SR] Pipeline compile failed:", err);
    weightsBuf.destroy();
    paramsBuf.destroy();
    fallbackBlackGpu.destroy();
    fallbackWhiteGpu.destroy();
    fallbackDepthGpu.destroy();
    outputTexture.dispose();
    return null;
  }

  const mkTex = (label: string, w: number, h: number) =>
    device.createTexture({
      label,
      size: [w, h, 1],
      format: "rgba16float",
      usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING | GPU_TEX.COPY_DST,
    });
  const mkBuf = (label: string, bytes: number) =>
    device.createBuffer({ label, size: Math.max(64, bytes), usage: GPU_BUF.STORAGE });

  const destroyTargets = () => {
    for (const b of [bufH0, bufH1, bufQ0, bufQ1, bufQ2, bufE0, bufE1, bufE2, bufQU, bufQUR, bufHU, bufHUR]) b?.destroy();
    for (const t of [rrGiAoTex, rrSsrTex, guideATex, guideBTex, latentA, latentB, accumA, accumB]) t?.destroy();
  };

  const rebuildTargets = () => {
    destroyTargets();
    hw = Math.max(8, Math.ceil(curW / 2)); hh = Math.max(8, Math.ceil(curH / 2));
    qw = Math.max(8, Math.ceil(hw / 2)); qh = Math.max(8, Math.ceil(hh / 2));
    ew = Math.max(8, Math.ceil(qw / 2)); eh = Math.max(8, Math.ceil(qh / 2));

    const hBytes = hw * hh * 32 * 2;
    const qBytes = qw * qh * 48 * 2;
    const eBytes = ew * eh * 64 * 2;

    bufH0 = mkBuf("nds3-h0", hBytes);
    bufH1 = mkBuf("nds3-h1", hBytes);
    bufQ0 = mkBuf("nds3-q0", qBytes);
    bufQ1 = mkBuf("nds3-q1", qBytes);
    bufQ2 = mkBuf("nds3-q2", qBytes);
    bufE0 = mkBuf("nds3-e0", eBytes);
    bufE1 = mkBuf("nds3-e1", eBytes);
    bufE2 = mkBuf("nds3-e2", eBytes);
    bufQU = mkBuf("nds3-qu", qBytes);
    bufQUR = mkBuf("nds3-qur", qBytes);
    bufHU = mkBuf("nds3-hu", hBytes);
    bufHUR = mkBuf("nds3-hur", hBytes);

    rrGiAoTex = mkTex("nds3-rr-gi-ao", hw, hh);
    rrSsrTex = mkTex("nds3-rr-ssr", hw, hh);
    guideATex = mkTex("nds3-guide-a", hw, hh);
    guideBTex = mkTex("nds3-guide-b", hw, hh);
    latentA = mkTex("nds3-lat-a", hw, hh);
    latentB = mkTex("nds3-lat-b", hw, hh);
    accumA = mkTex("nds3-acc-a", curW, curH);
    accumB = mkTex("nds3-acc-b", curW, curH);

    rrGiAoView = rrGiAoTex.createView();
    rrSsrView = rrSsrTex.createView();
    guideAView = guideATex.createView();
    guideBView = guideBTex.createView();
    latentAView = latentA.createView();
    latentBView = latentB.createView();
    accumAView = accumA.createView();
    accumBView = accumB.createView();

    // Static internal bind groups
    const mkStatic3 = (pipe: any, src: any, dst: any) =>
      device.createBindGroup({
        layout: pipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: src } },
          { binding: 1, resource: { buffer: weightsBuf } },
          { binding: 2, resource: { buffer: dst } },
          { binding: 3, resource: { buffer: paramsBuf } },
        ],
      });
    bgHRes = mkStatic3(pHRes, bufH0, bufH1);
    bgDownQ = mkStatic3(pDownQ, bufH1, bufQ0);
    bgQRes = mkStatic3(pQRes, bufQ0, bufQ1);
    bgQA = mkStatic3(pQA, bufQ1, bufQ2);
    bgQB = mkStatic3(pQB, bufQ2, bufQ1);
    bgDownE = mkStatic3(pDownE, bufQ1, bufE0);
    bgEA = mkStatic3(pEA, bufE0, bufE1);
    bgEB = mkStatic3(pEB, bufE1, bufE2);
    bgUpQ = device.createBindGroup({
      layout: pUpQ.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: bufE2 } },
        { binding: 1, resource: { buffer: bufQ1 } },
        { binding: 2, resource: { buffer: weightsBuf } },
        { binding: 3, resource: { buffer: bufQU } },
        { binding: 4, resource: { buffer: paramsBuf } },
      ],
    });
    bgUpQR = mkStatic3(pUpQR, bufQU, bufQUR);
    bgUpH = device.createBindGroup({
      layout: pUpH.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: bufQUR } },
        { binding: 1, resource: { buffer: bufH1 } },
        { binding: 2, resource: { buffer: weightsBuf } },
        { binding: 3, resource: { buffer: bufHU } },
        { binding: 4, resource: { buffer: paramsBuf } },
      ],
    });
    bgUpHR = mkStatic3(pUpHR, bufHU, bufHUR);
    bgHeads = device.createBindGroup({
      layout: pHeads.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: bufHUR } },
        { binding: 1, resource: { buffer: weightsBuf } },
        { binding: 2, resource: rrGiAoView },
        { binding: 3, resource: rrSsrView },
        { binding: 4, resource: guideAView },
        { binding: 5, resource: guideBView },
        { binding: 6, resource: { buffer: paramsBuf } },
      ],
    });
    const mkLat = (latView: any) =>
      device.createBindGroup({
        layout: pLatHead.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: bufHUR } },
          { binding: 1, resource: { buffer: weightsBuf } },
          { binding: 2, resource: latView },
          { binding: 3, resource: { buffer: paramsBuf } },
        ],
      });
    bgLatA = mkLat(latentBView);
    bgLatB = mkLat(latentAView);

    cachedTaauKey = null; cachedEncKey = null; cachedDecKey = null;
    hasHistory = false;
  };
  rebuildTargets();

  // Async load trained NDS3 v1 FP16 binary weights
  const modelUrl = options?.modelUrl ?? "./models/cdi-ndlss3-f16.bin";
  const metaUrl = options?.metaUrl ?? "./models/cdi-ndlss3-meta.json";
  try {
    const [binResp, metaResp] = await Promise.all([
      fetch(modelUrl, { cache: "no-store" }),
      fetch(metaUrl, { cache: "no-store" }).catch(() => null),
    ]);
    if (binResp.ok) {
      const parsed = parseNds3Bin(await binResp.arrayBuffer());
      if (parsed) {
        device.queue.writeBuffer(weightsBuf, 0, parsed.buffer, parsed.byteOffset, parsed.byteLength);
        weightsLoaded = true;
        weightsSource = "trained-f16-bin";
      }
    }
    if (metaResp && metaResp.ok) {
      meta = (await metaResp.json()) as CdiNdlss3Meta;
    }
  } catch {
    // Keep safe passthrough prior if offline / not yet trained
  }

  return {
    outputTexture,
    usesF16,
    get width() { return curW; },
    get height() { return curH; },
    paramCount: CDI_NDLSS3_PARAM_COUNT,
    get weightsLoaded() { return weightsLoaded; },
    get weightsSource() { return weightsSource; },
    get meta() { return meta; },
    notifySceneCut() { hasHistory = false; },
    async resize(w: number, h: number) {
      const nw = Math.max(16, Math.round(w));
      const nh = Math.max(16, Math.round(h));
      if (nw === curW && nh === curH) return;
      curW = nw; curH = nh;
      outputTexture.setSize(nw, nh, 1);
      (renderer as any).initTexture?.(outputTexture);
      rebuildTargets();
    },
    setWeightsOverride(weights: Float32Array) {
      if (weights.length !== CDI_NDLSS3_PARAM_COUNT) return;
      const u16 = new Uint16Array(CDI_NDLSS3_PARAM_COUNT);
      for (let i = 0; i < u16.length; i++) u16[i] = f32ToF16(weights[i]);
      device.queue.writeBuffer(weightsBuf, 0, u16.buffer, u16.byteOffset, u16.byteLength);
      weightsLoaded = true;
      weightsSource = "trained-f16-bin";
      hasHistory = false;
    },
    dispatch(inputs: CdiNdlss3DispatchInputs): boolean {
      if (disposed) return false;
      const inTex = inputs.inputGpuTex;
      const outGpuTex = backend.get(outputTexture)?.texture;
      if (!inTex || !outGpuTex) return false;
      const giTex = inputs.rawGiGpuTex ?? fallbackBlackGpu;
      const aoTex = inputs.rawAoGpuTex ?? fallbackWhiteGpu;
      const ssrTex = inputs.rawSsrGpuTex ?? fallbackBlackGpu;
      const albTex = inputs.albedoGpuTex ?? fallbackWhiteGpu;
      const dTex = inputs.depthGpuTex ?? fallbackDepthGpu;
      const nTex = inputs.normalGpuTex ?? fallbackBlackGpu;
      const mrTex = inputs.metalRoughGpuTex ?? fallbackBlackGpu;
      const vTex = inputs.velGpuTex ?? fallbackBlackGpu;
      const rTex = inputs.revealageGpuTex ?? fallbackBlackGpu;

      const isCut = inputs.cameraCut || !hasHistory ? 1 : 0;
      const useNeuralTaau = Boolean(inputs.neuralTaauEnabled);

      const uArr = new ArrayBuffer(80);
      const u32 = new Uint32Array(uArr);
      const f32 = new Float32Array(uArr);
      u32[0] = curW; u32[1] = curH; u32[2] = hw; u32[3] = hh;
      u32[4] = qw; u32[5] = qh; u32[6] = ew; u32[7] = eh;
      u32[8] = isCut; u32[9] = 0; u32[10] = 0; u32[11] = 0;
      f32[12] = inputs.nearPlane; f32[13] = inputs.farPlane;
      f32[14] = inputs.reactiveStrength; f32[15] = inputs.tierCond;
      f32[16] = inputs.styleCond; f32[17] = inputs.jitterX ?? 0;
      f32[18] = inputs.jitterY ?? 0; f32[19] = inputs.internalScale ?? 1.0;
      device.queue.writeBuffer(paramsBuf, 0, uArr);

      if (useNeuralTaau) {
        if (!cachedTaauKey || cachedTaauKey.inTex !== inTex || cachedTaauKey.vTex !== vTex || cachedTaauKey.dTex !== dTex || cachedTaauKey.mrTex !== mrTex) {
          cachedTaauKey = { inTex, vTex, dTex, mrTex };
          const mkTaau = (prevV: any, curV: any) =>
            device.createBindGroup({
              layout: pTaau.getBindGroupLayout(0),
              entries: [
                { binding: 0, resource: inTex.createView() },
                { binding: 1, resource: prevV },
                { binding: 2, resource: vTex.createView() },
                { binding: 3, resource: dTex.createView({ aspect: "depth-only" }) },
                { binding: 4, resource: mrTex.createView() },
                { binding: 5, resource: linearSampler },
                { binding: 6, resource: { buffer: weightsBuf } },
                { binding: 7, resource: curV },
                { binding: 8, resource: { buffer: paramsBuf } },
              ],
            });
          cachedBgTaauA = mkTaau(accumAView, accumBView);
          cachedBgTaauB = mkTaau(accumBView, accumAView);
        }
      }

      const effViewA = useNeuralTaau ? accumBView : inTex.createView();
      const effViewB = useNeuralTaau ? accumAView : inTex.createView();
      if (
        !cachedEncKey || cachedEncKey.taau !== useNeuralTaau || cachedEncKey.inTex !== inTex ||
        cachedEncKey.giTex !== giTex || cachedEncKey.aoTex !== aoTex || cachedEncKey.ssrTex !== ssrTex ||
        cachedEncKey.albTex !== albTex || cachedEncKey.dTex !== dTex || cachedEncKey.nTex !== nTex ||
        cachedEncKey.mrTex !== mrTex || cachedEncKey.vTex !== vTex || cachedEncKey.rTex !== rTex
      ) {
        cachedEncKey = { taau: useNeuralTaau, inTex, giTex, aoTex, ssrTex, albTex, dTex, nTex, mrTex, vTex, rTex };
        const mkEnc = (rgbV: any, prevLatV: any) =>
          device.createBindGroup({
            layout: pEnc.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: rgbV },
              { binding: 1, resource: giTex.createView() },
              { binding: 2, resource: aoTex.createView() },
              { binding: 3, resource: ssrTex.createView() },
              { binding: 4, resource: albTex.createView() },
              { binding: 5, resource: dTex.createView({ aspect: "depth-only" }) },
              { binding: 6, resource: nTex.createView() },
              { binding: 7, resource: mrTex.createView() },
              { binding: 8, resource: vTex.createView() },
              { binding: 9, resource: rTex.createView() },
              { binding: 10, resource: prevLatV },
              { binding: 11, resource: linearSampler },
              { binding: 12, resource: { buffer: weightsBuf } },
              { binding: 13, resource: { buffer: bufH0 } },
              { binding: 14, resource: { buffer: paramsBuf } },
            ],
          });
        cachedBgEncA = mkEnc(effViewA, latentAView);
        cachedBgEncB = mkEnc(effViewB, latentBView);
      }

      if (
        !cachedDecKey || cachedDecKey.taau !== useNeuralTaau || cachedDecKey.inTex !== inTex ||
        cachedDecKey.albTex !== albTex || cachedDecKey.nTex !== nTex || cachedDecKey.dTex !== dTex ||
        cachedDecKey.mrTex !== mrTex || cachedDecKey.rTex !== rTex || cachedDecKey.outTex !== outGpuTex
      ) {
        cachedDecKey = { taau: useNeuralTaau, inTex, albTex, nTex, dTex, mrTex, rTex, outTex: outGpuTex };
        const mkDec = (rgbV: any) =>
          device.createBindGroup({
            layout: pDec.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: rrGiAoView },
              { binding: 1, resource: rrSsrView },
              { binding: 2, resource: guideAView },
              { binding: 3, resource: guideBView },
              { binding: 4, resource: linearSampler },
              { binding: 5, resource: rgbV },
              { binding: 6, resource: albTex.createView() },
              { binding: 7, resource: nTex.createView() },
              { binding: 8, resource: dTex.createView({ aspect: "depth-only" }) },
              { binding: 9, resource: mrTex.createView() },
              { binding: 10, resource: rTex.createView() },
              { binding: 11, resource: { buffer: weightsBuf } },
              { binding: 12, resource: outGpuTex.createView() },
              { binding: 13, resource: { buffer: paramsBuf } },
            ],
          });
        cachedBgDec = [mkDec(effViewA), mkDec(effViewB)];
      }

      const bgTaau = pingPong === 0 ? cachedBgTaauA : cachedBgTaauB;
      const bgEnc = pingPong === 0 ? cachedBgEncA : cachedBgEncB;
      const bgLat = pingPong === 0 ? bgLatA : bgLatB;
      const bgDec = cachedBgDec![pingPong];
      pingPong = 1 - pingPong;

      const gx16 = Math.ceil(curW / 16), gy16 = Math.ceil(curH / 16);
      const hgx8 = Math.ceil(hw / 8), hgy8 = Math.ceil(hh / 8);
      const qgx8 = Math.ceil(qw / 8), qgy8 = Math.ceil(qh / 8);
      const qgx8s = Math.ceil((qw + 4) / 8), qgy8s = Math.ceil((qh + 4) / 8);
      const egx8 = Math.ceil(ew / 8), egy8 = Math.ceil(eh / 8);
      const egx8s = Math.ceil((ew + 4) / 8), egy8s = Math.ceil((eh + 4) / 8);

      const enc = device.createCommandEncoder({ label: "cdi-ndlss3-v1-transformer" });
      const pt = inputs.passTimer;
      const runPass = (pipe: any, bg: any, x: number, y: number, first = false, last = false) => {
        let tw: any = undefined;
        if (pt) {
          if (first && last) tw = { querySet: pt.querySet, beginningOfPassWriteIndex: pt.beginIndex, endOfPassWriteIndex: pt.endIndex };
          else if (first) tw = { querySet: pt.querySet, beginningOfPassWriteIndex: pt.beginIndex };
          else if (last) tw = { querySet: pt.querySet, endOfPassWriteIndex: pt.endIndex };
        }
        const cp = tw ? enc.beginComputePass({ timestampWrites: tw }) : enc.beginComputePass();
        cp.setPipeline(pipe); cp.setBindGroup(0, bg); cp.dispatchWorkgroups(x, y, 1); cp.end();
      };

      if (useNeuralTaau) {
        runPass(pTaau, bgTaau, gx16, gy16, true, false);
        runPass(pEnc, bgEnc, hgx8, hgy8);
      } else {
        runPass(pEnc, bgEnc, hgx8, hgy8, true, false);
      }
      runPass(pHRes, bgHRes, hgx8, hgy8);
      runPass(pDownQ, bgDownQ, qgx8, qgy8);
      runPass(pQRes, bgQRes, qgx8, qgy8);
      runPass(pQA, bgQA, qgx8, qgy8);
      runPass(pQB, bgQB, qgx8s, qgy8s);
      runPass(pDownE, bgDownE, egx8, egy8);
      runPass(pEA, bgEA, egx8, egy8);
      runPass(pEB, bgEB, egx8s, egy8s);
      runPass(pUpQ, bgUpQ, qgx8, qgy8);
      runPass(pUpQR, bgUpQR, qgx8, qgy8);
      runPass(pUpH, bgUpH, hgx8, hgy8);
      runPass(pUpHR, bgUpHR, hgx8, hgy8);
      runPass(pHeads, bgHeads, hgx8, hgy8);
      runPass(pLatHead, bgLat, hgx8, hgy8);
      runPass(pDec, bgDec, gx16, gy16, false, true);

      if (pt) pt.commit(enc);
      device.queue.submit([enc.finish()]);
      hasHistory = true;
      return true;
    },
    dispose() {
      disposed = true;
      destroyTargets();
      weightsBuf.destroy();
      paramsBuf.destroy();
      fallbackBlackGpu.destroy();
      fallbackWhiteGpu.destroy();
      fallbackDepthGpu.destroy();
      outputTexture.dispose();
    },
  };
}
