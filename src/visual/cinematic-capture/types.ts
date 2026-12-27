export type CaptureResolutionPreset = "viewport" | "2k" | "4k";
export type CaptureFormat = "png" | "webp";
export type CaptureToneMapping = "agx" | "aces";
export type CaptureBackend = "bvh-pathtracer" | "webgpu-compute" | "webgl2-fallback";
export type CaptureViewMode = "final" | "pt-raw" | "composite";
export type CaptureSkyMood = "auto" | "golden-afternoon" | "dusk" | "dawn" | "god-rays";

export type CaptureLookPresetId =
  | "original"
  | "golden-afternoon"
  | "dusk"
  | "dawn"
  | "god-rays"
  | "cold-war-35mm"
  | "storm-drama"
  | "golden-intercept"
  | "high-contrast-noir";

export interface CaptureSettings {
  presetId: CaptureLookPresetId;
  skyMood: CaptureSkyMood;
  resolution: CaptureResolutionPreset;
  format: CaptureFormat;
  toneMapping: CaptureToneMapping;
  samples: number;
  bounces: number;
  denoiseEnabled: boolean;
  viewMode: CaptureViewMode;
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  sunIntensity: number;
  godRaysIntensity: number;
  cloudDensity: number;
  exposure: number;
  bloomIntensity: number;
  dofEnabled: boolean;
  focusDistance: number;
  aperture: number;
  filmGrain: number;
  vignette: number;
  letterbox: boolean;
  saturation: number;
  contrast: number;
  warmth: number;
  tealShadowTint: number;
  // Legacy hybrid controls kept optional for compatibility
  giIntensity: number;
  reflectionIntensity: number;
  shadowSoftness: number;
  aoStrength: number;
}

export interface CaptureLookPreset {
  id: CaptureLookPresetId;
  labelEn: string;
  labelZh: string;
  patch: Partial<CaptureSettings>;
}

export interface CaptureProgress {
  phase: "preparing" | "building-bvh" | "tracing" | "reconstructing" | "finishing" | "done" | "cancelled";
  sample: number;
  totalSamples: number;
  progress: number;
  backend: CaptureBackend;
  elapsedMs: number;
  meshCount?: number;
  triangleCount?: number;
}

export interface CaptureResult {
  beforeDataUrl: string;
  afterDataUrl: string;
  ptRawDataUrl: string;
  compositeDataUrl: string;
  width: number;
  height: number;
  backend: CaptureBackend;
  samples: number;
  elapsedMs: number;
  format: CaptureFormat;
  meshCount: number;
  triangleCount: number;
}
