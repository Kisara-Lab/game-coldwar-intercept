export type GraphicsTier = "standard" | "high-quality" | "webgpu-ultra" | "webgpu-epic";
export type UpscalerMode = "traa" | "taau" | "fsr1";
export type UpscalerPresetId =
  | "taau-2.0"
  | "taau-1.5"
  | "taau-1.25"
  | "traa"
  | "taau-0.85"
  | "taau-0.75"
  | "fsr1";
export type UiLanguage = "en" | "zh-CN";
export type FailureRateSettingPreset = "off" | "low" | "realistic" | "high" | "custom";

export interface UserSettings {
  graphicsTier: GraphicsTier;
  upscalerMode: UpscalerMode;
  upscalerScale: number;
  epicCinematography: boolean;
  ssgiEnabled: boolean;
  tileShadowEnabled: boolean;
  auroraEnabled: boolean;
  tacviewAutoExport: boolean;
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  muted: boolean;
  language: UiLanguage;
  ftueCompleted: boolean;
  failureRatePreset: FailureRateSettingPreset;
  failureRateCustomPercent: number;
  epicRiskAccepted: boolean;
}

export const SETTINGS_STORAGE_KEY = "cwi.settings.v1";

export const DEFAULT_USER_SETTINGS: UserSettings = {
  graphicsTier: "standard",
  upscalerMode: "traa",
  upscalerScale: 0.75,
  epicCinematography: true,
  ssgiEnabled: true,
  tileShadowEnabled: true,
  auroraEnabled: true,
  tacviewAutoExport: false,
  masterVolume: 0.8,
  musicVolume: 0.72,
  sfxVolume: 0.75,
  muted: false,
  language: "en",
  ftueCompleted: false,
  failureRatePreset: "off",
  failureRateCustomPercent: 0,
  epicRiskAccepted: false,
};

export function presetIdToUpscalerSelection(preset: UpscalerPresetId): {
  mode: UpscalerMode;
  scale: number;
} {
  switch (preset) {
    case "taau-2.0":
      return { mode: "taau", scale: 2.0 };
    case "taau-1.5":
      return { mode: "taau", scale: 1.5 };
    case "taau-1.25":
      return { mode: "taau", scale: 1.25 };
    case "taau-0.85":
      return { mode: "taau", scale: 0.85 };
    case "taau-0.75":
      return { mode: "taau", scale: 0.75 };
    case "fsr1":
      return { mode: "fsr1", scale: 0.75 };
    case "traa":
    default:
      return { mode: "traa", scale: 1.0 };
  }
}

export function upscalerSelectionToPresetId(
  mode: UpscalerMode,
  scale: number,
  isEpic: boolean,
): UpscalerPresetId {
  if (mode === "fsr1") return "fsr1";
  if (mode === "traa") return "traa";
  if (isEpic) {
    if (scale >= 1.75) return "taau-2.0";
    if (scale >= 1.375) return "taau-1.5";
    if (scale >= 1.08) return "taau-1.25";
    if (scale >= 0.8) return "taau-0.85";
  }
  return "taau-0.75";
}

function clamp01(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fallback;
}

export function loadUserSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_USER_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<UserSettings>;
    const tier: GraphicsTier =
      parsed.graphicsTier === "high-quality" ||
      parsed.graphicsTier === "webgpu-ultra" ||
      parsed.graphicsTier === "webgpu-epic"
        ? parsed.graphicsTier
        : "standard";
    const language: UiLanguage = parsed.language === "zh-CN" ? "zh-CN" : "en";
    const failureRatePreset: FailureRateSettingPreset =
      parsed.failureRatePreset === "low" ||
      parsed.failureRatePreset === "realistic" ||
      parsed.failureRatePreset === "high" ||
      parsed.failureRatePreset === "custom"
        ? parsed.failureRatePreset
        : "off";
    const customPct = Number(parsed.failureRateCustomPercent);
    const upscalerMode: UpscalerMode =
      parsed.upscalerMode === "taau" || parsed.upscalerMode === "fsr1"
        ? parsed.upscalerMode
        : "traa";
    const rawScale = Number(parsed.upscalerScale);
    const upscalerScale = Number.isFinite(rawScale) ? Math.max(0.5, Math.min(2.0, rawScale)) : 0.75;
    return {
      graphicsTier: tier,
      upscalerMode,
      upscalerScale,
      epicCinematography:
        typeof parsed.epicCinematography === "boolean"
          ? parsed.epicCinematography
          : DEFAULT_USER_SETTINGS.epicCinematography,
      ssgiEnabled:
        typeof parsed.ssgiEnabled === "boolean"
          ? parsed.ssgiEnabled
          : DEFAULT_USER_SETTINGS.ssgiEnabled,
      tileShadowEnabled:
        typeof parsed.tileShadowEnabled === "boolean"
          ? parsed.tileShadowEnabled
          : DEFAULT_USER_SETTINGS.tileShadowEnabled,
      auroraEnabled:
        typeof parsed.auroraEnabled === "boolean"
          ? parsed.auroraEnabled
          : DEFAULT_USER_SETTINGS.auroraEnabled,
      tacviewAutoExport: Boolean(parsed.tacviewAutoExport),
      masterVolume: clamp01(parsed.masterVolume, DEFAULT_USER_SETTINGS.masterVolume),
      musicVolume: clamp01(parsed.musicVolume, DEFAULT_USER_SETTINGS.musicVolume),
      sfxVolume: clamp01(parsed.sfxVolume, DEFAULT_USER_SETTINGS.sfxVolume),
      muted: Boolean(parsed.muted),
      language,
      ftueCompleted: Boolean(parsed.ftueCompleted),
      failureRatePreset,
      failureRateCustomPercent: Number.isFinite(customPct) ? Math.max(0, Math.min(100, customPct)) : 0,
      epicRiskAccepted: Boolean(parsed.epicRiskAccepted),
    };
  } catch {
    return { ...DEFAULT_USER_SETTINGS };
  }
}

export function saveUserSettings(settings: UserSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* ignore storage errors */
  }
}
