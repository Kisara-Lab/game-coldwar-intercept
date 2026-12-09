import { EN_DICT, type I18nKey } from "./en";
import { ZH_CN_DICT } from "./zh-CN";
import type { UiLanguage } from "../ui/settings";

let currentLang: UiLanguage = "en";
const listeners = new Set<(lang: UiLanguage) => void>();

export function getLanguage(): UiLanguage {
  return currentLang;
}

export function setLanguage(lang: UiLanguage): void {
  currentLang = lang;
  if (typeof document !== "undefined") {
    document.documentElement.lang = lang;
  }
  for (const listener of [...listeners]) {
    listener(lang);
  }
}

export function onLanguageChange(listener: (lang: UiLanguage) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function t(key: I18nKey): string {
  return currentLang === "zh-CN" ? ZH_CN_DICT[key] : EN_DICT[key];
}
