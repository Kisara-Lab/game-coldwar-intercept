import * as THREE from "three";
import {
  HalfFloatType,
  Layers,
  PostProcessing,
  RenderTarget,
  type PerspectiveCamera,
  type Scene,
  type WebGPURenderer,
} from "three/webgpu";
import {
  Fn,
  Loop,
  clamp,
  diffuseColor,
  dot,
  exp,
  float,
  floor,
  fract,
  int,
  max,
  metalness,
  min,
  mix,
  mrt,
  mul,
  normalView,
  output,
  pass,
  perspectiveDepthToViewZ,
  pow,
  roughness,
  rtt,
  sample,
  screenUV,
  sin,
  smoothstep,
  texture,
  texture3D,
  uniform,
  vec2,
  vec3,
  vec4,
  velocity,
} from "three/tsl";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { ssgi } from "three/addons/tsl/display/SSGINode.js";
import { temporalReproject } from "three/addons/tsl/display/TemporalReprojectNode.js";
import { recurrentDenoise } from "three/addons/tsl/display/RecurrentDenoiseNode.js";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { ssr } from "three/addons/tsl/display/SSRNode.js";
import { oitPass } from "three/addons/tsl/display/OITPassNode.js";
import { godrays } from "three/addons/tsl/display/GodraysNode.js";
import { bilateralBlur } from "three/addons/tsl/display/BilateralBlurNode.js";
import { traa } from "three/addons/tsl/display/TRAANode.js";
import { taau } from "three/addons/tsl/display/TAAUNode.js";
import { fsr1 } from "three/addons/tsl/display/FSR1Node.js";
import { sharpen } from "three/addons/tsl/display/SharpenNode.js";
import type { CdiNdlssFgMode, CdiNdlssGen, CdiNdlssStyle, UpscalerMode } from "../ui/settings";
import type { NativeWebGpuUltraResources } from "./webgpu-ultra";
import type { GpuTimestampPassHook } from "./webgpu-profiler";
import type { WebGpuCdiNdlssSrRuntime } from "./webgpu-cdi-ndlss-sr";
import type { WebGpuCdiNdlss2Runtime } from "./webgpu-cdi-ndlss2";
import type { WebGpuCdiNdlss3Runtime } from "./webgpu-cdi-ndlss3";
import type { WebGpuCdiNdlssFgRuntime } from "./webgpu-cdi-ndlss-fg";

export const OPAQUE_HULL_LAYER = 1;

export interface CdiNcdiNdlssBudget {
  readonly tier: "NATIVE" | "QUALITY" | "BALANCED" | "PERFORMANCE" | "ULTRA_PERF" | "EXTREME" | "HYPER_EXTREME";
  readonly ssgiScale: number;
  readonly ssgiSlices: number;
  readonly ssgiSteps: number;
  readonly ssrScale: number;
  readonly denoiseScale: number;
  readonly godraysScale: number;
  readonly godraysSteps: number;
  readonly planarScale: number;
  readonly planarInterval: number;
  readonly shadowInterval: number;
}

export function resolveCdiNcdiNdlssBudget(
  mode: UpscalerMode,
  scale: number,
  isEpic: boolean,
  epicCine: boolean,
): CdiNcdiNdlssBudget {
  if (mode !== "cdi-ndlss") {
    return {
      tier: "NATIVE",
      ssgiScale: isEpic ? (epicCine ? 1.0 : 0.75) : 0.5,
      ssgiSlices: isEpic ? 4 : 2,
      ssgiSteps: isEpic ? 16 : 8,
      ssrScale: isEpic ? (epicCine ? 1.0 : 0.75) : 0.5,
      denoiseScale: 1.0,
      godraysScale: 0.5,
      godraysSteps: 56,
      planarScale: isEpic ? 0.75 : 0.5,
      planarInterval: 1,
      shadowInterval: 1,
    };
  }
  if (scale >= 0.67) {
    return {
      tier: "QUALITY",
      ssgiScale: isEpic ? 0.65 : 0.45,
      ssgiSlices: isEpic ? 3 : 2,
      ssgiSteps: isEpic ? 12 : 6,
      ssrScale: isEpic ? 0.68 : 0.45,
      denoiseScale: 0.85,
      godraysScale: 0.45,
      godraysSteps: 40,
      planarScale: isEpic ? 0.6 : 0.45,
      planarInterval: 1,
      shadowInterval: 2,
    };
  }
  if (scale >= 0.58) {
    return {
      tier: "BALANCED",
      ssgiScale: isEpic ? 0.5 : 0.4,
      ssgiSlices: 2,
      ssgiSteps: isEpic ? 10 : 6,
      ssrScale: isEpic ? 0.55 : 0.4,
      denoiseScale: 0.7,
      godraysScale: 0.4,
      godraysSteps: 32,
      planarScale: isEpic ? 0.5 : 0.4,
      planarInterval: 2,
      shadowInterval: 2,
    };
  }
  if (scale >= 0.49) {
    return {
      tier: "PERFORMANCE",
      ssgiScale: isEpic ? 0.42 : 0.35,
      ssgiSlices: 2,
      ssgiSteps: isEpic ? 8 : 5,
      ssrScale: isEpic ? 0.45 : 0.35,
      denoiseScale: 0.6,
      godraysScale: 0.35,
      godraysSteps: 24,
      planarScale: isEpic ? 0.4 : 0.35,
      planarInterval: 3,
      shadowInterval: 3,
    };
  }
  if (scale < 0.29) {
    return {
      tier: "HYPER_EXTREME",
      ssgiScale: isEpic ? 0.28 : 0.25,
      ssgiSlices: isEpic ? 2 : 1,
      ssgiSteps: 4,
      ssrScale: isEpic ? 0.28 : 0.25,
      denoiseScale: 0.35,
      godraysScale: 0.25,
      godraysSteps: 12,
      planarScale: 0.28,
      planarInterval: 4,
      shadowInterval: 4,
    };
  }
  if (scale < 0.40) {
    return {
      tier: "EXTREME",
      ssgiScale: isEpic ? 0.35 : 0.25,
      ssgiSlices: isEpic ? 2 : 1,
      ssgiSteps: 4,
      ssrScale: isEpic ? 0.35 : 0.28,
      denoiseScale: 0.4,
      godraysScale: 0.28,
      godraysSteps: 16,
      planarScale: 0.32,
      planarInterval: 4,
      shadowInterval: 4,
    };
  }
  return {
    tier: "ULTRA_PERF",
    ssgiScale: isEpic ? 0.35 : 0.3,
    ssgiSlices: 2,
    ssgiSteps: isEpic ? 6 : 4,
    ssrScale: isEpic ? 0.38 : 0.3,
    denoiseScale: 0.5,
    godraysScale: 0.3,
    godraysSteps: 20,
    planarScale: isEpic ? 0.35 : 0.3,
    planarInterval: 4,
    shadowInterval: 4,
  };
}

export interface NativeWebGpuPostPipeline {
  readonly postProcessing: PostProcessing;
  readonly uSunPosition: any;
  readonly uGodRayStrength: any;
  readonly uGodRayColor: any;
  readonly uChromaticAberration: any;
  readonly uResolution: any;
  readonly uSunScreenDir: any;
  readonly upscalerMode: UpscalerMode;
  readonly requestedScale: number;
  readonly internalScale: number;
  readonly scaleClamped: boolean;
  readonly internalWidth: number;
  readonly internalHeight: number;
  readonly outputWidth: number;
  readonly outputHeight: number;
  readonly maxTextureDimension2D: number;
  readonly traaEnabled: boolean;
  readonly epicCinematographyEnabled: boolean;
  readonly oitEnabled: boolean;
  readonly oitRevealageTexture: THREE.Texture | null;
  readonly stochasticSsrEnabled: boolean;
  readonly godrays3dEnabled: boolean;
  readonly multiBounceSsgiEnabled: boolean;
  readonly cdiNdlssSrAvailable: boolean;
  readonly cdiNdlssVersion: "v1" | "v2" | "v3" | "none";
  readonly cdiNdlssGen: CdiNdlssGen;
  readonly cdiNdlssSrWeightsSource: string;
  readonly cdiNdlssParamCount: number;
  readonly cdiNdlssRrActive: boolean;
  readonly cdiNdlssNeuralTaauActive: boolean;
  readonly cdiNdlssStyle: CdiNdlssStyle;
  captureAlignedDatasetFrame?(): Promise<{
    width: number;
    height: number;
    near: number;
    far: number;
    rgbB64: string;
    depthB64: string;
    normalB64: string;
    mrB64: string;
    revB64: string;
    rawGiB64?: string;
    rawGiFmt?: string;
    rawGiW?: number;
    rawGiH?: number;
    rawAoB64?: string;
    rawAoW?: number;
    rawAoH?: number;
    rawSsrB64?: string;
    rawSsrW?: number;
    rawSsrH?: number;
    albedoB64?: string;
    albedoW?: number;
    albedoH?: number;
    velB64?: string;
    velW?: number;
    velH?: number;
    srOutB64?: string;
  } | null>;
  readonly cdiNdlssDrsEnabled: boolean;
  readonly cdiNdlssFgEnabled: boolean;
  readonly cdiNdlssFgMode: CdiNdlssFgMode;
  readonly cdiNdlssFgBackend: "neural-nfg1" | "classic" | "off";
  readonly cdiNdlssFgRealFrames: number;
  readonly cdiNdlssFgGenFrames: number;
  readonly cdiNdlssFgCuts: number;
  readonly cdiNdlssBudget: CdiNcdiNdlssBudget;
  readonly ssgiEnabled: boolean;
  readonly ssgiSupported: boolean;
  readonly ssgiScale: number;
  readonly ssrEnabled: boolean;
  readonly hizEffectsEnabled: boolean;
  readonly hizConsumersCount: number;
  readonly hizMode: string;
  readonly froxelEnabled: boolean;
  setUpscaler(mode: UpscalerMode, scale?: number): void;
  setEpicCinematography(enabled: boolean): void;
  setStochasticSsrEnabled(enabled: boolean): void;
  setGodrays3dEnabled(enabled: boolean): void;
  setCdiNdlssDrsEnabled(enabled: boolean): void;
  setCdiNdlssFgEnabled(enabled: boolean): void;
  setCdiNdlssFgMode(mode: CdiNdlssFgMode): void;
  setCdiNdlssStyle(style: CdiNdlssStyle): void;
  setCdiNdlssGen?(gen: CdiNdlssGen): void;
  setTaauNoRcas(disabled: boolean): void;
  notifySceneCut(): void;
  stepSmartDrs(frameMs: number, nowMs: number): boolean;
  refreshResolutionLimits(): void;
  setSsgiEnabled(enabled: boolean): void;
  setHiZTexture(tex: THREE.Texture): void;
  updateHiZ(passTimer?: GpuTimestampPassHook | null): void;
  dispatchCdiNdlssSr(passTimer?: GpuTimestampPassHook | null): void;
  setCamera(camera: PerspectiveCamera): void;
  renderAsync(): Promise<void>;
  renderFrameAsync(
    isRealStep: boolean,
    fgPassTimer?: GpuTimestampPassHook | null,
    srPassTimer?: GpuTimestampPassHook | null,
    subFrameIdx?: number,
  ): Promise<{ didRenderReal: boolean; usedFgInterpolation: boolean; nextSubFrameIdx?: number }>;
  dispose(): void;
}

function createCinematicLutTexture(size = 16): THREE.DataTexture {
  const data = new Uint8Array(size * size * size * 4);
  for (let blue = 0; blue < size; blue++) {
    for (let green = 0; green < size; green++) {
      for (let red = 0; red < size; red++) {
        let r = red / (size - 1);
        let g = green / (size - 1);
        let b = blue / (size - 1);
        const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
        r = lum + (r - lum) * 1.08;
        g = lum + (g - lum) * 1.08;
        b = lum + (b - lum) * 1.08;
        r = (r - 0.5) * 1.045 + 0.5;
        g = (g - 0.5) * 1.045 + 0.5;
        b = (b - 0.5) * 1.045 + 0.5;
        r *= 1.025;
        b *= 0.965;
        const offset = (red + blue * size + green * size * size) * 4;
        data[offset] = THREE.MathUtils.clamp(r, 0, 1) * 255;
        data[offset + 1] = THREE.MathUtils.clamp(g, 0, 1) * 255;
        data[offset + 2] = THREE.MathUtils.clamp(b, 0, 1) * 255;
        data[offset + 3] = 255;
      }
    }
  }
  const tex = new THREE.DataTexture(data, size * size, size, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createObservatoryCineLutTexture(size = 32): THREE.DataTexture {
  // Perceptual (gamma ~2.2 encoded) 3D LUT domain: preserves hull shadow readability & prevents linear-space crushing.
  const data = new Uint8Array(size * size * size * 4);
  for (let blue = 0; blue < size; blue++) {
    for (let green = 0; green < size; green++) {
      for (let red = 0; red < size; red++) {
        let r = red / (size - 1);
        let g = green / (size - 1);
        let b = blue / (size - 1);

        // Gentle filmic toe lift so dark warship hulls & lattice masts retain crisp readable steel detail
        const toeMask = Math.max(0, 1 - Math.max(r, g, b) / 0.25);
        const toeLift = toeMask * toeMask * 0.012;
        r += toeLift;
        g += toeLift;
        b += toeLift;

        // Clean perceptual S-curve micro-contrast (1.04) pivoted around sRGB midtone 0.48
        r = (r - 0.48) * 1.04 + 0.48;
        g = (g - 0.48) * 1.04 + 0.48;
        b = (b - 0.48) * 1.04 + 0.48;

        // Soft filmic highlight shoulder above 0.80 (keeps wave glints, flares & sky gradients silky)
        const shoulder = (v: number) => (v > 0.80 ? 0.80 + (1 - Math.exp(-(v - 0.80) * 4.0)) * 0.20 : v);
        r = shoulder(r);
        g = shoulder(g);
        b = shoulder(b);

        const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;

        // North Atlantic sapphire-slate shadow cast (nudges G down to suppress murky green-yellow mud in dark water)
        const shadowWeight = Math.max(0, Math.min(1, (0.36 - lum) / 0.36));
        const shadowSmooth = shadowWeight * shadowWeight * (3 - 2 * shadowWeight);
        r -= shadowSmooth * 0.008;
        g -= shadowSmooth * 0.008;
        b += shadowSmooth * 0.014;

        // Clean silver-warm highlight polish only above 0.68
        const hiWeight = Math.max(0, Math.min(1, (lum - 0.68) / 0.28));
        const hiSmooth = hiWeight * hiWeight * (3 - 2 * hiWeight);
        r += hiSmooth * 0.012;
        g += hiSmooth * 0.006;
        b -= hiSmooth * 0.006;

        // Mild vibrance (1.05) attenuated in yellow-green hues so ocean stays crisp sapphire-cobalt
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const yellowGreen = Math.max(0, Math.min(1, (Math.min(r, g) - b) * 3.2));
        const satBase = lum * 0.0 + 1.0 + 0.05 * (1 - (maxC - minC) * 0.5) * (1 - yellowGreen * 0.75);
        r = lum + (r - lum) * satBase;
        g = lum + (g - lum) * satBase;
        b = lum + (b - lum) * satBase;

        const offset = (red + blue * size + green * size * size) * 4;
        data[offset] = THREE.MathUtils.clamp(r, 0, 1) * 255;
        data[offset + 1] = THREE.MathUtils.clamp(g, 0, 1) * 255;
        data[offset + 2] = THREE.MathUtils.clamp(b, 0, 1) * 255;
        data[offset + 3] = 255;
      }
    }
  }
  const tex = new THREE.DataTexture(data, size * size, size, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

let _opaqueTagFrame = 0;
let _lastRootChildCount = -1;
let _lastRootRef: THREE.Object3D | null = null;

export function tagOpaqueHullLayers(root: THREE.Object3D, force = false) {
  _opaqueTagFrame++;
  const childCount = root.children.length;
  if (
    !force &&
    _lastRootRef === root &&
    _lastRootChildCount === childCount &&
    (_opaqueTagFrame % 30) !== 1
  ) {
    return;
  }
  _lastRootRef = root;
  _lastRootChildCount = childCount;
  root.traverse((obj) => {
    if (obj.userData?._opaqueLayerChecked) return;
    if (obj instanceof THREE.Mesh) {
      obj.userData._opaqueLayerChecked = true;
      if (obj.userData.screenSpaceWater || obj.userData.temporalReactive) return;
      const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      if (!mat || mat.transparent || mat.depthWrite === false || mat.side === THREE.BackSide) return;
      obj.layers.enable(OPAQUE_HULL_LAYER);
    }
  });
}

export function resolveInitialUpscaler(
  settingsMode: UpscalerMode,
  settingsScale: number,
  isEpic = false,
): { mode: UpscalerMode; scale: number } {
  const params = new URLSearchParams(location.search);
  const rawMode = params.get("upscaler");
  const mode: UpscalerMode =
    rawMode === "taau" || rawMode === "fsr1" || rawMode === "traa" || rawMode === "cdi-ndlss" || rawMode === "naval-sr"
      ? (rawMode === "naval-sr" ? "cdi-ndlss" : rawMode)
      : params.get("traa") === "off"
        ? "fsr1"
        : settingsMode;
  const maxScale = isEpic ? 2.0 : 1.0;
  const rawScale = Number(params.get("scale"));
  const defaultScale = mode === "traa" ? 1.0 : settingsScale;
  const scale = Number.isFinite(rawScale)
    ? THREE.MathUtils.clamp(rawScale, 0.25, maxScale)
    : mode === "traa"
      ? 1.0
      : THREE.MathUtils.clamp(defaultScale, 0.25, maxScale);
  return { mode, scale };
}

export function resolveInitialCdiNdlssGen(settingsGen: CdiNdlssGen): CdiNdlssGen {
  const params = new URLSearchParams(location.search);
  const flag = (params.get("ndlssGen") ?? params.get("ndlssVer"))?.toLowerCase();
  if (flag === "2" || flag === "v2" || flag === "2.2") return "2";
  if (flag === "3" || flag === "v3" || flag === "3.0") return "3";
  return settingsGen === "2" ? "2" : "3";
}

export function resolveInitialCdiNdlssDrs(settingsEnabled: boolean): boolean {
  const params = new URLSearchParams(location.search);
  const flag = (params.get("ndlssDrs") ?? params.get("navalDrs"));
  if (flag === "off" || flag === "0" || flag === "false") return false;
  if (flag === "on" || flag === "1" || flag === "true") return true;
  return settingsEnabled;
}

export function resolveInitialCdiNdlssFgMode(settingsMode: CdiNdlssFgMode, allowFg: boolean): CdiNdlssFgMode {
  if (!allowFg) return "off";
  const params = new URLSearchParams(location.search);
  const flag = (params.get("ndlssFg") ?? params.get("cdiNdlssFg"))?.toLowerCase();
  if (flag === "off" || flag === "0" || flag === "false") return "off";
  if (flag === "4x" || flag === "4") return "4x";
  if (flag === "3x" || flag === "3") return "3x";
  if (flag === "2x" || flag === "2" || flag === "on" || flag === "1" || flag === "true") return "2x";
  return settingsMode;
}

export function resolveInitialCdiNdlssFg(settingsEnabled: boolean, allowFg: boolean): boolean {
  return resolveInitialCdiNdlssFgMode(settingsEnabled ? "2x" : "off", allowFg) !== "off";
}

export function resolveInitialCdiNdlssStyle(settingsStyle: CdiNdlssStyle): CdiNdlssStyle {
  const params = new URLSearchParams(location.search);
  const flag = params.get("ndlssStyle")?.toLowerCase();
  if (flag === "faithful" || flag === "neutral") return "faithful";
  if (flag === "generative" || flag === "enhanced") return "generative";
  return settingsStyle === "faithful" || settingsStyle === "neutral" ? "faithful" : "generative";
}

export function resolveInitialEpicCinematography(
  settingsEnabled: boolean,
  isEpic: boolean,
): boolean {
  if (!isEpic) return false;
  const params = new URLSearchParams(location.search);
  const flag = params.get("epicCine");
  if (flag === "off" || flag === "0" || flag === "false") return false;
  if (flag === "on" || flag === "1" || flag === "true") return true;
  return settingsEnabled;
}

export function resolveInitialSsgi(
  settingsEnabled: boolean,
  ssgiSupported: boolean,
): boolean {
  if (!ssgiSupported) return false;
  const params = new URLSearchParams(location.search);
  const flag = params.get("ssgi");
  if (flag === "off" || flag === "0" || flag === "false") return false;
  if (flag === "on" || flag === "1" || flag === "true") return true;
  return settingsEnabled;
}

export function createNativeWebGpuPostPipeline(
  renderer: WebGPURenderer,
  scene: Scene,
  camera: PerspectiveCamera,
  resources: NativeWebGpuUltraResources,
  initialUpscaler: { mode: UpscalerMode; scale: number },
  initialSsgi: { enabled: boolean; supported: boolean } = { enabled: true, supported: resources.features.ssgiSupported },
  initialEpicCine: boolean = resources.preset === "epic",
  options?: {
    godraySun?: THREE.DirectionalLight | null;
    cdiNdlssSr?: WebGpuCdiNdlssSrRuntime | null;
    cdiNdlss2?: WebGpuCdiNdlss2Runtime | null;
    cdiNdlss3?: WebGpuCdiNdlss3Runtime | null;
    cdiNdlssFg?: WebGpuCdiNdlssFgRuntime | null;
    initialCdiNdlssGen?: CdiNdlssGen;
    initialCdiNdlssDrs?: boolean;
    initialCdiNdlssFg?: boolean;
    initialCdiNdlssFgMode?: CdiNdlssFgMode;
    initialCdiNdlssStyle?: CdiNdlssStyle;
  },
): NativeWebGpuPostPipeline {
  const isEpic = resources.preset === "epic";
  const isHighBase = resources.preset === "high";
  const isUltraTier = !isEpic && !isHighBase;
  const tierCondValue = isEpic ? 1.0 : isUltraTier ? 0.5 : 0.0;
  const fgSupported = isEpic || isHighBase;
  const params = new URLSearchParams(location.search);
  const maxTextureDim = Number(
    (renderer.backend as unknown as { device?: { limits?: { maxTextureDimension2D?: number } } })
      ?.device?.limits?.maxTextureDimension2D ?? 4096,
  );
  const godraySun = options?.godraySun ?? null;
  const cdiNdlssSr = options?.cdiNdlssSr ?? null;
  const cdiNdlss2 = options?.cdiNdlss2 ?? null;
  const cdiNdlss3 = options?.cdiNdlss3 ?? null;
  let activeNdlssGen: CdiNdlssGen =
    options?.initialCdiNdlssGen === "2" && cdiNdlss2
      ? "2"
      : cdiNdlss3
        ? "3"
        : cdiNdlss2
          ? "2"
          : "3";
  const getActiveModernSr = () => (activeNdlssGen === "3" && cdiNdlss3 ? cdiNdlss3 : cdiNdlss2);
  const getActiveSrAny = () => getActiveModernSr() ?? cdiNdlssSr;
  const getActiveSrVersion = (): "v1" | "v2" | "v3" | "none" =>
    activeNdlssGen === "3" && cdiNdlss3 ? "v3" : cdiNdlss2 ? "v2" : cdiNdlssSr ? "v1" : "none";
  const activeSrAny = getActiveSrAny();
  const cdiNdlssFg = options?.cdiNdlssFg ?? null;
  let cdiNdlssDrsEnabled = Boolean(options?.initialCdiNdlssDrs);
  let cdiNdlssFgMode: CdiNdlssFgMode = fgSupported && Boolean(cdiNdlssFg)
    ? (options?.initialCdiNdlssFgMode ?? (options?.initialCdiNdlssFg ? "2x" : "off"))
    : "off";
  let cdiNdlssFgEnabled = cdiNdlssFgMode !== "off";
  const rrBypass = params.get("rrBypass") === "1";
  const taauFallback = params.get("taauFallback") === "1";
  let cdiNdlssStyle: CdiNdlssStyle =
    options?.initialCdiNdlssStyle === "faithful" || options?.initialCdiNdlssStyle === "neutral"
      ? "faithful"
      : "generative";
  let rrPendingCut = true;
  let jitterIdx = 0;
  const halton = (index: number, base: number): number => {
    let f = 1;
    let r = 0;
    let i = index;
    while (i > 0) {
      f /= base;
      r += f * (i % base);
      i = Math.floor(i / base);
    }
    return r;
  };
  const nextHaltonJitter = (): [number, number] => {
    jitterIdx = (jitterIdx + 1) % 16;
    const idx = jitterIdx + 1;
    return [(halton(idx, 2) - 0.5) * 0.75, (halton(idx, 3) - 0.5) * 0.75];
  };
  const oitEnabled = isEpic && params.get("oit") !== "off";
  const ssrFlag = params.get("ssr");
  const ssrEnabled = ssrFlag === "off"
    ? false
    : isEpic || isHighBase || ssrFlag === "on" || params.get("hizConsumers") === "ssr";
  let stochasticSsrEnabled = isEpic && ssrEnabled && params.get("stochasticSsr") !== "off";
  let godrays3dEnabled = isEpic && Boolean(godraySun) && params.get("godrays3d") !== "off";
  const multiBounceSsgiEnabled = isEpic;
  const hizEffectsEnabled = !isHighBase && params.get("hizEffects") !== "off";
  const hizDebug = params.get("hizDebug") ?? "off";
  const hizConsumerMode = params.get("hizConsumers") ?? "both";
  const hizUseAo = hizEffectsEnabled && hizConsumerMode !== "contact";
  const hizUseContact = hizEffectsEnabled && hizConsumerMode !== "ao";
  const ultraAtmosphereMode = params.get("ultraAtmosphere") ?? "both";
  const froxelEnabled = !isHighBase && ultraAtmosphereMode !== "none" && ultraAtmosphereMode !== "scatter";

  let epicCineEnabled = isEpic && initialEpicCine;
  const rawSsgiScale = Number(params.get("ssgiScale"));
  const hasExplicitSsgiScale = Number.isFinite(rawSsgiScale);
  const resolveSsgiScale = () =>
    hasExplicitSsgiScale
      ? THREE.MathUtils.clamp(rawSsgiScale, 0.35, 1.0)
      : isEpic
        ? (epicCineEnabled ? 1.0 : 0.75)
        : isHighBase
          ? 0.35
          : 0.5;
  let ssgiScale = resolveSsgiScale();
  const rawSsgiGi = Number(params.get("ssgiGi"));
  const ssgiGiIntensity = Number.isFinite(rawSsgiGi) ? THREE.MathUtils.clamp(rawSsgiGi, 0.0, 20.0) : 6.5;
  const ssgiSupported = initialSsgi.supported;
  let ssgiEnabled = ssgiSupported && initialSsgi.enabled;

  const uSunPosition = uniform(new THREE.Vector2(0.5, 0.82));
  const uGodRayStrength = uniform(0.72);
  const uGodRayColor = uniform(new THREE.Color(0xffd29a));
  const uChromaticAberration = uniform(0.0);
  const uResolution = uniform(new THREE.Vector2(Math.max(1, innerWidth), Math.max(1, innerHeight)));
  const uSunScreenDir = uniform(new THREE.Vector2(-0.72, 0.48).normalize());
  const uTaauSharpness = uniform(0.25);
  let noRcasDebug = params.get("noRcas") === "1";
  const uGrainTime = uniform(0.0);

  const _bufSize = new THREE.Vector2();
  const computeSafeScale = (mode: UpscalerMode, requested: number) => {
    renderer.getDrawingBufferSize(_bufSize);
    const outW = Math.max(1, Math.round(_bufSize.x || innerWidth));
    const outH = Math.max(1, Math.round(_bufSize.y || innerHeight));
    if (mode === "traa") {
      return {
        requestedScale: 1.0,
        effectiveScale: 1.0,
        clamped: false,
        internalWidth: outW,
        internalHeight: outH,
        outputWidth: outW,
        outputHeight: outH,
      };
    }
    const tierCap = isEpic ? 2.0 : 1.0;
    const hwCap = Math.floor((maxTextureDim / Math.max(1, outW, outH)) * 100) / 100;
    const maxAllowedScale = Math.max(0.25, Math.min(tierCap, hwCap));
    const reqClamped = THREE.MathUtils.clamp(requested, 0.25, tierCap);
    const effectiveScale = THREE.MathUtils.clamp(reqClamped, 0.25, maxAllowedScale);
    const internalWidth = Math.max(1, Math.round(outW * effectiveScale));
    const internalHeight = Math.max(1, Math.round(outH * effectiveScale));
    return {
      requestedScale: reqClamped,
      effectiveScale,
      clamped: effectiveScale < reqClamped - 0.005,
      internalWidth,
      internalHeight,
      outputWidth: outW,
      outputHeight: outH,
    };
  };

  let activeMode: UpscalerMode = initialUpscaler.mode;
  let scaleState = computeSafeScale(activeMode, initialUpscaler.scale);
  let activeScale = scaleState.effectiveScale;

  // 1. Primary scene pass (OITPassNode in EPIC for order-independent smoke/dust/mist; standard PassNode in Ultra)
  const scenePass: any = oitEnabled ? oitPass(scene, camera) : pass(scene, camera);
  if (oitEnabled) {
    // Keep sky/cloud BackSide domes out of Weighted Blended OIT so distant clouds never collapse under McGuire-Bavoil z/200^4 weighting.
    const shouldSkipOit = (obj: any, mat: any) =>
      Boolean(obj?.userData?.skipOit || mat?.side === THREE.BackSide || mat?.depthTest === false);
    const origDefault = scenePass._defaultRenderObjectFunction;
    const origOit = scenePass._oitRenderObjectFunction;
    scenePass._defaultRenderObjectFunction = (obj: any, sc: any, cam: any, geo: any, mat: any, grp: any, lights: any, clip: any, passId: any) => {
      if (shouldSkipOit(obj, mat)) {
        scenePass._renderer.renderObject(obj, sc, cam, geo, mat, grp, lights, clip, passId);
        return;
      }
      origDefault(obj, sc, cam, geo, mat, grp, lights, clip, passId);
    };
    scenePass._oitRenderObjectFunction = (obj: any, sc: any, cam: any, geo: any, mat: any, grp: any, lights: any, clip: any, passId: any) => {
      if (shouldSkipOit(obj, mat)) return;
      origOit(obj, sc, cam, geo, mat, grp, lights, clip, passId);
    };
  }
  scenePass.setMRT(mrt({ output, velocity, normal: normalView }));
  scenePass.setResolutionScale(activeScale);
  const oitCompositeTex = oitEnabled
    ? rtt(scenePass, null, null, { resolutionScale: activeScale })
    : null;
  const colorTex: any = oitCompositeTex ?? scenePass.getTextureNode("output");
  const depthTex = scenePass.getTextureNode("depth");
  const velocityTex = scenePass.getTextureNode("velocity");
  const sceneNormalTex = scenePass.getTextureNode("normal");
  const oitRevealageTexture: THREE.Texture | null = oitEnabled
    ? ((scenePass as any)?._oitRenderTarget?.textures?.[1] ?? null)
    : null;

  // 2. Full-res opaque hull-only pass (Layer 1) for clean GTAO, SSGI/SSR denoise guides, metalRough MRT & Hi-Z depth
  const opaquePass = pass(scene, camera);
  if (isEpic || isHighBase || Boolean(cdiNdlss3) || Boolean(cdiNdlss2)) {
    // Reuse slot 0 ("output") for metalRough so total = 4 x RGBA16Float = 32 B/sample (WebGPU core limit).
    // Channel order matches Three.js RecurrentDenoiseNode: .r = roughness, .g = metalness.
    opaquePass.setMRT(mrt({
      output: vec4(roughness, metalness, float(0.0), float(1.0)),
      velocity,
      normal: normalView,
      diffuseColor,
    }));
  } else {
    opaquePass.setMRT(mrt({ output, velocity, normal: normalView, diffuseColor }));
  }
  const opaqueLayers = new Layers();
  opaqueLayers.set(OPAQUE_HULL_LAYER);
  opaquePass.setLayers(opaqueLayers);
  // Layer 1 MRT pass only outputs metalRough/velocity/normal/diffuseColor and never samples shadows.
  const origOpaqueUpdateBefore = (opaquePass as any).updateBefore?.bind(opaquePass);
  if (typeof origOpaqueUpdateBefore === "function") {
    (opaquePass as any).updateBefore = (frame: any) => {
      const shadowMap = frame?.renderer?.shadowMap;
      const prevShadowAuto = shadowMap ? shadowMap.autoUpdate : true;
      if (shadowMap) shadowMap.autoUpdate = false;
      try {
        return origOpaqueUpdateBefore(frame);
      } finally {
        if (shadowMap) shadowMap.autoUpdate = prevShadowAuto;
      }
    };
  }
  const opaqueDepthTex = opaquePass.getTextureNode("depth");
  const opaqueVelocityTex = opaquePass.getTextureNode("velocity");
  const opaqueNormalTex = opaquePass.getTextureNode("normal");
  const opaqueDiffuseTex = opaquePass.getTextureNode("diffuseColor");
  const opaqueMetalRoughTex = (isEpic || isHighBase || Boolean(cdiNdlss3) || Boolean(cdiNdlss2)) ? opaquePass.getTextureNode("output") : null;
  const safeNormalizeNormal = (v: any) => {
    const n = v.rgb;
    const len = n.length();
    return len.greaterThan(1e-4).select(n.div(max(len, float(1e-4))), vec3(0.0, 0.0, 1.0));
  };
  const opaqueNormalSample: any = sample((uvNode: any) => safeNormalizeNormal(opaqueNormalTex.sample(uvNode)));

  const gtaoPass = ao(
    opaqueDepthTex,
    opaqueNormalTex,
    camera,
  );
  gtaoPass.resolutionScale = 0.5;
  gtaoPass.samples.value = 16;
  gtaoPass.radius.value = 1.65;
  gtaoPass.thickness.value = 1.45;
  gtaoPass.scale.value = 1.9;
  const boundedAo = gtaoPass.getTextureNode().mul(0.32).add(0.68);

  // 2b. Half-res SSGI (full-scene depth/normal marching) + full-res hull-only TemporalReproject & RecurrentDenoise
  // High-WebGPU gets a lightweight raw 0.25x 1x4 probe (NO TemporalReproject/RecurrentDenoise) to feed CDI-nDLSS 2.2 RR.
  let ssgiPass: ReturnType<typeof ssgi> | null = null;
  let ssgiPacked: ReturnType<typeof rtt> | null = null;
  let ssgiReproject: ReturnType<typeof temporalReproject> | null = null;
  let ssgiDenoise: ReturnType<typeof recurrentDenoise> | null = null;
  if (ssgiSupported && (isEpic || !isHighBase || Boolean(cdiNdlss2) || Boolean(cdiNdlss3))) {
    ssgiPass = ssgi(colorTex, depthTex, sceneNormalTex, camera);
    ssgiPass.resolutionScale = isHighBase ? 0.25 : ssgiScale;
    ssgiPass.sliceCount.value = isEpic ? 4 : isHighBase ? 1 : 2;
    ssgiPass.stepCount.value = isEpic ? 16 : isHighBase ? 4 : 8;
    ssgiPass.useTemporalFiltering = !isHighBase;
    ssgiPass.radius.value = isEpic ? 22 : isHighBase ? 16 : 18;
    ssgiPass.thickness.value = 1.8;
    ssgiPass.useScreenSpaceSampling.value = true;
    ssgiPass.backfaceLighting.value = 0.2;
    ssgiPass.aoIntensity.value = 1.15;
    ssgiPass.giIntensity.value = ssgiGiIntensity;

    if (!isHighBase) {
      ssgiPacked = rtt(
        vec4(ssgiPass.getGINode().rgb, ssgiPass.getAONode().r),
        null,
        null,
        { resolutionScale: ssgiScale },
      );

      ssgiReproject = temporalReproject(
        ssgiPacked,
        opaqueDepthTex,
        opaqueNormalTex,
        opaqueVelocityTex,
        camera,
        {
          mode: "diffuse",
          accumulate: false,
          // normalView MRT stores signed view-space normals (not [0,1]-packed); guard zero-cleared sky/ocean texels against NaN.
          normalDecode: (v: any) => safeNormalizeNormal(v),
        },
      );
      ssgiReproject.maxFrames.value = 16;
      ssgiReproject.flickerSuppression.value = 1.0;

      ssgiDenoise = recurrentDenoise(
        (ssgiReproject as any).getTextureNode(),
        camera,
        {
          mode: "diffuse",
          accumulate: true,
          depth: opaqueDepthTex,
          normal: opaqueNormalSample,
          diffuse: opaqueDiffuseTex,
          raw: ssgiPacked,
        },
      );
      ssgiDenoise.alphaSource = "ao";
      ssgiDenoise.radius.value = isEpic ? 3.5 : 4.5;
      ssgiDenoise.strength.value = 0.25;
      ssgiDenoise.maxFrames.value = 16;
      ssgiDenoise.flickerSuppression.value = 1.0;
      ssgiDenoise.adaptiveTrust.value = 0.5;
      ssgiReproject.setHistoryTexture(ssgiDenoise);
    }
  }

  // 3. Zero-readback Hi-Z AO / contact shadows
  const hizTexNode = texture(resources.hiz.texture);
  const hizShading = hizEffectsEnabled ? Fn(() => {
    const uv = screenUV;
    const rawDepth = opaquePass.getTextureNode("depth").sample(uv).r;
    const centerDist = mul(
      perspectiveDepthToViewZ(rawDepth, float(camera.near), float(camera.far)),
      float(-1),
    );
    const texel = vec2(1.0).div(max(uResolution, vec2(1.0)));

    const aoAccum = float(0).toVar();
    if (hizUseAo) {
      for (let i = 0; i < 6; i++) {
        const angle = i * 2.399963;
        const radius = 2.0 + i * 1.8;
        const mip = i < 2 ? 0 : i < 4 ? 1 : 2;
        const sUv = uv.add(vec2(Math.cos(angle), Math.sin(angle)).mul(texel).mul(radius));
        const sampleMinDist = hizTexNode.sample(sUv).level(float(mip)).r;
        const delta = centerDist.sub(sampleMinDist);
        const bgGuard = float(1.0).sub(smoothstep(camera.far * 0.85, camera.far * 0.96, sampleMinDist));
        const occl = smoothstep(0.08, 0.9, delta).mul(float(1.0).sub(smoothstep(5.0, 10.0, delta))).mul(bgGuard);
        aoAccum.addAssign(occl);
      }
      aoAccum.divAssign(6.0);
    }

    const contactAccum = float(0).toVar();
    if (hizUseContact) {
      for (let i = 1; i <= 6; i++) {
        const travel = i * 2.5;
        const mip = i < 3 ? 0 : i < 5 ? 1 : 2;
        const sUv = uv.add(uSunScreenDir.mul(texel).mul(travel));
        const sampleMinDist = hizTexNode.sample(sUv).level(float(mip)).r;
        const delta = centerDist.sub(sampleMinDist);
        const bgGuard = float(1.0).sub(smoothstep(camera.far * 0.85, camera.far * 0.96, sampleMinDist));
        const hit = smoothstep(0.06, 0.6, delta).mul(float(1.0).sub(smoothstep(4.0, 9.0, delta))).mul(bgGuard);
        contactAccum.assign(max(contactAccum, hit.mul(Math.exp(-i * 0.16))));
      }
    }

    const isHull = float(1.0).sub(smoothstep(0.9985, 0.9998, rawDepth));
    const factor = float(1.0)
      .sub(aoAccum.mul(0.22).mul(isHull))
      .sub(contactAccum.mul(0.24).mul(isHull));
    return clamp(factor, 0.58, 1.0);
  })() : float(1.0);

  // 4. SSR: 1st-gen mirror fallback + 2nd-gen Stochastic GGX SSR with specular temporal denoise (EPIC)
  const ssrNode = ssrEnabled
    ? ssr(
        colorTex,
        opaqueDepthTex,
        opaqueNormalTex as any,
        {
          camera,
          reflectNonMetals: true,
          metalnessNode: float(0.55),
          roughnessNode: float(0.32),
          binaryRefine: isEpic,
        },
      )
    : null;
  if (ssrNode) {
    ssrNode.resolutionScale = isEpic ? (epicCineEnabled ? 1.0 : 0.75) : isHighBase ? 0.35 : 0.5;
    ssrNode.maxDistance.value = isEpic ? 64 : isHighBase ? 36 : 48;
    ssrNode.thickness.value = 0.6;
  }

  let stochasticSsrNode: ReturnType<typeof ssr> | null = null;
  let ssrReproject: ReturnType<typeof temporalReproject> | null = null;
  let ssrDenoise: ReturnType<typeof recurrentDenoise> | null = null;
  if ((isEpic || (isHighBase && Boolean(cdiNdlss2 || cdiNdlss3))) && ssrEnabled && opaqueMetalRoughTex) {
    stochasticSsrNode = ssr(
      colorTex,
      opaqueDepthTex,
      opaqueNormalTex as any,
      {
        camera,
        stochastic: true,
        roughnessNode: opaqueMetalRoughTex.r,
        binaryRefine: isEpic,
      },
    );
    stochasticSsrNode.resolutionScale = isHighBase ? 0.35 : epicCineEnabled ? 1.0 : 0.75;
    stochasticSsrNode.maxDistance.value = isHighBase ? 42 : 68;
    stochasticSsrNode.thickness.value = 0.65;

    if (isEpic) {
      ssrReproject = temporalReproject(
        stochasticSsrNode.getTextureNode(),
        opaqueDepthTex,
        opaqueNormalTex,
        opaqueVelocityTex,
        camera,
        {
          mode: "specular",
          hitPointReprojection: true,
          accumulate: false,
          normalDecode: (v: any) => safeNormalizeNormal(v),
          hitDistance: stochasticSsrNode.getHitDistanceNode(),
        },
      );
      ssrReproject.maxFrames.value = 12;
      ssrReproject.flickerSuppression.value = 1.0;

      ssrDenoise = recurrentDenoise(
        (ssrReproject as any).getTextureNode(),
        camera,
        {
          mode: "specular",
          accumulate: true,
          depth: opaqueDepthTex,
          normal: opaqueNormalSample,
          metalRoughness: opaqueMetalRoughTex,
          hitDistance: stochasticSsrNode.getHitDistanceNode(),
          raw: stochasticSsrNode.getTextureNode(),
        },
      );
      ssrDenoise.radius.value = 3.5;
      ssrDenoise.strength.value = 0.35;
      ssrDenoise.maxFrames.value = 12;
      ssrDenoise.flickerSuppression.value = 1.0;
      ssrReproject.setHistoryTexture(ssrDenoise);
    }
  }

  // 4b. True 3D shadow-raymarched Godrays (EPIC) using companion unlit shadow-casting directional light
  const godraysPass = isEpic && godraySun ? godrays(depthTex, camera, godraySun) : null;
  let godraysBlurH: ReturnType<typeof bilateralBlur> | null = null;
  let godraysBlurV: ReturnType<typeof bilateralBlur> | null = null;
  if (godraysPass) {
    godraysPass.resolutionScale = 0.5;
    godraysPass.raymarchSteps.value = 56;
    godraysPass.density.value = 0.28;
    godraysPass.maxDensity.value = 0.22;
    godraysPass.distanceAttenuation.value = 2.6;
    godraysBlurH = bilateralBlur(godraysPass.getTextureNode(), vec2(1, 0), 2.0, 0.08);
    godraysBlurV = bilateralBlur(godraysBlurH.getTextureNode(), vec2(0, 1), 2.0, 0.08);
  }

  // 5. Native 3D Froxel volumetric scattering (zero readback)
  const froxelNode = froxelEnabled ? Fn(() => {
    const uv = screenUV;
    const rawDepth = depthTex.sample(uv).r;
    const sceneDist = mul(
      perspectiveDepthToViewZ(rawDepth, float(camera.near), float(camera.far)),
      float(-1),
    ).clamp(camera.near, camera.far);

    const accRgb = vec3(0.0).toVar();
    const accOpt = float(0.0).toVar();
    const slices = resources.froxel.slices;
    const logFactor = Math.log(camera.far / camera.near);

    Loop({ start: int(0), end: int(slices), type: "int", condition: "<" }, ({ i }) => {
      const slice = float(i).add(0.5).div(slices);
      const nextSlice = float(i).add(1.0).div(slices);
      const dist = float(camera.near).mul(exp(slice.mul(logFactor)));
      const nextDist = float(camera.near).mul(exp(nextSlice.mul(logFactor)));
      const stepLen = nextDist.sub(dist);
      const s = texture3D(resources.froxel.texture, vec3(uv, slice));
      const coverage = sceneDist.sub(dist).div(max(stepLen, 0.001)).clamp(0, 1);
      const opt = clamp(s.a.mul(stepLen).mul(coverage), 0, 0.16);
      const trans = exp(accOpt.negate());
      accRgb.addAssign(s.rgb.mul(stepLen).mul(trans).mul(coverage));
      accOpt.addAssign(opt);
    });
    return vec4(accRgb, float(1.0).sub(exp(accOpt.negate())));
  })() : vec4(0, 0, 0, 0);

  // 6. 16^3 baseline LUT + 32^3 EPIC Observatory Cinematic LUT
  const lutTexture = createCinematicLutTexture(16);
  const lutTexNode = texture(lutTexture);
  const lutSize = 16;
  const sampleLut = (col: any) => {
    const c: any = clamp(col, 0.0, 1.0);
    const blue: any = c.b.mul(lutSize - 1);
    const slice0: any = floor(blue);
    const slice1: any = min(float(lutSize - 1), slice0.add(1));
    const x0: any = slice0.mul(lutSize).add(c.r.mul(lutSize - 1)).add(0.5).div(lutSize * lutSize);
    const x1: any = slice1.mul(lutSize).add(c.r.mul(lutSize - 1)).add(0.5).div(lutSize * lutSize);
    const y: any = c.g.mul(lutSize - 1).add(0.5).div(lutSize);
    return mix(lutTexNode.sample(vec2(x0, y)).rgb, lutTexNode.sample(vec2(x1, y)).rgb, blue.sub(slice0));
  };

  const cineLutTexture = isEpic ? createObservatoryCineLutTexture(32) : null;
  const cineLutTexNode = cineLutTexture ? texture(cineLutTexture) : null;
  const cineLutSize = 32;
  const sampleLut32 = (col: any) => {
    if (!cineLutTexNode) return sampleLut(col);
    // Perceptual HDR-preserving lookup: grade LDR in gamma ~2.2 space, preserve HDR excess above 1.0 for ACES.
    const hdrExcess: any = max(col.sub(1.0), vec3(0.0));
    const ldr: any = clamp(col, 0.0, 1.0);
    const c: any = pow(max(ldr, vec3(1e-5)), vec3(1.0 / 2.2));
    const blue: any = c.b.mul(cineLutSize - 1);
    const slice0: any = floor(blue);
    const slice1: any = min(float(cineLutSize - 1), slice0.add(1));
    const x0: any = slice0.mul(cineLutSize).add(c.r.mul(cineLutSize - 1)).add(0.5).div(cineLutSize * cineLutSize);
    const x1: any = slice1.mul(cineLutSize).add(c.r.mul(cineLutSize - 1)).add(0.5).div(cineLutSize * cineLutSize);
    const y: any = c.g.mul(cineLutSize - 1).add(0.5).div(cineLutSize);
    const gradedEnc: any = mix(cineLutTexNode.sample(vec2(x0, y)).rgb, cineLutTexNode.sample(vec2(x1, y)).rgb, blue.sub(slice0));
    const gradedLin: any = pow(max(gradedEnc, vec3(1e-5)), vec3(2.2));
    return gradedLin.add(hdrExcess.mul(0.92));
  };

  // Pre-build the upscaler outputs cleanly so switching is instant and deterministic.
  const traaColorNode = traa(colorTex, depthTex, velocityTex, camera);
  const taauBaseNode = taau(colorTex, depthTex, velocityTex, camera);
  const taauColorNode = sharpen(taauBaseNode.getTextureNode(), uTaauSharpness, true);
  const fsr1ColorNode = (fsr1(colorTex, 0.22, false) as any).getTextureNode();

  // Dedicated linear HDR capture target + fullscreen presentation pipeline (single ACES/sRGB) shared by CDI-nDLSS & CDI-nDLSS FG
  const hasCaptureRuntime = Boolean(activeSrAny || cdiNdlssFg);
  const fgCaptureRT = hasCaptureRuntime
    ? new RenderTarget(scaleState.outputWidth, scaleState.outputHeight, {
        type: HalfFloatType,
        depthBuffer: false,
      })
    : null;
  const fgPresentTexNode = hasCaptureRuntime
    ? texture(cdiNdlssFg ? cdiNdlssFg.frameCurTexture : activeSrAny!.outputTexture)
    : null;
  const fgPresentPipeline = hasCaptureRuntime && fgPresentTexNode ? new PostProcessing(renderer) : null;
  if (fgPresentPipeline && fgPresentTexNode) {
    fgPresentPipeline.outputColorTransform = true;
    fgPresentPipeline.outputNode = fgPresentTexNode;
  }

  let drsEmaMs = 0;
  let lastDrsAdjustMs = 0;
  const prevCamPos = new THREE.Vector3();
  const prevCamFwd = new THREE.Vector3(0, 0, -1);
  const curCamFwd = new THREE.Vector3(0, 0, -1);
  let camInit = false;

  const syncTaauTuning = (effectiveScale: number) => {
    if (effectiveScale <= 0.78) {
      uTaauSharpness.value = noRcasDebug ? 2.0 : 0.20;
      taauBaseNode.currentFrameWeight = 0.22;
    } else if (effectiveScale <= 0.92) {
      uTaauSharpness.value = noRcasDebug ? 2.0 : 0.26;
      taauBaseNode.currentFrameWeight = 0.20;
    } else if (effectiveScale <= 1.32) {
      uTaauSharpness.value = noRcasDebug ? 2.0 : 0.48;
      taauBaseNode.currentFrameWeight = 0.08;
    } else if (effectiveScale <= 1.65) {
      uTaauSharpness.value = noRcasDebug ? 2.0 : 0.64;
      taauBaseNode.currentFrameWeight = 0.11;
    } else {
      uTaauSharpness.value = noRcasDebug ? 2.0 : 0.82;
      taauBaseNode.currentFrameWeight = 0.14;
    }
  };
  syncTaauTuning(activeScale);

  const postProcessing = new PostProcessing(renderer);

  const buildOutputGraph = (
    mode: UpscalerMode,
    useSsgi: boolean,
    useEpicCine: boolean,
    useStochasticSsr: boolean,
    useGodrays3d: boolean,
  ) => {
    if (hizDebug === "depth") {
      return vec4(
        vec3(float(1.0).sub(hizTexNode.sample(screenUV).level(float(0)).r.div(camera.far)).clamp(0, 1))
          .add(vec3(opaqueDepthTex.r).mul(0.000001)),
        1.0,
      );
    }
    if (hizDebug === "range") {
      const r4 = hizTexNode.sample(screenUV).level(float(4));
      return vec4(
        vec3(
          float(1.0).sub(r4.r.div(camera.far)),
          r4.g.sub(r4.r).div(80.0),
          float(1.0).sub(r4.g.div(camera.far)),
        ).clamp(0, 1).add(vec3(opaqueDepthTex.r).mul(0.000001)),
        1.0,
      );
    }
    if (hizDebug === "occlusion") {
      return vec4(vec3(hizShading), 1.0);
    }

    // Evaluate upscaler FIRST so TRAA/TAAU claims renderPipelineState.viewOffsetOwner before TemporalReprojectNode.
    // When Neural TAAU is active, bypass Three.js TAAUNode completely so post-effects run at internal res!
    const useModernSr = mode === "cdi-ndlss" && Boolean(getActiveModernSr());
    const useNeuralTaauHere = useModernSr && !taauFallback;
    const upscaledColor: any = useNeuralTaauHere
      ? colorTex
      : mode === "cdi-ndlss"
        ? taauBaseNode.getTextureNode()
        : mode === "taau"
          ? taauColorNode
          : mode === "fsr1"
            ? fsr1ColorNode
            : traaColorNode;

    const rrActive = useModernSr && !rrBypass;
    let shadedBase: any;
    if (rrActive) {
      // CDI-nDLSS 2.2 Ray Reconstruction bypasses BOTH TemporalReprojectNode & RecurrentDenoiseNode!
      // Keep direct lighting clean in shadedBase and emit 1e-7 reachability taps so Three.js updates raw probes.
      shadedBase = upscaledColor.rgb.mul(hizShading);
      const tapUv = vec2(0.5, 0.5);
      let keepAlive: any = float(0.0);
      if (ssgiPass) {
        keepAlive = keepAlive.add(ssgiPass.getGINode().sample(tapUv).r).add(ssgiPass.getAONode().sample(tapUv).r);
      }
      if (stochasticSsrNode) {
        keepAlive = keepAlive.add(stochasticSsrNode.getTextureNode().sample(tapUv).r);
      }
      keepAlive = keepAlive.add(opaqueDiffuseTex.sample(tapUv).r).add(opaqueVelocityTex.sample(tapUv).r);
      if (opaqueMetalRoughTex) keepAlive = keepAlive.add(opaqueMetalRoughTex.sample(tapUv).r);
      shadedBase = shadedBase.add(vec3(keepAlive.mul(1e-7)));
    } else if (useSsgi && ssgiDenoise) {
      const isHull = float(1.0).sub(smoothstep(0.9985, 0.9998, opaqueDepthTex.sample(screenUV).r));
      const ssgiSample = (ssgiDenoise as any).getTextureNode().sample(screenUV);
      const ssgiRgbClean = vec3(
        ssgiSample.r.equal(ssgiSample.r).select(ssgiSample.r, float(0.0)),
        ssgiSample.g.equal(ssgiSample.g).select(ssgiSample.g, float(0.0)),
        ssgiSample.b.equal(ssgiSample.b).select(ssgiSample.b, float(0.0)),
      );
      const ssgiAoClean = ssgiSample.a.equal(ssgiSample.a).select(ssgiSample.a, float(1.0));
      const aoRange = useEpicCine ? 0.22 : 0.30;
      const aoFloor = useEpicCine ? 0.78 : 0.70;
      const ssgiAo = mix(float(1.0), clamp(ssgiAoClean, 0.0, 1.0).mul(aoRange).add(aoFloor), isHull);
      const albedo = clamp(opaqueDiffuseTex.sample(screenUV).rgb, 0.0, 1.0);
      const giIrradiance = min(max(ssgiRgbClean, vec3(0.0)), vec3(2.0));
      const gi1 = albedo.mul(giIrradiance);
      // Energy-conserving 2-bounce Neumann GI term on EPIC opaque hulls (rho < 1, zero firefly runaway)
      const giBounce = (multiBounceSsgiEnabled
        ? gi1.add(albedo.mul(gi1).mul(0.55))
        : gi1
      ).mul(isHull);
      shadedBase = upscaledColor.rgb.mul(ssgiAo).mul(hizShading).add(giBounce);
    } else {
      shadedBase = upscaledColor.rgb.mul(boundedAo).mul(hizShading);
    }
    if (!rrActive) {
      if (useStochasticSsr && ssrDenoise && opaqueMetalRoughTex) {
        const isHullSsr = float(1.0).sub(smoothstep(0.9985, 0.9998, opaqueDepthTex.sample(screenUV).r));
        const ssrTex = (ssrDenoise as any).getTextureNode().sample(screenUV);
        const ssrRgbClean = vec3(
          ssrTex.r.equal(ssrTex.r).select(ssrTex.r, shadedBase.r),
          ssrTex.g.equal(ssrTex.g).select(ssrTex.g, shadedBase.g),
          ssrTex.b.equal(ssrTex.b).select(ssrTex.b, shadedBase.b),
        ).clamp(0.0, 16.0);
        const ssrAClean = ssrTex.a.equal(ssrTex.a).select(ssrTex.a, float(0.0));
        const mr = opaqueMetalRoughTex.sample(screenUV);
        const hullRoughness = clamp(mr.r, 0.04, 1.0);
        const hullMetalness = clamp(mr.g, 0.0, 1.0);
        const smoothness = float(1.0).sub(hullRoughness);
        // Physical blend: matte haze-gray steel stays clean; wet decks, glass & polished radomes pop
        const reflWeight = mix(
          float(0.05),
          float(0.42),
          clamp(hullMetalness.mul(0.78).add(smoothness.mul(smoothness).mul(0.48)), 0.0, 1.0),
        ).mul(useEpicCine ? 0.88 : 1.0);
        shadedBase = mix(shadedBase, ssrRgbClean, clamp(ssrAClean, 0.0, 1.0).mul(reflWeight).mul(isHullSsr));
      } else if (ssrNode) {
        const isHullSsr = float(1.0).sub(smoothstep(0.9985, 0.9998, opaqueDepthTex.sample(screenUV).r));
        const ssrTex = ssrNode.getTextureNode();
        // Mask hull SSR onto opaque hulls only so ocean keeps pure hybrid planar + Sky-View LUT reflection
        const ssrWeight = isEpic ? (useEpicCine ? 0.16 : 0.28) : 0.42;
        shadedBase = mix(shadedBase, ssrTex.rgb, ssrTex.a.mul(ssrWeight).mul(isHullSsr));
      }
    }
    const atmosphericColor = froxelEnabled
      ? shadedBase.mul(float(1.0).sub(froxelNode.a.mul(0.32))).add(froxelNode.rgb.mul(0.75))
      : shadedBase;

    const bloomNode = useEpicCine
      ? bloom(vec4(atmosphericColor, 1.0), 0.36, 0.48, 1.15)
      : bloom(vec4(atmosphericColor, 1.0), 0.48, 0.42, 1.08);
    const bloomedColor = atmosphericColor.add(bloomNode.rgb);

    return Fn(() => {
      const uv = screenUV;
      let base: any = bloomedColor;

      if (useEpicCine) {
        // Subtle halo-free local micro-contrast (clarity) derived from 4-tap diagonal neighborhood on upscaled input
        const upscaledTexNode: any = typeof upscaledColor.getTextureNode === "function" ? upscaledColor.getTextureNode() : upscaledColor;
        const invRes = vec2(1.5).div(max(uResolution, vec2(1.0)));
        const c0 = upscaledTexNode.sample(clamp(uv.add(vec2(invRes.x, invRes.y)), 0.0, 1.0)).rgb;
        const c1 = upscaledTexNode.sample(clamp(uv.add(vec2(invRes.x.negate(), invRes.y)), 0.0, 1.0)).rgb;
        const c2 = upscaledTexNode.sample(clamp(uv.add(vec2(invRes.x, invRes.y.negate())), 0.0, 1.0)).rgb;
        const c3 = upscaledTexNode.sample(clamp(uv.add(vec2(invRes.x.negate(), invRes.y.negate())), 0.0, 1.0)).rgb;
        const localAvg = c0.add(c1).add(c2).add(c3).mul(0.25);
        const detail = clamp(upscaledTexNode.rgb.sub(localAvg), vec3(-0.06), vec3(0.06));
        const midLum = dot(upscaledTexNode.rgb, vec3(0.2126, 0.7152, 0.0722));
        const clarityMask = smoothstep(0.03, 0.14, midLum).mul(smoothstep(0.95, 0.45, midLum));
        base = base.add(detail.mul(clarityMask).mul(0.22));
      }

      const deltaUv = uv.sub(0.5);
      const dist = deltaUv.length();
      const caDir = deltaUv.div(max(dist, 1e-4)).div(max(uResolution, vec2(1.0)));
      const shift = uChromaticAberration.mul(4.0);
      const caBase = uChromaticAberration.greaterThan(0.01).select(
        mix(
          base,
          vec3(
            colorTex.sample(clamp(uv.add(caDir.mul(shift)), 0, 1)).r,
            base.g,
            colorTex.sample(clamp(uv.sub(caDir.mul(shift)), 0, 1)).b,
          ).add(bloomNode.rgb),
          0.35,
        ),
        base,
      );

      let withRays: any;
      if (useGodrays3d && godraysBlurV) {
        // Depth-aware edge-pushed sampling prevents mast/hull light leaking from half-res 3D shadow godrays.
        const centerDist = mul(
          perspectiveDepthToViewZ(opaqueDepthTex.sample(uv).r, float(camera.near), float(camera.far)),
          float(-1),
        );
        const texel = vec2(1.0).div(max(uResolution, vec2(1.0)));
        const rayUvBest = uv.toVar();
        const bestDiff = float(1e6).toVar();
        const offsets = [
          [0, 0],
          [1.5, 0],
          [-1.5, 0],
          [0, 1.5],
          [0, -1.5],
        ];
        for (const [ox, oy] of offsets) {
          const sUv = clamp(uv.add(vec2(ox, oy).mul(texel)), 0.0, 1.0);
          const sDist = mul(
            perspectiveDepthToViewZ(opaqueDepthTex.sample(sUv).r, float(camera.near), float(camera.far)),
            float(-1),
          );
          const diff = sDist.sub(centerDist).abs();
          const better = diff.lessThan(bestDiff);
          bestDiff.assign(better.select(diff, bestDiff));
          rayUvBest.assign(better.select(sUv, rayUvBest));
        }
        const rayDensity = clamp(godraysBlurV.getTextureNode().sample(rayUvBest).r, 0.0, 1.0);
        const isSkyPixel = smoothstep(0.992, 0.9992, opaqueDepthTex.sample(rayUvBest).r);
        // Sculpted contrast curve + sky attenuation: keeps warm shafts around masts/superstructure without bleaching clouds/sky.
        const sculptedRay = pow(max(rayDensity.sub(0.08), float(0.0001)).div(0.92), float(1.38));
        const skyAtten = mix(float(1.0), float(0.30), isSkyPixel);
        const horizonFade = smoothstep(0.0, 0.16, uv.y);
        const rays3d = min(float(0.16), sculptedRay.mul(uGodRayStrength).mul(0.38).mul(horizonFade).mul(skyAtten));
        withRays = caBase.add(uGodRayColor.rgb.mul(vec3(1.0, 0.88, 0.72)).mul(rays3d));
      } else {
        const rayStep = uSunPosition.sub(uv).div(28.0);
        const rayUv = uv.toVar();
        const illum = float(0).toVar();
        const wSum = float(0).toVar();
        const decay = float(1).toVar();
        Loop({ start: int(0), end: int(28), type: "int", condition: "<" }, () => {
          rayUv.addAssign(rayStep);
          const sCol = colorTex.sample(clamp(rayUv, 0.0, 1.0)).rgb;
          const lum = dot(sCol, vec3(0.2126, 0.7152, 0.0722));
          const trans = smoothstep(0.28, 0.78, lum);
          illum.addAssign(trans.mul(decay));
          wSum.addAssign(decay);
          decay.mulAssign(0.945);
        });
        const localLum = dot(base, vec3(0.2126, 0.7152, 0.0722));
        const localTrans = smoothstep(0.28, 0.78, localLum);
        const shafts = max(float(0), illum.div(max(wSum, 0.001)).sub(localTrans.mul(0.72)));
        const radialFade = float(1.0).sub(smoothstep(0.12, 0.92, uv.sub(uSunPosition).length()));
        const horizonFade = smoothstep(0.02, 0.3, uv.y);
        const rays = min(float(0.13), shafts.mul(uGodRayStrength).mul(0.46).mul(radialFade).mul(horizonFade));
        withRays = caBase.add(vec3(1.0, 0.76, 0.48).mul(rays));
      }

      if (useEpicCine) {
        // Subtle HDR anamorphic horizontal streak glare derived from the thresholded bloom buffer.
        const bloomTexNode = (bloomNode as any).getTextureNode();
        const invX = float(1.0).div(max(uResolution.x, float(1.0)));
        const streakAcc = vec3(0.0).toVar();
        const taps: Array<[number, number]> = [
          [3, 0.34],
          [8, 0.24],
          [16, 0.14],
        ];
        for (const [offsetPx, weight] of taps) {
          const dx = invX.mul(offsetPx);
          const sL = bloomTexNode.sample(clamp(uv.add(vec2(dx.negate(), 0.0)), 0.0, 1.0)).rgb;
          const sR = bloomTexNode.sample(clamp(uv.add(vec2(dx, 0.0)), 0.0, 1.0)).rgb;
          const lumL = dot(sL, vec3(0.2126, 0.7152, 0.0722));
          const lumR = dot(sR, vec3(0.2126, 0.7152, 0.0722));
          const gateL = smoothstep(0.32, 0.80, lumL);
          const gateR = smoothstep(0.32, 0.80, lumR);
          streakAcc.addAssign(sL.mul(gateL).add(sR.mul(gateR)).mul(weight));
        }
        const tintedStreak = mix(streakAcc, streakAcc.mul(vec3(0.74, 0.90, 1.18)), 0.45);
        withRays = withRays.add(clamp(tintedStreak, vec3(0.0), vec3(0.11)));
      }

      const graded = useEpicCine ? sampleLut32(withRays) : sampleLut(withRays);
      const vignette = smoothstep(0.92, 0.28, uv.sub(0.5).length());
      const vigFloor = useEpicCine ? float(0.93) : float(0.86);
      const vignetted = graded.mul(mix(vigFloor, float(1.0), vignette));

      if (useEpicCine) {
        // Interleaved-gradient anti-banding micro-grain (stronger in dark sky/ocean gradients).
        const px = uv.mul(max(uResolution, vec2(1.0)));
        const ig = fract(float(52.9829189).mul(fract(dot(px.add(vec2(uGrainTime.mul(13.37), uGrainTime.mul(7.13))), vec2(0.06711056, 0.00583715)))));
        const alt = fract(sin(dot(px.add(uGrainTime), vec2(12.9898, 78.233))).mul(43758.5453));
        const noise = mix(ig, alt, 0.35).sub(0.5);
        const outLum = dot(vignetted, vec3(0.2126, 0.7152, 0.0722));
        const grainAmt = smoothstep(0.68, 0.06, outLum).mul(0.011);
        return vec4(clamp(vignetted.add(vec3(noise.mul(grainAmt))), vec3(0.0), vec3(1.0)), 1.0);
      }

      return vec4(vignetted, 1.0);
    })();
  };

  let activeBudget: CdiNcdiNdlssBudget = resolveCdiNcdiNdlssBudget(activeMode, activeScale, isEpic, epicCineEnabled);
  let godrayShadowFrameCounter = 0;
  let forceGodrayShadowRefresh = true;
  const _lastGodraySunPos = new THREE.Vector3();

  const applyDlssBudget = (next: CdiNcdiNdlssBudget) => {
    activeBudget = next;
    const rrActive = activeMode === "cdi-ndlss" && Boolean(getActiveModernSr()) && !rrBypass;
    ssgiScale = rrActive
      ? (isEpic ? 0.50 : 0.25)
      : hasExplicitSsgiScale
        ? THREE.MathUtils.clamp(rawSsgiScale, 0.3, 1.0)
        : next.ssgiScale;
    if (ssgiPass) {
      ssgiPass.resolutionScale = ssgiScale;
      ssgiPass.sliceCount.value = rrActive ? (isEpic ? 2 : 1) : next.ssgiSlices;
      ssgiPass.stepCount.value = rrActive ? (isEpic ? 6 : 4) : next.ssgiSteps;
      ssgiPass.useTemporalFiltering = !rrActive && !isHighBase;
    }
    if (ssgiPacked) {
      ssgiPacked.setResolutionScale(ssgiScale);
    }
    if (ssrNode) {
      ssrNode.resolutionScale = rrActive ? (isEpic ? 0.50 : 0.35) : next.ssrScale;
    }
    if (stochasticSsrNode) {
      stochasticSsrNode.resolutionScale = rrActive ? (isEpic ? 0.50 : 0.35) : next.ssrScale;
    }
    if (godraysPass) {
      godraysPass.resolutionScale = next.godraysScale;
      godraysPass.raymarchSteps.value = next.godraysSteps;
    }
    if (godraySun) {
      // Strictly manual per-frame scheduling prevents duplicate 2K shadow rebuilds inside
      // ReflectorNode / opaquePass even when shadowInterval === 1.
      godraySun.shadow.autoUpdate = false;
      forceGodrayShadowRefresh = true;
    }
    // Note: Three.js r188 TemporalReprojectNode & RecurrentDenoiseNode hardcode drawingBufferSize
    // internally in updateBefore(); keeping them at 1.0 prevents reprojection/history size mismatches.
  };

  const maybeScheduleGodrayShadow = () => {
    if (!godraySun || !godrays3dEnabled) return;
    godraySun.shadow.autoUpdate = false;
    const interval = Math.max(1, activeBudget.shadowInterval);
    const moved = godraySun.position.distanceToSquared(_lastGodraySunPos) > 1.0;
    if (forceGodrayShadowRefresh || moved || (godrayShadowFrameCounter % interval) === 0) {
      forceGodrayShadowRefresh = false;
      _lastGodraySunPos.copy(godraySun.position);
      godraySun.shadow.needsUpdate = true;
    }
    godrayShadowFrameCounter++;
  };

  applyDlssBudget(activeBudget);

  postProcessing.outputColorTransform = !((activeMode === "cdi-ndlss" && Boolean(cdiNdlssSr)) || (cdiNdlssFgEnabled && Boolean(cdiNdlssFg)));
  postProcessing.outputNode = buildOutputGraph(
    activeMode,
    ssgiEnabled,
    epicCineEnabled,
    stochasticSsrEnabled,
    godrays3dEnabled,
  );

  return {
    postProcessing,
    uSunPosition,
    uGodRayStrength,
    uGodRayColor,
    uChromaticAberration,
    uResolution,
    uSunScreenDir,
    get upscalerMode() {
      return activeMode;
    },
    get requestedScale() {
      return scaleState.requestedScale;
    },
    get internalScale() {
      return activeScale;
    },
    get scaleClamped() {
      return scaleState.clamped;
    },
    get internalWidth() {
      return scaleState.internalWidth;
    },
    get internalHeight() {
      return scaleState.internalHeight;
    },
    get outputWidth() {
      return scaleState.outputWidth;
    },
    get outputHeight() {
      return scaleState.outputHeight;
    },
    maxTextureDimension2D: maxTextureDim,
    get traaEnabled() {
      return activeMode === "traa";
    },
    get epicCinematographyEnabled() {
      return epicCineEnabled;
    },
    oitEnabled,
    oitRevealageTexture,
    get stochasticSsrEnabled() {
      return stochasticSsrEnabled;
    },
    get godrays3dEnabled() {
      return godrays3dEnabled;
    },
    multiBounceSsgiEnabled,
    cdiNdlssSrAvailable: Boolean(getActiveSrAny()),
    get cdiNdlssVersion() {
      return getActiveSrVersion();
    },
    get cdiNdlssGen() {
      return activeNdlssGen;
    },
    get cdiNdlssSrWeightsSource() {
      return getActiveSrAny()?.weightsSource ?? "none";
    },
    get cdiNdlssParamCount() {
      const m = getActiveModernSr();
      return m ? m.paramCount : cdiNdlssSr ? 3635 : 0;
    },
    get cdiNdlssRrActive() {
      return activeMode === "cdi-ndlss" && Boolean(getActiveModernSr()) && !rrBypass;
    },
    get cdiNdlssNeuralTaauActive() {
      return activeMode === "cdi-ndlss" && Boolean(getActiveModernSr()) && !taauFallback;
    },
    get cdiNdlssStyle() {
      return cdiNdlssStyle;
    },
    get cdiNdlssDrsEnabled() {
      return cdiNdlssDrsEnabled;
    },
    get cdiNdlssFgEnabled() {
      return cdiNdlssFgEnabled;
    },
    get cdiNdlssFgMode() {
      return cdiNdlssFgMode;
    },
    get cdiNdlssFgBackend() {
      return cdiNdlssFg ? cdiNdlssFg.backend : "off";
    },
    get cdiNdlssFgRealFrames() {
      return cdiNdlssFg?.realFrames ?? 0;
    },
    get cdiNdlssFgGenFrames() {
      return cdiNdlssFg?.generatedFrames ?? 0;
    },
    get cdiNdlssFgCuts() {
      return cdiNdlssFg?.cutsCount ?? 0;
    },
    get cdiNdlssBudget() {
      return activeBudget;
    },
    get ssgiEnabled() {
      return ssgiEnabled;
    },
    ssgiSupported,
    get ssgiScale() {
      return ssgiScale;
    },
    ssrEnabled,
    hizEffectsEnabled,
    hizConsumersCount: (hizUseAo ? 1 : 0) + (hizUseContact ? 1 : 0) + (ssrEnabled ? 1 : 0),
    hizMode: hizDebug,
    froxelEnabled,
    setUpscaler(mode, scale) {
      const nextState = computeSafeScale(mode, scale ?? (mode === "traa" ? 1.0 : 0.75));
      if (
        mode === activeMode &&
        Math.abs(nextState.effectiveScale - activeScale) < 0.001 &&
        nextState.clamped === scaleState.clamped &&
        nextState.internalWidth === scaleState.internalWidth &&
        nextState.internalHeight === scaleState.internalHeight
      ) {
        return;
      }
      activeMode = mode;
      scaleState = nextState;
      activeScale = nextState.effectiveScale;
      scenePass.setResolutionScale(activeScale);
      oitCompositeTex?.setResolutionScale(activeScale);
      syncTaauTuning(activeScale);
      applyDlssBudget(resolveCdiNcdiNdlssBudget(activeMode, activeScale, isEpic, epicCineEnabled));
      postProcessing.outputColorTransform = !((activeMode === "cdi-ndlss" && Boolean(activeSrAny)) || (cdiNdlssFgEnabled && Boolean(cdiNdlssFg)));
      postProcessing.outputNode = buildOutputGraph(activeMode, ssgiEnabled, epicCineEnabled, stochasticSsrEnabled, godrays3dEnabled);
      postProcessing.needsUpdate = true;
    },
    setEpicCinematography(enabled) {
      const next = isEpic && enabled;
      if (next === epicCineEnabled) return;
      epicCineEnabled = next;
      applyDlssBudget(resolveCdiNcdiNdlssBudget(activeMode, activeScale, isEpic, epicCineEnabled));
      postProcessing.outputNode = buildOutputGraph(activeMode, ssgiEnabled, epicCineEnabled, stochasticSsrEnabled, godrays3dEnabled);
      postProcessing.needsUpdate = true;
    },
    setStochasticSsrEnabled(enabled) {
      const next = isEpic && ssrEnabled && Boolean(stochasticSsrNode) && enabled;
      if (next === stochasticSsrEnabled) return;
      stochasticSsrEnabled = next;
      postProcessing.outputNode = buildOutputGraph(activeMode, ssgiEnabled, epicCineEnabled, stochasticSsrEnabled, godrays3dEnabled);
      postProcessing.needsUpdate = true;
    },
    setGodrays3dEnabled(enabled) {
      const next = isEpic && Boolean(godraysPass) && enabled;
      if (next === godrays3dEnabled) return;
      godrays3dEnabled = next;
      postProcessing.outputNode = buildOutputGraph(activeMode, ssgiEnabled, epicCineEnabled, stochasticSsrEnabled, godrays3dEnabled);
      postProcessing.needsUpdate = true;
    },
    setCdiNdlssDrsEnabled(enabled) {
      cdiNdlssDrsEnabled = enabled;
    },
    setCdiNdlssFgEnabled(enabled) {
      const nextMode: CdiNdlssFgMode = fgSupported && Boolean(cdiNdlssFg) && enabled ? (cdiNdlssFgMode === "off" ? "2x" : cdiNdlssFgMode) : "off";
      if (nextMode === cdiNdlssFgMode) return;
      cdiNdlssFgMode = nextMode;
      cdiNdlssFgEnabled = nextMode !== "off";
      postProcessing.outputColorTransform = !((activeMode === "cdi-ndlss" && Boolean(activeSrAny)) || (cdiNdlssFgEnabled && Boolean(cdiNdlssFg)));
      postProcessing.needsUpdate = true;
      cdiNdlssFg?.notifySceneCut();
    },
    setCdiNdlssFgMode(mode) {
      const nextMode: CdiNdlssFgMode = fgSupported && Boolean(cdiNdlssFg) ? mode : "off";
      if (nextMode === cdiNdlssFgMode) return;
      cdiNdlssFgMode = nextMode;
      cdiNdlssFgEnabled = nextMode !== "off";
      postProcessing.outputColorTransform = !((activeMode === "cdi-ndlss" && Boolean(activeSrAny)) || (cdiNdlssFgEnabled && Boolean(cdiNdlssFg)));
      postProcessing.needsUpdate = true;
      cdiNdlssFg?.notifySceneCut();
    },
    setCdiNdlssStyle(style) {
      cdiNdlssStyle = style === "faithful" || style === "neutral" ? "faithful" : "generative";
    },
    setCdiNdlssGen(gen) {
      const next: CdiNdlssGen = gen === "2" && cdiNdlss2 ? "2" : cdiNdlss3 ? "3" : "2";
      if (next === activeNdlssGen) return;
      activeNdlssGen = next;
      rrPendingCut = true;
      cdiNdlss3?.notifySceneCut();
      cdiNdlss2?.notifySceneCut();
      postProcessing.outputColorTransform = !((activeMode === "cdi-ndlss" && Boolean(getActiveSrAny())) || (cdiNdlssFgEnabled && Boolean(cdiNdlssFg)));
      postProcessing.outputNode = buildOutputGraph(activeMode, ssgiEnabled, epicCineEnabled, stochasticSsrEnabled, godrays3dEnabled);
      postProcessing.needsUpdate = true;
    },
    setTaauNoRcas(disabled) {
      noRcasDebug = Boolean(disabled);
      syncTaauTuning(activeScale);
    },
    notifySceneCut() {
      forceGodrayShadowRefresh = true;
      rrPendingCut = true;
      cdiNdlss3?.notifySceneCut();
      cdiNdlss2?.notifySceneCut();
      cdiNdlssFg?.notifySceneCut();
    },
    stepSmartDrs(frameMs, nowMs) {
      if (!cdiNdlssDrsEnabled || activeMode !== "cdi-ndlss") return false;
      if (!Number.isFinite(frameMs) || frameMs <= 0 || frameMs > 500) return false;
      drsEmaMs = drsEmaMs === 0 ? frameMs : drsEmaMs * 0.82 + frameMs * 0.18;
      if (nowMs - lastDrsAdjustMs < 600) return false;
      let nextScale = activeScale;
      if (drsEmaMs > 17.5 && activeScale > 0.25) {
        nextScale = Math.max(0.25, Number((activeScale - 0.04).toFixed(2)));
      } else if (drsEmaMs < 13.5 && activeScale < 1.0) {
        nextScale = Math.min(1.0, Number((activeScale + 0.04).toFixed(2)));
      }
      if (Math.abs(nextScale - activeScale) < 0.01) return false;
      lastDrsAdjustMs = nowMs;
      scaleState = computeSafeScale(activeMode, nextScale);
      activeScale = scaleState.effectiveScale;
      scenePass.setResolutionScale(activeScale);
      oitCompositeTex?.setResolutionScale(activeScale);
      syncTaauTuning(activeScale);
      const nextBudget = resolveCdiNcdiNdlssBudget(activeMode, activeScale, isEpic, epicCineEnabled);
      if (nextBudget.tier !== activeBudget.tier) {
        applyDlssBudget(nextBudget);
      }
      return true;
    },
    refreshResolutionLimits() {
      const nextState = computeSafeScale(activeMode, scaleState.requestedScale);
      const changedScale = Math.abs(nextState.effectiveScale - activeScale) >= 0.001;
      scaleState = nextState;
      if (changedScale) {
        activeScale = nextState.effectiveScale;
        scenePass.setResolutionScale(activeScale);
        oitCompositeTex?.setResolutionScale(activeScale);
        syncTaauTuning(activeScale);
      }
      if (cdiNdlssSr) void cdiNdlssSr.resize(scaleState.outputWidth, scaleState.outputHeight);
      if (cdiNdlss3) void cdiNdlss3.resize(scaleState.outputWidth, scaleState.outputHeight);
      if (cdiNdlss2) void cdiNdlss2.resize(scaleState.outputWidth, scaleState.outputHeight);
      if (cdiNdlssFg) void cdiNdlssFg.resize(scaleState.outputWidth, scaleState.outputHeight);
      if (fgCaptureRT) {
        const useNt = activeMode === "cdi-ndlss" && Boolean(getActiveModernSr()) && !taauFallback;
        const cw = useNt ? scaleState.internalWidth : scaleState.outputWidth;
        const ch = useNt ? scaleState.internalHeight : scaleState.outputHeight;
        fgCaptureRT.setSize(cw, ch);
      }
    },
    setSsgiEnabled(enabled) {
      const next = ssgiSupported && enabled;
      if (next === ssgiEnabled) return;
      ssgiEnabled = next;
      postProcessing.outputNode = buildOutputGraph(activeMode, ssgiEnabled, epicCineEnabled, stochasticSsrEnabled, godrays3dEnabled);
      postProcessing.needsUpdate = true;
    },
    setHiZTexture(tex) {
      hizTexNode.value = tex;
    },
    updateHiZ(passTimer) {
      const sourceDepth = (renderer.backend as unknown as { get: (tex: unknown) => { texture?: any } })
        .get(opaquePass.getTexture("depth"))?.texture;
      if (
        sourceDepth &&
        sourceDepth.width === resources.hiz.width &&
        sourceDepth.height === resources.hiz.height
      ) {
        resources.hiz.update(sourceDepth, sourceDepth.sampleCount ?? 1, passTimer);
      }
    },
    dispatchCdiNdlssSr(_passTimer) {
      // CDI-nDLSS now executes synchronously on frame N inside renderFrameAsync() over the full pre-tonemap HDR buffer.
    },
    setCamera(nextCamera) {
      camera = nextCamera;
    },
    async renderAsync() {
      if (epicCineEnabled) {
        uGrainTime.value = (uGrainTime.value + 0.37) % 100.0;
      }
      await postProcessing.renderAsync();
    },
    async captureAlignedDatasetFrame() {
      if (!fgCaptureRT) return null;
      const backend = renderer.backend as unknown as {
        device?: any;
        get: (tex: unknown) => { texture?: any };
      };
      const device = backend.device;
      if (!device) return null;

      // Render one clean pre-tonemap HDR frame into fgCaptureRT
      const prevOct = postProcessing.outputColorTransform;
      postProcessing.outputColorTransform = false;
      postProcessing.needsUpdate = true;
      const prevRt = renderer.getRenderTarget();
      renderer.setRenderTarget(fgCaptureRT);
      await postProcessing.renderAsync();
      renderer.setRenderTarget(prevRt);
      postProcessing.outputColorTransform = prevOct;
      postProcessing.needsUpdate = true;

      const rgbGpu = backend.get(fgCaptureRT.texture)?.texture;
      const depthGpu = backend.get(opaquePass.getTexture("depth"))?.texture ?? null;
      const normalGpu = backend.get(opaquePass.getTexture("normal"))?.texture ?? null;
      const mrGpu = opaqueMetalRoughTex ? (backend.get(opaquePass.getTexture("output"))?.texture ?? null) : null;
      const albGpu = backend.get(opaquePass.getTexture("diffuseColor"))?.texture ?? null;
      const velGpu = backend.get(scenePass.getTexture("velocity"))?.texture ?? null;
      const rawGiGpu = ssgiPass ? (backend.get(ssgiPass.getGINode().value)?.texture ?? null) : null;
      const rawAoGpu = ssgiPass ? (backend.get(ssgiPass.getAONode().value)?.texture ?? null) : null;
      const rawSsrGpu = stochasticSsrNode
        ? (backend.get(stochasticSsrNode.getTextureNode().value)?.texture ?? null)
        : ssrNode
          ? (backend.get(ssrNode.getTextureNode().value)?.texture ?? null)
          : null;
      const revGpu = oitRevealageTexture ? (backend.get(oitRevealageTexture)?.texture ?? null) : null;
      if (!rgbGpu) return null;

      let srOutGpu: any = null;
      const activeMod = getActiveModernSr();
      if (activeMod && activeMode === "cdi-ndlss") {
        const styleCond = cdiNdlssStyle === "faithful" || cdiNdlssStyle === "neutral" ? 0.0 : 1.0;
        const ok = activeNdlssGen === "3" && cdiNdlss3
          ? cdiNdlss3.dispatch({
              inputGpuTex: rgbGpu,
              rawGiGpuTex: rawGiGpu,
              rawAoGpuTex: rawAoGpu,
              rawSsrGpuTex: rawSsrGpu,
              albedoGpuTex: albGpu,
              depthGpuTex: depthGpu,
              normalGpuTex: normalGpu,
              metalRoughGpuTex: mrGpu,
              velGpuTex: velGpu,
              revealageGpuTex: revGpu,
              nearPlane: camera.near,
              farPlane: camera.far,
              reactiveStrength: isEpic ? 1.0 : 0.0,
              tierCond: tierCondValue,
              styleCond,
              cameraCut: rrPendingCut,
              neuralTaauEnabled: false,
              internalScale: activeScale,
              passTimer: null,
            })
          : cdiNdlss2
            ? cdiNdlss2.dispatch({
                inputGpuTex: rgbGpu,
                rawGiGpuTex: rawGiGpu,
                rawAoGpuTex: rawAoGpu,
                rawSsrGpuTex: rawSsrGpu,
                albedoGpuTex: albGpu,
                depthGpuTex: depthGpu,
                normalGpuTex: normalGpu,
                metalRoughGpuTex: mrGpu,
                velGpuTex: velGpu,
                revealageGpuTex: revGpu,
                nearPlane: camera.near,
                farPlane: camera.far,
                reactiveStrength: isEpic ? 1.0 : 0.0,
                styleGain: styleCond > 0.5 ? 1.0 : 0.62,
                cameraCut: rrPendingCut,
                passTimer: null,
              })
            : false;
        if (ok) {
          rrPendingCut = false;
          srOutGpu = backend.get(activeMod.outputTexture)?.texture ?? null;
        }
      }

      const GPU_BUF = (globalThis as any).GPUBufferUsage;
      const GPU_TEX = (globalThis as any).GPUTextureUsage;
      const readTex = async (gpuTex: any, bytesPerPx: number): Promise<string> => {
        if (!gpuTex) return "";
        const tw = gpuTex.width;
        const th = gpuTex.height;
        const unaligned = tw * bytesPerPx;
        const bpr = Math.ceil(unaligned / 256) * 256;
        const total = bpr * th;
        const staging = device.createBuffer({
          size: total,
          usage: GPU_BUF.COPY_DST | GPU_BUF.MAP_READ,
        });
        const enc = device.createCommandEncoder();
        enc.copyTextureToBuffer(
          { texture: gpuTex },
          { buffer: staging, bytesPerRow: bpr, rowsPerImage: th },
          [tw, th, 1],
        );
        device.queue.submit([enc.finish()]);
        await staging.mapAsync((globalThis as any).GPUMapMode.READ);
        const mapped = new Uint8Array(staging.getMappedRange());
        const packed = new Uint8Array(unaligned * th);
        for (let y = 0; y < th; y++) {
          packed.set(mapped.subarray(y * bpr, y * bpr + unaligned), y * unaligned);
        }
        staging.unmap();
        staging.destroy();
        let bin = "";
        const chunk = 0x8000;
        for (let i = 0; i < packed.length; i += chunk) {
          bin += String.fromCharCode(...packed.subarray(i, i + chunk));
        }
        return btoa(bin);
      };

      // Depth24Plus cannot be copied directly via copyTextureToBuffer; blit via compute into r32float texture first.
      const readDepthTex = async (gpuTex: any): Promise<string> => {
        if (!gpuTex) return "";
        const tw = gpuTex.width;
        const th = gpuTex.height;
        const dstTex = device.createTexture({
          size: [tw, th, 1],
          format: "r32float",
          usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.COPY_SRC,
        });
        const cpPipe = await device.createComputePipelineAsync({
          layout: "auto",
          compute: {
            module: device.createShaderModule({
              code: `
                @group(0) @binding(0) var srcD: texture_depth_2d;
                @group(0) @binding(1) var dstF: texture_storage_2d<r32float, write>;
                @compute @workgroup_size(8, 8)
                fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
                  let dim = textureDimensions(dstF);
                  if (gid.x >= dim.x || gid.y >= dim.y) { return; }
                  let d = textureLoad(srcD, vec2<i32>(i32(gid.x), i32(gid.y)), 0);
                  textureStore(dstF, vec2<i32>(i32(gid.x), i32(gid.y)), vec4<f32>(d, 0.0, 0.0, 1.0));
                }
              `,
            }),
            entryPoint: "main",
          },
        });
        const bg = device.createBindGroup({
          layout: cpPipe.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: gpuTex.createView({ aspect: "depth-only" }) },
            { binding: 1, resource: dstTex.createView() },
          ],
        });
        const enc = device.createCommandEncoder();
        const cp = enc.beginComputePass();
        cp.setPipeline(cpPipe);
        cp.setBindGroup(0, bg);
        cp.dispatchWorkgroups(Math.ceil(tw / 8), Math.ceil(th / 8));
        cp.end();
        device.queue.submit([enc.finish()]);
        const b64 = await readTex(dstTex, 4);
        dstTex.destroy();
        return b64;
      };

      const fmtBytes = (fmt: string): number => {
        if (fmt === "rgba16float" || fmt === "rgba16unorm") return 8;
        if (fmt === "rgba32float") return 16;
        if (fmt === "rg16float" || fmt === "r32float" || fmt === "rgba8unorm" || fmt === "bgra8unorm" || fmt === "rg11b10ufloat") return 4;
        if (fmt === "r16float" || fmt === "rg8unorm") return 2;
        if (fmt === "r8unorm") return 1;
        return 4;
      };
      const [rgbB64, depthB64, normalB64, mrB64, revB64, rawGiB64, rawAoB64, rawSsrB64, albedoB64, velB64, srOutB64] = await Promise.all([
        readTex(rgbGpu, fmtBytes(rgbGpu.format)),
        readDepthTex(depthGpu),
        readTex(normalGpu, normalGpu ? fmtBytes(normalGpu.format) : 8),
        readTex(mrGpu, mrGpu ? fmtBytes(mrGpu.format) : 8),
        readTex(revGpu, revGpu ? fmtBytes(revGpu.format) : 4),
        rawGiGpu ? readTex(rawGiGpu, fmtBytes(rawGiGpu.format)) : Promise.resolve(""),
        rawAoGpu ? readTex(rawAoGpu, fmtBytes(rawAoGpu.format)) : Promise.resolve(""),
        rawSsrGpu ? readTex(rawSsrGpu, fmtBytes(rawSsrGpu.format)) : Promise.resolve(""),
        albGpu ? readTex(albGpu, fmtBytes(albGpu.format)) : Promise.resolve(""),
        velGpu ? readTex(velGpu, fmtBytes(velGpu.format)) : Promise.resolve(""),
        srOutGpu ? readTex(srOutGpu, fmtBytes(srOutGpu.format)) : Promise.resolve(""),
      ]);
      return {
        width: rgbGpu.width,
        height: rgbGpu.height,
        near: camera.near,
        far: camera.far,
        rgbB64,
        depthB64,
        normalB64,
        mrB64,
        revB64,
        rawGiB64: rawGiB64 || undefined,
        rawGiFmt: rawGiGpu?.format,
        rawGiW: rawGiGpu?.width,
        rawGiH: rawGiGpu?.height,
        rawAoB64: rawAoB64 || undefined,
        rawAoW: rawAoGpu?.width,
        rawAoH: rawAoGpu?.height,
        rawSsrB64: rawSsrB64 || undefined,
        rawSsrW: rawSsrGpu?.width,
        rawSsrH: rawSsrGpu?.height,
        albedoB64: albedoB64 || undefined,
        albedoW: albGpu?.width,
        albedoH: albGpu?.height,
        velB64: velB64 || undefined,
        velW: velGpu?.width,
        velH: velGpu?.height,
        srOutB64: srOutB64 || undefined,
      };
    },
    async renderFrameAsync(isRealStep, fgPassTimer, srPassTimer, subFrameIdx = 0) {
      const useSr = activeMode === "cdi-ndlss" && Boolean(getActiveSrAny());
      const useFg = cdiNdlssFgEnabled && Boolean(cdiNdlssFg);
      const fgMult = cdiNdlssFgMode === "4x" ? 4 : cdiNdlssFgMode === "3x" ? 3 : cdiNdlssFgMode === "2x" ? 2 : 1;
      const useCapturePath = Boolean(fgCaptureRT && fgPresentPipeline && fgPresentTexNode && (useSr || useFg));

      if (!useCapturePath) {
        maybeScheduleGodrayShadow();
        if (epicCineEnabled) {
          uGrainTime.value = (uGrainTime.value + 0.37) % 100.0;
        }
        if (postProcessing.outputColorTransform === false) {
          postProcessing.outputColorTransform = true;
          postProcessing.needsUpdate = true;
        }
        await postProcessing.renderAsync();
        return { didRenderReal: true, usedFgInterpolation: false, nextSubFrameIdx: 0 };
      }

      // CDI-nDLSS MFG 2x/3x/4x monotonic sub-frame cadence (real + flow once per cycle, cheap warp/present for sub-frames)
      if (useFg && cdiNdlssFg && (!isRealStep || subFrameIdx > 0) && cdiNdlssFg.hasHistory && fgPresentPipeline && fgPresentTexNode) {
        const idx = subFrameIdx > 0 ? subFrameIdx : fgMult - 1;
        if (idx >= fgMult - 1) {
          fgPresentTexNode.value = cdiNdlssFg.frameCurTexture;
          await fgPresentPipeline.renderAsync();
          cdiNdlssFg.markGeneratedPresented();
          return { didRenderReal: false, usedFgInterpolation: true, nextSubFrameIdx: 0 };
        }
        const interpT = (idx + 1) / fgMult;
        const backend = renderer.backend as unknown as { get: (tex: unknown) => { texture?: any } };
        const revGpuTex = oitRevealageTexture ? (backend.get(oitRevealageTexture)?.texture ?? null) : null;
        const ok = cdiNdlssFg.renderInterpolatedSubframe(interpT, revGpuTex, fgPassTimer);
        fgPresentTexNode.value = ok ? cdiNdlssFg.fgOutputTexture : cdiNdlssFg.frameCurTexture;
        await fgPresentPipeline.renderAsync();
        cdiNdlssFg.markGeneratedPresented();
        return { didRenderReal: false, usedFgInterpolation: ok, nextSubFrameIdx: (idx + 1) % fgMult };
      }

      if (epicCineEnabled) {
        uGrainTime.value = (uGrainTime.value + 0.37) % 100.0;
      }
      if (postProcessing.outputColorTransform !== false) {
        postProcessing.outputColorTransform = false;
        postProcessing.needsUpdate = true;
      }
      const activeModRt = getActiveModernSr();
      const useNeuralTaau = useSr && Boolean(activeModRt) && !taauFallback;
      const targetCapW = useNeuralTaau ? scaleState.internalWidth : scaleState.outputWidth;
      const targetCapH = useNeuralTaau ? scaleState.internalHeight : scaleState.outputHeight;
      if (fgCaptureRT && (fgCaptureRT.width !== targetCapW || fgCaptureRT.height !== targetCapH)) {
        fgCaptureRT.setSize(targetCapW, targetCapH);
      }
      const [jx, jy] = useNeuralTaau ? nextHaltonJitter() : [0, 0];
      const dispatchModernSr = (
        curGpuTex: any,
        rawGiGpuTex: any,
        rawAoGpuTex: any,
        rawSsrGpuTex: any,
        albGpuTex: any,
        depthGpuTex: any,
        normalGpuTex: any,
        mrGpuTex: any,
        velGpuTex: any,
        revGpuTex: any,
        isCut: boolean,
      ): THREE.Texture | null => {
        const styleCond = cdiNdlssStyle === "faithful" || cdiNdlssStyle === "neutral" ? 0.0 : 1.0;
        if (activeNdlssGen === "3" && cdiNdlss3) {
          if (cdiNdlss3.dispatch({
            inputGpuTex: curGpuTex, rawGiGpuTex, rawAoGpuTex, rawSsrGpuTex,
            albedoGpuTex: albGpuTex, depthGpuTex, normalGpuTex, metalRoughGpuTex: mrGpuTex,
            velGpuTex, revealageGpuTex: revGpuTex,
            nearPlane: camera.near, farPlane: camera.far,
            reactiveStrength: isEpic ? 1.0 : 0.0,
            tierCond: tierCondValue,
            styleCond,
            cameraCut: isCut,
            neuralTaauEnabled: useNeuralTaau,
            jitterX: jx, jitterY: jy,
            internalScale: activeScale,
            passTimer: srPassTimer,
          })) {
            rrPendingCut = false;
            return cdiNdlss3.outputTexture;
          }
          return null;
        }
        if (cdiNdlss2) {
          if (cdiNdlss2.dispatch({
            inputGpuTex: curGpuTex, rawGiGpuTex, rawAoGpuTex, rawSsrGpuTex,
            albedoGpuTex: albGpuTex, depthGpuTex, normalGpuTex, metalRoughGpuTex: mrGpuTex,
            velGpuTex, revealageGpuTex: revGpuTex,
            nearPlane: camera.near, farPlane: camera.far,
            reactiveStrength: isEpic ? 1.0 : 0.0,
            styleGain: styleCond > 0.5 ? 1.0 : 0.62,
            cameraCut: isCut,
            neuralTaauEnabled: useNeuralTaau,
            jitterX: jx, jitterY: jy,
            internalScale: activeScale,
            passTimer: srPassTimer,
          })) {
            rrPendingCut = false;
            return cdiNdlss2.outputTexture;
          }
        }
        return null;
      };

      if (useFg) {
        // Detect camera cut (position jump or sudden forward-vector snap)
        camera.getWorldDirection(curCamFwd);
        const camJump = camInit
          ? camera.position.distanceTo(prevCamPos) > 14 || curCamFwd.dot(prevCamFwd) < 0.965
          : true;
        prevCamPos.copy(camera.position);
        prevCamFwd.copy(curCamFwd);
        camInit = true;
        if (camJump) forceGodrayShadowRefresh = true;
        maybeScheduleGodrayShadow();

        const prevRt = renderer.getRenderTarget();
        renderer.setRenderTarget(fgCaptureRT!);
        if (useNeuralTaau) {
          camera.setViewOffset(targetCapW, targetCapH, jx, jy, targetCapW, targetCapH);
        }
        try {
          await postProcessing.renderAsync();
        } finally {
          if (useNeuralTaau) camera.clearViewOffset();
          renderer.setRenderTarget(prevRt);
        }

        const backend = renderer.backend as unknown as { get: (tex: unknown) => { texture?: any } };
        const revGpuTex = oitRevealageTexture ? (backend.get(oitRevealageTexture)?.texture ?? null) : null;
        const depthGpuTex = backend.get(opaquePass.getTexture("depth"))?.texture ?? null;
        const normalGpuTex = backend.get(opaquePass.getTexture("normal"))?.texture ?? null;
        const mrGpuTex = opaqueMetalRoughTex ? (backend.get(opaquePass.getTexture("output"))?.texture ?? null) : null;
        const albGpuTex = backend.get(opaquePass.getTexture("diffuseColor"))?.texture ?? null;
        const rawGiGpuTex = ssgiPass ? (backend.get(ssgiPass.getGINode().value)?.texture ?? null) : null;
        const rawAoGpuTex = ssgiPass ? (backend.get(ssgiPass.getAONode().value)?.texture ?? null) : null;
        const rawSsrGpuTex = stochasticSsrNode
          ? (backend.get(stochasticSsrNode.getTextureNode().value)?.texture ?? null)
          : ssrNode
            ? (backend.get(ssrNode.getTextureNode().value)?.texture ?? null)
            : null;
        const velGpuTex = backend.get(scenePass.getTexture("velocity"))?.texture ?? null;
        let presentTex: THREE.Texture = fgCaptureRT!.texture;
        let curGpuTex = backend.get(fgCaptureRT!.texture)?.texture;

        if (useSr && curGpuTex) {
          const outTex = dispatchModernSr(curGpuTex, rawGiGpuTex, rawAoGpuTex, rawSsrGpuTex, albGpuTex, depthGpuTex, normalGpuTex, mrGpuTex, velGpuTex, revGpuTex, camJump || rrPendingCut);
          if (outTex) {
            presentTex = outTex;
            curGpuTex = backend.get(outTex)?.texture;
          } else if (cdiNdlssSr && cdiNdlssSr.dispatch(curGpuTex, revGpuTex, isEpic ? 1.0 : 0.0, srPassTimer)) {
            presentTex = cdiNdlssSr.outputTexture;
            curGpuTex = backend.get(cdiNdlssSr.outputTexture)?.texture;
          }
        }

        let usedInterpolation = false;
        let nextSubIdx = 0;
        if (cdiNdlssFg && curGpuTex) {
          const firstT = fgMult > 1 ? 1 / fgMult : 0.5;
          const fgRes = cdiNdlssFg.processRealFrame(curGpuTex, depthGpuTex, velGpuTex, revGpuTex, camJump, fgPassTimer, firstT);
          usedInterpolation = fgRes.usedInterpolation;
          presentTex = fgRes.usedInterpolation ? cdiNdlssFg.fgOutputTexture : cdiNdlssFg.frameCurTexture;
          nextSubIdx = fgRes.usedInterpolation && fgMult > 1 ? 1 : 0;
        }

        fgPresentTexNode!.value = presentTex;
        await fgPresentPipeline!.renderAsync();
        return { didRenderReal: true, usedFgInterpolation: usedInterpolation, nextSubFrameIdx: nextSubIdx };
      }

      // CDI-nDLSS only (zero 1-frame lag, full pre-tonemap linear HDR refinement)
      camera.getWorldDirection(curCamFwd);
      const srCamJump = camInit
        ? camera.position.distanceTo(prevCamPos) > 14 || curCamFwd.dot(prevCamFwd) < 0.965
        : true;
      prevCamPos.copy(camera.position);
      prevCamFwd.copy(curCamFwd);
      camInit = true;
      if (srCamJump) forceGodrayShadowRefresh = true;
      maybeScheduleGodrayShadow();
      const prevRt = renderer.getRenderTarget();
      renderer.setRenderTarget(fgCaptureRT!);
      if (useNeuralTaau) {
        camera.setViewOffset(targetCapW, targetCapH, jx, jy, targetCapW, targetCapH);
      }
      try {
        await postProcessing.renderAsync();
      } finally {
        if (useNeuralTaau) camera.clearViewOffset();
        renderer.setRenderTarget(prevRt);
      }

      const backend = renderer.backend as unknown as { get: (tex: unknown) => { texture?: any } };
      const revGpuTex = oitRevealageTexture ? (backend.get(oitRevealageTexture)?.texture ?? null) : null;
      const depthGpuTex = backend.get(opaquePass.getTexture("depth"))?.texture ?? null;
      const normalGpuTex = backend.get(opaquePass.getTexture("normal"))?.texture ?? null;
      const mrGpuTex = opaqueMetalRoughTex ? (backend.get(opaquePass.getTexture("output"))?.texture ?? null) : null;
      const albGpuTex = backend.get(opaquePass.getTexture("diffuseColor"))?.texture ?? null;
      const rawGiGpuTex = ssgiPass ? (backend.get(ssgiPass.getGINode().value)?.texture ?? null) : null;
      const rawAoGpuTex = ssgiPass ? (backend.get(ssgiPass.getAONode().value)?.texture ?? null) : null;
      const rawSsrGpuTex = stochasticSsrNode
        ? (backend.get(stochasticSsrNode.getTextureNode().value)?.texture ?? null)
        : ssrNode
          ? (backend.get(ssrNode.getTextureNode().value)?.texture ?? null)
          : null;
      const velGpuTex = backend.get(scenePass.getTexture("velocity"))?.texture ?? null;
      let presentTex: THREE.Texture = fgCaptureRT!.texture;
      const curGpuTex = backend.get(fgCaptureRT!.texture)?.texture;
      if (useSr && curGpuTex) {
        const outTex = dispatchModernSr(curGpuTex, rawGiGpuTex, rawAoGpuTex, rawSsrGpuTex, albGpuTex, depthGpuTex, normalGpuTex, mrGpuTex, velGpuTex, revGpuTex, srCamJump || rrPendingCut);
        if (outTex) {
          presentTex = outTex;
        } else if (cdiNdlssSr && cdiNdlssSr.dispatch(curGpuTex, revGpuTex, isEpic ? 1.0 : 0.0, srPassTimer)) {
          presentTex = cdiNdlssSr.outputTexture;
        }
      }
      fgPresentTexNode!.value = presentTex;
      await fgPresentPipeline!.renderAsync();
      return { didRenderReal: true, usedFgInterpolation: false };
    },
    dispose() {
      fgPresentPipeline?.dispose();
      fgCaptureRT?.dispose();
      cdiNdlssFg?.dispose();
      cdiNdlss3?.dispose();
      cdiNdlss2?.dispose();
      cdiNdlssSr?.dispose();
      (godraysBlurV as any)?.dispose?.();
      (godraysBlurH as any)?.dispose?.();
      (godraysPass as any)?.dispose?.();
      (ssrDenoise as any)?.dispose?.();
      (ssrReproject as any)?.dispose?.();
      (stochasticSsrNode as any)?.dispose?.();
      (oitCompositeTex as any)?.dispose?.();
      (ssgiDenoise as any)?.dispose?.();
      (ssgiReproject as any)?.dispose?.();
      (ssgiPacked as any)?.dispose?.();
      (ssgiPass as any)?.dispose?.();
      (gtaoPass as any)?.dispose?.();
      cineLutTexture?.dispose();
      lutTexture.dispose();
      postProcessing.dispose();
    },
  };
}
