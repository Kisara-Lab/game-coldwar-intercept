import {
  HalfFloatType,
  LinearFilter,
  NoColorSpace,
  RGBAFormat,
  StorageTexture,
  type WebGPURenderer,
} from "three/webgpu";
import type { CdiNdlssFgMode } from "../ui/settings";
import type { GpuTimestampPassHook } from "./webgpu-profiler";

export function fgModeToMultiplier(mode: CdiNdlssFgMode): number {
  if (mode === "4x") return 4;
  if (mode === "3x") return 3;
  if (mode === "2x") return 2;
  return 1;
}

export const NFG1_PARAM_COUNT = 1600;
const NFG1_VEC4_COUNT = 200; // 200 * 8 = 1600 FP16 elements (3,200 B uniform constant buffer)
const NFG1_OFF = {
  W_ENC: 0,     B_ENC: 256,
  W_D1_DW: 272, B_D1_DW: 416, W_D1_PW: 432, B_D1_PW: 688,
  W_D2_DW: 704, B_D2_DW: 848, W_D2_PW: 864, B_D2_PW: 1120,
  W_FLOW: 1136, B_FLOW: 1264,
  W_SYN1: 1272, B_SYN1: 1528,
  W_SYN2: 1544, B_SYN2: 1592,
} as const;

export interface WebGpuCdiNdlssFgRuntime {
  readonly frameCurTexture: StorageTexture;
  readonly fgOutputTexture: StorageTexture;
  readonly width: number;
  readonly height: number;
  readonly hasHistory: boolean;
  readonly cutsCount: number;
  readonly generatedFrames: number;
  readonly realFrames: number;
  readonly flowScale: number;
  readonly backend: "neural-nfg1" | "classic";
  notifySceneCut(): void;
  resize(width: number, height: number): Promise<void>;
  processRealFrame(
    colorGpuTex: any,
    depthGpuTex: any | null,
    velocityGpuTex: any | null,
    revealageGpuTex: any | null,
    cameraCutDetected: boolean,
    passTimer?: GpuTimestampPassHook | null,
    firstInterpT?: number,
  ): { isCut: boolean; usedInterpolation: boolean };
  renderInterpolatedSubframe(
    interpT: number,
    revealageGpuTex: any | null,
    passTimer?: GpuTimestampPassHook | null,
  ): boolean;
  markGeneratedPresented(): void;
  dispose(): void;
}

function parseNfg1Bin(buf: ArrayBuffer): Uint16Array | null {
  if (buf.byteLength < 32) return null;
  const dv = new DataView(buf);
  if (dv.getUint8(0) !== 0x4e || dv.getUint8(1) !== 0x46 || dv.getUint8(2) !== 0x47 || dv.getUint8(3) !== 0x31) {
    return null;
  }
  const version = dv.getUint16(4, true);
  const paramCount = dv.getUint32(16, true);
  if (version !== 1 || paramCount !== NFG1_PARAM_COUNT || buf.byteLength < 32 + paramCount * 2) return null;
  const out = new Uint16Array(NFG1_VEC4_COUNT * 8);
  for (let i = 0; i < paramCount; i++) out[i] = dv.getUint16(32 + i * 2, true);
  return out;
}

const copyFrameWgsl = `
struct Params { width: u32, height: u32, mode: u32, pad: u32 };
@group(0) @binding(0) var srcColor: texture_2d<f32>;
@group(0) @binding(1) var dstColor: texture_storage_2d<rgba16float, write>;
@group(0) @binding(2) var srcDepth: texture_depth_2d;
@group(0) @binding(3) var dstDepth: texture_storage_2d<r32float, write>;
@group(0) @binding(4) var<uniform> params: Params;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= params.width || gid.y >= params.height) { return; }
  let c = vec2<i32>(i32(gid.x), i32(gid.y));
  let srcSize = textureDimensions(srcColor);
  let sx = min(i32(srcSize.x) - 1, i32((f32(gid.x) / f32(max(params.width, 1u))) * f32(srcSize.x)));
  let sy = min(i32(srcSize.y) - 1, i32((f32(gid.y) / f32(max(params.height, 1u))) * f32(srcSize.y)));
  textureStore(dstColor, c, textureLoad(srcColor, vec2<i32>(sx, sy), 0));
  let dSize = textureDimensions(srcDepth);
  let dx = min(i32(dSize.x) - 1, i32((f32(gid.x) / f32(max(params.width, 1u))) * f32(dSize.x)));
  let dy = min(i32(dSize.y) - 1, i32((f32(gid.y) / f32(max(params.height, 1u))) * f32(dSize.y)));
  textureStore(dstDepth, c, vec4<f32>(textureLoad(srcDepth, vec2<i32>(dx, dy), 0), 0.0, 0.0, 1.0));
}
`;

// Classic 1/2-res Forward-Backward optical-flow refinement (retained for ?mfgMode=classic A/B comparison)
const flowRefineHalfResWgsl = `
struct Params { width: u32, height: u32, flowW: u32, flowH: u32 };
@group(0) @binding(0) var prevColor: texture_2d<f32>;
@group(0) @binding(1) var curColor: texture_2d<f32>;
@group(0) @binding(2) var velTex: texture_2d<f32>;
@group(0) @binding(3) var curDepth: texture_2d<f32>;
@group(0) @binding(4) var flowOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var<uniform> params: Params;

fn luma(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }
fn loadPrevL(x: i32, y: i32) -> f32 { return luma(textureLoad(prevColor, vec2<i32>(clamp(x, 0, i32(params.width) - 1), clamp(y, 0, i32(params.height) - 1)), 0).rgb); }
fn loadCurL(x: i32, y: i32) -> f32 { return luma(textureLoad(curColor, vec2<i32>(clamp(x, 0, i32(params.width) - 1), clamp(y, 0, i32(params.height) - 1)), 0).rgb); }
fn loadCurD(x: i32, y: i32) -> f32 { return textureLoad(curDepth, vec2<i32>(clamp(x, 0, i32(params.width) - 1), clamp(y, 0, i32(params.height) - 1)), 0).r; }

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= params.flowW || gid.y >= params.flowH) { return; }
  let cx = min(i32(gid.x * 2u + 1u), i32(params.width) - 1);
  let cy = min(i32(gid.y * 2u + 1u), i32(params.height) - 1);
  let vSize = textureDimensions(velTex);
  let mvRaw = textureLoad(velTex, vec2<i32>(min(i32(vSize.x)-1, i32(f32(cx)/f32(max(params.width,1u))*f32(vSize.x))), min(i32(vSize.y)-1, i32(f32(cy)/f32(max(params.height,1u))*f32(vSize.y)))), 0).xy;
  let baseFlowPx = clamp(vec2<f32>(mvRaw.x * 0.5, -mvRaw.y * 0.5) * vec2<f32>(f32(params.width), f32(params.height)), vec2<f32>(-56.0), vec2<f32>(56.0));
  let curRef = loadCurL(cx, cy);
  let curL = loadCurL(cx-2, cy); let curR = loadCurL(cx+2, cy); let curD = loadCurL(cx, cy+2); let curU = loadCurL(cx, cy-2);
  var bestOff = vec2<f32>(0.0); var bestErr = 1e9;
  for (var oy = -2; oy <= 2; oy += 2) {
    for (var ox = -2; ox <= 2; ox += 2) {
      let sx = cx - i32(round(baseFlowPx.x)) + ox; let sy = cy - i32(round(baseFlowPx.y)) + oy;
      let err = abs(loadPrevL(sx,sy)-curRef) + (abs(loadPrevL(sx-2,sy)-curL)+abs(loadPrevL(sx+2,sy)-curR)+abs(loadPrevL(sx,sy+2)-curD)+abs(loadPrevL(sx,sy-2)-curU))*0.35 + f32(abs(ox)+abs(oy))*0.0035;
      if (err < bestErr) { bestErr = err; bestOff = vec2<f32>(-f32(ox), -f32(oy)); }
    }
  }
  let bwdFlowPx = clamp(baseFlowPx + bestOff, vec2<f32>(-56.0), vec2<f32>(56.0));
  let px = cx - i32(round(bwdFlowPx.x)); let py = cy - i32(round(bwdFlowPx.y));
  let prevRef = loadPrevL(px, py);
  var bestFwdPx = bwdFlowPx; var bestFwdErr = 1e9;
  for (var oy = -2; oy <= 2; oy += 2) {
    for (var ox = -2; ox <= 2; ox += 2) {
      let err = abs(loadCurL(px + i32(round(bwdFlowPx.x)) + ox, py + i32(round(bwdFlowPx.y)) + oy) - prevRef) + f32(abs(ox)+abs(oy))*0.004;
      if (err < bestFwdErr) { bestFwdErr = err; bestFwdPx = bwdFlowPx + vec2<f32>(f32(ox), f32(oy)); }
    }
  }
  let fbConf = clamp(1.0 - max(bestErr * 2.2, length(bwdFlowPx - bestFwdPx) * 0.22), 0.0, 1.0);
  let dC = loadCurD(cx, cy); var dMin = dC; var dMax = dC;
  for (var dy = -2; dy <= 2; dy += 2) { for (var dx = -2; dx <= 2; dx += 2) { let ds = loadCurD(cx+dx, cy+dy); dMin = min(dMin, ds); dMax = max(dMax, ds); } }
  let uvFlow = bwdFlowPx / vec2<f32>(f32(max(params.width, 1u)), f32(max(params.height, 1u)));
  textureStore(flowOut, vec2<i32>(i32(gid.x), i32(gid.y)), vec4<f32>(uvFlow, fbConf, smoothstep(0.0012, 0.009, dMax - dMin)));
}
`;

const warpInterpWgsl = `
struct Params { width: u32, height: u32, flowW: u32, flowH: u32, isCut: u32, interpT: f32, pad0: u32, pad1: u32 };
@group(0) @binding(0) var prevColor: texture_2d<f32>;
@group(0) @binding(1) var curColor: texture_2d<f32>;
@group(0) @binding(2) var prevDepth: texture_2d<f32>;
@group(0) @binding(3) var curDepth: texture_2d<f32>;
@group(0) @binding(4) var flowTex: texture_2d<f32>;
@group(0) @binding(5) var revealageTex: texture_2d<f32>;
@group(0) @binding(6) var outTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var<uniform> params: Params;

fn sampleColor(tex: texture_2d<f32>, uv: vec2<f32>) -> vec4<f32> {
  let sz = vec2<f32>(f32(params.width), f32(params.height));
  let p = clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)) * sz - vec2<f32>(0.5);
  let i0 = vec2<i32>(floor(p)); let f = fract(p); let m = vec2<i32>(i32(params.width)-1, i32(params.height)-1);
  return mix(mix(textureLoad(tex,clamp(i0,vec2<i32>(0),m),0), textureLoad(tex,clamp(i0+vec2<i32>(1,0),vec2<i32>(0),m),0), f.x),
             mix(textureLoad(tex,clamp(i0+vec2<i32>(0,1),vec2<i32>(0),m),0), textureLoad(tex,clamp(i0+vec2<i32>(1,1),vec2<i32>(0),m),0), f.x), f.y);
}
fn sampleD(tex: texture_2d<f32>, uv: vec2<f32>) -> f32 {
  let m = vec2<i32>(i32(params.width)-1, i32(params.height)-1);
  return textureLoad(tex, clamp(vec2<i32>(floor(clamp(uv,vec2<f32>(0.0),vec2<f32>(1.0))*vec2<f32>(f32(params.width),f32(params.height)))),vec2<i32>(0),m), 0).r;
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= params.width || gid.y >= params.height) { return; }
  let coord = vec2<i32>(i32(gid.x), i32(gid.y));
  let curDirect = textureLoad(curColor, coord, 0);
  if (params.isCut != 0u) { textureStore(outTex, coord, curDirect); return; }
  let t = clamp(params.interpT, 0.0, 1.0);
  let uv = (vec2<f32>(f32(gid.x)+0.5, f32(gid.y)+0.5)) / vec2<f32>(f32(params.width), f32(params.height));
  let fl = textureLoad(flowTex, vec2<i32>(clamp(i32(gid.x/2u),0,i32(params.flowW)-1), clamp(i32(gid.y/2u),0,i32(params.flowH)-1)), 0);
  let uvPrev = uv - fl.xy * t; let uvCur = uv + fl.xy * (1.0 - t);
  let prevIn = all(uvPrev >= vec2<f32>(0.0)) && all(uvPrev <= vec2<f32>(1.0));
  let curIn = all(uvCur >= vec2<f32>(0.0)) && all(uvCur <= vec2<f32>(1.0));
  let cPrev = sampleColor(prevColor, uvPrev); let cCur = sampleColor(curColor, uvCur);
  let dPrev = sampleD(prevDepth, uvPrev); let dCur = sampleD(curDepth, uvCur);
  let rs = textureDimensions(revealageTex);
  let reactive = clamp(1.0 - textureLoad(revealageTex, vec2<i32>(min(i32(rs.x)-1,i32(uv.x*f32(rs.x))), min(i32(rs.y)-1,i32(uv.y*f32(rs.y)))), 0).r, 0.0, 1.0);
  let edgeGuard = max(smoothstep(0.0020, 0.015, abs(dPrev-dCur)), fl.w * 0.85 * smoothstep(0.75, 0.25, fl.z));
  var wCur = mix(t, select(0.08, 0.94, dCur <= dPrev), edgeGuard);
  if (!prevIn && curIn) { wCur = 1.0; } else if (prevIn && !curIn) { wCur = 0.0; }
  textureStore(outTex, coord, vec4<f32>(mix(mix(cPrev, cCur, wCur), curDirect, clamp(max(reactive*0.88, (1.0-fl.z)*0.62*(0.4+0.6*fl.w)), 0.0, 1.0)).rgb, 1.0));
}
`;

// NFG1 v1 Neural MFG FP16 Compute Shaders
function nfgCommon(usesF16: boolean): string {
  const h = usesF16
    ? `enable f16; alias F = f16; alias F2 = vec2<f16>; alias F3 = vec3<f16>; alias F4 = vec4<f16>;
fn uLo(v: vec4<u32>) -> F4 { return F4(bitcast<F2>(v.x), bitcast<F2>(v.y)); }
fn uHi(v: vec4<u32>) -> F4 { return F4(bitcast<F2>(v.z), bitcast<F2>(v.w)); }
fn p8(a: F4, b: F4) -> vec4<u32> { return vec4<u32>(bitcast<u32>(a.xy), bitcast<u32>(a.zw), bitcast<u32>(b.xy), bitcast<u32>(b.zw)); }`
    : `alias F = f32; alias F2 = vec2<f32>; alias F3 = vec3<f32>; alias F4 = vec4<f32>;
fn uLo(v: vec4<u32>) -> F4 { return F4(unpack2x16float(v.x), unpack2x16float(v.y)); }
fn uHi(v: vec4<u32>) -> F4 { return F4(unpack2x16float(v.z), unpack2x16float(v.w)); }
fn p8(a: F4, b: F4) -> vec4<u32> { return vec4<u32>(pack2x16float(a.xy), pack2x16float(a.zw), pack2x16float(b.xy), pack2x16float(b.zw)); }`;
  return `${h}
fn silu4(v: F4) -> F4 { let c = clamp(v, F4(-10.0), F4(10.0)); return c / (F4(1.0) + exp(-c)); }
fn sig32(x: f32) -> f32 { return 1.0 / (1.0 + exp(-clamp(x, -14.0, 14.0))); }
fn clean3(v: vec3<f32>) -> vec3<f32> { return clamp(select(vec3<f32>(0.0), v, v == v), vec3<f32>(0.0), vec3<f32>(1.0)); }
fn uLo32(v: vec4<u32>) -> vec4<f32> { return vec4<f32>(unpack2x16float(v.x), unpack2x16float(v.y)); }
fn uHi32(v: vec4<u32>) -> vec4<f32> { return vec4<f32>(unpack2x16float(v.z), unpack2x16float(v.w)); }`;
}

function buildNfgEncWgsl(usesF16: boolean): string {
  const QW = NFG1_OFF.W_ENC >> 3; const QB = NFG1_OFF.B_ENC >> 3;
  return `${nfgCommon(usesF16)}
struct P { width: u32, height: u32, flowW: u32, flowH: u32 };
@group(0) @binding(0) var prevCol: texture_2d<f32>;
@group(0) @binding(1) var curCol: texture_2d<f32>;
@group(0) @binding(2) var velTex: texture_2d<f32>;
@group(0) @binding(3) var prevDepth: texture_2d<f32>;
@group(0) @binding(4) var curDepth: texture_2d<f32>;
@group(0) @binding(5) var samp: sampler;
@group(0) @binding(6) var<uniform> weights: array<vec4<u32>, ${NFG1_VEC4_COUNT}>;
@group(0) @binding(7) var<storage, read_write> h0Out: array<vec4<u32>>;
@group(0) @binding(8) var<uniform> p: P;
fn dot16(oc: u32, f0: F4, f1: F4, f2: F4, f3: F4) -> F {
  let q = ${QW}u + oc * 2u; let w0 = weights[q]; let w1 = weights[q+1u];
  return dot(uLo(w0),f0) + dot(uHi(w0),f1) + dot(uLo(w1),f2) + dot(uHi(w1),f3);
}
@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= p.flowW || gid.y >= p.flowH) { return; }
  let uv = (vec2<f32>(f32(gid.x), f32(gid.y)) + 0.5) / vec2<f32>(f32(p.flowW), f32(p.flowH));
  let pc = sqrt(clean3(textureSampleLevel(prevCol, samp, uv, 0.0).rgb));
  let cc = sqrt(clean3(textureSampleLevel(curCol, samp, uv, 0.0).rgb));
  let dc = cc - pc;
  let vs = textureDimensions(velTex);
  let mv = textureLoad(velTex, vec2<i32>(clamp(i32(uv.x*f32(vs.x)),0,i32(vs.x)-1), clamp(i32(uv.y*f32(vs.y)),0,i32(vs.y)-1)), 0).xy;
  let mvUv = clamp(vec2<f32>(select(0.0,mv.x,mv.x==mv.x)*0.5, -select(0.0,mv.y,mv.y==mv.y)*0.5), vec2<f32>(-0.08), vec2<f32>(0.08));
  let ds = textureDimensions(curDepth);
  let ix = clamp(i32(uv.x*f32(ds.x)),0,i32(ds.x)-1); let iy = clamp(i32(uv.y*f32(ds.y)),0,i32(ds.y)-1);
  let pd = clamp(textureLoad(prevDepth, vec2<i32>(ix, iy), 0).r, 0.0, 1.0);
  let cd = clamp(textureLoad(curDepth, vec2<i32>(ix, iy), 0).r, 0.0, 1.0);
  let dL = textureLoad(curDepth, vec2<i32>(max(0,ix-2), iy), 0).r;
  let dR = textureLoad(curDepth, vec2<i32>(min(i32(ds.x)-1,ix+2), iy), 0).r;
  let dEdge = clamp(abs(dR - dL) * 40.0, 0.0, 1.0);
  let f0 = F4(F(pc.r), F(pc.g), F(pc.b), F(cc.r));
  let f1 = F4(F(cc.g), F(cc.b), F(dc.r), F(dc.g));
  let f2 = F4(F(dc.b), F(mvUv.x * 12.0), F(mvUv.y * 12.0), F(pd));
  let f3 = F4(F(cd), F(clamp((cd - pd) * 20.0, -1.0, 1.0)), F(dEdge), F(0.0));
  let b0 = weights[${QB}u]; let b1 = weights[${QB+1}u];
  let idx = (gid.y * p.flowW + gid.x) * 2u;
  h0Out[idx] = p8(silu4(uLo(b0)+F4(dot16(0u,f0,f1,f2,f3),dot16(1u,f0,f1,f2,f3),dot16(2u,f0,f1,f2,f3),dot16(3u,f0,f1,f2,f3))),
                  silu4(uHi(b0)+F4(dot16(4u,f0,f1,f2,f3),dot16(5u,f0,f1,f2,f3),dot16(6u,f0,f1,f2,f3),dot16(7u,f0,f1,f2,f3))));
  h0Out[idx+1u] = p8(silu4(uLo(b1)+F4(dot16(8u,f0,f1,f2,f3),dot16(9u,f0,f1,f2,f3),dot16(10u,f0,f1,f2,f3),dot16(11u,f0,f1,f2,f3))),
                     silu4(uHi(b1)+F4(dot16(12u,f0,f1,f2,f3),dot16(13u,f0,f1,f2,f3),dot16(14u,f0,f1,f2,f3),dot16(15u,f0,f1,f2,f3))));
}`;
}

function buildNfgDwSepWgsl(usesF16: boolean, dwW: number, dwB: number, pwW: number, pwB: number, dil: number, useSilu: boolean, useRes: boolean): string {
  const tw = 8 + 2 * dil; const ta = tw * tw;
  const QDW = dwW >> 3; const QDWB = dwB >> 3; const QPW = pwW >> 3; const QPWB = pwB >> 3;
  return `${nfgCommon(usesF16)}
struct P { width: u32, height: u32, flowW: u32, flowH: u32 };
@group(0) @binding(0) var<storage, read> src: array<vec4<u32>>;
${useRes ? `@group(0) @binding(1) var<storage, read> res: array<vec4<u32>>;` : ""}
@group(0) @binding(2) var<uniform> weights: array<vec4<u32>, ${NFG1_VEC4_COUNT}>;
@group(0) @binding(3) var<storage, read_write> dst: array<vec4<u32>>;
@group(0) @binding(4) var<uniform> p: P;
var<workgroup> tile: array<vec4<u32>, ${ta * 2}>;
fn pd(oc: u32, d0: F4, d1: F4, d2: F4, d3: F4) -> F {
  let q = ${QPW}u + oc * 2u; let w0 = weights[q]; let w1 = weights[q+1u];
  return dot(uLo(w0),d0) + dot(uHi(w0),d1) + dot(uLo(w1),d2) + dot(uHi(w1),d3);
}
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>, @builtin(workgroup_id) wgid: vec3<u32>, @builtin(local_invocation_index) lidx: u32) {
  let mx = i32(p.flowW)-1; let my = i32(p.flowH)-1; let bx = i32(wgid.x*8u)-${dil}; let by = i32(wgid.y*8u)-${dil};
  var t = i32(lidx);
  while (t < ${ta}) {
    let ty = t/${tw}; let tx = t-ty*${tw};
    let si = (u32(clamp(by+ty,0,my))*p.flowW + u32(clamp(bx+tx,0,mx)))*2u;
    tile[u32(t)*2u] = src[si]; tile[u32(t)*2u+1u] = src[si+1u]; t += 64;
  }
  workgroupBarrier();
  if (gid.x >= p.flowW || gid.y >= p.flowH) { return; }
  let db0 = weights[${QDWB}u]; let db1 = weights[${QDWB+1}u];
  var d0 = uLo(db0); var d1 = uHi(db0); var d2 = uLo(db1); var d3 = uHi(db1);
  for (var ky = 0u; ky < 3u; ky++) { for (var kx = 0u; kx < 3u; kx++) {
    let si = u32((i32(lid.y)+i32(ky)*${dil})*${tw} + (i32(lid.x)+i32(kx)*${dil}))*2u;
    let kq = ${QDW}u + (ky*3u+kx)*2u; let w0 = weights[kq]; let w1 = weights[kq+1u];
    d0 += uLo(tile[si])*uLo(w0); d1 += uHi(tile[si])*uHi(w0); d2 += uLo(tile[si+1u])*uLo(w1); d3 += uHi(tile[si+1u])*uHi(w1);
  }}
  let pb0 = weights[${QPWB}u]; let pb1 = weights[${QPWB+1}u];
  var a0 = uLo(pb0)+F4(pd(0u,d0,d1,d2,d3),pd(1u,d0,d1,d2,d3),pd(2u,d0,d1,d2,d3),pd(3u,d0,d1,d2,d3));
  var a1 = uHi(pb0)+F4(pd(4u,d0,d1,d2,d3),pd(5u,d0,d1,d2,d3),pd(6u,d0,d1,d2,d3),pd(7u,d0,d1,d2,d3));
  var a2 = uLo(pb1)+F4(pd(8u,d0,d1,d2,d3),pd(9u,d0,d1,d2,d3),pd(10u,d0,d1,d2,d3),pd(11u,d0,d1,d2,d3));
  var a3 = uHi(pb1)+F4(pd(12u,d0,d1,d2,d3),pd(13u,d0,d1,d2,d3),pd(14u,d0,d1,d2,d3),pd(15u,d0,d1,d2,d3));
  ${useSilu ? `a0 = silu4(a0); a1 = silu4(a1); a2 = silu4(a2); a3 = silu4(a3);` : ""}
  let oi = (gid.y*p.flowW+gid.x)*2u;
  ${useRes ? `let r0 = res[oi]; let r1 = res[oi+1u]; a0 += uLo(r0); a1 += uHi(r0); a2 += uLo(r1); a3 += uHi(r1);` : ""}
  dst[oi] = p8(a0, a1); dst[oi+1u] = p8(a2, a3);
}`;
}

function buildNfgHeadWgsl(usesF16: boolean): string {
  const QF = NFG1_OFF.W_FLOW >> 3; const QBF = NFG1_OFF.B_FLOW >> 3;
  return `${nfgCommon(usesF16)}
struct P { width: u32, height: u32, flowW: u32, flowH: u32 };
@group(0) @binding(0) var<storage, read> src: array<vec4<u32>>;
@group(0) @binding(1) var velTex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> weights: array<vec4<u32>, ${NFG1_VEC4_COUNT}>;
@group(0) @binding(3) var flowOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var guideOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var<uniform> p: P;
fn hd(oc: u32, d0: F4, d1: F4, d2: F4, d3: F4) -> F {
  let q = ${QF}u + oc * 2u; let w0 = weights[q]; let w1 = weights[q+1u];
  return dot(uLo(w0),d0) + dot(uHi(w0),d1) + dot(uLo(w1),d2) + dot(uHi(w1),d3);
}
@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= p.flowW || gid.y >= p.flowH) { return; }
  let uv = (vec2<f32>(f32(gid.x), f32(gid.y)) + 0.5) / vec2<f32>(f32(p.flowW), f32(p.flowH));
  let vs = textureDimensions(velTex);
  let mv = textureLoad(velTex, vec2<i32>(clamp(i32(uv.x*f32(vs.x)),0,i32(vs.x)-1), clamp(i32(uv.y*f32(vs.y)),0,i32(vs.y)-1)), 0).xy;
  let baseUv = clamp(vec2<f32>(select(0.0,mv.x,mv.x==mv.x)*0.5, -select(0.0,mv.y,mv.y==mv.y)*0.5), vec2<f32>(-0.08), vec2<f32>(0.08));
  let si = (gid.y * p.flowW + gid.x) * 2u;
  let v0 = src[si]; let v1 = src[si+1u];
  let d0 = uLo(v0); let d1 = uHi(v0); let d2 = uLo(v1); let d3 = uHi(v1);
  let b0 = weights[${QBF}u];
  let o0 = vec4<f32>(uLo(b0) + F4(hd(0u,d0,d1,d2,d3), hd(1u,d0,d1,d2,d3), hd(2u,d0,d1,d2,d3), hd(3u,d0,d1,d2,d3)));
  let o1 = vec4<f32>(uHi(b0) + F4(hd(4u,d0,d1,d2,d3), hd(5u,d0,d1,d2,d3), hd(6u,d0,d1,d2,d3), hd(7u,d0,d1,d2,d3)));
  let deltaFlow = tanh(clamp(o0.xy, vec2<f32>(-6.0), vec2<f32>(6.0))) * 0.012;
  let flowUv = clamp(baseUv + deltaFlow, vec2<f32>(-0.08), vec2<f32>(0.08));
  let conf = sig32(o0.z + 1.2);
  let disocc = sig32(o0.w - 1.5);
  let c = vec2<i32>(i32(gid.x), i32(gid.y));
  textureStore(flowOut, c, vec4<f32>(flowUv, conf, disocc));
  textureStore(guideOut, c, tanh(clamp(o1, vec4<f32>(-6.0), vec4<f32>(6.0))));
}`;
}

function buildNfgWarpSynthWgsl(usesF16: boolean): string {
  const QS1 = NFG1_OFF.W_SYN1 >> 3; const QBS1 = NFG1_OFF.B_SYN1 >> 3;
  const QS2 = NFG1_OFF.W_SYN2 >> 3; const QBS2 = NFG1_OFF.B_SYN2 >> 3;
  return `${nfgCommon(usesF16)}
struct P { width: u32, height: u32, flowW: u32, flowH: u32, isCut: u32, interpT: f32, pad0: u32, pad1: u32 };
@group(0) @binding(0) var prevColor: texture_2d<f32>;
@group(0) @binding(1) var curColor: texture_2d<f32>;
@group(0) @binding(2) var prevDepth: texture_2d<f32>;
@group(0) @binding(3) var curDepth: texture_2d<f32>;
@group(0) @binding(4) var flowTex: texture_2d<f32>;
@group(0) @binding(5) var guideTex: texture_2d<f32>;
@group(0) @binding(6) var revTex: texture_2d<f32>;
@group(0) @binding(7) var samp: sampler;
@group(0) @binding(8) var<uniform> weights: array<vec4<u32>, ${NFG1_VEC4_COUNT}>;
@group(0) @binding(9) var outTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(10) var<uniform> p: P;
fn sampleDepth(tex: texture_2d<f32>, uv: vec2<f32>) -> f32 {
  let m = vec2<i32>(i32(p.width) - 1, i32(p.height) - 1);
  let c = clamp(vec2<i32>(floor(clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)) * vec2<f32>(f32(p.width), f32(p.height)))), vec2<i32>(0), m);
  return textureLoad(tex, c, 0).r;
}
fn s1d(oc: u32, v0: F4, v1: F4, v2: F4, v3: F4) -> F {
  let q = ${QS1}u + oc * 2u; let w0 = weights[q]; let w1 = weights[q+1u];
  return dot(uLo(w0),v0) + dot(uHi(w0),v1) + dot(uLo(w1),v2) + dot(uHi(w1),v3);
}
fn s2d(oc: u32, h0: F4, h1: F4, h2: F4, h3: F4) -> F {
  let q = ${QS2}u + oc * 2u; let w0 = weights[q]; let w1 = weights[q+1u];
  return dot(uLo(w0),h0) + dot(uHi(w0),h1) + dot(uLo(w1),h2) + dot(uHi(w1),h3);
}
@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= p.width || gid.y >= p.height) { return; }
  let coord = vec2<i32>(i32(gid.x), i32(gid.y));
  let curDirect = textureLoad(curColor, coord, 0);
  if (p.isCut != 0u) { textureStore(outTex, coord, curDirect); return; }

  let t = clamp(p.interpT, 0.0, 1.0);
  let uv = (vec2<f32>(f32(gid.x), f32(gid.y)) + 0.5) / vec2<f32>(f32(p.width), f32(p.height));
  let fl = textureSampleLevel(flowTex, samp, uv, 0.0);
  let gd = textureSampleLevel(guideTex, samp, uv, 0.0);
  let uvP = uv - fl.xy * t;
  let uvC = uv + fl.xy * (1.0 - t);
  let prevIn = all(uvP >= vec2<f32>(0.0)) && all(uvP <= vec2<f32>(1.0));
  let curIn = all(uvC >= vec2<f32>(0.0)) && all(uvC <= vec2<f32>(1.0));
  let uvPc = clamp(uvP, vec2<f32>(0.0), vec2<f32>(1.0));
  let uvCc = clamp(uvC, vec2<f32>(0.0), vec2<f32>(1.0));
  let cPLin = max(textureSampleLevel(prevColor, samp, uvPc, 0.0).rgb, vec3<f32>(0.0));
  let cCLin = max(textureSampleLevel(curColor, samp, uvCc, 0.0).rgb, vec3<f32>(0.0));
  let cP = sqrt(clamp(cPLin, vec3<f32>(0.0), vec3<f32>(1.0)));
  let cC = sqrt(clamp(cCLin, vec3<f32>(0.0), vec3<f32>(1.0)));
  let dP = sampleDepth(prevDepth, uvPc);
  let dC = sampleDepth(curDepth, uvCc);

  let rs = textureDimensions(revTex);
  let reactive = clamp(1.0 - textureLoad(revTex, vec2<i32>(min(i32(rs.x)-1,i32(uv.x*f32(rs.x))), min(i32(rs.y)-1,i32(uv.y*f32(rs.y)))), 0).r, 0.0, 1.0);
  // Exact depth-based foreground/disocclusion guard eliminates whip-antenna & radome ghosting
  let depthEdge = smoothstep(0.0020, 0.015, abs(dP - dC));
  let occGuard = max(depthEdge, fl.w * 0.85 * smoothstep(0.75, 0.25, fl.z));
  var wCur = mix(t, select(0.06, 0.94, dC <= dP), occGuard);
  if (!prevIn && curIn) { wCur = 1.0; } else if (prevIn && !curIn) { wCur = 0.0; }
  let baseLin = mix(cPLin, cCLin, clamp(wCur, 0.0, 1.0));
  let hdrExcess = max(baseLin - vec3<f32>(1.0), vec3<f32>(0.0));
  let baseEnc = sqrt(clamp(baseLin, vec3<f32>(0.0), vec3<f32>(1.0)));

  let diff = abs(cP - cC);
  let v0 = F4(F(cP.r), F(cP.g), F(cP.b), F(cC.r));
  let v1 = F4(F(cC.g), F(cC.b), F(diff.r), F(diff.g));
  let v2 = F4(F(diff.b), F(fl.z), F(occGuard), F(t));
  let v3 = F4(gd);
  let sb0 = weights[${QBS1}u]; let sb1 = weights[${QBS1+1}u];
  let h0 = silu4(uLo(sb0)+F4(s1d(0u,v0,v1,v2,v3),s1d(1u,v0,v1,v2,v3),s1d(2u,v0,v1,v2,v3),s1d(3u,v0,v1,v2,v3)));
  let h1 = silu4(uHi(sb0)+F4(s1d(4u,v0,v1,v2,v3),s1d(5u,v0,v1,v2,v3),s1d(6u,v0,v1,v2,v3),s1d(7u,v0,v1,v2,v3)));
  let h2 = silu4(uLo(sb1)+F4(s1d(8u,v0,v1,v2,v3),s1d(9u,v0,v1,v2,v3),s1d(10u,v0,v1,v2,v3),s1d(11u,v0,v1,v2,v3)));
  let h3 = silu4(uHi(sb1)+F4(s1d(12u,v0,v1,v2,v3),s1d(13u,v0,v1,v2,v3),s1d(14u,v0,v1,v2,v3),s1d(15u,v0,v1,v2,v3)));
  let bs2 = uLo32(weights[${QBS2}u]);
  let acc = vec3<f32>(bs2.x+f32(s2d(0u,h0,h1,h2,h3)), bs2.y+f32(s2d(1u,h0,h1,h2,h3)), bs2.z+f32(s2d(2u,h0,h1,h2,h3)));
  // Tight, luminance-consistent residual prevents green/magenta chroma fringing on neutral steel
  let rawDelta = tanh(clamp(acc, vec3<f32>(-6.0), vec3<f32>(6.0)));
  let dLuma = dot(rawDelta, vec3<f32>(0.2126, 0.7152, 0.0722));
  let safeDelta = mix(vec3<f32>(dLuma), rawDelta, 0.35);
  let atten = 0.14 * (1.0 - clamp(max(reactive * 0.85, occGuard * 0.75), 0.0, 0.92));
  let outEnc = clamp(baseEnc + safeDelta * atten, min(cP, cC) - vec3<f32>(0.02), max(cP, cC) + vec3<f32>(0.02));
  let reactBlend = clamp(max(reactive * 0.82, (1.0 - fl.z) * depthEdge * 0.45), 0.0, 1.0);
  let outLin = mix(outEnc * outEnc + hdrExcess, max(curDirect.rgb, vec3<f32>(0.0)), reactBlend);
  textureStore(outTex, coord, vec4<f32>(outLin, 1.0));
}`;
}

export async function createWebGpuCdiNdlssFgRuntime(
  renderer: WebGPURenderer,
  width: number,
  height: number,
): Promise<WebGpuCdiNdlssFgRuntime> {
  const backend = renderer.backend as unknown as { device: any; get: (resource: unknown) => { texture?: any } };
  const device = backend.device;
  const texUsage = (globalThis as any).GPUTextureUsage;
  const bufUsage = (globalThis as any).GPUBufferUsage;
  const forceClassic = new URLSearchParams(location.search).get("mfgMode")?.toLowerCase() === "classic";
  const usesF16 = Boolean(device.features?.has?.("shader-f16"));

  let curW = Math.max(1, Math.round(width));
  let curH = Math.max(1, Math.round(height));
  let flowW = Math.max(1, Math.ceil(curW / 2));
  let flowH = Math.max(1, Math.ceil(curH / 2));
  let hasHistory = false, pendingCut = true, lastIsCut = true;
  let cutsCount = 0, generatedFrames = 0, realFrames = 0, disposed = false;
  let nfgLoaded = false;

  const makeStorageColorTex = async (w: number, h: number) => {
    const tex = new StorageTexture(w, h);
    tex.format = RGBAFormat; tex.type = HalfFloatType;
    tex.minFilter = LinearFilter; tex.magFilter = LinearFilter;
    tex.colorSpace = NoColorSpace; tex.generateMipmaps = false;
    await renderer.initTextureAsync(tex);
    return tex;
  };
  const frameA = await makeStorageColorTex(curW, curH);
  const frameB = await makeStorageColorTex(curW, curH);
  const fgOutputTexture = await makeStorageColorTex(curW, curH);
  let prevFrameTex = frameA; let curFrameTex = frameB;

  const linearSampler = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
  const createAux = (w: number, h: number, fw: number, fh: number) => ({
    depthA: device.createTexture({ size: [w, h, 1], format: "r32float", usage: texUsage.STORAGE_BINDING | texUsage.TEXTURE_BINDING }),
    depthB: device.createTexture({ size: [w, h, 1], format: "r32float", usage: texUsage.STORAGE_BINDING | texUsage.TEXTURE_BINDING }),
    flow: device.createTexture({ size: [fw, fh, 1], format: "rgba16float", usage: texUsage.STORAGE_BINDING | texUsage.TEXTURE_BINDING }),
    guide: device.createTexture({ size: [fw, fh, 1], format: "rgba16float", usage: texUsage.STORAGE_BINDING | texUsage.TEXTURE_BINDING }),
    h0: device.createBuffer({ size: Math.max(64, fw * fh * 2 * 16), usage: bufUsage.STORAGE }),
    h1: device.createBuffer({ size: Math.max(64, fw * fh * 2 * 16), usage: bufUsage.STORAGE }),
    h2: device.createBuffer({ size: Math.max(64, fw * fh * 2 * 16), usage: bufUsage.STORAGE }),
  });
  let aux = createAux(curW, curH, flowW, flowH);
  let prevDepth = aux.depthA; let curDepth = aux.depthB;

  const fallbackRev = device.createTexture({ size: [1, 1, 1], format: "r8unorm", usage: texUsage.TEXTURE_BINDING | texUsage.COPY_DST });
  device.queue.writeTexture({ texture: fallbackRev }, new Uint8Array([255]), { bytesPerRow: 1 }, [1, 1, 1]);
  const fallbackVel = device.createTexture({ size: [1, 1, 1], format: "rgba16float", usage: texUsage.TEXTURE_BINDING | texUsage.COPY_DST });
  device.queue.writeTexture({ texture: fallbackVel }, new Uint16Array([0, 0, 0, 0]), { bytesPerRow: 8 }, [1, 1, 1]);

  const weightsBuf = device.createBuffer({ size: NFG1_VEC4_COUNT * 16, usage: bufUsage.UNIFORM | bufUsage.COPY_DST });
  const copyParamsBuf = device.createBuffer({ size: 16, usage: bufUsage.UNIFORM | bufUsage.COPY_DST });
  const flowParamsBuf = device.createBuffer({ size: 16, usage: bufUsage.UNIFORM | bufUsage.COPY_DST });
  const warpParamsBuf = device.createBuffer({ size: 32, usage: bufUsage.UNIFORM | bufUsage.COPY_DST });
  const warpParamsData = new ArrayBuffer(32);
  const warpParamsU32 = new Uint32Array(warpParamsData);
  const warpParamsF32 = new Float32Array(warpParamsData);

  const mk = (code: string) => device.createComputePipelineAsync({ layout: "auto", compute: { module: device.createShaderModule({ code }), entryPoint: "main" } });
  const [pCopy, pFlowClassic, pWarpClassic, pNfgEnc, pNfgD1, pNfgD2, pNfgHead, pNfgWarp] = await Promise.all([
    mk(copyFrameWgsl),
    mk(flowRefineHalfResWgsl),
    mk(warpInterpWgsl),
    mk(buildNfgEncWgsl(usesF16)),
    mk(buildNfgDwSepWgsl(usesF16, NFG1_OFF.W_D1_DW, NFG1_OFF.B_D1_DW, NFG1_OFF.W_D1_PW, NFG1_OFF.B_D1_PW, 1, true, false)),
    mk(buildNfgDwSepWgsl(usesF16, NFG1_OFF.W_D2_DW, NFG1_OFF.B_D2_DW, NFG1_OFF.W_D2_PW, NFG1_OFF.B_D2_PW, 2, false, true)),
    mk(buildNfgHeadWgsl(usesF16)),
    mk(buildNfgWarpSynthWgsl(usesF16)),
  ]);

  if (!forceClassic) {
    void (async () => {
      try {
        const res = await fetch("./models/cdi-ndlss-fg-f16.bin");
        if (!res.ok || disposed) return;
        const parsed = parseNfg1Bin(await res.arrayBuffer());
        if (!parsed || disposed) return;
        device.queue.writeBuffer(weightsBuf, 0, parsed);
        nfgLoaded = true;
      } catch { /* fallback to classic */ }
    })();
  }

  const writeWarpParams = (isCut: boolean, interpT: number) => {
    warpParamsU32[0] = curW; warpParamsU32[1] = curH; warpParamsU32[2] = flowW; warpParamsU32[3] = flowH;
    warpParamsU32[4] = isCut ? 1 : 0; warpParamsF32[5] = Math.max(0, Math.min(1, interpT));
    warpParamsU32[6] = 0; warpParamsU32[7] = 0;
    device.queue.writeBuffer(warpParamsBuf, 0, warpParamsData);
  };

  const runNfgWarp = (encoder: any, prevGpu: any, curGpu: any, outGpu: any, revGpuTex: any, tw: any) => {
    const bg = device.createBindGroup({
      layout: pNfgWarp.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: prevGpu.createView() },
        { binding: 1, resource: curGpu.createView() },
        { binding: 2, resource: prevDepth.createView() },
        { binding: 3, resource: curDepth.createView() },
        { binding: 4, resource: aux.flow.createView() },
        { binding: 5, resource: aux.guide.createView() },
        { binding: 6, resource: (revGpuTex ?? fallbackRev).createView() },
        { binding: 7, resource: linearSampler },
        { binding: 8, resource: { buffer: weightsBuf } },
        { binding: 9, resource: outGpu.createView() },
        { binding: 10, resource: { buffer: warpParamsBuf } },
      ],
    });
    const cp = tw ? encoder.beginComputePass({ timestampWrites: tw }) : encoder.beginComputePass();
    cp.setPipeline(pNfgWarp); cp.setBindGroup(0, bg); cp.dispatchWorkgroups(Math.ceil(curW / 16), Math.ceil(curH / 16)); cp.end();
  };

  return {
    get frameCurTexture() { return curFrameTex; },
    fgOutputTexture,
    get width() { return curW; },
    get height() { return curH; },
    get hasHistory() { return hasHistory; },
    get cutsCount() { return cutsCount; },
    get generatedFrames() { return generatedFrames; },
    get realFrames() { return realFrames; },
    flowScale: 0.5,
    get backend() { return !forceClassic && nfgLoaded ? "neural-nfg1" : "classic"; },
    notifySceneCut() { pendingCut = true; },
    async resize(w, h) {
      const nw = Math.max(1, Math.round(w)); const nh = Math.max(1, Math.round(h));
      if (nw === curW && nh === curH) return;
      curW = nw; curH = nh; flowW = Math.max(1, Math.ceil(curW / 2)); flowH = Math.max(1, Math.ceil(curH / 2));
      for (const tex of [frameA, frameB, fgOutputTexture]) { tex.setSize(curW, curH, 1); tex.needsUpdate = true; await renderer.initTextureAsync(tex); }
      aux.depthA.destroy(); aux.depthB.destroy(); aux.flow.destroy(); aux.guide.destroy(); aux.h0.destroy(); aux.h1.destroy(); aux.h2.destroy();
      aux = createAux(curW, curH, flowW, flowH); prevDepth = aux.depthA; curDepth = aux.depthB;
      hasHistory = false; pendingCut = true; lastIsCut = true;
    },
    processRealFrame(colorGpuTex, depthGpuTex, velocityGpuTex, revealageGpuTex, cameraCutDetected, passTimer, firstInterpT = 0.5) {
      if (disposed || !colorGpuTex) return { isCut: true, usedInterpolation: false };
      const tmpF = prevFrameTex; prevFrameTex = curFrameTex; curFrameTex = tmpF;
      const tmpD = prevDepth; prevDepth = curDepth; curDepth = tmpD;
      const prevGpu = backend.get(prevFrameTex)?.texture;
      const curGpu = backend.get(curFrameTex)?.texture;
      const outGpu = backend.get(fgOutputTexture)?.texture;
      if (!prevGpu || !curGpu || !outGpu || curGpu.width !== curW || curGpu.height !== curH) return { isCut: true, usedInterpolation: false };

      const isCut = pendingCut || cameraCutDetected || !hasHistory;
      if (isCut && hasHistory) cutsCount++;
      pendingCut = false; lastIsCut = isCut;
      const useNeural = !forceClassic && nfgLoaded;

      device.queue.writeBuffer(copyParamsBuf, 0, new Uint32Array([curW, curH, 0, 0]));
      device.queue.writeBuffer(flowParamsBuf, 0, new Uint32Array([curW, curH, flowW, flowH]));
      writeWarpParams(isCut, firstInterpT);

      const encoder = device.createCommandEncoder({ label: useNeural ? "cdi-ndlss-nfg1" : "cdi-ndlss-fg-classic" });
      if (depthGpuTex) {
        const bgCopy = device.createBindGroup({
          layout: pCopy.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: colorGpuTex.createView() },
            { binding: 1, resource: curGpu.createView() },
            { binding: 2, resource: depthGpuTex.createView() },
            { binding: 3, resource: curDepth.createView() },
            { binding: 4, resource: { buffer: copyParamsBuf } },
          ],
        });
        const cp1 = encoder.beginComputePass(passTimer ? { timestampWrites: { querySet: passTimer.querySet, beginningOfPassWriteIndex: passTimer.beginIndex } } : undefined);
        cp1.setPipeline(pCopy); cp1.setBindGroup(0, bgCopy); cp1.dispatchWorkgroups(Math.ceil(curW / 16), Math.ceil(curH / 16)); cp1.end();
      }

      if (!isCut) {
        const velTex = velocityGpuTex ?? fallbackVel;
        if (useNeural) {
          const b0 = device.createBindGroup({
            layout: pNfgEnc.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: prevGpu.createView() },
              { binding: 1, resource: curGpu.createView() },
              { binding: 2, resource: velTex.createView() },
              { binding: 3, resource: prevDepth.createView() },
              { binding: 4, resource: curDepth.createView() },
              { binding: 5, resource: linearSampler },
              { binding: 6, resource: { buffer: weightsBuf } },
              { binding: 7, resource: { buffer: aux.h0 } },
              { binding: 8, resource: { buffer: flowParamsBuf } },
            ],
          });
          const c0 = encoder.beginComputePass(passTimer && !depthGpuTex ? { timestampWrites: { querySet: passTimer.querySet, beginningOfPassWriteIndex: passTimer.beginIndex } } : undefined);
          c0.setPipeline(pNfgEnc); c0.setBindGroup(0, b0); c0.dispatchWorkgroups(Math.ceil(flowW / 16), Math.ceil(flowH / 16)); c0.end();

          const b1 = device.createBindGroup({ layout: pNfgD1.getBindGroupLayout(0), entries: [
            { binding: 0, resource: { buffer: aux.h0 } }, { binding: 2, resource: { buffer: weightsBuf } }, { binding: 3, resource: { buffer: aux.h1 } }, { binding: 4, resource: { buffer: flowParamsBuf } },
          ] });
          const c1 = encoder.beginComputePass(); c1.setPipeline(pNfgD1); c1.setBindGroup(0, b1); c1.dispatchWorkgroups(Math.ceil(flowW / 8), Math.ceil(flowH / 8)); c1.end();

          const b2 = device.createBindGroup({ layout: pNfgD2.getBindGroupLayout(0), entries: [
            { binding: 0, resource: { buffer: aux.h1 } }, { binding: 1, resource: { buffer: aux.h0 } }, { binding: 2, resource: { buffer: weightsBuf } }, { binding: 3, resource: { buffer: aux.h2 } }, { binding: 4, resource: { buffer: flowParamsBuf } },
          ] });
          const c2 = encoder.beginComputePass(); c2.setPipeline(pNfgD2); c2.setBindGroup(0, b2); c2.dispatchWorkgroups(Math.ceil(flowW / 8), Math.ceil(flowH / 8)); c2.end();

          const b3 = device.createBindGroup({ layout: pNfgHead.getBindGroupLayout(0), entries: [
            { binding: 0, resource: { buffer: aux.h2 } }, { binding: 1, resource: velTex.createView() }, { binding: 2, resource: { buffer: weightsBuf } },
            { binding: 3, resource: aux.flow.createView() }, { binding: 4, resource: aux.guide.createView() }, { binding: 5, resource: { buffer: flowParamsBuf } },
          ] });
          const c3 = encoder.beginComputePass(); c3.setPipeline(pNfgHead); c3.setBindGroup(0, b3); c3.dispatchWorkgroups(Math.ceil(flowW / 16), Math.ceil(flowH / 16)); c3.end();
        } else {
          const bgFlow = device.createBindGroup({ layout: pFlowClassic.getBindGroupLayout(0), entries: [
            { binding: 0, resource: prevGpu.createView() }, { binding: 1, resource: curGpu.createView() }, { binding: 2, resource: velTex.createView() },
            { binding: 3, resource: curDepth.createView() }, { binding: 4, resource: aux.flow.createView() }, { binding: 5, resource: { buffer: flowParamsBuf } },
          ] });
          const cp2 = encoder.beginComputePass(passTimer && !depthGpuTex ? { timestampWrites: { querySet: passTimer.querySet, beginningOfPassWriteIndex: passTimer.beginIndex } } : undefined);
          cp2.setPipeline(pFlowClassic); cp2.setBindGroup(0, bgFlow); cp2.dispatchWorkgroups(Math.ceil(flowW / 8), Math.ceil(flowH / 8)); cp2.end();
        }
      }

      const endTw = passTimer ? { querySet: passTimer.querySet, endOfPassWriteIndex: passTimer.endIndex } : undefined;
      if (useNeural) {
        runNfgWarp(encoder, prevGpu, curGpu, outGpu, revealageGpuTex, endTw);
      } else {
        const bgWarp = device.createBindGroup({ layout: pWarpClassic.getBindGroupLayout(0), entries: [
          { binding: 0, resource: prevGpu.createView() }, { binding: 1, resource: curGpu.createView() }, { binding: 2, resource: prevDepth.createView() },
          { binding: 3, resource: curDepth.createView() }, { binding: 4, resource: aux.flow.createView() }, { binding: 5, resource: (revealageGpuTex ?? fallbackRev).createView() },
          { binding: 6, resource: outGpu.createView() }, { binding: 7, resource: { buffer: warpParamsBuf } },
        ] });
        const cp3 = encoder.beginComputePass(endTw ? { timestampWrites: endTw } : undefined);
        cp3.setPipeline(pWarpClassic); cp3.setBindGroup(0, bgWarp); cp3.dispatchWorkgroups(Math.ceil(curW / 16), Math.ceil(curH / 16)); cp3.end();
      }
      if (passTimer) passTimer.commit(encoder);
      device.queue.submit([encoder.finish()]);
      hasHistory = true; realFrames++;
      return { isCut, usedInterpolation: !isCut };
    },
    renderInterpolatedSubframe(interpT, revealageGpuTex, passTimer) {
      if (disposed || !hasHistory || lastIsCut) return false;
      const prevGpu = backend.get(prevFrameTex)?.texture;
      const curGpu = backend.get(curFrameTex)?.texture;
      const outGpu = backend.get(fgOutputTexture)?.texture;
      if (!prevGpu || !curGpu || !outGpu) return false;
      const useNeural = !forceClassic && nfgLoaded;
      writeWarpParams(false, interpT);
      const encoder = device.createCommandEncoder({ label: useNeural ? "cdi-ndlss-nfg1-sub" : "cdi-ndlss-mfg-sub" });
      const tw = passTimer ? { querySet: passTimer.querySet, beginningOfPassWriteIndex: passTimer.beginIndex, endOfPassWriteIndex: passTimer.endIndex } : undefined;
      if (useNeural) {
        runNfgWarp(encoder, prevGpu, curGpu, outGpu, revealageGpuTex, tw);
      } else {
        const bgWarp = device.createBindGroup({ layout: pWarpClassic.getBindGroupLayout(0), entries: [
          { binding: 0, resource: prevGpu.createView() }, { binding: 1, resource: curGpu.createView() }, { binding: 2, resource: prevDepth.createView() },
          { binding: 3, resource: curDepth.createView() }, { binding: 4, resource: aux.flow.createView() }, { binding: 5, resource: (revealageGpuTex ?? fallbackRev).createView() },
          { binding: 6, resource: outGpu.createView() }, { binding: 7, resource: { buffer: warpParamsBuf } },
        ] });
        const pass = encoder.beginComputePass(tw ? { timestampWrites: tw } : undefined);
        pass.setPipeline(pWarpClassic); pass.setBindGroup(0, bgWarp); pass.dispatchWorkgroups(Math.ceil(curW / 16), Math.ceil(curH / 16)); pass.end();
      }
      if (passTimer) passTimer.commit(encoder);
      device.queue.submit([encoder.finish()]);
      return true;
    },
    markGeneratedPresented() { generatedFrames++; },
    dispose() {
      disposed = true;
      frameA.dispose(); frameB.dispose(); fgOutputTexture.dispose();
      aux.depthA.destroy(); aux.depthB.destroy(); aux.flow.destroy(); aux.guide.destroy(); aux.h0.destroy(); aux.h1.destroy(); aux.h2.destroy();
      fallbackRev.destroy(); fallbackVel.destroy(); weightsBuf.destroy();
      copyParamsBuf.destroy(); flowParamsBuf.destroy(); warpParamsBuf.destroy();
    },
  };
}
