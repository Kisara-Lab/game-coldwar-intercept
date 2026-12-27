export type GraphicsTier = "standard" | "high-quality" | "webgpu-ultra" | "webgpu-epic";
export type UpscalerMode = "traa" | "taau" | "fsr1";
export type UiLanguage = "en" | "zh-CN";
export type FailureRateSettingPreset = "off" | "low" | "realistic" | "high" | "custom";

export interface UserSettings {
  graphicsTier: GraphicsTier;
  upscalerMode: UpscalerMode;
  upscalerScale: number;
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
    const upscalerScale = Number.isFinite(rawScale) ? Math.max(0.67, Math.min(1, rawScale)) : 0.75;
    return {
      graphicsTier: tier,
      upscalerMode,
      upscalerScale,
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
