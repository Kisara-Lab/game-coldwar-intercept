import * as THREE from "three";
import type { LightingEnvironmentPreset } from "./environment-presets.js";

export type TimeFlowRate = 0 | 1 | 60 | 360;

export const TIME_FLOW_RATES: readonly TimeFlowRate[] = [0, 1, 60, 360];

export interface TimeOfDayQuickPreset {
  readonly id: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly hour: number;
}

export const TIME_OF_DAY_PRESETS: readonly TimeOfDayQuickPreset[] = [
  { id: "dawn", label: "DAWN", shortLabel: "05:30", hour: 5.5 },
  { id: "noon", label: "NOON", shortLabel: "12:00", hour: 12.0 },
  { id: "golden", label: "GOLDEN", shortLabel: "16:00", hour: 16.0 },
  { id: "dusk", label: "DUSK", shortLabel: "18:45", hour: 18.75 },
  { id: "blue-hour", label: "BLUE HR", shortLabel: "19:45", hour: 19.75 },
  { id: "midnight", label: "MIDNIGHT", shortLabel: "00:30", hour: 0.5 },
];

interface Keyframe {
  hour: number;
  phaseLabel: string;
  sunColor: number;
  sunIntensityLow: number;
  sunIntensityHigh: number;
  ambientSkyColor: number;
  ambientGroundColor: number;
  ambientIntensityLow: number;
  ambientIntensityHigh: number;
  fillColor: number;
  fillIntensityHigh: number;
  skyTopColor: number;
  skyHorizonColor: number;
  oceanDeepColor: number;
  oceanShallowColor: number;
  oceanSkyColor: number;
  fogColor: number;
  fogDensity: number;
  backgroundColor: number;
  exposure: number;
  indirectIntensity: number;
  nightMix: number;
  moonColor: number;
  moonIntensity: number;
  cloudLitColor: number;
  cloudDarkColor: number;
  fogMistScale: number;
  starIntensity: number;
  auroraAutoIntensity: number;
  shipLightFactor: number;
}

/**
 * 24-hour North Atlantic (~62°N) cyclic atmospheric lighting keyframes.
 * Smoothly interpolated with wrap-around across midnight (00:00 / 24:00).
 */
const KEYFRAMES: readonly Keyframe[] = [
  {
    hour: 0.5,
    phaseLabel: "MIDNIGHT",
    sunColor: 0x8ea8c8,
    sunIntensityLow: 0.04,
    sunIntensityHigh: 0.06,
    ambientSkyColor: 0x263f66,
    ambientGroundColor: 0x050b14,
    ambientIntensityLow: 0.42,
    ambientIntensityHigh: 0.52,
    fillColor: 0x3b608a,
    fillIntensityHigh: 0.24,
    skyTopColor: 0x040b1c,
    skyHorizonColor: 0x162b47,
    oceanDeepColor: 0x010812,
    oceanShallowColor: 0x0a2234,
    oceanSkyColor: 0x1b3452,
    fogColor: 0x0d1b2c,
    fogDensity: 0.00058,
    backgroundColor: 0x030812,
    exposure: 1.24,
    indirectIntensity: 0.16,
    nightMix: 0.96,
    moonColor: 0xbdd8f5,
    moonIntensity: 0.85,
    cloudLitColor: 0x456284,
    cloudDarkColor: 0x0a1322,
    fogMistScale: 1.25,
    starIntensity: 1.0,
    auroraAutoIntensity: 0.28,
    shipLightFactor: 1.0,
  },
  {
    hour: 4.5,
    phaseLabel: "PRE-DAWN",
    sunColor: 0x997da0,
    sunIntensityLow: 0.22,
    sunIntensityHigh: 0.3,
    ambientSkyColor: 0x3c527a,
    ambientGroundColor: 0x0a121d,
    ambientIntensityLow: 0.64,
    ambientIntensityHigh: 0.68,
    fillColor: 0x5d7299,
    fillIntensityHigh: 0.32,
    skyTopColor: 0x0d1c3d,
    skyHorizonColor: 0x4d5673,
    oceanDeepColor: 0x030e1b,
    oceanShallowColor: 0x102d42,
    oceanSkyColor: 0x41506b,
    fogColor: 0x374359,
    fogDensity: 0.00088,
    backgroundColor: 0x08101e,
    exposure: 1.18,
    indirectIntensity: 0.18,
    nightMix: 0.68,
    moonColor: 0xa8c4e8,
    moonIntensity: 0.42,
    cloudLitColor: 0x8e7d94,
    cloudDarkColor: 0x1b2438,
    fogMistScale: 1.55,
    starIntensity: 0.55,
    auroraAutoIntensity: 0.08,
    shipLightFactor: 0.72,
  },
  {
    hour: 5.5,
    phaseLabel: "DAWN",
    sunColor: 0xffa878,
    sunIntensityLow: 1.35,
    sunIntensityHigh: 1.95,
    ambientSkyColor: 0x8c9cb8,
    ambientGroundColor: 0x1e222b,
    ambientIntensityLow: 1.02,
    ambientIntensityHigh: 0.92,
    fillColor: 0xc2938d,
    fillIntensityHigh: 0.52,
    skyTopColor: 0x1e3a66,
    skyHorizonColor: 0xc88d7c,
    oceanDeepColor: 0x071b2a,
    oceanShallowColor: 0x204d60,
    oceanSkyColor: 0xb89088,
    fogColor: 0x9b8685,
    fogDensity: 0.00096,
    backgroundColor: 0x0b1622,
    exposure: 1.12,
    indirectIntensity: 0.25,
    nightMix: 0.18,
    moonColor: 0xa4bce0,
    moonIntensity: 0.12,
    cloudLitColor: 0xf7b99c,
    cloudDarkColor: 0x3b4059,
    fogMistScale: 1.65,
    starIntensity: 0.02,
    auroraAutoIntensity: 0.0,
    shipLightFactor: 0.35,
  },
  {
    hour: 9.0,
    phaseLabel: "MORNING",
    sunColor: 0xffe4c2,
    sunIntensityLow: 2.4,
    sunIntensityHigh: 3.3,
    ambientSkyColor: 0x9ecce8,
    ambientGroundColor: 0x1a262e,
    ambientIntensityLow: 1.4,
    ambientIntensityHigh: 1.08,
    fillColor: 0x8abce0,
    fillIntensityHigh: 0.56,
    skyTopColor: 0x184a82,
    skyHorizonColor: 0x8cb3cc,
    oceanDeepColor: 0x072436,
    oceanShallowColor: 0x17697f,
    oceanSkyColor: 0x95c3de,
    fogColor: 0x8ba7b8,
    fogDensity: 0.00066,
    backgroundColor: 0x081724,
    exposure: 1.06,
    indirectIntensity: 0.29,
    nightMix: 0.0,
    moonColor: 0xb8d4f2,
    moonIntensity: 0.0,
    cloudLitColor: 0xf8f6f0,
    cloudDarkColor: 0x455e78,
    fogMistScale: 1.05,
    starIntensity: 0.0,
    auroraAutoIntensity: 0.0,
    shipLightFactor: 0.0,
  },
  {
    hour: 12.0,
    phaseLabel: "NOON",
    sunColor: 0xfff4e0,
    sunIntensityLow: 2.85,
    sunIntensityHigh: 3.75,
    ambientSkyColor: 0xaad4f0,
    ambientGroundColor: 0x1f2d36,
    ambientIntensityLow: 1.65,
    ambientIntensityHigh: 1.22,
    fillColor: 0x94c4e6,
    fillIntensityHigh: 0.62,
    skyTopColor: 0x145096,
    skyHorizonColor: 0x98c0d8,
    oceanDeepColor: 0x082a40,
    oceanShallowColor: 0x197790,
    oceanSkyColor: 0xa6d2ec,
    fogColor: 0x96b6c7,
    fogDensity: 0.00054,
    backgroundColor: 0x091c2b,
    exposure: 1.04,
    indirectIntensity: 0.32,
    nightMix: 0.0,
    moonColor: 0xb8d4f2,
    moonIntensity: 0.0,
    cloudLitColor: 0xffffff,
    cloudDarkColor: 0x4c6884,
    fogMistScale: 0.85,
    starIntensity: 0.0,
    auroraAutoIntensity: 0.0,
    shipLightFactor: 0.0,
  },
  {
    hour: 16.0,
    phaseLabel: "GOLDEN",
    sunColor: 0xffd09a,
    sunIntensityLow: 2.5,
    sunIntensityHigh: 3.45,
    ambientSkyColor: 0x9dc9e8,
    ambientGroundColor: 0x17232a,
    ambientIntensityLow: 1.55,
    ambientIntensityHigh: 1.12,
    fillColor: 0x83b8dc,
    fillIntensityHigh: 0.62,
    skyTopColor: 0x173c68,
    skyHorizonColor: 0x7899ac,
    oceanDeepColor: 0x071f2d,
    oceanShallowColor: 0x176477,
    oceanSkyColor: 0x88b7d2,
    fogColor: 0x8298a4,
    fogDensity: 0.00072,
    backgroundColor: 0x06111b,
    exposure: 1.08,
    indirectIntensity: 0.28,
    nightMix: 0.0,
    moonColor: 0xb8d4f2,
    moonIntensity: 0.0,
    cloudLitColor: 0xfff0d0,
    cloudDarkColor: 0x3b4e63,
    fogMistScale: 1.0,
    starIntensity: 0.0,
    auroraAutoIntensity: 0.0,
    shipLightFactor: 0.0,
  },
  {
    hour: 18.75,
    phaseLabel: "DUSK",
    sunColor: 0xff7038,
    sunIntensityLow: 1.45,
    sunIntensityHigh: 2.25,
    ambientSkyColor: 0x6f6894,
    ambientGroundColor: 0x1b151c,
    ambientIntensityLow: 0.92,
    ambientIntensityHigh: 0.88,
    fillColor: 0xc26e58,
    fillIntensityHigh: 0.56,
    skyTopColor: 0x1b2048,
    skyHorizonColor: 0xd9683d,
    oceanDeepColor: 0x081322,
    oceanShallowColor: 0x2f3b52,
    oceanSkyColor: 0xb8664e,
    fogColor: 0x8c564c,
    fogDensity: 0.00084,
    backgroundColor: 0x0b0e18,
    exposure: 1.12,
    indirectIntensity: 0.22,
    nightMix: 0.34,
    moonColor: 0xc2d8f4,
    moonIntensity: 0.16,
    cloudLitColor: 0xff8244,
    cloudDarkColor: 0x2c2038,
    fogMistScale: 1.32,
    starIntensity: 0.0,
    auroraAutoIntensity: 0.0,
    shipLightFactor: 0.52,
  },
  {
    hour: 19.75,
    phaseLabel: "BLUE HR",
    sunColor: 0xc26b7a,
    sunIntensityLow: 0.16,
    sunIntensityHigh: 0.24,
    ambientSkyColor: 0x3b588f,
    ambientGroundColor: 0x080f1e,
    ambientIntensityLow: 0.62,
    ambientIntensityHigh: 0.72,
    fillColor: 0x4c6ea8,
    fillIntensityHigh: 0.34,
    skyTopColor: 0x0a1638,
    skyHorizonColor: 0x3d4878,
    oceanDeepColor: 0x030c1c,
    oceanShallowColor: 0x133054,
    oceanSkyColor: 0x354d7a,
    fogColor: 0x223354,
    fogDensity: 0.00062,
    backgroundColor: 0x040b18,
    exposure: 1.22,
    indirectIntensity: 0.18,
    nightMix: 0.74,
    moonColor: 0xc2dbf6,
    moonIntensity: 0.52,
    cloudLitColor: 0x766c9e,
    cloudDarkColor: 0x131b33,
    fogMistScale: 1.15,
    starIntensity: 0.58,
    auroraAutoIntensity: 0.08,
    shipLightFactor: 0.88,
  },
  {
    hour: 21.5,
    phaseLabel: "NIGHT",
    sunColor: 0x8ea8c8,
    sunIntensityLow: 0.05,
    sunIntensityHigh: 0.08,
    ambientSkyColor: 0x2b4570,
    ambientGroundColor: 0x060c17,
    ambientIntensityLow: 0.48,
    ambientIntensityHigh: 0.56,
    fillColor: 0x3f638f,
    fillIntensityHigh: 0.26,
    skyTopColor: 0x050d20,
    skyHorizonColor: 0x1a2f4f,
    oceanDeepColor: 0x020914,
    oceanShallowColor: 0x0c263b,
    oceanSkyColor: 0x203a5a,
    fogColor: 0x112034,
    fogDensity: 0.00056,
    backgroundColor: 0x030914,
    exposure: 1.24,
    indirectIntensity: 0.16,
    nightMix: 0.94,
    moonColor: 0xc0daf7,
    moonIntensity: 0.78,
    cloudLitColor: 0x486284,
    cloudDarkColor: 0x0b1526,
    fogMistScale: 1.18,
    starIntensity: 0.95,
    auroraAutoIntensity: 0.22,
    shipLightFactor: 1.0,
  },
];

export function wrapHour(hour: number): number {
  const mod = hour % 24;
  return mod < 0 ? mod + 24 : mod;
}

export function formatHourClock(hour: number): string {
  const wrapped = wrapHour(hour);
  const totalMinutes = Math.round(wrapped * 60) % (24 * 60);
  const hh = Math.floor(totalMinutes / 60);
  const mm = totalMinutes % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function directionFromAzAlt(azimuthDeg: number, altitudeDeg: number): THREE.Vector3 {
  const az = THREE.MathUtils.degToRad(azimuthDeg);
  const alt = THREE.MathUtils.degToRad(altitudeDeg);
  const cosAlt = Math.cos(alt);
  return new THREE.Vector3(Math.sin(az) * cosAlt, Math.sin(alt), Math.cos(az) * cosAlt).normalize();
}

/**
 * Deterministic North Atlantic (~62°N) solar arc tuned so:
 *  - ~05:15 sunrise (ENU, ~0°)
 *  - ~12:00 solar noon (~48°)
 *  - 16:00 golden afternoon (~28°, matching the classic Cold War preset!)
 *  - ~19:00 sunset (WNW, ~0°)
 *  - 19:45 blue hour (-6°)
 *  - 00:30 midnight (-26°)
 */
export function computeSolarDirection(hourOfDay: number): { direction: THREE.Vector3; altitudeDeg: number } {
  const h = wrapHour(hourOfDay);
  // Shift angle so solar noon is at 12.15h and sunrise/sunset hit near 05:15 / 19:00
  const phase = ((h - 12.15) / 24) * Math.PI * 2;
  const rawCos = Math.cos(phase);
  // Bias slightly positive for high-latitude long daylight (~13.75h day)
  const altitudeDeg = THREE.MathUtils.clamp(rawCos * 38 + 10, -28, 48);
  // Sweep east -> south -> west (aligned with negative-Z camera facing forward)
  const azimuthDeg = 180 + Math.sin(phase) * 105;
  return {
    direction: directionFromAzAlt(azimuthDeg, altitudeDeg),
    altitudeDeg,
  };
}

/**
 * Opposite-phase lunar arc so the moon stands prominently (~34°) around midnight (00:30).
 */
export function computeLunarDirection(hourOfDay: number): { direction: THREE.Vector3; altitudeDeg: number } {
  const h = wrapHour(hourOfDay);
  const phase = ((h - 0.5) / 24) * Math.PI * 2;
  const altitudeDeg = THREE.MathUtils.clamp(Math.cos(phase) * 36 + 2, -34, 38);
  const azimuthDeg = 205 + Math.sin(phase) * 95;
  return {
    direction: directionFromAzAlt(azimuthDeg, altitudeDeg),
    altitudeDeg,
  };
}

const _cA = new THREE.Color();
const _cB = new THREE.Color();
function lerpHex(a: number, b: number, t: number): number {
  _cA.setHex(a);
  _cB.setHex(b);
  _cA.lerp(_cB, t);
  return _cA.getHex();
}

export function evaluateTimeOfDay(hourOfDay: number): LightingEnvironmentPreset {
  const h = wrapHour(hourOfDay);
  let i0 = KEYFRAMES.length - 1;
  let i1 = 0;
  for (let i = 0; i < KEYFRAMES.length; i++) {
    const next = (i + 1) % KEYFRAMES.length;
    const h0 = KEYFRAMES[i].hour;
    const h1 = KEYFRAMES[next].hour;
    if (h0 <= h1) {
      if (h >= h0 && h <= h1) {
        i0 = i;
        i1 = next;
        break;
      }
    } else if (h >= h0 || h <= h1) {
      i0 = i;
      i1 = next;
      break;
    }
  }
  const a = KEYFRAMES[i0];
  const b = KEYFRAMES[i1];
  const span = b.hour >= a.hour ? Math.max(0.001, b.hour - a.hour) : Math.max(0.001, 24 - a.hour + b.hour);
  const dist = h >= a.hour ? h - a.hour : 24 - a.hour + h;
  const linearT = THREE.MathUtils.clamp(dist / span, 0, 1);
  // Smooth cubic ease for seamless atmospheric transitions
  const t = linearT * linearT * (3 - 2 * linearT);

  const solar = computeSolarDirection(h);
  const lunar = computeLunarDirection(h);

  // Smooth sun <-> moon shadow caster handoff (keep minimum 10° elevation so 4K TileShadowNode never stretches to infinity)
  const useMoon = solar.altitudeDeg < 1.5;
  const shadowCaster: "sun" | "moon" = useMoon ? "moon" : "sun";
  const rawShadowDir = (useMoon ? lunar.direction : solar.direction).clone();
  const minSinY = Math.sin(THREE.MathUtils.degToRad(10));
  if (rawShadowDir.y < minSinY) {
    rawShadowDir.y = minSinY;
    rawShadowDir.normalize();
  }

  return {
    id: "dynamic",
    hourOfDay: h,
    phaseLabel: t < 0.5 ? a.phaseLabel : b.phaseLabel,
    sunDirection: solar.direction,
    sunAltitudeDeg: solar.altitudeDeg,
    moonDirection: lunar.direction,
    moonAltitudeDeg: lunar.altitudeDeg,
    shadowLightDirection: rawShadowDir,
    shadowCaster,
    sunColor: lerpHex(a.sunColor, b.sunColor, t),
    sunIntensityLow: THREE.MathUtils.lerp(a.sunIntensityLow, b.sunIntensityLow, t),
    sunIntensityHigh: THREE.MathUtils.lerp(a.sunIntensityHigh, b.sunIntensityHigh, t),
    ambientSkyColor: lerpHex(a.ambientSkyColor, b.ambientSkyColor, t),
    ambientGroundColor: lerpHex(a.ambientGroundColor, b.ambientGroundColor, t),
    ambientIntensityLow: THREE.MathUtils.lerp(a.ambientIntensityLow, b.ambientIntensityLow, t),
    ambientIntensityHigh: THREE.MathUtils.lerp(a.ambientIntensityHigh, b.ambientIntensityHigh, t),
    fillColor: lerpHex(a.fillColor, b.fillColor, t),
    fillIntensityHigh: THREE.MathUtils.lerp(a.fillIntensityHigh, b.fillIntensityHigh, t),
    skyTopColor: lerpHex(a.skyTopColor, b.skyTopColor, t),
    skyHorizonColor: lerpHex(a.skyHorizonColor, b.skyHorizonColor, t),
    oceanDeepColor: lerpHex(a.oceanDeepColor, b.oceanDeepColor, t),
    oceanShallowColor: lerpHex(a.oceanShallowColor, b.oceanShallowColor, t),
    oceanSkyColor: lerpHex(a.oceanSkyColor, b.oceanSkyColor, t),
    fogColor: lerpHex(a.fogColor, b.fogColor, t),
    fogDensity: THREE.MathUtils.lerp(a.fogDensity, b.fogDensity, t),
    backgroundColor: lerpHex(a.backgroundColor, b.backgroundColor, t),
    exposure: THREE.MathUtils.lerp(a.exposure, b.exposure, t),
    indirectIntensity: THREE.MathUtils.lerp(a.indirectIntensity, b.indirectIntensity, t),
    nightMix: THREE.MathUtils.lerp(a.nightMix, b.nightMix, t),
    moonColor: lerpHex(a.moonColor, b.moonColor, t),
    moonIntensity: THREE.MathUtils.lerp(a.moonIntensity, b.moonIntensity, t),
    cloudLitColor: lerpHex(a.cloudLitColor, b.cloudLitColor, t),
    cloudDarkColor: lerpHex(a.cloudDarkColor, b.cloudDarkColor, t),
    fogMistScale: THREE.MathUtils.lerp(a.fogMistScale, b.fogMistScale, t),
    starIntensity: THREE.MathUtils.lerp(a.starIntensity, b.starIntensity, t),
    auroraAutoIntensity: THREE.MathUtils.lerp(a.auroraAutoIntensity, b.auroraAutoIntensity, t),
    shipLightFactor: THREE.MathUtils.lerp(a.shipLightFactor, b.shipLightFactor, t),
  };
}

export interface TimeOfDayController {
  getHour(): number;
  getFlowRate(): TimeFlowRate;
  setHour(hour: number): LightingEnvironmentPreset;
  setFlowRate(rate: TimeFlowRate): void;
  cycleFlowRate(): TimeFlowRate;
  advance(realDtSeconds: number): { changed: boolean; preset: LightingEnvironmentPreset };
  getCurrentPreset(): LightingEnvironmentPreset;
}

export function createTimeOfDayController(options?: {
  initialHour?: number;
  flowRate?: TimeFlowRate;
}): TimeOfDayController {
  let hour = wrapHour(options?.initialHour ?? 16.0);
  let flowRate: TimeFlowRate = options?.flowRate ?? 60;
  let current = evaluateTimeOfDay(hour);

  return {
    getHour: () => hour,
    getFlowRate: () => flowRate,
    setHour(nextHour: number) {
      hour = wrapHour(nextHour);
      current = evaluateTimeOfDay(hour);
      return current;
    },
    setFlowRate(nextRate: TimeFlowRate) {
      flowRate = nextRate;
    },
    cycleFlowRate() {
      const idx = TIME_FLOW_RATES.indexOf(flowRate);
      flowRate = TIME_FLOW_RATES[(idx + 1) % TIME_FLOW_RATES.length];
      return flowRate;
    },
    advance(realDtSeconds: number) {
      if (flowRate <= 0 || realDtSeconds <= 0) return { changed: false, preset: current };
      const deltaHours = (realDtSeconds * flowRate) / 3600;
      hour = wrapHour(hour + deltaHours);
      current = evaluateTimeOfDay(hour);
      return { changed: true, preset: current };
    },
    getCurrentPreset: () => current,
  };
}
