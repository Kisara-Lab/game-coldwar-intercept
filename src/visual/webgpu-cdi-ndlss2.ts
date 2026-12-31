import {
  HalfFloatType,
  LinearFilter,
  NoColorSpace,
  RGBAFormat,
  StorageTexture,
  type WebGPURenderer,
} from "three/webgpu";
import type { GpuTimestampPassHook } from "./webgpu-profiler";

export const CDI_NDLSS2_CIN = 24;
export const CDI_NDLSS2_CH = 16;
export const CDI_NDLSS2_CQ = 24;
export const CDI_NDLSS2_CSE = 8;
export const CDI_NDLSS2_COUT = 3;

// Every weight/bias array starts on an exact 8-element (vec4<u32> = 16-byte) boundary!
// DW 3x3 weights are spatial-major (9, C) for contiguous vec4 loads per tap.
// NDS2 v5 adds the 128-param learned FP16 Neural TAAU temporal gate (12 -> 8 -> 2).
export const NDS2_OFF = {
  W_ENC: 0,         B_ENC: 384,       // (16, 24) + (16)
  W_R1A_DW: 400,    B_R1A_DW: 544,    // (9, 16) + (16)
  W_R1A_PW: 560,    B_R1A_PW: 816,    // (16, 16) + (16)
  W_DN_DW: 832,     B_DN_DW: 976,     // (9, 16) + (16)
  W_DN_PW: 992,     B_DN_PW: 1376,    // (24, 16) + (24)
  W_Q1A_DW: 1400,   B_Q1A_DW: 1616,   // (9, 24) + (24)
  W_Q1A_PW: 1640,   B_Q1A_PW: 2216,   // (24, 24) + (24)
  W_Q1B_DW: 2240,   B_Q1B_DW: 2456,   // (9, 24) + (24)
  W_Q1B_PW: 2480,   B_Q1B_PW: 3056,   // (24, 24) + (24)
  W_SE1: 3080,      B_SE1: 3272,      // (8, 24) + (8)
  W_SE2: 3280,      B_SE2: 3472,      // (24, 8) + (24)
  W_EG: 3496,                         // (1, 16)
  W_FUSE: 3512,     B_FUSE: 4152,     // (16, 40) + (16)
  W_HEAD: 4168,     B_HEAD: 4424,     // (16, 16) + (16)
  W_SYNTH1: 4440,   B_SYNTH1: 4696,   // (16, 16) + (16)
  W_SYNTH2: 4712,                     // (3, 16)
  B_TAIL: 4760,                       // [B_EG, B_SYNTH2[0..2], 0, 0, 0, 0]
  W_TAAU1: 4768,    B_TAAU1: 4864,    // (8, 12) + (8)
  W_TAAU2: 4872,    B_TAAU2: 4888,    // (2, 8) + (8, only [0..1] used)
} as const;

export const CDI_NDLSS2_PARAM_COUNT = 4896;
const UNIFORM_VEC4_COUNT = 612; // 612 * 8 = 4896 FP16 elements (9,792 B uniform constant buffer)
const SE_MAX_GROUPS = 128;

export interface CdiNdlss2Meta {
  version: number;
  magic: string;
  arch?: string;
  paramCount: number;
  bytes: number;
  metrics?: {
    valRawPsnrDb?: number;
    valRcasPsnrDb?: number;
    valV2PsnrDb: number;
    gainVsRawDb?: number;
    gainVsRcasDb?: number;
    valV2MsSsim?: number;
    highRawPsnrDb?: number;
    highToEpicPsnrDb?: number;
    highGainDb?: number;
    temporalConsistencyMae?: number;
    psnr033Db?: number;
    psnr045Db?: number;
    psnr062Db?: number;
  };
}

export interface CdiNdlss2DispatchInputs {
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
  styleGain: number;
  cameraCut: boolean;
  neuralTaauEnabled?: boolean;
  jitterX?: number; // in internal pixels [-0.5, 0.5]
  jitterY?: number;
  internalScale?: number;
  passTimer?: GpuTimestampPassHook | null;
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
  notifySceneCut(): void;
  resize(width: number, height: number): Promise<void>;
  dispatch(inputs: CdiNdlss2DispatchInputs): boolean;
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

/** Safe physical fallback prior: passes raw GI/AO/SSR cleanly + subtle detail sharpening + balanced TAAU prior. */
function buildFallbackWeightsU16(): Uint16Array {
  const f = new Float32Array(UNIFORM_VEC4_COUNT * 8);
  f[NDS2_OFF.W_SYNTH1 + 0 * 16 + 11] = 1.0;
  f[NDS2_OFF.W_SYNTH1 + 1 * 16 + 12] = 1.0;
  f[NDS2_OFF.W_SYNTH1 + 2 * 16 + 13] = 1.0;
  f[NDS2_OFF.W_SYNTH1 + 3 * 16 + 11] = -1.0;
  f[NDS2_OFF.W_SYNTH1 + 4 * 16 + 12] = -1.0;
  f[NDS2_OFF.W_SYNTH1 + 5 * 16 + 13] = -1.0;
  for (let c = 0; c < 3; c++) {
    f[NDS2_OFF.W_SYNTH2 + c * 16 + c] = 0.08;
    f[NDS2_OFF.W_SYNTH2 + c * 16 + (c + 3)] = -0.08;
  }
  // TAAU gate prior: default ~0.22 alpha, ~1.35 gamma
  f[NDS2_OFF.B_TAAU2 + 0] = -0.8;
  f[NDS2_OFF.B_TAAU2 + 1] = -0.3;
  const u16 = new Uint16Array(UNIFORM_VEC4_COUNT * 8);
  for (let i = 0; i < u16.length; i++) u16[i] = f32ToF16(f[i]);
  return u16;
}

function parseNds2V5Bin(arrayBuffer: ArrayBuffer): Uint16Array | null {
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
  const cH = dv.getUint16(8, true);
  const cQ = dv.getUint16(10, true);
  const cSe = dv.getUint16(12, true);
  const cOut = dv.getUint16(14, true);
  const paramCount = dv.getUint32(16, true);
  if (
    version !== 5 ||
    cIn !== CDI_NDLSS2_CIN ||
    cH !== CDI_NDLSS2_CH ||
    cQ !== CDI_NDLSS2_CQ ||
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
  qw: u32, qh: u32, seGroups: u32, isCut: u32,
  nearP: f32, farP: f32, reactive: f32, styleGain: f32,
  jitterX: f32, jitterY: f32, internalScale: f32, taauOn: f32,
};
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
`;
}

// Pass 0 (Optional, replaces Three.js TAAUNode): Learned FP16 Neural TAAU (5-tap Catmull-Rom + YCoCg variance clamp + 12->8->2 gate)
function buildNeuralTaauWgsl(usesF16: boolean): string {
  const Q_T1 = NDS2_OFF.W_TAAU1 >> 3;
  const Q_BT1 = NDS2_OFF.B_TAAU1 >> 3;
  const Q_T2 = NDS2_OFF.W_TAAU2 >> 3;
  const Q_BT2 = NDS2_OFF.B_TAAU2 >> 3;
  return `
${buildCommonWgsl(usesF16)}
@group(0) @binding(0) var inputTex: texture_2d<f32>;
@group(0) @binding(1) var prevAccumTex: texture_2d<f32>;
@group(0) @binding(2) var velTex: texture_2d<f32>;
@group(0) @binding(3) var depthTex: texture_depth_2d;
@group(0) @binding(4) var mrTex: texture_2d<f32>;
@group(0) @binding(5) var linearSampler: sampler;
@group(0) @binding(6) var<uniform> weights: array<vec4<u32>, ${UNIFORM_VEC4_COUNT}>;
@group(0) @binding(7) var curAccumOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(8) var<uniform> params: Params;

fn sampleCatmull5(tex: texture_2d<f32>, uv: vec2<f32>, texSz: vec2<f32>) -> vec3<f32> {
  let sp = uv * texSz;
  let tc = floor(sp - 0.5) + 0.5;
  let f = sp - tc;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2;
  let off12 = w2 / max(w12, vec2<f32>(1e-4));
  let inv = 1.0 / texSz;
  let p0 = (tc - 1.0) * inv;
  let p3 = (tc + 2.0) * inv;
  let p12 = (tc + off12) * inv;
  let c0 = clean3(textureSampleLevel(tex, linearSampler, vec2<f32>(p12.x, p0.y), 0.0).rgb, 0.0, 16.0);
  let c1 = clean3(textureSampleLevel(tex, linearSampler, vec2<f32>(p0.x, p12.y), 0.0).rgb, 0.0, 16.0);
  let c2 = clean3(textureSampleLevel(tex, linearSampler, vec2<f32>(p12.x, p12.y), 0.0).rgb, 0.0, 16.0);
  let c3 = clean3(textureSampleLevel(tex, linearSampler, vec2<f32>(p3.x, p12.y), 0.0).rgb, 0.0, 16.0);
  let c4 = clean3(textureSampleLevel(tex, linearSampler, vec2<f32>(p12.x, p3.y), 0.0).rgb, 0.0, 16.0);
  let k0 = w12.x * w0.y;
  let k1 = w0.x * w12.y;
  let k2 = w12.x * w12.y;
  let k3 = w3.x * w12.y;
  let k4 = w12.x * w3.y;
  let sum = c0 * k0 + c1 * k1 + c2 * k2 + c3 * k3 + c4 * k4;
  return max(sum / max(k0 + k1 + k2 + k3 + k4, 1e-4), vec3<f32>(0.0));
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= params.w || gid.y >= params.h) { return; }
  let uv = (vec2<f32>(f32(gid.x), f32(gid.y)) + 0.5) / vec2<f32>(f32(params.w), f32(params.h));
  let inDim = vec2<f32>(textureDimensions(inputTex));
  let uvUnjit = clamp(uv + vec2<f32>(params.jitterX, params.jitterY) / max(inDim, vec2<f32>(1.0)), vec2<f32>(0.0), vec2<f32>(1.0));
  let curSample = textureSampleLevel(inputTex, linearSampler, uvUnjit, 0.0);
  let cCur = sampleCatmull5(inputTex, uvUnjit, inDim);

  if (params.isCut != 0u) {
    textureStore(curAccumOut, vec2<i32>(i32(gid.x), i32(gid.y)), vec4<f32>(cCur, curSample.a));
    return;
  }

  // 3x3 YCoCg neighborhood variance box at internal res
  let inInv = 1.0 / max(inDim, vec2<f32>(1.0));
  var m1 = vec3<f32>(0.0);
  var m2 = vec3<f32>(0.0);
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let s = clean3(textureSampleLevel(inputTex, linearSampler, clamp(uvUnjit + vec2<f32>(f32(dx), f32(dy)) * inInv, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb, 0.0, 16.0);
      let ycc = rgbToYCoCg(s);
      m1 += ycc;
      m2 += ycc * ycc;
    }
  }
  m1 *= (1.0 / 9.0);
  let sigma = sqrt(max(m2 * (1.0 / 9.0) - m1 * m1, vec3<f32>(0.0)));

  let vs = textureDimensions(velTex);
  let mv = textureLoad(velTex, vec2<i32>(clamp(i32(uv.x * f32(vs.x)), 0, i32(vs.x) - 1), clamp(i32(uv.y * f32(vs.y)), 0, i32(vs.y) - 1)), 0).xy;
  let mvClean = select(vec2<f32>(0.0), mv, mv == mv);
  let flowUv = vec2<f32>(mvClean.x * 0.5, -mvClean.y * 0.5);
  let uvPrev = uv - flowUv;
  let inBounds = select(0.0, 1.0, all(uvPrev >= vec2<f32>(0.0)) && all(uvPrev <= vec2<f32>(1.0)));

  let cPrevRaw = select(cCur, sampleCatmull5(prevAccumTex, clamp(uvPrev, vec2<f32>(0.0), vec2<f32>(1.0)), vec2<f32>(f32(params.w), f32(params.h))), inBounds > 0.5);
  let yCur = rgbToYCoCg(cCur);
  let yPrev = rgbToYCoCg(cPrevRaw);

  let ds = textureDimensions(depthTex);
  let rawD = textureLoad(depthTex, vec2<i32>(clamp(i32(uv.x * f32(ds.x)), 0, i32(ds.x) - 1), clamp(i32(uv.y * f32(ds.y)), 0, i32(ds.y) - 1)), 0);
  let isHull = 1.0 - smoothstep(0.9985, 0.9998, select(1.0, rawD, rawD == rawD));
  let ms = textureDimensions(mrTex);
  let mr = textureLoad(mrTex, vec2<i32>(clamp(i32(uv.x * f32(ms.x)), 0, i32(ms.x) - 1), clamp(i32(uv.y * f32(ms.y)), 0, i32(ms.y) - 1)), 0).rg;
  let rough = clamp(select(0.5, mr.x, mr.x == mr.x), 0.0, 1.0);

  let diff = abs(yCur - yPrev);
  let f0 = vec4<f32>(min(diff.x, 4.0), min(diff.y, 4.0), min(diff.z, 4.0), min(sigma.x, 4.0));
  let f1 = vec4<f32>(min(sigma.y, 4.0), min(sigma.z, 4.0), min(length(flowUv) * 32.0, 4.0), inBounds);
  let f2 = vec4<f32>(isHull, rough, clamp(params.internalScale, 0.25, 1.0), clamp(abs(rawD - 0.5), 0.0, 1.0));

  var h = array<f32, 8>();
  let b1 = weights[${Q_BT1}u];
  let b1Lo = unpackLo32(b1); let b1Hi = unpackHi32(b1);
  for (var oc = 0u; oc < 8u; oc++) {
    let q = ${Q_T1}u + oc * 2u;
    let w0 = weights[q]; let w1 = weights[q + 1u];
    let bias = select(b1Hi[oc - 4u], b1Lo[oc], oc < 4u);
    let z = clamp(bias + dot(unpackLo32(w0), f0) + dot(unpackHi32(w0), f1) + dot(unpackLo32(w1), f2), -10.0, 10.0);
    h[oc] = z / (1.0 + exp(-z));
  }
  let h0 = vec4<f32>(h[0], h[1], h[2], h[3]);
  let h1 = vec4<f32>(h[4], h[5], h[6], h[7]);
  let b2 = unpackLo32(weights[${Q_BT2}u]);
  let wt0 = weights[${Q_T2}u]; let wt1 = weights[${Q_T2 + 1}u];
  let g0 = sigmoidF32(b2.x + dot(unpackLo32(wt0), h0) + dot(unpackHi32(wt0), h1));
  let g1 = sigmoidF32(b2.y + dot(unpackLo32(wt1), h0) + dot(unpackHi32(wt1), h1));

  // Hulls accumulate aggressively for 0.33x/0.45x crisp masts; waves stay fresh to avoid blotchy haze
  let alpha = select(1.0, mix(0.06, 0.42, g0) + (1.0 - isHull) * 0.14, inBounds > 0.5);
  let gamma = mix(0.85, 2.25, g1);
  let yClipped = clamp(yPrev, m1 - sigma * gamma, m1 + sigma * gamma);
  var outRgb = yCoCgToRgb(mix(yClipped, yCur, clamp(alpha, 0.06, 1.0)));
  // Subtle RCAS-like micro-sharpen on hull edges without haloing sky/ocean
  let sharpAmt = isHull * clamp(1.0 - params.internalScale, 0.0, 0.65) * 0.38;
  outRgb = clamp(outRgb + (cCur - yCoCgToRgb(m1)) * sharpAmt, vec3<f32>(0.0), vec3<f32>(16.0));
  textureStore(curAccumOut, vec2<i32>(i32(gid.x), i32(gid.y)), vec4<f32>(outRgb, curSample.a));
}
`;
}

// Pass 1: Half-res physical RR encoder (24ch -> 16ch SiLU) with motion-reprojected temporal latent history
function buildEncHalfWgsl(usesF16: boolean): string {
  const Q_W_ENC = NDS2_OFF.W_ENC >> 3;
  const Q_B_ENC = NDS2_OFF.B_ENC >> 3;
  return `
${buildCommonWgsl(usesF16)}
@group(0) @binding(0) var inputTex: texture_2d<f32>;
@group(0) @binding(1) var rawGiTex: texture_2d<f32>;
@group(0) @binding(2) var rawAoTex: texture_2d<f32>;
@group(0) @binding(3) var rawSsrTex: texture_2d<f32>;
@group(0) @binding(4) var albedoTex: texture_2d<f32>;
@group(0) @binding(5) var depthTex: texture_depth_2d;
@group(0) @binding(6) var normalTex: texture_2d<f32>;
@group(0) @binding(7) var mrTex: texture_2d<f32>;
@group(0) @binding(8) var velTex: texture_2d<f32>;
@group(0) @binding(9) var prevLatentTex: texture_2d<f32>;
@group(0) @binding(10) var linearSampler: sampler;
@group(0) @binding(11) var<uniform> weights: array<vec4<u32>, ${UNIFORM_VEC4_COUNT}>;
@group(0) @binding(12) var<storage, read_write> h0Out: array<vec4<u32>>;
@group(0) @binding(13) var<uniform> params: Params;

fn encDot(oc: u32, f0: F4, f1: F4, f2: F4, f3: F4, f4: F4, f5: F4) -> F {
  let q = ${Q_W_ENC}u + oc * 3u;
  let w0 = weights[q]; let w1 = weights[q + 1u]; let w2 = weights[q + 2u];
  return dot(unpackLo(w0), f0) + dot(unpackHi(w0), f1)
       + dot(unpackLo(w1), f2) + dot(unpackHi(w1), f3)
       + dot(unpackLo(w2), f4) + dot(unpackHi(w2), f5);
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= params.hw || gid.y >= params.hh) { return; }
  let uv = (vec2<f32>(f32(gid.x), f32(gid.y)) + 0.5) / vec2<f32>(f32(params.hw), f32(params.hh));

  let x0 = i32(gid.x * 2u); let y0 = i32(gid.y * 2u);
  let mx = i32(params.w) - 1; let my = i32(params.h) - 1;
  let c00 = sqrt(clean3(textureLoad(inputTex, vec2<i32>(min(x0, mx), min(y0, my)), 0).rgb, 0.0, 1.0));
  let c10 = sqrt(clean3(textureLoad(inputTex, vec2<i32>(min(x0 + 1, mx), min(y0, my)), 0).rgb, 0.0, 1.0));
  let c01 = sqrt(clean3(textureLoad(inputTex, vec2<i32>(min(x0, mx), min(y0 + 1, my)), 0).rgb, 0.0, 1.0));
  let c11 = sqrt(clean3(textureLoad(inputTex, vec2<i32>(min(x0 + 1, mx), min(y0 + 1, my)), 0).rgb, 0.0, 1.0));
  let rgb = (c00 + c10 + c01 + c11) * 0.25;

  let rawGi = clean3(textureSampleLevel(rawGiTex, linearSampler, uv, 0.0).rgb, 0.0, 2.5);
  let rawAoRaw = textureSampleLevel(rawAoTex, linearSampler, uv, 0.0).r;
  let rawAo = clamp(select(1.0, rawAoRaw, rawAoRaw == rawAoRaw), 0.0, 1.0);
  let rawSsr = clean4(textureSampleLevel(rawSsrTex, linearSampler, uv, 0.0), 0.0, 3.0);
  let albedo = clean3(textureSampleLevel(albedoTex, linearSampler, uv, 0.0).rgb, 0.0, 1.0);

  let ds = textureDimensions(depthTex);
  let rawD = textureLoad(depthTex, vec2<i32>(clamp(i32(uv.x * f32(ds.x)), 0, i32(ds.x) - 1), clamp(i32(uv.y * f32(ds.y)), 0, i32(ds.y) - 1)), 0);
  var normD = 1.0;
  if (rawD < 0.9999 && rawD == rawD) {
    let viewDist = clamp((params.nearP * params.farP) / max(params.farP - rawD * (params.farP - params.nearP), 1e-4), 0.0, params.farP);
    normD = clamp(log2(1.0 + viewDist) / 14.0, 0.0, 1.0);
  }
  let ns = textureDimensions(normalTex);
  var nrm = textureLoad(normalTex, vec2<i32>(clamp(i32(uv.x * f32(ns.x)), 0, i32(ns.x) - 1), clamp(i32(uv.y * f32(ns.y)), 0, i32(ns.y) - 1)), 0).rgb;
  nrm = select(vec3<f32>(0.0), nrm, nrm == nrm);
  let nLen = length(nrm);
  nrm = select(vec3<f32>(0.0), nrm / max(nLen, 1e-4), nLen > 1e-4);
  let ms = textureDimensions(mrTex);
  let mr = textureLoad(mrTex, vec2<i32>(clamp(i32(uv.x * f32(ms.x)), 0, i32(ms.x) - 1), clamp(i32(uv.y * f32(ms.y)), 0, i32(ms.y) - 1)), 0).rg;
  let rgh = clamp(select(0.5, mr.x, mr.x == mr.x), 0.0, 1.0);
  let met = clamp(select(0.0, mr.y, mr.y == mr.y), 0.0, 1.0);

  var prevLat = vec4<f32>(0.0);
  if (params.isCut == 0u) {
    let vs = textureDimensions(velTex);
    let mv = textureLoad(velTex, vec2<i32>(clamp(i32(uv.x * f32(vs.x)), 0, i32(vs.x) - 1), clamp(i32(uv.y * f32(vs.y)), 0, i32(vs.y) - 1)), 0).xy;
    let mvClean = select(vec2<f32>(0.0), mv, mv == mv);
    let uvPrev = uv - vec2<f32>(mvClean.x * 0.5, -mvClean.y * 0.5);
    if (all(uvPrev >= vec2<f32>(0.0)) && all(uvPrev <= vec2<f32>(1.0))) {
      prevLat = clean4(textureSampleLevel(prevLatentTex, linearSampler, uvPrev, 0.0), -1.0, 1.0);
    }
  }

  let f0 = F4(F(rgb.r), F(rgb.g), F(rgb.b), F(rawGi.r));
  let f1 = F4(F(rawGi.g), F(rawGi.b), F(rawAo), F(rawSsr.r));
  let f2 = F4(F(rawSsr.g), F(rawSsr.b), F(rawSsr.a), F(albedo.r));
  let f3 = F4(F(albedo.g), F(albedo.b), F(normD), F(nrm.x));
  let f4 = F4(F(nrm.y), F(nrm.z), F(rgh), F(met));
  let f5 = F4(prevLat);

  let b0 = weights[${Q_B_ENC}u]; let b1 = weights[${Q_B_ENC + 1}u];
  let a0 = siluF4(unpackLo(b0) + F4(encDot(0u,f0,f1,f2,f3,f4,f5), encDot(1u,f0,f1,f2,f3,f4,f5), encDot(2u,f0,f1,f2,f3,f4,f5), encDot(3u,f0,f1,f2,f3,f4,f5)));
  let a1 = siluF4(unpackHi(b0) + F4(encDot(4u,f0,f1,f2,f3,f4,f5), encDot(5u,f0,f1,f2,f3,f4,f5), encDot(6u,f0,f1,f2,f3,f4,f5), encDot(7u,f0,f1,f2,f3,f4,f5)));
  let a2 = siluF4(unpackLo(b1) + F4(encDot(8u,f0,f1,f2,f3,f4,f5), encDot(9u,f0,f1,f2,f3,f4,f5), encDot(10u,f0,f1,f2,f3,f4,f5), encDot(11u,f0,f1,f2,f3,f4,f5)));
  let a3 = siluF4(unpackHi(b1) + F4(encDot(12u,f0,f1,f2,f3,f4,f5), encDot(13u,f0,f1,f2,f3,f4,f5), encDot(14u,f0,f1,f2,f3,f4,f5), encDot(15u,f0,f1,f2,f3,f4,f5)));
  let idx = (gid.y * params.hw + gid.x) * 2u;
  h0Out[idx] = pack8(a0, a1); h0Out[idx + 1u] = pack8(a2, a3);
}
`;
}

function buildR1aWgsl(usesF16: boolean): string {
  const Q_DW = NDS2_OFF.W_R1A_DW >> 3;
  const Q_DWB = NDS2_OFF.B_R1A_DW >> 3;
  const Q_PW = NDS2_OFF.W_R1A_PW >> 3;
  const Q_PWB = NDS2_OFF.B_R1A_PW >> 3;
  return `
${buildCommonWgsl(usesF16)}
@group(0) @binding(0) var<storage, read> src: array<vec4<u32>>;
@group(0) @binding(1) var<uniform> weights: array<vec4<u32>, ${UNIFORM_VEC4_COUNT}>;
@group(0) @binding(2) var<storage, read_write> dst: array<vec4<u32>>;
@group(0) @binding(3) var<uniform> params: Params;
var<workgroup> tile: array<vec4<u32>, 200>;

fn pwDot(oc: u32, d0: F4, d1: F4, d2: F4, d3: F4) -> F {
  let q = ${Q_PW}u + oc * 2u;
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
  let mx = i32(params.hw) - 1; let my = i32(params.hh) - 1;
  let bx = i32(wgid.x * 8u) - 1; let by = i32(wgid.y * 8u) - 1;
  var t = i32(lidx);
  while (t < 100) {
    let ty = t / 10; let tx = t - ty * 10;
    let si = (u32(clamp(by + ty, 0, my)) * params.hw + u32(clamp(bx + tx, 0, mx))) * 2u;
    let di = u32(t) * 2u;
    tile[di] = src[si]; tile[di + 1u] = src[si + 1u];
    t += 64;
  }
  workgroupBarrier();
  if (gid.x >= params.hw || gid.y >= params.hh) { return; }

  let db0 = weights[${Q_DWB}u]; let db1 = weights[${Q_DWB + 1}u];
  var d0 = unpackLo(db0); var d1 = unpackHi(db0);
  var d2 = unpackLo(db1); var d3 = unpackHi(db1);
  for (var ky = 0u; ky < 3u; ky++) {
    for (var kx = 0u; kx < 3u; kx++) {
      let si = u32((i32(lid.y) + i32(ky)) * 10 + (i32(lid.x) + i32(kx))) * 2u;
      let v0 = tile[si]; let v1 = tile[si + 1u];
      let kq = ${Q_DW}u + (ky * 3u + kx) * 2u;
      let w0 = weights[kq]; let w1 = weights[kq + 1u];
      d0 += unpackLo(v0) * unpackLo(w0); d1 += unpackHi(v0) * unpackHi(w0);
      d2 += unpackLo(v1) * unpackLo(w1); d3 += unpackHi(v1) * unpackHi(w1);
    }
  }
  let pb0 = weights[${Q_PWB}u]; let pb1 = weights[${Q_PWB + 1}u];
  let a0 = siluF4(unpackLo(pb0) + F4(pwDot(0u,d0,d1,d2,d3), pwDot(1u,d0,d1,d2,d3), pwDot(2u,d0,d1,d2,d3), pwDot(3u,d0,d1,d2,d3)));
  let a1 = siluF4(unpackHi(pb0) + F4(pwDot(4u,d0,d1,d2,d3), pwDot(5u,d0,d1,d2,d3), pwDot(6u,d0,d1,d2,d3), pwDot(7u,d0,d1,d2,d3)));
  let a2 = siluF4(unpackLo(pb1) + F4(pwDot(8u,d0,d1,d2,d3), pwDot(9u,d0,d1,d2,d3), pwDot(10u,d0,d1,d2,d3), pwDot(11u,d0,d1,d2,d3)));
  let a3 = siluF4(unpackHi(pb1) + F4(pwDot(12u,d0,d1,d2,d3), pwDot(13u,d0,d1,d2,d3), pwDot(14u,d0,d1,d2,d3), pwDot(15u,d0,d1,d2,d3)));
  let oi = (gid.y * params.hw + gid.x) * 2u;
  dst[oi] = pack8(a0, a1); dst[oi + 1u] = pack8(a2, a3);
}
`;
}

function buildDown4Wgsl(usesF16: boolean): string {
  const Q_DW = NDS2_OFF.W_DN_DW >> 3;
  const Q_DWB = NDS2_OFF.B_DN_DW >> 3;
  const Q_PW = NDS2_OFF.W_DN_PW >> 3;
  const Q_PWB = NDS2_OFF.B_DN_PW >> 3;
  return `
${buildCommonWgsl(usesF16)}
@group(0) @binding(0) var<storage, read> src: array<vec4<u32>>;
@group(0) @binding(1) var<uniform> weights: array<vec4<u32>, ${UNIFORM_VEC4_COUNT}>;
@group(0) @binding(2) var<storage, read_write> dst: array<vec4<u32>>;
@group(0) @binding(3) var<uniform> params: Params;

fn pwDot(oc: u32, d0: F4, d1: F4, d2: F4, d3: F4) -> F {
  let q = ${Q_PW}u + oc * 2u;
  let w0 = weights[q]; let w1 = weights[q + 1u];
  return dot(unpackLo(w0), d0) + dot(unpackHi(w0), d1) + dot(unpackLo(w1), d2) + dot(unpackHi(w1), d3);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= params.qw || gid.y >= params.qh) { return; }
  let sx0 = i32(gid.x * 2u); let sy0 = i32(gid.y * 2u);
  let mx = i32(params.hw) - 1; let my = i32(params.hh) - 1;
  let db0 = weights[${Q_DWB}u]; let db1 = weights[${Q_DWB + 1}u];
  var d0 = unpackLo(db0); var d1 = unpackHi(db0);
  var d2 = unpackLo(db1); var d3 = unpackHi(db1);
  for (var ky = 0u; ky < 3u; ky++) {
    let sy = u32(clamp(sy0 + i32(ky) - 1, 0, my));
    for (var kx = 0u; kx < 3u; kx++) {
      let sx = u32(clamp(sx0 + i32(kx) - 1, 0, mx));
      let si = (sy * params.hw + sx) * 2u;
      let v0 = src[si]; let v1 = src[si + 1u];
      let kq = ${Q_DW}u + (ky * 3u + kx) * 2u;
      let w0 = weights[kq]; let w1 = weights[kq + 1u];
      d0 += unpackLo(v0) * unpackLo(w0); d1 += unpackHi(v0) * unpackHi(w0);
      d2 += unpackLo(v1) * unpackLo(w1); d3 += unpackHi(v1) * unpackHi(w1);
    }
  }
  let pb0 = weights[${Q_PWB}u]; let pb1 = weights[${Q_PWB + 1}u]; let pb2 = weights[${Q_PWB + 2}u];
  let a0 = siluF4(unpackLo(pb0) + F4(pwDot(0u,d0,d1,d2,d3), pwDot(1u,d0,d1,d2,d3), pwDot(2u,d0,d1,d2,d3), pwDot(3u,d0,d1,d2,d3)));
  let a1 = siluF4(unpackHi(pb0) + F4(pwDot(4u,d0,d1,d2,d3), pwDot(5u,d0,d1,d2,d3), pwDot(6u,d0,d1,d2,d3), pwDot(7u,d0,d1,d2,d3)));
  let a2 = siluF4(unpackLo(pb1) + F4(pwDot(8u,d0,d1,d2,d3), pwDot(9u,d0,d1,d2,d3), pwDot(10u,d0,d1,d2,d3), pwDot(11u,d0,d1,d2,d3)));
  let a3 = siluF4(unpackHi(pb1) + F4(pwDot(12u,d0,d1,d2,d3), pwDot(13u,d0,d1,d2,d3), pwDot(14u,d0,d1,d2,d3), pwDot(15u,d0,d1,d2,d3)));
  let a4 = siluF4(unpackLo(pb2) + F4(pwDot(16u,d0,d1,d2,d3), pwDot(17u,d0,d1,d2,d3), pwDot(18u,d0,d1,d2,d3), pwDot(19u,d0,d1,d2,d3)));
  let a5 = siluF4(unpackHi(pb2) + F4(pwDot(20u,d0,d1,d2,d3), pwDot(21u,d0,d1,d2,d3), pwDot(22u,d0,d1,d2,d3), pwDot(23u,d0,d1,d2,d3)));
  let oi = (gid.y * params.qw + gid.x) * 3u;
  dst[oi] = pack8(a0, a1); dst[oi + 1u] = pack8(a2, a3); dst[oi + 2u] = pack8(a4, a5);
}
`;
}

function buildQDwSep24Wgsl(
  usesF16: boolean,
  dwW: number, dwB: number, pwW: number, pwB: number,
  dilation: number, useSilu: boolean, useRes: boolean,
): string {
  const tileW = 8 + 2 * dilation;
  const tileArea = tileW * tileW;
  const Q_DW = dwW >> 3;
  const Q_DWB = dwB >> 3;
  const Q_PW = pwW >> 3;
  const Q_PWB = pwB >> 3;
  return `
${buildCommonWgsl(usesF16)}
@group(0) @binding(0) var<storage, read> src: array<vec4<u32>>;
${useRes ? `@group(0) @binding(1) var<storage, read> resSrc: array<vec4<u32>>;` : ""}
@group(0) @binding(2) var<uniform> weights: array<vec4<u32>, ${UNIFORM_VEC4_COUNT}>;
@group(0) @binding(3) var<storage, read_write> dst: array<vec4<u32>>;
@group(0) @binding(4) var<uniform> params: Params;
var<workgroup> tile: array<vec4<u32>, ${tileArea * 3}>;

fn pwDot(oc: u32, d0: F4, d1: F4, d2: F4, d3: F4, d4: F4, d5: F4) -> F {
  let q = ${Q_PW}u + oc * 3u;
  let w0 = weights[q]; let w1 = weights[q + 1u]; let w2 = weights[q + 2u];
  return dot(unpackLo(w0), d0) + dot(unpackHi(w0), d1)
       + dot(unpackLo(w1), d2) + dot(unpackHi(w1), d3)
       + dot(unpackLo(w2), d4) + dot(unpackHi(w2), d5);
}

@compute @workgroup_size(8, 8)
fn main(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(workgroup_id) wgid: vec3<u32>,
  @builtin(local_invocation_index) lidx: u32,
) {
  let mx = i32(params.qw) - 1; let my = i32(params.qh) - 1;
  let bx = i32(wgid.x * 8u) - ${dilation}; let by = i32(wgid.y * 8u) - ${dilation};
  var t = i32(lidx);
  while (t < ${tileArea}) {
    let ty = t / ${tileW}; let tx = t - ty * ${tileW};
    let si = (u32(clamp(by + ty, 0, my)) * params.qw + u32(clamp(bx + tx, 0, mx))) * 3u;
    let di = u32(t) * 3u;
    tile[di] = src[si]; tile[di + 1u] = src[si + 1u]; tile[di + 2u] = src[si + 2u];
    t += 64;
  }
  workgroupBarrier();
  if (gid.x >= params.qw || gid.y >= params.qh) { return; }

  let db0 = weights[${Q_DWB}u]; let db1 = weights[${Q_DWB + 1}u]; let db2 = weights[${Q_DWB + 2}u];
  var d0 = unpackLo(db0); var d1 = unpackHi(db0);
  var d2 = unpackLo(db1); var d3 = unpackHi(db1);
  var d4 = unpackLo(db2); var d5 = unpackHi(db2);
  for (var ky = 0u; ky < 3u; ky++) {
    let ty = i32(lid.y) + i32(ky) * ${dilation};
    for (var kx = 0u; kx < 3u; kx++) {
      let si = u32(ty * ${tileW} + (i32(lid.x) + i32(kx) * ${dilation})) * 3u;
      let v0 = tile[si]; let v1 = tile[si + 1u]; let v2 = tile[si + 2u];
      let kq = ${Q_DW}u + (ky * 3u + kx) * 3u;
      let w0 = weights[kq]; let w1 = weights[kq + 1u]; let w2 = weights[kq + 2u];
      d0 += unpackLo(v0) * unpackLo(w0); d1 += unpackHi(v0) * unpackHi(w0);
      d2 += unpackLo(v1) * unpackLo(w1); d3 += unpackHi(v1) * unpackHi(w1);
      d4 += unpackLo(v2) * unpackLo(w2); d5 += unpackHi(v2) * unpackHi(w2);
    }
  }
  let pb0 = weights[${Q_PWB}u]; let pb1 = weights[${Q_PWB + 1}u]; let pb2 = weights[${Q_PWB + 2}u];
  var a0 = unpackLo(pb0) + F4(pwDot(0u,d0,d1,d2,d3,d4,d5), pwDot(1u,d0,d1,d2,d3,d4,d5), pwDot(2u,d0,d1,d2,d3,d4,d5), pwDot(3u,d0,d1,d2,d3,d4,d5));
  var a1 = unpackHi(pb0) + F4(pwDot(4u,d0,d1,d2,d3,d4,d5), pwDot(5u,d0,d1,d2,d3,d4,d5), pwDot(6u,d0,d1,d2,d3,d4,d5), pwDot(7u,d0,d1,d2,d3,d4,d5));
  var a2 = unpackLo(pb1) + F4(pwDot(8u,d0,d1,d2,d3,d4,d5), pwDot(9u,d0,d1,d2,d3,d4,d5), pwDot(10u,d0,d1,d2,d3,d4,d5), pwDot(11u,d0,d1,d2,d3,d4,d5));
  var a3 = unpackHi(pb1) + F4(pwDot(12u,d0,d1,d2,d3,d4,d5), pwDot(13u,d0,d1,d2,d3,d4,d5), pwDot(14u,d0,d1,d2,d3,d4,d5), pwDot(15u,d0,d1,d2,d3,d4,d5));
  var a4 = unpackLo(pb2) + F4(pwDot(16u,d0,d1,d2,d3,d4,d5), pwDot(17u,d0,d1,d2,d3,d4,d5), pwDot(18u,d0,d1,d2,d3,d4,d5), pwDot(19u,d0,d1,d2,d3,d4,d5));
  var a5 = unpackHi(pb2) + F4(pwDot(20u,d0,d1,d2,d3,d4,d5), pwDot(21u,d0,d1,d2,d3,d4,d5), pwDot(22u,d0,d1,d2,d3,d4,d5), pwDot(23u,d0,d1,d2,d3,d4,d5));
  ${useSilu ? `a0 = siluF4(a0); a1 = siluF4(a1); a2 = siluF4(a2); a3 = siluF4(a3); a4 = siluF4(a4); a5 = siluF4(a5);` : ""}
  let oi = (gid.y * params.qw + gid.x) * 3u;
  ${useRes ? `let r0 = resSrc[oi]; let r1 = resSrc[oi + 1u]; let r2 = resSrc[oi + 2u]; a0 += unpackLo(r0); a1 += unpackHi(r0); a2 += unpackLo(r1); a3 += unpackHi(r1); a4 += unpackLo(r2); a5 += unpackHi(r2);` : ""}
  dst[oi] = pack8(a0, a1); dst[oi + 1u] = pack8(a2, a3); dst[oi + 2u] = pack8(a4, a5);
}
`;
}

const SE_SUM_WGSL = `
${buildCommonWgsl(false)}
@group(0) @binding(0) var<storage, read> q1In: array<vec4<u32>>;
@group(0) @binding(1) var<storage, read_write> partials: array<f32>;
@group(0) @binding(2) var<uniform> params: Params;
var<workgroup> sh: array<f32, 256>;
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wgid: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>) {
  let totalPx = params.qw * params.qh;
  let numGroups = max(1u, params.seGroups);
  if (wgid.x >= numGroups) { return; }
  var s0 = vec4<f32>(0.0); var s1 = vec4<f32>(0.0); var s2 = vec4<f32>(0.0);
  var s3 = vec4<f32>(0.0); var s4 = vec4<f32>(0.0); var s5 = vec4<f32>(0.0);
  let stride = numGroups * 256u;
  var p = wgid.x * 256u + lid.x;
  while (p < totalPx) {
    let b = p * 3u;
    let v0 = q1In[b]; let v1 = q1In[b + 1u]; let v2 = q1In[b + 2u];
    s0 += unpackLo32(v0); s1 += unpackHi32(v0);
    s2 += unpackLo32(v1); s3 += unpackHi32(v1);
    s4 += unpackLo32(v2); s5 += unpackHi32(v2);
    p += stride;
  }
  let acc = array<f32, 24>(s0.x,s0.y,s0.z,s0.w, s1.x,s1.y,s1.z,s1.w, s2.x,s2.y,s2.z,s2.w, s3.x,s3.y,s3.z,s3.w, s4.x,s4.y,s4.z,s4.w, s5.x,s5.y,s5.z,s5.w);
  for (var c = 0u; c < 24u; c++) {
    sh[lid.x] = acc[c];
    workgroupBarrier();
    for (var s = 128u; s > 0u; s = s >> 1u) {
      if (lid.x < s) { sh[lid.x] += sh[lid.x + s]; }
      workgroupBarrier();
    }
    if (lid.x == 0u) { partials[wgid.x * 24u + c] = sh[0]; }
    workgroupBarrier();
  }
}
`;

const SE_MLP_WGSL = `
${buildCommonWgsl(false)}
@group(0) @binding(0) var<storage, read> partials: array<f32>;
@group(0) @binding(1) var<uniform> weights: array<vec4<u32>, ${UNIFORM_VEC4_COUNT}>;
@group(0) @binding(2) var<storage, read_write> seScale: array<f32>;
@group(0) @binding(3) var<uniform> params: Params;
var<workgroup> gap: array<vec4<f32>, 6>;
var<workgroup> hid0: vec4<f32>;
var<workgroup> hid1: vec4<f32>;
@compute @workgroup_size(24)
fn main(@builtin(local_invocation_id) lid: vec3<u32>) {
  let c = lid.x;
  let invN = 1.0 / max(1.0, f32(params.qw * params.qh));
  var s = 0.0;
  for (var g = 0u; g < params.seGroups; g++) { s += partials[g * 24u + c]; }
  let val = s * invN;
  if (c < 4u) { gap[0][c] = val; } else if (c < 8u) { gap[1][c - 4u] = val; }
  else if (c < 12u) { gap[2][c - 8u] = val; } else if (c < 16u) { gap[3][c - 12u] = val; }
  else if (c < 20u) { gap[4][c - 16u] = val; } else { gap[5][c - 20u] = val; }
  workgroupBarrier();
  if (c < 8u) {
    let q = ${NDS2_OFF.W_SE1 >> 3}u + c * 3u;
    let w0 = weights[q]; let w1 = weights[q + 1u]; let w2 = weights[q + 2u];
    let bv = weights[${NDS2_OFF.B_SE1 >> 3}u];
    let bs = select(unpackHi32(bv), unpackLo32(bv), c < 4u);
    let h = clamp(bs[c & 3u]
      + dot(unpackLo32(w0), gap[0]) + dot(unpackHi32(w0), gap[1])
      + dot(unpackLo32(w1), gap[2]) + dot(unpackHi32(w1), gap[3])
      + dot(unpackLo32(w2), gap[4]) + dot(unpackHi32(w2), gap[5]), -14.0, 14.0);
    let act = h / (1.0 + exp(-h));
    if (c < 4u) { hid0[c] = act; } else { hid1[c - 4u] = act; }
  }
  workgroupBarrier();
  let w2 = weights[${NDS2_OFF.W_SE2 >> 3}u + c];
  let bv2 = weights[${NDS2_OFF.B_SE2 >> 3}u + (c >> 3u)];
  let bs2 = select(unpackHi32(bv2), unpackLo32(bv2), (c & 7u) < 4u);
  seScale[c] = sigmoidF32(bs2[c & 3u] + dot(unpackLo32(w2), hid0) + dot(unpackHi32(w2), hid1));
}
`;

function buildUpFuseWgsl(usesF16: boolean): string {
  const Q_FUSE = NDS2_OFF.W_FUSE >> 3;
  const Q_BFUSE = NDS2_OFF.B_FUSE >> 3;
  const Q_EG = NDS2_OFF.W_EG >> 3;
  const Q_HEAD = NDS2_OFF.W_HEAD >> 3;
  const Q_BHEAD = NDS2_OFF.B_HEAD >> 3;
  const Q_TAIL = NDS2_OFF.B_TAIL >> 3;
  return `
${buildCommonWgsl(usesF16)}
@group(0) @binding(0) var<storage, read> q1In: array<vec4<u32>>;
@group(0) @binding(1) var<storage, read> h1In: array<vec4<u32>>;
@group(0) @binding(2) var<storage, read> seScale: array<f32>;
@group(0) @binding(3) var rawGiTex: texture_2d<f32>;
@group(0) @binding(4) var rawAoTex: texture_2d<f32>;
@group(0) @binding(5) var rawSsrTex: texture_2d<f32>;
@group(0) @binding(6) var linearSampler: sampler;
@group(0) @binding(7) var<uniform> weights: array<vec4<u32>, ${UNIFORM_VEC4_COUNT}>;
@group(0) @binding(8) var rrGiAoOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(9) var rrSsrOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(10) var guideOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(11) var nextLatentOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(12) var<uniform> params: Params;

fn fuseDot(oc: u32, u0: F4, u1: F4, u2: F4, u3: F4, u4: F4, u5: F4, s0: F4, s1: F4, s2: F4, s3: F4) -> F {
  let q = ${Q_FUSE}u + oc * 5u;
  let w0 = weights[q]; let w1 = weights[q + 1u]; let w2 = weights[q + 2u];
  let w3 = weights[q + 3u]; let w4 = weights[q + 4u];
  return dot(unpackLo(w0), u0) + dot(unpackHi(w0), u1)
       + dot(unpackLo(w1), u2) + dot(unpackHi(w1), u3)
       + dot(unpackLo(w2), u4) + dot(unpackHi(w2), u5)
       + dot(unpackLo(w3), s0) + dot(unpackHi(w3), s1)
       + dot(unpackLo(w4), s2) + dot(unpackHi(w4), s3);
}
fn headDot(oc: u32, f0: F4, f1: F4, f2: F4, f3: F4) -> F {
  let q = ${Q_HEAD}u + oc * 2u;
  let w0 = weights[q]; let w1 = weights[q + 1u];
  return dot(unpackLo(w0), f0) + dot(unpackHi(w0), f1) + dot(unpackLo(w1), f2) + dot(unpackHi(w1), f3);
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= params.hw || gid.y >= params.hh) { return; }
  let fx = clamp((f32(gid.x) + 0.5) * (f32(params.qw) / f32(params.hw)) - 0.5, 0.0, f32(params.qw - 1u));
  let fy = clamp((f32(gid.y) + 0.5) * (f32(params.qh) / f32(params.hh)) - 0.5, 0.0, f32(params.qh - 1u));
  let x0 = u32(floor(fx)); let y0 = u32(floor(fy));
  let x1 = min(x0 + 1u, params.qw - 1u); let y1 = min(y0 + 1u, params.qh - 1u);
  let tx = F(fx - f32(x0)); let ty = F(fy - f32(y0));
  let i00 = (y0 * params.qw + x0) * 3u; let i10 = (y0 * params.qw + x1) * 3u;
  let i01 = (y1 * params.qw + x0) * 3u; let i11 = (y1 * params.qw + x1) * 3u;

  let u0 = mix(mix(unpackLo(q1In[i00]),    unpackLo(q1In[i10]),    tx), mix(unpackLo(q1In[i01]),    unpackLo(q1In[i11]),    tx), ty) * F4(F(seScale[0]),F(seScale[1]),F(seScale[2]),F(seScale[3]));
  let u1 = mix(mix(unpackHi(q1In[i00]),    unpackHi(q1In[i10]),    tx), mix(unpackHi(q1In[i01]),    unpackHi(q1In[i11]),    tx), ty) * F4(F(seScale[4]),F(seScale[5]),F(seScale[6]),F(seScale[7]));
  let u2 = mix(mix(unpackLo(q1In[i00+1u]), unpackLo(q1In[i10+1u]), tx), mix(unpackLo(q1In[i01+1u]), unpackLo(q1In[i11+1u]), tx), ty) * F4(F(seScale[8]),F(seScale[9]),F(seScale[10]),F(seScale[11]));
  let u3 = mix(mix(unpackHi(q1In[i00+1u]), unpackHi(q1In[i10+1u]), tx), mix(unpackHi(q1In[i01+1u]), unpackHi(q1In[i11+1u]), tx), ty) * F4(F(seScale[12]),F(seScale[13]),F(seScale[14]),F(seScale[15]));
  let u4 = mix(mix(unpackLo(q1In[i00+2u]), unpackLo(q1In[i10+2u]), tx), mix(unpackLo(q1In[i01+2u]), unpackLo(q1In[i11+2u]), tx), ty) * F4(F(seScale[16]),F(seScale[17]),F(seScale[18]),F(seScale[19]));
  let u5 = mix(mix(unpackHi(q1In[i00+2u]), unpackHi(q1In[i10+2u]), tx), mix(unpackHi(q1In[i01+2u]), unpackHi(q1In[i11+2u]), tx), ty) * F4(F(seScale[20]),F(seScale[21]),F(seScale[22]),F(seScale[23]));

  let hb = (gid.y * params.hw + gid.x) * 2u;
  let hv0 = h1In[hb]; let hv1 = h1In[hb + 1u];
  let s0 = unpackLo(hv0); let s1 = unpackHi(hv0); let s2 = unpackLo(hv1); let s3 = unpackHi(hv1);

  let fb0 = weights[${Q_BFUSE}u]; let fb1 = weights[${Q_BFUSE + 1}u];
  var f0 = siluF4(unpackLo(fb0) + F4(fuseDot(0u,u0,u1,u2,u3,u4,u5,s0,s1,s2,s3), fuseDot(1u,u0,u1,u2,u3,u4,u5,s0,s1,s2,s3), fuseDot(2u,u0,u1,u2,u3,u4,u5,s0,s1,s2,s3), fuseDot(3u,u0,u1,u2,u3,u4,u5,s0,s1,s2,s3)));
  var f1 = siluF4(unpackHi(fb0) + F4(fuseDot(4u,u0,u1,u2,u3,u4,u5,s0,s1,s2,s3), fuseDot(5u,u0,u1,u2,u3,u4,u5,s0,s1,s2,s3), fuseDot(6u,u0,u1,u2,u3,u4,u5,s0,s1,s2,s3), fuseDot(7u,u0,u1,u2,u3,u4,u5,s0,s1,s2,s3)));
  var f2 = siluF4(unpackLo(fb1) + F4(fuseDot(8u,u0,u1,u2,u3,u4,u5,s0,s1,s2,s3), fuseDot(9u,u0,u1,u2,u3,u4,u5,s0,s1,s2,s3), fuseDot(10u,u0,u1,u2,u3,u4,u5,s0,s1,s2,s3), fuseDot(11u,u0,u1,u2,u3,u4,u5,s0,s1,s2,s3)));
  var f3 = siluF4(unpackHi(fb1) + F4(fuseDot(12u,u0,u1,u2,u3,u4,u5,s0,s1,s2,s3), fuseDot(13u,u0,u1,u2,u3,u4,u5,s0,s1,s2,s3), fuseDot(14u,u0,u1,u2,u3,u4,u5,s0,s1,s2,s3), fuseDot(15u,u0,u1,u2,u3,u4,u5,s0,s1,s2,s3)));

  let ew0 = weights[${Q_EG}u]; let ew1 = weights[${Q_EG + 1}u];
  let bEg = unpackLo32(weights[${Q_TAIL}u]).x;
  let eg = F(sigmoidF32(bEg + f32(dot(f0, unpackLo(ew0)) + dot(f1, unpackHi(ew0)) + dot(f2, unpackLo(ew1)) + dot(f3, unpackHi(ew1)))));
  f0 *= eg; f1 *= eg; f2 *= eg; f3 *= eg;

  let hbb0 = weights[${Q_BHEAD}u]; let hbb1 = weights[${Q_BHEAD + 1}u];
  let o0 = vec4<f32>(unpackLo(hbb0) + F4(headDot(0u,f0,f1,f2,f3), headDot(1u,f0,f1,f2,f3), headDot(2u,f0,f1,f2,f3), headDot(3u,f0,f1,f2,f3)));
  let o1 = vec4<f32>(unpackHi(hbb0) + F4(headDot(4u,f0,f1,f2,f3), headDot(5u,f0,f1,f2,f3), headDot(6u,f0,f1,f2,f3), headDot(7u,f0,f1,f2,f3)));
  let o2 = vec4<f32>(unpackLo(hbb1) + F4(headDot(8u,f0,f1,f2,f3), headDot(9u,f0,f1,f2,f3), headDot(10u,f0,f1,f2,f3), headDot(11u,f0,f1,f2,f3)));
  let o3 = vec4<f32>(unpackHi(hbb1) + F4(headDot(12u,f0,f1,f2,f3), headDot(13u,f0,f1,f2,f3), headDot(14u,f0,f1,f2,f3), headDot(15u,f0,f1,f2,f3)));

  // 5-tap Karis/neighborhood SSR firefly clamp kills 1-spp sparkles on dark steel decks
  let uv = (vec2<f32>(f32(gid.x), f32(gid.y)) + 0.5) / vec2<f32>(f32(params.hw), f32(params.hh));
  let rawGi = clean3(textureSampleLevel(rawGiTex, linearSampler, uv, 0.0).rgb, 0.0, 2.5);
  let rawAoRaw = textureSampleLevel(rawAoTex, linearSampler, uv, 0.0).r;
  let rawAo = clamp(select(1.0, rawAoRaw, rawAoRaw == rawAoRaw), 0.55, 1.0);
  let hTexel = 1.5 / vec2<f32>(f32(params.hw), f32(params.hh));
  let sC = clean4(textureSampleLevel(rawSsrTex, linearSampler, uv, 0.0), 0.0, 3.0);
  let sL = clean4(textureSampleLevel(rawSsrTex, linearSampler, uv - vec2<f32>(hTexel.x, 0.0), 0.0), 0.0, 3.0);
  let sR = clean4(textureSampleLevel(rawSsrTex, linearSampler, uv + vec2<f32>(hTexel.x, 0.0), 0.0), 0.0, 3.0);
  let sU = clean4(textureSampleLevel(rawSsrTex, linearSampler, uv - vec2<f32>(0.0, hTexel.y), 0.0), 0.0, 3.0);
  let sD = clean4(textureSampleLevel(rawSsrTex, linearSampler, uv + vec2<f32>(0.0, hTexel.y), 0.0), 0.0, 3.0);
  let sAvg = (sC * 0.28 + (sL + sR + sU + sD) * 0.18);
  let sLumC = dot(sC.rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
  let sLumAvg = dot(sAvg.rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
  let ssrSuppress = clamp(1.0 - smoothstep(sLumAvg + 0.18, sLumAvg + 0.55, sLumC), 0.0, 1.0);
  let ssrFilt = mix(sAvg, sC, ssrSuppress * 0.45);
  let ssrWt = smoothstep(0.18, 0.65, ssrFilt.a) * (1.0 - smoothstep(0.25, 0.75, abs(sC.a - sAvg.a)));
  let rawSsr = vec4<f32>(ssrFilt.rgb, ssrFilt.a * ssrWt);

  let rrGi = clamp(rawGi + tanh(clamp(o0.xyz, vec3<f32>(-6.0), vec3<f32>(6.0))) * 1.0, vec3<f32>(0.0), vec3<f32>(2.5));
  let rrAo = clamp(rawAo + tanh(clamp(o0.w, -6.0, 6.0)) * 0.45, 0.55, 1.0);
  let rrSsrRgb = clamp(rawSsr.rgb + tanh(clamp(o1.xyz, vec3<f32>(-6.0), vec3<f32>(6.0))) * 0.85, vec3<f32>(0.0), vec3<f32>(4.0));
  let rrSsrW = clamp(rawSsr.a * 0.36 * sigmoidF32(o1.w + 0.4), 0.0, 0.45);
  let guide = tanh(clamp(o2, vec4<f32>(-6.0), vec4<f32>(6.0)));
  let nextLat = tanh(clamp(o3, vec4<f32>(-6.0), vec4<f32>(6.0)));

  let c = vec2<i32>(i32(gid.x), i32(gid.y));
  textureStore(rrGiAoOut, c, vec4<f32>(rrGi, rrAo));
  textureStore(rrSsrOut, c, vec4<f32>(rrSsrRgb, rrSsrW));
  textureStore(guideOut, c, guide);
  textureStore(nextLatentOut, c, nextLat);
}
`;
}

function buildDecSynthWgsl(usesF16: boolean): string {
  const Q_S1 = NDS2_OFF.W_SYNTH1 >> 3;
  const Q_BS1 = NDS2_OFF.B_SYNTH1 >> 3;
  const Q_S2 = NDS2_OFF.W_SYNTH2 >> 3;
  const Q_TAIL = NDS2_OFF.B_TAIL >> 3;
  return `
${buildCommonWgsl(usesF16)}
@group(0) @binding(0) var rrGiAoTex: texture_2d<f32>;
@group(0) @binding(1) var rrSsrTex: texture_2d<f32>;
@group(0) @binding(2) var guideTex: texture_2d<f32>;
@group(0) @binding(3) var linearSampler: sampler;
@group(0) @binding(4) var inputTex: texture_2d<f32>;
@group(0) @binding(5) var albedoTex: texture_2d<f32>;
@group(0) @binding(6) var depthTex: texture_depth_2d;
@group(0) @binding(7) var mrTex: texture_2d<f32>;
@group(0) @binding(8) var revealageTex: texture_2d<f32>;
@group(0) @binding(9) var<uniform> weights: array<vec4<u32>, ${UNIFORM_VEC4_COUNT}>;
@group(0) @binding(10) var outTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(11) var<uniform> params: Params;

var<workgroup> rgbTile: array<F4, 324>;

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
  let bx = i32(wgid.x * 16u) - 1; let by = i32(wgid.y * 16u) - 1;
  var t = i32(lidx);
  while (t < 324) {
    let ty = t / 18; let tx = t - ty * 18;
    let cx = clamp(bx + tx, 0, i32(params.w) - 1);
    let cy = clamp(by + ty, 0, i32(params.h) - 1);
    let raw = clean3(textureLoad(inputTex, vec2<i32>(cx, cy), 0).rgb, 0.0, 1.0);
    let enc = sqrt(raw);
    let lum = dot(enc, vec3<f32>(0.2126, 0.7152, 0.0722));
    rgbTile[t] = F4(F(enc.r), F(enc.g), F(enc.b), F(lum));
    t += 256;
  }
  workgroupBarrier();
  if (gid.x >= params.w || gid.y >= params.h) { return; }

  let c = vec2<i32>(i32(gid.x), i32(gid.y));
  let uv = (vec2<f32>(f32(gid.x), f32(gid.y)) + 0.5) / vec2<f32>(f32(params.w), f32(params.h));
  let ri = (i32(lid.y) + 1) * 18 + (i32(lid.x) + 1);
  let tC = rgbTile[ri];
  let tL = rgbTile[ri - 1]; let tR = rgbTile[ri + 1];
  let tU = rgbTile[ri - 18]; let tD = rgbTile[ri + 18];
  let mean9 = (tC.xyz + tL.xyz + tR.xyz + tU.xyz + tD.xyz + rgbTile[ri - 19].xyz + rgbTile[ri - 17].xyz + rgbTile[ri + 17].xyz + rgbTile[ri + 19].xyz) * F(1.0 / 9.0);
  let detailRgb = tC.xyz - mean9;
  let edgeX = (tR.w - tL.w) * F(0.5);
  let edgeY = (tD.w - tU.w) * F(0.5);

  let inSample = textureLoad(inputTex, c, 0);
  let directLin = select(vec3<f32>(0.0), inSample.rgb, inSample.rgb == inSample.rgb);

  let rrGiAo = textureSampleLevel(rrGiAoTex, linearSampler, uv, 0.0);
  let rrSsr = textureSampleLevel(rrSsrTex, linearSampler, uv, 0.0);
  let guide = textureSampleLevel(guideTex, linearSampler, uv, 0.0);

  let ds = textureDimensions(depthTex);
  let rawD = textureLoad(depthTex, vec2<i32>(clamp(i32(uv.x * f32(ds.x)), 0, i32(ds.x) - 1), clamp(i32(uv.y * f32(ds.y)), 0, i32(ds.y) - 1)), 0);
  let isHull = 1.0 - smoothstep(0.9985, 0.9998, select(1.0, rawD, rawD == rawD));
  let alb = clean3(textureSampleLevel(albedoTex, linearSampler, uv, 0.0).rgb, 0.0, 1.0);
  let ms = textureDimensions(mrTex);
  let mr = textureLoad(mrTex, vec2<i32>(clamp(i32(uv.x * f32(ms.x)), 0, i32(ms.x) - 1), clamp(i32(uv.y * f32(ms.y)), 0, i32(ms.y) - 1)), 0).rg;
  let rough = clamp(select(0.5, mr.x, mr.x == mr.x), 0.04, 1.0);

  let aoMix = mix(1.0, clamp(rrGiAo.a, 0.55, 1.0), isHull);
  let giIrr = clamp(rrGiAo.rgb, vec3<f32>(0.0), vec3<f32>(2.5));
  let gi1 = alb * giIrr;
  let giBounce = (gi1 + alb * gi1 * 0.45) * isHull;
  var remod = max(directLin, vec3<f32>(0.0)) * aoMix + giBounce;
  let ssrLum = dot(rrSsr.rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
  remod = mix(remod, clamp(rrSsr.rgb, vec3<f32>(0.0), vec3<f32>(8.0)), clamp(rrSsr.a, 0.0, 0.45) * isHull);

  let hdrExcess = max(remod - vec3<f32>(1.0), vec3<f32>(0.0));
  let remodEnc = sqrt(clamp(remod, vec3<f32>(0.0), vec3<f32>(1.0)));

  let v0 = F4(guide);
  let v1 = F4(F(isHull), F(rrGiAo.a), F(min(ssrLum, 4.0) * 0.25), F(rough));
  let v2 = F4(F(remodEnc.r), F(remodEnc.g), F(remodEnc.b), detailRgb.x);
  let v3 = F4(detailRgb.y, detailRgb.z, edgeX, edgeY);

  let sb0 = weights[${Q_BS1}u]; let sb1 = weights[${Q_BS1 + 1}u];
  let h0 = siluF4(unpackLo(sb0) + F4(s1Dot(0u,v0,v1,v2,v3), s1Dot(1u,v0,v1,v2,v3), s1Dot(2u,v0,v1,v2,v3), s1Dot(3u,v0,v1,v2,v3)));
  let h1 = siluF4(unpackHi(sb0) + F4(s1Dot(4u,v0,v1,v2,v3), s1Dot(5u,v0,v1,v2,v3), s1Dot(6u,v0,v1,v2,v3), s1Dot(7u,v0,v1,v2,v3)));
  let h2 = siluF4(unpackLo(sb1) + F4(s1Dot(8u,v0,v1,v2,v3), s1Dot(9u,v0,v1,v2,v3), s1Dot(10u,v0,v1,v2,v3), s1Dot(11u,v0,v1,v2,v3)));
  let h3 = siluF4(unpackHi(sb1) + F4(s1Dot(12u,v0,v1,v2,v3), s1Dot(13u,v0,v1,v2,v3), s1Dot(14u,v0,v1,v2,v3), s1Dot(15u,v0,v1,v2,v3)));

  let bTail = unpackLo32(weights[${Q_TAIL}u]);
  let acc = vec3<f32>(
    bTail.y + f32(s2Dot(0u,h0,h1,h2,h3)),
    bTail.z + f32(s2Dot(1u,h0,h1,h2,h3)),
    bTail.w + f32(s2Dot(2u,h0,h1,h2,h3)),
  );

  let rs = textureDimensions(revealageTex);
  let rx = clamp(i32(uv.x * f32(rs.x)), 0, i32(rs.x) - 1);
  let ry = clamp(i32(uv.y * f32(rs.y)), 0, i32(rs.y) - 1);
  let rev = clamp(textureLoad(revealageTex, vec2<i32>(rx, ry), 0).r, 0.25, 1.0);
  let mask = mix(1.0, rev, params.reactive);

  let delta = tanh(clamp(acc, vec3<f32>(-6.0), vec3<f32>(6.0))) * (0.55 * params.styleGain * mask);
  let outEnc = clamp(remodEnc + delta, vec3<f32>(0.0), vec3<f32>(1.0));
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
  if (!device) throw new Error("CDI-nDLSS 2.2 requires an initialized WebGPU device");

  const GPU_BUFFER_USAGE = (globalThis as any).GPUBufferUsage;
  const GPU_TEX_USAGE = (globalThis as any).GPUTextureUsage;
  const usesF16 = Boolean(options?.enableF16 && device.features?.has?.("shader-f16"));

  let w = Math.max(1, Math.round(width));
  let h = Math.max(1, Math.round(height));
  let hw = Math.max(1, Math.ceil(w / 2));
  let hh = Math.max(1, Math.ceil(h / 2));
  let qw = Math.max(1, Math.ceil(hw / 2));
  let qh = Math.max(1, Math.ceil(hh / 2));

  const outputTexture = new StorageTexture(w, h);
  outputTexture.format = RGBAFormat;
  outputTexture.type = HalfFloatType;
  outputTexture.minFilter = LinearFilter;
  outputTexture.magFilter = LinearFilter;
  outputTexture.colorSpace = NoColorSpace;
  outputTexture.generateMipmaps = false;
  await renderer.initTextureAsync(outputTexture);

  const fallbackBlackGpu = device.createTexture({ size: [1, 1, 1], format: "rgba16float", usage: GPU_TEX_USAGE.TEXTURE_BINDING | GPU_TEX_USAGE.COPY_DST });
  const fallbackWhiteGpu = device.createTexture({ size: [1, 1, 1], format: "rgba8unorm", usage: GPU_TEX_USAGE.TEXTURE_BINDING | GPU_TEX_USAGE.COPY_DST });
  device.queue.writeTexture({ texture: fallbackWhiteGpu }, new Uint8Array([255, 255, 255, 255]), { bytesPerRow: 4 }, [1, 1, 1]);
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

  const linearSampler = device.createSampler({
    magFilter: "linear",
    minFilter: "linear",
    addressModeU: "clamp-to-edge",
    addressModeV: "clamp-to-edge",
  });

  const weightsBuf = device.createBuffer({
    size: UNIFORM_VEC4_COUNT * 16,
    usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
  });
  device.queue.writeBuffer(weightsBuf, 0, buildFallbackWeightsU16());
  const paramsBuf = device.createBuffer({ size: 64, usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST });

  const makePipeline = (code: string) =>
    device.createComputePipelineAsync({ layout: "auto", compute: { module: device.createShaderModule({ code }), entryPoint: "main" } });

  const [pTaau, pEnc, pR1a, pDown4, pQ1a, pQ1b, pSeSum, pSeMlp, pUpFuse, pDecSynth] = await Promise.all([
    makePipeline(buildNeuralTaauWgsl(usesF16)),
    makePipeline(buildEncHalfWgsl(usesF16)),
    makePipeline(buildR1aWgsl(usesF16)),
    makePipeline(buildDown4Wgsl(usesF16)),
    makePipeline(buildQDwSep24Wgsl(usesF16, NDS2_OFF.W_Q1A_DW, NDS2_OFF.B_Q1A_DW, NDS2_OFF.W_Q1A_PW, NDS2_OFF.B_Q1A_PW, 1, true, false)),
    makePipeline(buildQDwSep24Wgsl(usesF16, NDS2_OFF.W_Q1B_DW, NDS2_OFF.B_Q1B_DW, NDS2_OFF.W_Q1B_PW, NDS2_OFF.B_Q1B_PW, 2, false, true)),
    makePipeline(SE_SUM_WGSL),
    makePipeline(SE_MLP_WGSL),
    makePipeline(buildUpFuseWgsl(usesF16)),
    makePipeline(buildDecSynthWgsl(usesF16)),
  ]);

  let bufH0: any = null, bufH1: any = null, bufQ0: any = null, bufQT: any = null, bufQ1: any = null;
  let rrGiAoTex: any = null, rrSsrTex: any = null, guideTex: any = null;
  let latentA: any = null, latentB: any = null;
  let latentAView: any = null, latentBView: any = null;
  let rrGiAoView: any = null, rrSsrView: any = null, guideView: any = null;
  let accumA: any = null, accumB: any = null;
  let accumAView: any = null, accumBView: any = null;
  let pingPong = 0;
  let pendingCut = true;
  let hasHistory = false;

  const bufSePartials = device.createBuffer({ size: SE_MAX_GROUPS * 24 * 4, usage: GPU_BUFFER_USAGE.STORAGE });
  const bufSeScale = device.createBuffer({ size: 24 * 4, usage: GPU_BUFFER_USAGE.STORAGE });

  let bgR1a: any = null, bgDown4: any = null, bgQ1a: any = null, bgQ1b: any = null, bgSeSum: any = null, bgSeMlp: any = null;
  let cachedTaauKey: any = null, cachedBgTaauA: any = null, cachedBgTaauB: any = null;
  let cachedEncKey: any = null, cachedBgEncA: any = null, cachedBgEncB: any = null;
  let cachedUpKey: any = null, cachedBgUpA: any = null, cachedBgUpB: any = null;
  let cachedDecKey: any = null, cachedBgDec: any = null;

  const makeTex = (tw: number, th: number) => device.createTexture({
    size: [tw, th, 1],
    format: "rgba16float",
    usage: GPU_TEX_USAGE.TEXTURE_BINDING | GPU_TEX_USAGE.STORAGE_BINDING,
  });

  const allocScratch = () => {
    bufH0?.destroy(); bufH1?.destroy(); bufQ0?.destroy(); bufQT?.destroy(); bufQ1?.destroy();
    rrGiAoTex?.destroy(); rrSsrTex?.destroy(); guideTex?.destroy();
    latentA?.destroy(); latentB?.destroy(); accumA?.destroy(); accumB?.destroy();

    const halfBytes = Math.max(64, hw * hh * 2 * 16);
    const qBytes = Math.max(96, qw * qh * 3 * 16);
    bufH0 = device.createBuffer({ size: halfBytes, usage: GPU_BUFFER_USAGE.STORAGE });
    bufH1 = device.createBuffer({ size: halfBytes, usage: GPU_BUFFER_USAGE.STORAGE });
    bufQ0 = device.createBuffer({ size: qBytes, usage: GPU_BUFFER_USAGE.STORAGE });
    bufQT = device.createBuffer({ size: qBytes, usage: GPU_BUFFER_USAGE.STORAGE });
    bufQ1 = device.createBuffer({ size: qBytes, usage: GPU_BUFFER_USAGE.STORAGE });

    rrGiAoTex = makeTex(hw, hh); rrGiAoView = rrGiAoTex.createView();
    rrSsrTex = makeTex(hw, hh); rrSsrView = rrSsrTex.createView();
    guideTex = makeTex(hw, hh); guideView = guideTex.createView();
    latentA = makeTex(hw, hh); latentAView = latentA.createView();
    latentB = makeTex(hw, hh); latentBView = latentB.createView();
    accumA = makeTex(w, h); accumAView = accumA.createView();
    accumB = makeTex(w, h); accumBView = accumB.createView();
    hasHistory = false;
    pendingCut = true;

    bgR1a = device.createBindGroup({
      layout: pR1a.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: bufH0 } },
        { binding: 1, resource: { buffer: weightsBuf } },
        { binding: 2, resource: { buffer: bufH1 } },
        { binding: 3, resource: { buffer: paramsBuf } },
      ],
    });
    bgDown4 = device.createBindGroup({
      layout: pDown4.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: bufH1 } },
        { binding: 1, resource: { buffer: weightsBuf } },
        { binding: 2, resource: { buffer: bufQ0 } },
        { binding: 3, resource: { buffer: paramsBuf } },
      ],
    });
    bgQ1a = device.createBindGroup({
      layout: pQ1a.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: bufQ0 } },
        { binding: 2, resource: { buffer: weightsBuf } },
        { binding: 3, resource: { buffer: bufQT } },
        { binding: 4, resource: { buffer: paramsBuf } },
      ],
    });
    bgQ1b = device.createBindGroup({
      layout: pQ1b.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: bufQT } },
        { binding: 1, resource: { buffer: bufQ0 } },
        { binding: 2, resource: { buffer: weightsBuf } },
        { binding: 3, resource: { buffer: bufQ1 } },
        { binding: 4, resource: { buffer: paramsBuf } },
      ],
    });
    bgSeSum = device.createBindGroup({
      layout: pSeSum.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: bufQ1 } },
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
    cachedTaauKey = null; cachedBgTaauA = null; cachedBgTaauB = null;
    cachedEncKey = null; cachedBgEncA = null; cachedBgEncB = null;
    cachedUpKey = null; cachedBgUpA = null; cachedBgUpB = null;
    cachedDecKey = null; cachedBgDec = null;
  };
  allocScratch();

  let weightsLoaded = false;
  let weightsSource: "trained-f16-bin" | "fallback-identity" = "fallback-identity";
  let meta: CdiNdlss2Meta | null = null;
  let disposed = false;

  void (async () => {
    try {
      const [binRes, metaRes] = await Promise.all([
        fetch("./models/cdi-ndlss2-f16.bin"),
        fetch("./models/cdi-ndlss2-meta.json").catch(() => null),
      ]);
      if (disposed || !binRes.ok) return;
      const parsed = parseNds2V5Bin(await binRes.arrayBuffer());
      if (!parsed || disposed) return;
      device.queue.writeBuffer(weightsBuf, 0, parsed);
      weightsLoaded = true;
      weightsSource = "trained-f16-bin";
      if (metaRes?.ok) meta = (await metaRes.json()) as CdiNdlss2Meta;
    } catch { /* keep fallback */ }
  })();

  const paramsView = new ArrayBuffer(64);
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
    notifySceneCut() { pendingCut = true; },
    setWeightsOverride(weights: Float32Array) {
      if (weights.length !== CDI_NDLSS2_PARAM_COUNT) return;
      const u16 = new Uint16Array(UNIFORM_VEC4_COUNT * 8);
      for (let i = 0; i < CDI_NDLSS2_PARAM_COUNT; i++) u16[i] = f32ToF16(weights[i]);
      device.queue.writeBuffer(weightsBuf, 0, u16);
      weightsLoaded = true;
      weightsSource = "trained-f16-bin";
      pendingCut = true;
    },
    async resize(nextW: number, nextH: number) {
      const nw = Math.max(1, Math.round(nextW));
      const nh = Math.max(1, Math.round(nextH));
      if (nw === w && nh === h) return;
      w = nw; h = nh;
      hw = Math.max(1, Math.ceil(w / 2));
      hh = Math.max(1, Math.ceil(h / 2));
      qw = Math.max(1, Math.ceil(hw / 2));
      qh = Math.max(1, Math.ceil(hh / 2));
      outputTexture.setSize(w, h, 1);
      outputTexture.needsUpdate = true;
      await renderer.initTextureAsync(outputTexture);
      allocScratch();
    },
    dispatch(inputs) {
      if (disposed || !inputs.inputGpuTex) return false;
      const outGpuTex = backend.get(outputTexture)?.texture;
      if (!outGpuTex) return false;

      const inTex = inputs.inputGpuTex;
      const giTex = inputs.rawGiGpuTex ?? fallbackBlackGpu;
      const aoTex = inputs.rawAoGpuTex ?? fallbackWhiteGpu;
      const ssrTex = inputs.rawSsrGpuTex ?? fallbackBlackGpu;
      const albTex = inputs.albedoGpuTex ?? fallbackBlackGpu;
      const dTex = inputs.depthGpuTex ?? fallbackDepthGpu;
      const nTex = inputs.normalGpuTex ?? fallbackBlackGpu;
      const mrTex = inputs.metalRoughGpuTex ?? fallbackBlackGpu;
      const vTex = inputs.velGpuTex ?? fallbackBlackGpu;
      const rTex = inputs.revealageGpuTex ?? fallbackWhiteGpu;
      const useNeuralTaau = Boolean(inputs.neuralTaauEnabled);

      const isCut = pendingCut || inputs.cameraCut || !hasHistory;
      pendingCut = false;

      const seGroups = Math.min(SE_MAX_GROUPS, Math.max(1, Math.ceil((qw * qh) / 256)));
      paramsU32[0] = w; paramsU32[1] = h; paramsU32[2] = hw; paramsU32[3] = hh;
      paramsU32[4] = qw; paramsU32[5] = qh; paramsU32[6] = seGroups; paramsU32[7] = isCut ? 1 : 0;
      paramsF32[8] = Math.max(0.01, inputs.nearPlane);
      paramsF32[9] = Math.max(inputs.nearPlane + 1, inputs.farPlane);
      paramsF32[10] = Math.max(0, Math.min(1, inputs.reactiveStrength));
      paramsF32[11] = Math.max(0.1, Math.min(1.5, inputs.styleGain));
      paramsF32[12] = inputs.jitterX ?? 0;
      paramsF32[13] = inputs.jitterY ?? 0;
      paramsF32[14] = inputs.internalScale ?? 0.62;
      paramsF32[15] = useNeuralTaau ? 1.0 : 0.0;
      device.queue.writeBuffer(paramsBuf, 0, paramsView);

      if (useNeuralTaau) {
        if (!cachedTaauKey || cachedTaauKey.inTex !== inTex || cachedTaauKey.vTex !== vTex || cachedTaauKey.dTex !== dTex || cachedTaauKey.mrTex !== mrTex) {
          cachedTaauKey = { inTex, vTex, dTex, mrTex };
          const makeTaauBg = (prevView: any, curView: any) => device.createBindGroup({
            layout: pTaau.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: inTex.createView() },
              { binding: 1, resource: prevView },
              { binding: 2, resource: vTex.createView() },
              { binding: 3, resource: dTex.createView({ aspect: "depth-only" }) },
              { binding: 4, resource: mrTex.createView() },
              { binding: 5, resource: linearSampler },
              { binding: 6, resource: { buffer: weightsBuf } },
              { binding: 7, resource: curView },
              { binding: 8, resource: { buffer: paramsBuf } },
            ],
          });
          cachedBgTaauA = makeTaauBg(accumAView, accumBView);
          cachedBgTaauB = makeTaauBg(accumBView, accumAView);
        }
      }

      const effInA = useNeuralTaau ? accumB : inTex;
      const effInB = useNeuralTaau ? accumA : inTex;
      const effInViewA = useNeuralTaau ? accumBView : inTex.createView();
      const effInViewB = useNeuralTaau ? accumAView : inTex.createView();

      if (
        !cachedEncKey || cachedEncKey.taau !== useNeuralTaau || cachedEncKey.inTex !== inTex ||
        cachedEncKey.giTex !== giTex || cachedEncKey.aoTex !== aoTex || cachedEncKey.ssrTex !== ssrTex ||
        cachedEncKey.albTex !== albTex || cachedEncKey.dTex !== dTex || cachedEncKey.nTex !== nTex ||
        cachedEncKey.mrTex !== mrTex || cachedEncKey.vTex !== vTex
      ) {
        cachedEncKey = { taau: useNeuralTaau, inTex, giTex, aoTex, ssrTex, albTex, dTex, nTex, mrTex, vTex };
        const makeEncBg = (rgbView: any, prevLatView: any) => device.createBindGroup({
          layout: pEnc.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: rgbView },
            { binding: 1, resource: giTex.createView() },
            { binding: 2, resource: aoTex.createView() },
            { binding: 3, resource: ssrTex.createView() },
            { binding: 4, resource: albTex.createView() },
            { binding: 5, resource: dTex.createView({ aspect: "depth-only" }) },
            { binding: 6, resource: nTex.createView() },
            { binding: 7, resource: mrTex.createView() },
            { binding: 8, resource: vTex.createView() },
            { binding: 9, resource: prevLatView },
            { binding: 10, resource: linearSampler },
            { binding: 11, resource: { buffer: weightsBuf } },
            { binding: 12, resource: { buffer: bufH0 } },
            { binding: 13, resource: { buffer: paramsBuf } },
          ],
        });
        cachedBgEncA = makeEncBg(effInViewA, latentAView);
        cachedBgEncB = makeEncBg(effInViewB, latentBView);
      }

      if (!cachedUpKey || cachedUpKey.giTex !== giTex || cachedUpKey.aoTex !== aoTex || cachedUpKey.ssrTex !== ssrTex) {
        cachedUpKey = { giTex, aoTex, ssrTex };
        const makeUpBg = (nextLatView: any) => device.createBindGroup({
          layout: pUpFuse.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: bufQ1 } },
            { binding: 1, resource: { buffer: bufH1 } },
            { binding: 2, resource: { buffer: bufSeScale } },
            { binding: 3, resource: giTex.createView() },
            { binding: 4, resource: aoTex.createView() },
            { binding: 5, resource: ssrTex.createView() },
            { binding: 6, resource: linearSampler },
            { binding: 7, resource: { buffer: weightsBuf } },
            { binding: 8, resource: rrGiAoView },
            { binding: 9, resource: rrSsrView },
            { binding: 10, resource: guideView },
            { binding: 11, resource: nextLatView },
            { binding: 12, resource: { buffer: paramsBuf } },
          ],
        });
        cachedBgUpA = makeUpBg(latentBView);
        cachedBgUpB = makeUpBg(latentAView);
      }

      const activeDecIn = pingPong === 0 ? effInA : effInB;
      if (
        !cachedDecKey || cachedDecKey.taau !== useNeuralTaau || cachedDecKey.inTex !== inTex ||
        cachedDecKey.albTex !== albTex || cachedDecKey.dTex !== dTex || cachedDecKey.mrTex !== mrTex ||
        cachedDecKey.rTex !== rTex || cachedDecKey.outTex !== outGpuTex
      ) {
        cachedDecKey = { taau: useNeuralTaau, inTex, albTex, dTex, mrTex, rTex, outTex: outGpuTex };
        const makeDecBg = (rgbView: any) => device.createBindGroup({
          layout: pDecSynth.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: rrGiAoView },
            { binding: 1, resource: rrSsrView },
            { binding: 2, resource: guideView },
            { binding: 3, resource: linearSampler },
            { binding: 4, resource: rgbView },
            { binding: 5, resource: albTex.createView() },
            { binding: 6, resource: dTex.createView({ aspect: "depth-only" }) },
            { binding: 7, resource: mrTex.createView() },
            { binding: 8, resource: rTex.createView() },
            { binding: 9, resource: { buffer: weightsBuf } },
            { binding: 10, resource: outGpuTex.createView() },
            { binding: 11, resource: { buffer: paramsBuf } },
          ],
        });
        cachedBgDec = [makeDecBg(effInViewA), makeDecBg(effInViewB)];
      }
      void activeDecIn;

      const bgTaau = pingPong === 0 ? cachedBgTaauA : cachedBgTaauB;
      const bgEnc = pingPong === 0 ? cachedBgEncA : cachedBgEncB;
      const bgUp = pingPong === 0 ? cachedBgUpA : cachedBgUpB;
      const bgDec = cachedBgDec[pingPong];
      pingPong = 1 - pingPong;

      const gx16 = Math.ceil(w / 16), gy16 = Math.ceil(h / 16);
      const hgx16 = Math.ceil(hw / 16), hgy16 = Math.ceil(hh / 16);
      const hgx8 = Math.ceil(hw / 8), hgy8 = Math.ceil(hh / 8);
      const qgx8 = Math.ceil(qw / 8), qgy8 = Math.ceil(qh / 8);

      const enc = device.createCommandEncoder({ label: "cdi-ndlss22-v5-f16" });
      const pt = inputs.passTimer;
      const runPass = (pipeline: any, bg: any, x: number, y = 1, z = 1, first = false, last = false) => {
        let tw: any = undefined;
        if (pt) {
          if (first && last) tw = { querySet: pt.querySet, beginningOfPassWriteIndex: pt.beginIndex, endOfPassWriteIndex: pt.endIndex };
          else if (first) tw = { querySet: pt.querySet, beginningOfPassWriteIndex: pt.beginIndex };
          else if (last) tw = { querySet: pt.querySet, endOfPassWriteIndex: pt.endIndex };
        }
        const cp = tw ? enc.beginComputePass({ timestampWrites: tw }) : enc.beginComputePass();
        cp.setPipeline(pipeline); cp.setBindGroup(0, bg); cp.dispatchWorkgroups(x, y, z); cp.end();
      };

      if (useNeuralTaau) {
        runPass(pTaau, bgTaau, gx16, gy16, 1, true, false);
        runPass(pEnc, bgEnc, hgx16, hgy16, 1);
      } else {
        runPass(pEnc, bgEnc, hgx16, hgy16, 1, true, false);
      }
      runPass(pR1a, bgR1a, hgx8, hgy8, 1);
      runPass(pDown4, bgDown4, qgx8, qgy8, 1);
      runPass(pQ1a, bgQ1a, qgx8, qgy8, 1);
      runPass(pQ1b, bgQ1b, qgx8, qgy8, 1);
      runPass(pSeSum, bgSeSum, seGroups);
      runPass(pSeMlp, bgSeMlp, 1);
      runPass(pUpFuse, bgUp, hgx16, hgy16, 1);
      runPass(pDecSynth, bgDec, gx16, gy16, 1, false, true);

      if (pt) pt.commit(enc);
      device.queue.submit([enc.finish()]);
      hasHistory = true;
      return true;
    },
    dispose() {
      disposed = true;
      bufH0?.destroy(); bufH1?.destroy(); bufQ0?.destroy(); bufQT?.destroy(); bufQ1?.destroy();
      rrGiAoTex?.destroy(); rrSsrTex?.destroy(); guideTex?.destroy();
      latentA?.destroy(); latentB?.destroy(); accumA?.destroy(); accumB?.destroy();
      bufSePartials.destroy(); bufSeScale.destroy();
      weightsBuf.destroy(); paramsBuf.destroy();
      fallbackBlackGpu.destroy(); fallbackWhiteGpu.destroy(); fallbackDepthGpu.destroy();
      outputTexture.dispose();
    },
  };
}
