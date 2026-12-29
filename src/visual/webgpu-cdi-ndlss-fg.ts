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
  let d = textureLoad(srcDepth, vec2<i32>(dx, dy), 0);
  textureStore(dstDepth, c, vec4<f32>(d, 0.0, 0.0, 1.0));
}
`;

// 1/2-resolution Forward-Backward optical-flow refinement + 3x3 depth-edge anti-ghosting mask
// Output RGBA16F: .xy = refined uvFlow (prev -> cur), .z = fbConfidence [0..1], .w = depthEdgeMask [0..1]
const flowRefineHalfResWgsl = `
struct Params { width: u32, height: u32, flowW: u32, flowH: u32 };
@group(0) @binding(0) var prevColor: texture_2d<f32>;
@group(0) @binding(1) var curColor: texture_2d<f32>;
@group(0) @binding(2) var velTex: texture_2d<f32>;
@group(0) @binding(3) var curDepth: texture_2d<f32>;
@group(0) @binding(4) var flowOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var<uniform> params: Params;

fn luma(c: vec3<f32>) -> f32 {
  return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}

fn loadPrevL(x: i32, y: i32) -> f32 {
  let cx = clamp(x, 0, i32(params.width) - 1);
  let cy = clamp(y, 0, i32(params.height) - 1);
  return luma(textureLoad(prevColor, vec2<i32>(cx, cy), 0).rgb);
}

fn loadCurL(x: i32, y: i32) -> f32 {
  let cx = clamp(x, 0, i32(params.width) - 1);
  let cy = clamp(y, 0, i32(params.height) - 1);
  return luma(textureLoad(curColor, vec2<i32>(cx, cy), 0).rgb);
}

fn loadCurD(x: i32, y: i32) -> f32 {
  let cx = clamp(x, 0, i32(params.width) - 1);
  let cy = clamp(y, 0, i32(params.height) - 1);
  return textureLoad(curDepth, vec2<i32>(cx, cy), 0).r;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= params.flowW || gid.y >= params.flowH) { return; }
  let cx = min(i32(gid.x * 2u + 1u), i32(params.width) - 1);
  let cy = min(i32(gid.y * 2u + 1u), i32(params.height) - 1);

  let vSize = textureDimensions(velTex);
  let vx = min(i32(vSize.x) - 1, i32((f32(cx) / f32(max(params.width, 1u))) * f32(vSize.x)));
  let vy = min(i32(vSize.y) - 1, i32((f32(cy) / f32(max(params.height, 1u))) * f32(vSize.y)));
  let mvRaw = textureLoad(velTex, vec2<i32>(vx, vy), 0).xy;
  let baseFlowPx = clamp(
    vec2<f32>(mvRaw.x * 0.5, -mvRaw.y * 0.5) * vec2<f32>(f32(params.width), f32(params.height)),
    vec2<f32>(-56.0),
    vec2<f32>(56.0),
  );

  // 1) Backward match: cur(cx, cy) -> prev(cx - flow)
  let curRef = loadCurL(cx, cy);
  let curL = loadCurL(cx - 2, cy);
  let curR = loadCurL(cx + 2, cy);
  let curD = loadCurL(cx, cy + 2);
  let curU = loadCurL(cx, cy - 2);
  var bestBwdOffset = vec2<f32>(0.0);
  var bestBwdErr = 1e9;
  for (var oy = -2; oy <= 2; oy += 2) {
    for (var ox = -2; ox <= 2; ox += 2) {
      let sx = cx - i32(round(baseFlowPx.x)) + ox;
      let sy = cy - i32(round(baseFlowPx.y)) + oy;
      let err =
        abs(loadPrevL(sx, sy) - curRef) +
        (abs(loadPrevL(sx - 2, sy) - curL) +
         abs(loadPrevL(sx + 2, sy) - curR) +
         abs(loadPrevL(sx, sy + 2) - curD) +
         abs(loadPrevL(sx, sy - 2) - curU)) * 0.35 +
        f32(abs(ox) + abs(oy)) * 0.0035;
      if (err < bestBwdErr) {
        bestBwdErr = err;
        bestBwdOffset = vec2<f32>(-f32(ox), -f32(oy));
      }
    }
  }
  let bwdFlowPx = clamp(baseFlowPx + bestBwdOffset, vec2<f32>(-56.0), vec2<f32>(56.0));

  // 2) Forward consistency check: prev(px, py) -> cur(px + fwd)
  let px = cx - i32(round(bwdFlowPx.x));
  let py = cy - i32(round(bwdFlowPx.y));
  let prevRef = loadPrevL(px, py);
  var bestFwdPx = bwdFlowPx;
  var bestFwdErr = 1e9;
  for (var oy = -2; oy <= 2; oy += 2) {
    for (var ox = -2; ox <= 2; ox += 2) {
      let tx = px + i32(round(bwdFlowPx.x)) + ox;
      let ty = py + i32(round(bwdFlowPx.y)) + oy;
      let err = abs(loadCurL(tx, ty) - prevRef) + f32(abs(ox) + abs(oy)) * 0.004;
      if (err < bestFwdErr) {
        bestFwdErr = err;
        bestFwdPx = bwdFlowPx + vec2<f32>(f32(ox), f32(oy));
      }
    }
  }
  let fbMismatch = length(bwdFlowPx - bestFwdPx);
  let fbConf = clamp(1.0 - max(bestBwdErr * 2.2, fbMismatch * 0.22), 0.0, 1.0);

  // 3) 3x3 depth-edge gradient mask (detects thin radar mast struts & rigging against sky/ocean)
  let dC = loadCurD(cx, cy);
  var dMin = dC;
  var dMax = dC;
  for (var dy = -2; dy <= 2; dy += 2) {
    for (var dx = -2; dx <= 2; dx += 2) {
      let ds = loadCurD(cx + dx, cy + dy);
      dMin = min(dMin, ds);
      dMax = max(dMax, ds);
    }
  }
  let depthEdgeMask = smoothstep(0.0012, 0.009, dMax - dMin);

  let uvFlow = bwdFlowPx / vec2<f32>(f32(max(params.width, 1u)), f32(max(params.height, 1u)));
  textureStore(flowOut, vec2<i32>(i32(gid.x), i32(gid.y)), vec4<f32>(uvFlow, fbConf, depthEdgeMask));
}
`;

// Dynamic-t bidirectional warp + FB consistency + thin-mast depth-edge anti-ghosting
const warpInterpWgsl = `
struct Params {
  width: u32, height: u32, flowW: u32, flowH: u32,
  isCut: u32, interpT: f32, pad0: u32, pad1: u32,
};
@group(0) @binding(0) var prevColor: texture_2d<f32>;
@group(0) @binding(1) var curColor: texture_2d<f32>;
@group(0) @binding(2) var prevDepth: texture_2d<f32>;
@group(0) @binding(3) var curDepth: texture_2d<f32>;
@group(0) @binding(4) var flowTex: texture_2d<f32>;
@group(0) @binding(5) var revealageTex: texture_2d<f32>;
@group(0) @binding(6) var outTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var<uniform> params: Params;

fn sampleColorBilinear(tex: texture_2d<f32>, uv: vec2<f32>) -> vec4<f32> {
  let sz = vec2<f32>(f32(params.width), f32(params.height));
  let p = clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)) * sz - vec2<f32>(0.5);
  let i0 = vec2<i32>(floor(p));
  let f = fract(p);
  let maxI = vec2<i32>(i32(params.width) - 1, i32(params.height) - 1);
  let c00 = textureLoad(tex, clamp(i0, vec2<i32>(0), maxI), 0);
  let c10 = textureLoad(tex, clamp(i0 + vec2<i32>(1, 0), vec2<i32>(0), maxI), 0);
  let c01 = textureLoad(tex, clamp(i0 + vec2<i32>(0, 1), vec2<i32>(0), maxI), 0);
  let c11 = textureLoad(tex, clamp(i0 + vec2<i32>(1, 1), vec2<i32>(0), maxI), 0);
  return mix(mix(c00, c10, f.x), mix(c01, c11, f.x), f.y);
}

fn sampleDepthNearest(tex: texture_2d<f32>, uv: vec2<f32>) -> f32 {
  let sz = vec2<f32>(f32(params.width), f32(params.height));
  let maxI = vec2<i32>(i32(params.width) - 1, i32(params.height) - 1);
  let p = clamp(vec2<i32>(floor(clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)) * sz)), vec2<i32>(0), maxI);
  return textureLoad(tex, p, 0).r;
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= params.width || gid.y >= params.height) { return; }
  let coord = vec2<i32>(i32(gid.x), i32(gid.y));
  let curDirect = textureLoad(curColor, coord, 0);

  if (params.isCut != 0u) {
    textureStore(outTex, coord, curDirect);
    return;
  }

  let t = clamp(params.interpT, 0.0, 1.0);
  let uv = (vec2<f32>(f32(gid.x) + 0.5, f32(gid.y) + 0.5)) / vec2<f32>(f32(params.width), f32(params.height));
  let fx = clamp(i32(gid.x / 2u), 0, i32(params.flowW) - 1);
  let fy = clamp(i32(gid.y / 2u), 0, i32(params.flowH) - 1);
  let flowSample = textureLoad(flowTex, vec2<i32>(fx, fy), 0);
  let flowUv = flowSample.xy;
  let fbConf = flowSample.z;
  let depthEdge = flowSample.w;

  let uvPrev = uv - flowUv * t;
  let uvCur = uv + flowUv * (1.0 - t);

  let prevInBounds = all(uvPrev >= vec2<f32>(0.0)) && all(uvPrev <= vec2<f32>(1.0));
  let curInBounds = all(uvCur >= vec2<f32>(0.0)) && all(uvCur <= vec2<f32>(1.0));

  let cPrev = sampleColorBilinear(prevColor, uvPrev);
  let cCur = sampleColorBilinear(curColor, uvCur);
  let dPrev = sampleDepthNearest(prevDepth, uvPrev);
  let dCur = sampleDepthNearest(curDepth, uvCur);

  let revSize = textureDimensions(revealageTex);
  let rx = min(i32(revSize.x) - 1, i32(uv.x * f32(revSize.x)));
  let ry = min(i32(revSize.y) - 1, i32(uv.y * f32(revSize.y)));
  let reactive = clamp(1.0 - textureLoad(revealageTex, vec2<i32>(rx, ry), 0).r, 0.0, 1.0);

  // Depth disocclusion + thin-mast edge anti-ghosting snap toward foreground surface
  let depthDiff = abs(dPrev - dCur);
  let disoccluded = smoothstep(0.0020, 0.015, depthDiff);
  let closerSnap = select(0.08, 0.94, dCur <= dPrev);
  let edgeGuard = max(disoccluded, depthEdge * 0.85 * smoothstep(0.75, 0.25, fbConf));
  var wCur = mix(t, closerSnap, edgeGuard);

  if (!prevInBounds && curInBounds) { wCur = 1.0; }
  else if (prevInBounds && !curInBounds) { wCur = 0.0; }

  let cInterp = mix(cPrev, cCur, wCur);
  let fallbackMix = clamp(max(reactive * 0.88, (1.0 - fbConf) * 0.62 * (0.4 + 0.6 * depthEdge)), 0.0, 1.0);
  let finalCol = mix(cInterp, curDirect, fallbackMix);
  textureStore(outTex, coord, vec4<f32>(finalCol.rgb, 1.0));
}
`;

export async function createWebGpuCdiNdlssFgRuntime(
  renderer: WebGPURenderer,
  width: number,
  height: number,
): Promise<WebGpuCdiNdlssFgRuntime> {
  const backend = renderer.backend as unknown as {
    device: any;
    get: (resource: unknown) => { texture?: any };
  };
  const device = backend.device;
  const texUsage = (globalThis as any).GPUTextureUsage;
  const bufUsage = (globalThis as any).GPUBufferUsage;

  let curW = Math.max(1, Math.round(width));
  let curH = Math.max(1, Math.round(height));
  let flowW = Math.max(1, Math.ceil(curW / 2));
  let flowH = Math.max(1, Math.ceil(curH / 2));
  let hasHistory = false;
  let pendingCut = true;
  let lastIsCut = true;
  let cutsCount = 0;
  let generatedFrames = 0;
  let realFrames = 0;
  let disposed = false;

  const makeStorageColorTex = async (w: number, h: number) => {
    const tex = new StorageTexture(w, h);
    tex.format = RGBAFormat;
    tex.type = HalfFloatType;
    tex.minFilter = LinearFilter;
    tex.magFilter = LinearFilter;
    tex.colorSpace = NoColorSpace;
    tex.generateMipmaps = false;
    await renderer.initTextureAsync(tex);
    return tex;
  };

  const frameA = await makeStorageColorTex(curW, curH);
  const frameB = await makeStorageColorTex(curW, curH);
  const fgOutputTexture = await makeStorageColorTex(curW, curH);
  let prevFrameTex = frameA;
  let curFrameTex = frameB;

  const createAuxTextures = (w: number, h: number, fw: number, fh: number) => ({
    depthA: device.createTexture({
      size: [w, h, 1],
      format: "r32float",
      usage: texUsage.STORAGE_BINDING | texUsage.TEXTURE_BINDING,
    }),
    depthB: device.createTexture({
      size: [w, h, 1],
      format: "r32float",
      usage: texUsage.STORAGE_BINDING | texUsage.TEXTURE_BINDING,
    }),
    flow: device.createTexture({
      size: [fw, fh, 1],
      format: "rgba16float",
      usage: texUsage.STORAGE_BINDING | texUsage.TEXTURE_BINDING,
    }),
  });
  let aux = createAuxTextures(curW, curH, flowW, flowH);
  let prevDepth = aux.depthA;
  let curDepth = aux.depthB;

  const fallbackRev = device.createTexture({
    size: [1, 1, 1],
    format: "r8unorm",
    usage: texUsage.TEXTURE_BINDING | texUsage.COPY_DST,
  });
  device.queue.writeTexture({ texture: fallbackRev }, new Uint8Array([255]), { bytesPerRow: 1 }, [1, 1, 1]);

  const fallbackVel = device.createTexture({
    size: [1, 1, 1],
    format: "rgba16float",
    usage: texUsage.TEXTURE_BINDING | texUsage.COPY_DST,
  });
  device.queue.writeTexture({ texture: fallbackVel }, new Uint16Array([0, 0, 0, 0]), { bytesPerRow: 8 }, [1, 1, 1]);

  const copyParamsBuf = device.createBuffer({ size: 16, usage: bufUsage.UNIFORM | bufUsage.COPY_DST });
  const flowParamsBuf = device.createBuffer({ size: 16, usage: bufUsage.UNIFORM | bufUsage.COPY_DST });
  const warpParamsBuf = device.createBuffer({ size: 32, usage: bufUsage.UNIFORM | bufUsage.COPY_DST });
  const warpParamsData = new ArrayBuffer(32);
  const warpParamsU32 = new Uint32Array(warpParamsData);
  const warpParamsF32 = new Float32Array(warpParamsData);

  const pCopy = device.createComputePipeline({
    layout: "auto",
    compute: { module: device.createShaderModule({ code: copyFrameWgsl }), entryPoint: "main" },
  });
  const pFlow = device.createComputePipeline({
    layout: "auto",
    compute: { module: device.createShaderModule({ code: flowRefineHalfResWgsl }), entryPoint: "main" },
  });
  const pWarp = device.createComputePipeline({
    layout: "auto",
    compute: { module: device.createShaderModule({ code: warpInterpWgsl }), entryPoint: "main" },
  });

  const writeWarpParams = (isCut: boolean, interpT: number) => {
    warpParamsU32[0] = curW;
    warpParamsU32[1] = curH;
    warpParamsU32[2] = flowW;
    warpParamsU32[3] = flowH;
    warpParamsU32[4] = isCut ? 1 : 0;
    warpParamsF32[5] = Math.max(0, Math.min(1, interpT));
    warpParamsU32[6] = 0;
    warpParamsU32[7] = 0;
    device.queue.writeBuffer(warpParamsBuf, 0, warpParamsData);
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
    notifySceneCut() {
      pendingCut = true;
    },
    async resize(w, h) {
      const nw = Math.max(1, Math.round(w));
      const nh = Math.max(1, Math.round(h));
      if (nw === curW && nh === curH) return;
      curW = nw;
      curH = nh;
      flowW = Math.max(1, Math.ceil(curW / 2));
      flowH = Math.max(1, Math.ceil(curH / 2));
      for (const tex of [frameA, frameB, fgOutputTexture]) {
        tex.setSize(curW, curH, 1);
        tex.needsUpdate = true;
        await renderer.initTextureAsync(tex);
      }
      aux.depthA.destroy();
      aux.depthB.destroy();
      aux.flow.destroy();
      aux = createAuxTextures(curW, curH, flowW, flowH);
      prevDepth = aux.depthA;
      curDepth = aux.depthB;
      hasHistory = false;
      pendingCut = true;
      lastIsCut = true;
    },
    processRealFrame(colorGpuTex, depthGpuTex, velocityGpuTex, revealageGpuTex, cameraCutDetected, passTimer, firstInterpT = 0.5) {
      if (disposed || !colorGpuTex) return { isCut: true, usedInterpolation: false };
      const tmpF = prevFrameTex; prevFrameTex = curFrameTex; curFrameTex = tmpF;
      const tmpD = prevDepth; prevDepth = curDepth; curDepth = tmpD;

      const prevGpu = backend.get(prevFrameTex)?.texture;
      const curGpu = backend.get(curFrameTex)?.texture;
      const outGpu = backend.get(fgOutputTexture)?.texture;
      if (!prevGpu || !curGpu || !outGpu || curGpu.width !== curW || curGpu.height !== curH) {
        return { isCut: true, usedInterpolation: false };
      }

      const isCut = pendingCut || cameraCutDetected || !hasHistory;
      if (isCut && hasHistory) cutsCount++;
      pendingCut = false;
      lastIsCut = isCut;

      device.queue.writeBuffer(copyParamsBuf, 0, new Uint32Array([curW, curH, 0, 0]));
      device.queue.writeBuffer(flowParamsBuf, 0, new Uint32Array([curW, curH, flowW, flowH]));
      writeWarpParams(isCut, firstInterpT);

      const encoder = device.createCommandEncoder({ label: "cdi-ndlss-fg" });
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
        const cp1 = encoder.beginComputePass(passTimer ? {
          timestampWrites: { querySet: passTimer.querySet, beginningOfPassWriteIndex: passTimer.beginIndex },
        } : undefined);
        cp1.setPipeline(pCopy);
        cp1.setBindGroup(0, bgCopy);
        cp1.dispatchWorkgroups(Math.ceil(curW / 16), Math.ceil(curH / 16));
        cp1.end();
      }

      if (!isCut) {
        const bgFlow = device.createBindGroup({
          layout: pFlow.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: prevGpu.createView() },
            { binding: 1, resource: curGpu.createView() },
            { binding: 2, resource: (velocityGpuTex ?? fallbackVel).createView() },
            { binding: 3, resource: curDepth.createView() },
            { binding: 4, resource: aux.flow.createView() },
            { binding: 5, resource: { buffer: flowParamsBuf } },
          ],
        });
        const cp2 = encoder.beginComputePass(passTimer && !depthGpuTex ? {
          timestampWrites: { querySet: passTimer.querySet, beginningOfPassWriteIndex: passTimer.beginIndex },
        } : undefined);
        cp2.setPipeline(pFlow);
        cp2.setBindGroup(0, bgFlow);
        cp2.dispatchWorkgroups(Math.ceil(flowW / 8), Math.ceil(flowH / 8));
        cp2.end();
      }

      const bgWarp = device.createBindGroup({
        layout: pWarp.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: prevGpu.createView() },
          { binding: 1, resource: curGpu.createView() },
          { binding: 2, resource: prevDepth.createView() },
          { binding: 3, resource: curDepth.createView() },
          { binding: 4, resource: aux.flow.createView() },
          { binding: 5, resource: (revealageGpuTex ?? fallbackRev).createView() },
          { binding: 6, resource: outGpu.createView() },
          { binding: 7, resource: { buffer: warpParamsBuf } },
        ],
      });
      const cp3 = encoder.beginComputePass(passTimer ? {
        timestampWrites: { querySet: passTimer.querySet, endOfPassWriteIndex: passTimer.endIndex },
      } : undefined);
      cp3.setPipeline(pWarp);
      cp3.setBindGroup(0, bgWarp);
      cp3.dispatchWorkgroups(Math.ceil(curW / 16), Math.ceil(curH / 16));
      cp3.end();
      if (passTimer) passTimer.commit(encoder);
      device.queue.submit([encoder.finish()]);

      hasHistory = true;
      realFrames++;
      return { isCut, usedInterpolation: !isCut };
    },
    renderInterpolatedSubframe(interpT, revealageGpuTex, passTimer) {
      if (disposed || !hasHistory || lastIsCut) return false;
      const prevGpu = backend.get(prevFrameTex)?.texture;
      const curGpu = backend.get(curFrameTex)?.texture;
      const outGpu = backend.get(fgOutputTexture)?.texture;
      if (!prevGpu || !curGpu || !outGpu) return false;

      writeWarpParams(false, interpT);
      const encoder = device.createCommandEncoder({ label: "cdi-ndlss-mfg-sub" });
      const pass = encoder.beginComputePass(passTimer ? {
        timestampWrites: {
          querySet: passTimer.querySet,
          beginningOfPassWriteIndex: passTimer.beginIndex,
          endOfPassWriteIndex: passTimer.endIndex,
        },
      } : undefined);
      const bgWarp = device.createBindGroup({
        layout: pWarp.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: prevGpu.createView() },
          { binding: 1, resource: curGpu.createView() },
          { binding: 2, resource: prevDepth.createView() },
          { binding: 3, resource: curDepth.createView() },
          { binding: 4, resource: aux.flow.createView() },
          { binding: 5, resource: (revealageGpuTex ?? fallbackRev).createView() },
          { binding: 6, resource: outGpu.createView() },
          { binding: 7, resource: { buffer: warpParamsBuf } },
        ],
      });
      pass.setPipeline(pWarp);
      pass.setBindGroup(0, bgWarp);
      pass.dispatchWorkgroups(Math.ceil(curW / 16), Math.ceil(curH / 16));
      pass.end();
      if (passTimer) passTimer.commit(encoder);
      device.queue.submit([encoder.finish()]);
      return true;
    },
    markGeneratedPresented() {
      generatedFrames++;
    },
    dispose() {
      disposed = true;
      frameA.dispose();
      frameB.dispose();
      fgOutputTexture.dispose();
      aux.depthA.destroy();
      aux.depthB.destroy();
      aux.flow.destroy();
      fallbackRev.destroy();
      fallbackVel.destroy();
      copyParamsBuf.destroy();
      flowParamsBuf.destroy();
      warpParamsBuf.destroy();
    },
  };
}
