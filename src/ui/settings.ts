export type GraphicsTier = "standard" | "high-quality" | "webgpu-ultra" | "webgpu-epic";
export type UpscalerMode = "traa" | "taau" | "fsr1" | "cdi-ndlss";
export type CdiNdlssGen = "3" | "2";
export type CdiNdlssFgMode = "off" | "2x" | "3x" | "4x";
export type CdiNdlssStyle = "generative" | "faithful" | "neutral" | "enhanced";
export type UpscalerPresetId =
  | "taau-2.0"
  | "taau-1.5"
  | "taau-1.25"
  | "traa"
  | "taau-0.85"
  | "taau-0.75"
  | "fsr1"
  | "cdi-ndlss-auto"
  | "cdi-ndlss-quality"
  | "cdi-ndlss-balanced"
  | "cdi-ndlss-performance"
  | "cdi-ndlss-ultra-performance"
  | "cdi-ndlss-extreme"
  | "cdi-ndlss-hyper-extreme";
export type UiLanguage = "en" | "zh-CN";
export type FailureRateSettingPreset = "off" | "low" | "realistic" | "high" | "custom";
export type AcommanderSettingMode = "off" | "tactical" | "ruthless";

export interface UserSettings {
  graphicsTier: GraphicsTier;
  upscalerMode: UpscalerMode;
  upscalerScale: number;
  ndlssDrsEnabled: boolean;
  ndlssGen: CdiNdlssGen;
  ndlssFgEnabled: boolean;
  ndlssFgMode: CdiNdlssFgMode;
  ndlssStyle: CdiNdlssStyle;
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
  acommanderMode: AcommanderSettingMode;
}

export const SETTINGS_STORAGE_KEY = "cwi.settings.v1";

export const DEFAULT_USER_SETTINGS: UserSettings = {
  graphicsTier: "standard",
  upscalerMode: "traa",
  upscalerScale: 0.75,
  ndlssDrsEnabled: false,
  ndlssGen: "3",
  ndlssFgEnabled: false,
  ndlssFgMode: "off",
  ndlssStyle: "generative",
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
  acommanderMode: "off",
};

export function presetIdToUpscalerSelection(preset: UpscalerPresetId): {
  mode: UpscalerMode;
  scale: number;
  drs?: boolean;
} {
  switch (preset) {
    case "cdi-ndlss-auto":
      return { mode: "cdi-ndlss", scale: 0.68, drs: true };
    case "cdi-ndlss-quality":
      return { mode: "cdi-ndlss", scale: 0.72, drs: false };
    case "cdi-ndlss-balanced":
      return { mode: "cdi-ndlss", scale: 0.62, drs: false };
    case "cdi-ndlss-performance":
      return { mode: "cdi-ndlss", scale: 0.54, drs: false };
    case "cdi-ndlss-ultra-performance":
      return { mode: "cdi-ndlss", scale: 0.45, drs: false };
    case "cdi-ndlss-extreme":
      return { mode: "cdi-ndlss", scale: 0.33, drs: false };
    case "cdi-ndlss-hyper-extreme":
      return { mode: "cdi-ndlss", scale: 0.25, drs: false };
    case "taau-2.0":
      return { mode: "taau", scale: 2.0, drs: false };
    case "taau-1.5":
      return { mode: "taau", scale: 1.5, drs: false };
    case "taau-1.25":
      return { mode: "taau", scale: 1.25, drs: false };
    case "taau-0.85":
      return { mode: "taau", scale: 0.85, drs: false };
    case "taau-0.75":
      return { mode: "taau", scale: 0.75, drs: false };
    case "fsr1":
      return { mode: "fsr1", scale: 0.75, drs: false };
    case "traa":
    default:
      return { mode: "traa", scale: 1.0, drs: false };
  }
}

export function upscalerSelectionToPresetId(
  mode: UpscalerMode,
  scale: number,
  isEpic: boolean,
  drsEnabled = false,
): UpscalerPresetId {
  if (mode === "cdi-ndlss") {
    if (drsEnabled) return "cdi-ndlss-auto";
    if (scale >= 0.67) return "cdi-ndlss-quality";
    if (scale >= 0.58) return "cdi-ndlss-balanced";
    if (scale >= 0.49) return "cdi-ndlss-performance";
    if (scale >= 0.40) return "cdi-ndlss-ultra-performance";
    if (scale >= 0.29) return "cdi-ndlss-extreme";
    return "cdi-ndlss-hyper-extreme";
  }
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
    const rawLegacy = parsed as Partial<UserSettings> & { navalDrsEnabled?: boolean; navalFgEnabled?: boolean };
    const upscalerMode: UpscalerMode =
      parsed.upscalerMode === "taau" ||
      parsed.upscalerMode === "fsr1" ||
      parsed.upscalerMode === "cdi-ndlss"
        ? parsed.upscalerMode
        : (parsed.upscalerMode as string) === "naval-sr"
          ? "cdi-ndlss"
          : "traa";
    const rawScale = Number(parsed.upscalerScale);
    const upscalerScale = Number.isFinite(rawScale) ? Math.max(0.25, Math.min(2.0, rawScale)) : 0.75;
    const ndlssGen: CdiNdlssGen = parsed.ndlssGen === "2" ? "2" : "3";
    const fgModeRaw = (parsed as Partial<UserSettings>).ndlssFgMode;
    const legacyFgBool = Boolean(rawLegacy.ndlssFgEnabled ?? rawLegacy.navalFgEnabled);
    const ndlssFgMode: CdiNdlssFgMode =
      fgModeRaw === "2x" || fgModeRaw === "3x" || fgModeRaw === "4x" || fgModeRaw === "off"
        ? fgModeRaw
        : legacyFgBool
          ? "2x"
          : "off";
    const ndlssStyle: CdiNdlssStyle =
      parsed.ndlssStyle === "faithful" || parsed.ndlssStyle === "neutral"
        ? "faithful"
        : "generative";
    const acommanderMode: AcommanderSettingMode =
      parsed.acommanderMode === "tactical" || parsed.acommanderMode === "ruthless"
        ? parsed.acommanderMode
        : "off";
    return {
      graphicsTier: tier,
      upscalerMode,
      upscalerScale,
      ndlssDrsEnabled: Boolean(rawLegacy.ndlssDrsEnabled ?? rawLegacy.navalDrsEnabled),
      ndlssGen,
      ndlssFgEnabled: ndlssFgMode !== "off",
      ndlssFgMode,
      ndlssStyle,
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
      acommanderMode,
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
