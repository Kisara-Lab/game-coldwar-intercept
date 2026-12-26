import * as THREE from "three";
import type {
  CaptureBackend,
  CaptureProgress,
  CaptureResolutionPreset,
  CaptureResult,
  CaptureSettings,
} from "./types";
import { tryCreateWebGpuAtrous, type WebGpuAtrousAccelerator } from "./webgpu-atrous";

function halton(index: number, base: number): number {
  let result = 0;
  let f = 1 / base;
  let i = index;
  while (i > 0) {
    result += f * (i % base);
    i = Math.floor(i / base);
    f /= base;
  }
  return result;
}

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// View-space normal + linear normalized depth G-buffer
const GBUFFER_VERT = /* glsl */ `
varying vec3 vNormalView;
varying float vViewDepth;
void main() {
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vNormalView = normalize(normalMatrix * normal);
  vViewDepth = -mvPos.z;
  gl_Position = projectionMatrix * mvPos;
}
`;

const GBUFFER_FRAG = /* glsl */ `
uniform float uNear;
uniform float uFar;
varying vec3 vNormalView;
varying float vViewDepth;
void main() {
  vec3 n = normalize(vNormalView) * 0.5 + 0.5;
  float d = clamp((vViewDepth - uNear) / max(0.001, uFar - uNear), 0.0, 1.0);
  gl_FragColor = vec4(n, d);
}
`;

// Progressive accumulation shader
const ACCUM_FRAG = /* glsl */ `
uniform sampler2D uPrev;
uniform sampler2D uCurrent;
uniform float uBlend;
varying vec2 vUv;
void main() {
  vec4 p = texture2D(uPrev, vUv);
  vec4 c = texture2D(uCurrent, vUv);
  gl_FragColor = mix(p, c, uBlend);
}
`;

// Hybrid soft ray-tracing (contact AO + soft shadow + Fresnel SSR + GI bounce)
const HYBRID_RT_FRAG = /* glsl */ `
uniform sampler2D uColor;
uniform sampler2D uGBuf;
uniform vec2 uTexelSize;
uniform float uNear;
uniform float uFar;
uniform float uGiIntensity;
uniform float uReflIntensity;
uniform float uShadowSoftness;
uniform float uAoStrength;
uniform float uSeed;
varying vec2 vUv;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec3 reconstructNormal(vec2 uv) {
  return normalize(texture2D(uGBuf, uv).xyz * 2.0 - 1.0);
}

float readLinearDepth(vec2 uv) {
  return texture2D(uGBuf, uv).w;
}

void main() {
  vec4 base = texture2D(uColor, vUv);
  vec3 n = reconstructNormal(vUv);
  float d = readLinearDepth(vUv);

  // Skip sky / far horizon pixels
  if (d >= 0.992) {
    gl_FragColor = base;
    return;
  }

  float aoAccum = 0.0;
  vec3 giAccum = vec3(0.0);
  vec3 reflAccum = vec3(0.0);
  float reflWeight = 0.0;
  float shadowAccum = 0.0;

  float baseAngle = hash21(vUv * 1024.0 + uSeed) * 6.2831853;
  const int SAMPLES = 12;

  for (int i = 0; i < SAMPLES; i++) {
    float fi = float(i);
    float ang = baseAngle + fi * 2.39996323;
    float rad = (0.5 + fi) / float(SAMPLES);
    vec2 dir = vec2(cos(ang), sin(ang));

    // Multi-scale contact AO & diffuse GI bounce
    float stepPx = mix(3.0, 28.0 + uShadowSoftness * 22.0, rad);
    vec2 sUv = clamp(vUv + dir * uTexelSize * stepPx, vec2(0.0), vec2(1.0));
    float sD = readLinearDepth(sUv);
    vec3 sN = reconstructNormal(sUv);
    vec3 sCol = texture2D(uColor, sUv).rgb;

    float depthDiff = d - sD;
    if (depthDiff > 0.0006 && depthDiff < 0.045) {
      float occ = smoothstep(0.045, 0.002, depthDiff) * max(0.2, 1.0 - max(0.0, dot(n, sN)));
      aoAccum += occ;
      giAccum += sCol * occ * (0.65 + 0.35 * max(0.0, dot(n, normalize(vec3(dir, 0.4)))));
    }

    // Soft directional shadow march toward upper-left key sun angle
    if (i < 6) {
      vec2 sunDir = normalize(vec2(-0.55, 0.83));
      float shPx = (float(i) + 1.0) * (5.0 + uShadowSoftness * 9.0);
      vec2 shUv = clamp(vUv + (sunDir + dir * 0.22 * uShadowSoftness) * uTexelSize * shPx, vec2(0.0), vec2(1.0));
      float shD = readLinearDepth(shUv);
      if (shD < d - 0.0012 && (d - shD) < 0.06) {
        shadowAccum += 1.0;
      }
    }
  }

  // Screen-space Fresnel soft reflection march
  vec3 viewDir = normalize(vec3((vUv - 0.5) * 1.4, -1.0));
  vec3 reflVec = reflect(viewDir, n);
  float fresnel = pow(1.0 - max(0.0, dot(-viewDir, n)), 3.2);
  fresnel = clamp(0.08 + fresnel * 0.85, 0.0, 0.92);

  if (uReflIntensity > 0.01) {
    vec2 marchDir = normalize(reflVec.xy + vec2(1e-4));
    for (int s = 1; s <= 10; s++) {
      float dist = float(s) * 9.5;
      vec2 rUv = vUv + marchDir * uTexelSize * dist;
      if (rUv.x < 0.0 || rUv.x > 1.0 || rUv.y < 0.0 || rUv.y > 1.0) break;
      float rD = readLinearDepth(rUv);
      if (rD < d + 0.055 && rD > d - 0.08) {
        float w = 1.0 - float(s) / 11.0;
        reflAccum += texture2D(uColor, rUv).rgb * w;
        reflWeight += w;
        if (rD < d - 0.002) break;
      }
    }
  }

  float ao = 1.0 - clamp((aoAccum / float(SAMPLES)) * 1.45 * uAoStrength, 0.0, 0.72);
  float softShadow = 1.0 - clamp((shadowAccum / 6.0) * 0.34 * uShadowSoftness, 0.0, 0.42);
  vec3 indirect = (giAccum / float(SAMPLES)) * 0.92 * uGiIntensity;
  vec3 refl = reflWeight > 0.01 ? (reflAccum / reflWeight) : vec3(0.0);

  // Subtle sky-hemisphere lift for upward-facing ship decks/wings
  float skyLift = max(0.0, n.y) * 0.055 * uGiIntensity;
  vec3 color = base.rgb * ao * softShadow + indirect + vec3(0.08, 0.11, 0.16) * skyLift;
  color = mix(color, max(color, refl * 1.08), fresnel * 0.36 * uReflIntensity);

  gl_FragColor = vec4(color, 1.0);
}
`;

// WebGL2 fallback À-Trous bilateral wavelet denoiser
const ATROUS_FRAG = /* glsl */ `
uniform sampler2D uColor;
uniform sampler2D uGBuf;
uniform vec2 uTexelSize;
uniform float uStepWidth;
uniform float uSigmaColor;
uniform float uSigmaNormal;
uniform float uSigmaDepth;
varying vec2 vUv;

void main() {
  vec4 cVal = texture2D(uColor, vUv);
  vec4 cG = texture2D(uGBuf, vUv);
  vec3 cNorm = normalize(cG.xyz * 2.0 - 1.0);
  float cDepth = cG.w;

  float k[5];
  k[0] = 0.0625; k[1] = 0.25; k[2] = 0.375; k[3] = 0.25; k[4] = 0.0625;

  vec3 sum = vec3(0.0);
  float wSum = 0.0;

  for (int dy = -2; dy <= 2; dy++) {
    for (int dx = -2; dx <= 2; dx++) {
      vec2 suv = clamp(vUv + vec2(float(dx), float(dy)) * uTexelSize * uStepWidth, vec2(0.0), vec2(1.0));
      vec4 sVal = texture2D(uColor, suv);
      vec4 sG = texture2D(uGBuf, suv);
      vec3 sNorm = normalize(sG.xyz * 2.0 - 1.0);
      float sDepth = sG.w;

      vec3 dc = sVal.rgb - cVal.rgb;
      float wColor = exp(-dot(dc, dc) / max(0.0001, uSigmaColor * uSigmaColor));
      float nd = max(0.0, dot(cNorm, sNorm));
      float wNorm = pow(nd, uSigmaNormal);
      float dd = abs(sDepth - cDepth);
      float wDepth = exp(-dd / max(0.0001, uSigmaDepth));
      float kw = k[dx + 2] * k[dy + 2];
      float w = kw * wColor * wNorm * wDepth;
      sum += sVal.rgb * w;
      wSum += w;
    }
  }

  gl_FragColor = vec4(wSum > 0.0001 ? sum / wSum : cVal.rgb, 1.0);
}
`;

// Final cinematic optics: DoF bokeh, bloom/halation, AgX/ACES, grading, grain, vignette, 2.39:1 letterbox
const FINAL_FRAG = /* glsl */ `
uniform sampler2D uColor;
uniform sampler2D uGBuf;
uniform vec2 uTexelSize;
uniform vec2 uResolution;
uniform float uExposure;
uniform float uToneMapping; // 0 = ACES, 1 = AgX
uniform float uBloomIntensity;
uniform float uDofEnabled;
uniform float uFocusNorm;
uniform float uAperture;
uniform float uFilmGrain;
uniform float uVignette;
uniform float uLetterbox;
uniform float uSaturation;
uniform float uContrast;
uniform float uWarmth;
uniform float uTealShadow;
varying vec2 vUv;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 acesToneMap(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

vec3 agxDefaultContrastApprox(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return + 15.5 * x4 * x2
         - 40.14 * x4 * x
         + 31.96 * x4
         - 6.868 * x2 * x
         + 0.4298 * x2
         + 0.1191 * x
         - 0.00232;
}

vec3 linearToSRGB(vec3 c) {
  c = clamp(c, vec3(0.0), vec3(1.0));
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(max(c, vec3(1e-6)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}

vec3 agxToneMap(vec3 col) {
  const mat3 agxMat = mat3(
    0.84247906, 0.04232824, 0.04237565,
    0.07843360, 0.87846864, 0.07843360,
    0.07922375, 0.07916613, 0.87914297
  );
  const mat3 agxMatInv = mat3(
    1.19687900, -0.05289685, -0.05297163,
    -0.09802088, 1.15190313, -0.09804345,
    -0.09902974, -0.09896118, 1.15107367
  );
  vec3 v = agxMat * max(col, vec3(0.0));
  v = clamp(log2(max(v, vec3(1e-6))), -12.47393, 4.026069);
  v = (v - (-12.47393)) / (4.026069 - (-12.47393));
  v = clamp(agxDefaultContrastApprox(v), 0.0, 1.0);
  v = agxMatInv * v;
  // Blender/Three.js AgX sigmoid outputs ~2.2-encoded values; linearize before linearToSRGB()
  v = pow(max(v, vec3(0.0)), vec3(2.2));
  return clamp(v, 0.0, 1.0);
}

void main() {
  vec2 centered = vUv - 0.5;
  vec3 col = max(vec3(0.0), texture2D(uColor, vUv).rgb);

  // Subtle HDR micro-contrast / clarity (keeps aircraft & ship silhouettes crisp after denoising)
  vec3 nL = max(vec3(0.0), texture2D(uColor, clamp(vUv - vec2(uTexelSize.x, 0.0), vec2(0.0), vec2(1.0))).rgb);
  vec3 nR = max(vec3(0.0), texture2D(uColor, clamp(vUv + vec2(uTexelSize.x, 0.0), vec2(0.0), vec2(1.0))).rgb);
  vec3 nU = max(vec3(0.0), texture2D(uColor, clamp(vUv + vec2(0.0, uTexelSize.y), vec2(0.0), vec2(1.0))).rgb);
  vec3 nD = max(vec3(0.0), texture2D(uColor, clamp(vUv - vec2(0.0, uTexelSize.y), vec2(0.0), vec2(1.0))).rgb);
  vec3 blur4 = (nL + nR + nU + nD) * 0.25;
  col = max(vec3(0.0), col + (col - blur4) * 0.38);

  // Physical golden-angle bokeh Depth of Field (foreground-aware auto-focus + sharp deadzone)
  if (uDofEnabled > 0.5) {
    float depth = texture2D(uGBuf, vUv).w;
    float fCenter = texture2D(uGBuf, vec2(0.5, 0.5)).w;
    float fMid = texture2D(uGBuf, vec2(0.5, 0.36)).w;
    float fLow = texture2D(uGBuf, vec2(0.5, 0.22)).w;
    float focusSample = min(fCenter, min(fMid, fLow));
    float effFocus = focusSample < 0.90 ? focusSample : uFocusNorm;
    float coc = max(0.0, abs(depth - effFocus) * (4.2 / max(1.6, uAperture)) - 0.08);
    coc = clamp(coc, 0.0, 1.0);
    if (coc > 0.02) {
      vec3 blur = col;
      float w = 1.0;
      float rMax = coc * 7.5;
      for (int i = 1; i <= 16; i++) {
        float fi = float(i);
        float a = fi * 2.39996323;
        float r = sqrt(fi / 16.0) * rMax;
        vec2 suv = clamp(vUv + vec2(cos(a), sin(a)) * uTexelSize * r, vec2(0.0), vec2(1.0));
        vec3 sc = max(vec3(0.0), texture2D(uColor, suv).rgb);
        float sw = 1.0 + max(0.0, dot(sc, vec3(0.299, 0.587, 0.114)) - 0.72) * 1.6;
        blur += sc * sw;
        w += sw;
      }
      col = blur / w;
    }
  }

  // Soft wide luminance bloom / halation (in HDR linear space)
  if (uBloomIntensity > 0.01) {
    vec3 bloom = vec3(0.0);
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.78539816;
      vec2 o1 = vec2(cos(a), sin(a)) * uTexelSize * 8.0;
      vec2 o2 = vec2(cos(a + 0.39), sin(a + 0.39)) * uTexelSize * 18.0;
      vec3 c1 = max(vec3(0.0), texture2D(uColor, clamp(vUv + o1, vec2(0.0), vec2(1.0))).rgb);
      vec3 c2 = max(vec3(0.0), texture2D(uColor, clamp(vUv + o2, vec2(0.0), vec2(1.0))).rgb);
      float l1 = max(0.0, dot(c1, vec3(0.299, 0.587, 0.114)) - 0.65);
      float l2 = max(0.0, dot(c2, vec3(0.299, 0.587, 0.114)) - 0.72);
      bloom += c1 * l1 * 0.65 + c2 * l2 * 0.35;
    }
    col += (bloom / 8.0) * uBloomIntensity * 1.35;
  }

  // Exposure & tone mapping (in linear HDR space)
  col *= uExposure;
  col = uToneMapping > 0.5 ? agxToneMap(col) : acesToneMap(col);

  // Convert linear -> display sRGB before perceptual grading & 8-bit output
  col = linearToSRGB(col);

  // Multiplicative split-toning (keeps deep ocean blacks crisp instead of grey lift)
  float luma = dot(col, vec3(0.299, 0.587, 0.114));
  vec3 shadowMult = vec3(1.0) + vec3(-0.10, 0.02, 0.12) * uTealShadow;
  vec3 highMult = vec3(1.0) + vec3(0.10, 0.04, -0.09) * uWarmth;
  col *= mix(shadowMult, highMult, smoothstep(0.15, 0.85, luma));

  // Contrast & saturation
  col = clamp((col - 0.5) * uContrast + 0.5, 0.0, 1.0);
  float l2 = dot(col, vec3(0.299, 0.587, 0.114));
  col = clamp(mix(vec3(l2), col, uSaturation), 0.0, 1.0);

  // Subtle radial vignette
  float dist = length(centered * vec2(1.15, 1.0));
  col *= 1.0 - smoothstep(0.40, 1.0, dist) * uVignette;

  // Fine dither + film grain (eliminates 8-bit sky/ocean gradient banding)
  float dither = (hash12(vUv * uResolution) - 0.5) * (1.2 / 255.0);
  float g = uFilmGrain > 0.001 ? (hash12(vUv * uResolution + 17.3) - 0.5) * uFilmGrain * 0.055 : 0.0;
  col = clamp(col + vec3(dither + g), 0.0, 1.0);

  // 2.39:1 cinemascope letterbox
  if (uLetterbox > 0.5) {
    float aspect = uResolution.x / max(1.0, uResolution.y);
    if (aspect < 2.38) {
      float visibleRatio = aspect / 2.39;
      float bar = (1.0 - visibleRatio) * 0.5;
      if (vUv.y < bar || vUv.y > 1.0 - bar) {
        col = vec3(0.0);
      }
    }
  }

  gl_FragColor = vec4(col, 1.0);
}
`;

export function resolveCaptureDimensions(
  preset: CaptureResolutionPreset,
  viewportW: number,
  viewportH: number,
  maxTextureSize: number,
): { width: number; height: number } {
  const aspect = Math.max(0.5, viewportW / Math.max(1, viewportH));
  let targetW = Math.round(viewportW);
  if (preset === "2k") targetW = Math.max(targetW, 2560);
  if (preset === "4k") targetW = Math.max(targetW, 3840);
  const clampedW = Math.min(targetW, Math.max(512, maxTextureSize));
  const clampedH = Math.min(Math.round(clampedW / aspect), Math.max(512, maxTextureSize));
  return { width: clampedW, height: clampedH };
}

export class CinematicCaptureEngine {
  private readonly quadScene = new THREE.Scene();
  private readonly quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quadGeo = new THREE.PlaneGeometry(2, 2);
  private readonly quadMesh = new THREE.Mesh(this.quadGeo);
  private webgpuAtrous: WebGpuAtrousAccelerator | null = null;
  private webgpuProbed = false;
  private cachedBackend: CaptureBackend = "webgl2-fallback";

  constructor() {
    this.quadScene.add(this.quadMesh);
  }

  async detectBackend(): Promise<CaptureBackend> {
    if (this.webgpuProbed) return this.cachedBackend;
    this.webgpuProbed = true;
    this.webgpuAtrous = await tryCreateWebGpuAtrous();
    this.cachedBackend = this.webgpuAtrous ? "webgpu-compute" : "webgl2-fallback";
    return this.cachedBackend;
  }

  getBackend(): CaptureBackend {
    return this.cachedBackend;
  }

  private renderQuad(
    renderer: THREE.WebGLRenderer,
    material: THREE.ShaderMaterial,
    target: THREE.WebGLRenderTarget | null,
  ): void {
    this.quadMesh.material = material;
    renderer.setRenderTarget(target);
    renderer.render(this.quadScene, this.quadCamera);
  }

  private readTargetToDataUrl(
    renderer: THREE.WebGLRenderer,
    target: THREE.WebGLRenderTarget,
    format: "png" | "webp",
  ): string {
    const { width, height } = target;
    const pixels = new Uint8Array(width * height * 4);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    const img = ctx.createImageData(width, height);
    // Flip Y from WebGL bottom-left origin
    for (let y = 0; y < height; y++) {
      const srcRow = (height - 1 - y) * width * 4;
      const dstRow = y * width * 4;
      img.data.set(pixels.subarray(srcRow, srcRow + width * 4), dstRow);
    }
    ctx.putImageData(img, 0, 0);
    return format === "webp"
      ? canvas.toDataURL("image/webp", 0.94)
      : canvas.toDataURL("image/png");
  }

  private readTargetPixelsFlipped(
    renderer: THREE.WebGLRenderer,
    target: THREE.WebGLRenderTarget,
  ): Uint8ClampedArray {
    const { width, height } = target;
    const raw = new Uint8Array(width * height * 4);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, raw);
    const out = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      const src = (height - 1 - y) * width * 4;
      const dst = y * width * 4;
      out.set(raw.subarray(src, src + width * 4), dst);
    }
    return out;
  }

  private createTextureFromFlipped(
    data: Uint8ClampedArray,
    width: number,
    height: number,
  ): THREE.DataTexture {
    const flipped = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      const src = (height - 1 - y) * width * 4;
      const dst = y * width * 4;
      flipped.set(data.subarray(src, src + width * 4), dst);
    }
    const tex = new THREE.DataTexture(flipped, width, height, THREE.RGBAFormat);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }

  async capture(params: {
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    settings: CaptureSettings;
    signal?: AbortSignal;
    onProgress?: (p: CaptureProgress) => void;
    onPreview?: (dataUrl: string) => void;
  }): Promise<CaptureResult | null> {
    const { renderer, scene, camera, settings, signal, onProgress, onPreview } = params;
    const t0 = performance.now();
    const backend = await this.detectBackend();

    const maxTex = Math.min(renderer.capabilities.maxTextureSize || 4096, 4096);
    const viewport = renderer.getSize(new THREE.Vector2());
    const { width, height } = resolveCaptureDimensions(
      settings.resolution,
      viewport.x,
      viewport.y,
      maxTex,
    );

    onProgress?.({
      phase: "preparing",
      sample: 0,
      totalSamples: settings.samples,
      progress: 0.04,
      backend,
      elapsedMs: performance.now() - t0,
    });

    const useHalfFloat =
      renderer.capabilities.isWebGL2 ||
      Boolean(renderer.extensions.get("OES_texture_half_float"));
    const hdrType = useHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
    const hdrOpts: THREE.RenderTargetOptions = {
      type: hdrType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    };
    const byteOpts: THREE.RenderTargetOptions = {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    };
    const rtCurrent = new THREE.WebGLRenderTarget(width, height, hdrOpts);
    const rtAccumA = new THREE.WebGLRenderTarget(width, height, hdrOpts);
    const rtAccumB = new THREE.WebGLRenderTarget(width, height, hdrOpts);
    const rtGBuf = new THREE.WebGLRenderTarget(width, height, byteOpts);
    const rtHybrid = new THREE.WebGLRenderTarget(width, height, hdrOpts);
    const rtDenoiseA = new THREE.WebGLRenderTarget(width, height, hdrOpts);
    const rtDenoiseB = new THREE.WebGLRenderTarget(width, height, hdrOpts);
    const rtFinal = new THREE.WebGLRenderTarget(width, height, byteOpts);

    const gbufMat = new THREE.ShaderMaterial({
      vertexShader: GBUFFER_VERT,
      fragmentShader: GBUFFER_FRAG,
      uniforms: {
        uNear: { value: camera.near },
        uFar: { value: Math.min(camera.far, 900) },
      },
    });
    const accumMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: ACCUM_FRAG,
      uniforms: {
        uPrev: { value: rtAccumA.texture },
        uCurrent: { value: rtCurrent.texture },
        uBlend: { value: 1.0 },
      },
    });
    const hybridMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: HYBRID_RT_FRAG,
      uniforms: {
        uColor: { value: rtAccumA.texture },
        uGBuf: { value: rtGBuf.texture },
        uTexelSize: { value: new THREE.Vector2(1 / width, 1 / height) },
        uNear: { value: camera.near },
        uFar: { value: Math.min(camera.far, 900) },
        uGiIntensity: { value: settings.giIntensity },
        uReflIntensity: { value: settings.reflectionIntensity },
        uShadowSoftness: { value: settings.shadowSoftness },
        uAoStrength: { value: settings.aoStrength },
        uSeed: { value: 0 },
      },
    });
    const atrousMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: ATROUS_FRAG,
      uniforms: {
        uColor: { value: rtHybrid.texture },
        uGBuf: { value: rtGBuf.texture },
        uTexelSize: { value: new THREE.Vector2(1 / width, 1 / height) },
        uStepWidth: { value: 1 },
        uSigmaColor: { value: 0.11 },
        uSigmaNormal: { value: 64 },
        uSigmaDepth: { value: 0.012 },
      },
    });
    const focusNorm = Math.max(
      0,
      Math.min(1, (settings.focusDistance - camera.near) / Math.max(0.001, Math.min(camera.far, 900) - camera.near)),
    );
    const finalMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: FINAL_FRAG,
      uniforms: {
        uColor: { value: rtDenoiseA.texture },
        uGBuf: { value: rtGBuf.texture },
        uTexelSize: { value: new THREE.Vector2(1 / width, 1 / height) },
        uResolution: { value: new THREE.Vector2(width, height) },
        uExposure: { value: settings.exposure },
        uToneMapping: { value: settings.toneMapping === "agx" ? 1.0 : 0.0 },
        uBloomIntensity: { value: settings.bloomIntensity },
        uDofEnabled: { value: settings.dofEnabled ? 1.0 : 0.0 },
        uFocusNorm: { value: focusNorm },
        uAperture: { value: settings.aperture },
        uFilmGrain: { value: settings.filmGrain },
        uVignette: { value: settings.vignette },
        uLetterbox: { value: settings.letterbox ? 1.0 : 0.0 },
        uSaturation: { value: settings.saturation },
        uContrast: { value: settings.contrast },
        uWarmth: { value: settings.warmth },
        uTealShadow: { value: settings.tealShadowTint },
      },
    });

    const prevTarget = renderer.getRenderTarget();
    const prevOverride = scene.overrideMaterial;
    const prevToneMapping = renderer.toneMapping;
    const prevExposure = renderer.toneMappingExposure;

    let tempGpuTex: THREE.DataTexture | null = null;
    try {
      // Capture clean "Before" frame matching real-time ACES + sRGB output
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.setRenderTarget(rtCurrent);
      renderer.render(scene, camera);
      const savedTonemap = finalMat.uniforms.uToneMapping.value;
      const savedExp = finalMat.uniforms.uExposure.value;
      const savedBloom = finalMat.uniforms.uBloomIntensity.value;
      const savedDof = finalMat.uniforms.uDofEnabled.value;
      const savedGrain = finalMat.uniforms.uFilmGrain.value;
      const savedVig = finalMat.uniforms.uVignette.value;
      const savedLetter = finalMat.uniforms.uLetterbox.value;
      const savedSat = finalMat.uniforms.uSaturation.value;
      const savedCon = finalMat.uniforms.uContrast.value;
      const savedWarm = finalMat.uniforms.uWarmth.value;
      const savedTeal = finalMat.uniforms.uTealShadow.value;
      finalMat.uniforms.uColor.value = rtCurrent.texture;
      finalMat.uniforms.uToneMapping.value = 0.0;
      finalMat.uniforms.uExposure.value = prevExposure;
      finalMat.uniforms.uBloomIntensity.value = 0.0;
      finalMat.uniforms.uDofEnabled.value = 0.0;
      finalMat.uniforms.uFilmGrain.value = 0.0;
      finalMat.uniforms.uVignette.value = 0.0;
      finalMat.uniforms.uLetterbox.value = 0.0;
      finalMat.uniforms.uSaturation.value = 1.0;
      finalMat.uniforms.uContrast.value = 1.0;
      finalMat.uniforms.uWarmth.value = 0.0;
      finalMat.uniforms.uTealShadow.value = 0.0;
      this.renderQuad(renderer, finalMat, rtFinal);
      const beforeDataUrl = this.readTargetToDataUrl(renderer, rtFinal, settings.format);
      finalMat.uniforms.uToneMapping.value = savedTonemap;
      finalMat.uniforms.uExposure.value = savedExp;
      finalMat.uniforms.uBloomIntensity.value = savedBloom;
      finalMat.uniforms.uDofEnabled.value = savedDof;
      finalMat.uniforms.uFilmGrain.value = savedGrain;
      finalMat.uniforms.uVignette.value = savedVig;
      finalMat.uniforms.uLetterbox.value = savedLetter;
      finalMat.uniforms.uSaturation.value = savedSat;
      finalMat.uniforms.uContrast.value = savedCon;
      finalMat.uniforms.uWarmth.value = savedWarm;
      finalMat.uniforms.uTealShadow.value = savedTeal;

      // Render view-space normal + linear depth G-buffer
      scene.overrideMaterial = gbufMat;
      renderer.setRenderTarget(rtGBuf);
      renderer.render(scene, camera);
      scene.overrideMaterial = prevOverride;

      // Progressive accumulation with Halton sub-pixel jitter
      renderer.toneMapping = THREE.NoToneMapping;
      let accumRead = rtAccumA;
      let accumWrite = rtAccumB;
      const total = Math.max(4, Math.min(64, Math.round(settings.samples)));

      for (let i = 0; i < total; i++) {
        if (signal?.aborted) {
          onProgress?.({
            phase: "cancelled",
            sample: i,
            totalSamples: total,
            progress: i / total,
            backend,
            elapsedMs: performance.now() - t0,
          });
          return null;
        }
        const jx = (halton(i + 1, 2) - 0.5) * 0.9;
        const jy = (halton(i + 1, 3) - 0.5) * 0.9;
        camera.setViewOffset(width, height, jx, jy, width, height);
        renderer.setRenderTarget(rtCurrent);
        renderer.render(scene, camera);
        camera.clearViewOffset();

        accumMat.uniforms.uPrev.value = accumRead.texture;
        accumMat.uniforms.uCurrent.value = rtCurrent.texture;
        accumMat.uniforms.uBlend.value = i === 0 ? 1.0 : 1.0 / (i + 1);
        this.renderQuad(renderer, accumMat, accumWrite);

        const tmp = accumRead;
        accumRead = accumWrite;
        accumWrite = tmp;

        // Progressive live preview every 4 samples
        if (onPreview && (i === 0 || (i + 1) % 4 === 0 || i === total - 1)) {
          hybridMat.uniforms.uColor.value = accumRead.texture;
          hybridMat.uniforms.uSeed.value = i * 1.37;
          this.renderQuad(renderer, hybridMat, rtHybrid);
          finalMat.uniforms.uColor.value = rtHybrid.texture;
          this.renderQuad(renderer, finalMat, rtFinal);
          onPreview(this.readTargetToDataUrl(renderer, rtFinal, "webp"));
        }

        onProgress?.({
          phase: "tracing",
          sample: i + 1,
          totalSamples: total,
          progress: 0.08 + ((i + 1) / total) * 0.62,
          backend,
          elapsedMs: performance.now() - t0,
        });
        await new Promise((r) => requestAnimationFrame(() => r(undefined)));
      }

      if (signal?.aborted) return null;

      // Full hybrid soft ray-tracing pass
      onProgress?.({
        phase: "reconstructing",
        sample: total,
        totalSamples: total,
        progress: 0.74,
        backend,
        elapsedMs: performance.now() - t0,
      });
      await new Promise((r) => requestAnimationFrame(() => r(undefined)));

      hybridMat.uniforms.uColor.value = accumRead.texture;
      hybridMat.uniforms.uSeed.value = total * 2.13;
      this.renderQuad(renderer, hybridMat, rtHybrid);

      // Edge-stopping À-Trous ray reconstruction: keep full HalfFloat HDR on GPU when supported
      let denoisedTex: THREE.Texture = rtHybrid.texture;
      if (this.webgpuAtrous && hdrType === THREE.UnsignedByteType) {
        const colPixels = this.readTargetPixelsFlipped(renderer, rtHybrid);
        const gPixels = this.readTargetPixelsFlipped(renderer, rtGBuf);
        const denoised = await this.webgpuAtrous.denoise(colPixels, gPixels, width, height, 3);
        if (denoised) {
          tempGpuTex = this.createTextureFromFlipped(denoised, width, height);
          denoisedTex = tempGpuTex;
        }
      }

      if (!tempGpuTex) {
        let src = rtHybrid;
        let dst = rtDenoiseA;
        for (let iter = 0; iter < 3; iter++) {
          atrousMat.uniforms.uColor.value = src.texture;
          atrousMat.uniforms.uStepWidth.value = 1 << iter;
          atrousMat.uniforms.uSigmaColor.value = 0.11 * Math.pow(0.7, iter);
          this.renderQuad(renderer, atrousMat, dst);
          src = dst;
          dst = dst === rtDenoiseA ? rtDenoiseB : rtDenoiseA;
        }
        denoisedTex = src.texture;
      }

      onProgress?.({
        phase: "finishing",
        sample: total,
        totalSamples: total,
        progress: 0.92,
        backend,
        elapsedMs: performance.now() - t0,
      });

      finalMat.uniforms.uColor.value = denoisedTex;
      this.renderQuad(renderer, finalMat, rtFinal);
      const afterDataUrl = this.readTargetToDataUrl(renderer, rtFinal, settings.format);

      const elapsedMs = performance.now() - t0;
      onProgress?.({
        phase: "done",
        sample: total,
        totalSamples: total,
        progress: 1,
        backend,
        elapsedMs,
      });
      return {
        beforeDataUrl,
        afterDataUrl,
        ptRawDataUrl: afterDataUrl,
        compositeDataUrl: afterDataUrl,
        width,
        height,
        backend,
        samples: total,
        elapsedMs,
        format: settings.format,
        meshCount: 0,
        triangleCount: 0,
      };
    } finally {
      camera.clearViewOffset();
      scene.overrideMaterial = prevOverride;
      renderer.setRenderTarget(prevTarget);
      renderer.toneMapping = prevToneMapping;
      renderer.toneMappingExposure = prevExposure;
      tempGpuTex?.dispose();
      rtCurrent.dispose();
      rtAccumA.dispose();
      rtAccumB.dispose();
      rtGBuf.dispose();
      rtHybrid.dispose();
      rtDenoiseA.dispose();
      rtDenoiseB.dispose();
      rtFinal.dispose();
      gbufMat.dispose();
      accumMat.dispose();
      hybridMat.dispose();
      atrousMat.dispose();
      finalMat.dispose();
    }
  }

  dispose(): void {
    this.webgpuAtrous?.dispose();
    this.quadGeo.dispose();
  }
}
