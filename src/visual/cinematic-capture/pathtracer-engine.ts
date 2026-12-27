import * as THREE from "three";
import { WebGLPathTracer } from "three-gpu-pathtracer";
import {
  anglesDegToSunDirection,
  buildPhysicalSkyEnvTexture,
  getSkyMoodPalette,
} from "./physical-sky-env";
import type {
  CaptureProgress,
  CaptureResolutionPreset,
  CaptureResult,
  CaptureSettings,
} from "./types";

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// View-space normal + linear normalized depth G-buffer (only for BVH entities)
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

const MASK_FRAG = /* glsl */ `
void main() {
  gl_FragColor = vec4(1.0, 1.0, 1.0, 1.0);
}
`;

// Sky-safe edge-stopping À-Trous wavelet ray reconstruction (ONLY denoises pixels inside entity mask)
const ATROUS_SKYSAFE_FRAG = /* glsl */ `
uniform sampler2D uColor;
uniform sampler2D uGBuf;
uniform sampler2D uMask;
uniform vec2 uTexelSize;
uniform float uStepWidth;
uniform float uSigmaColor;
uniform float uSigmaNormal;
uniform float uSigmaDepth;
varying vec2 vUv;

void main() {
  vec4 cVal = texture2D(uColor, vUv);
  float cMask = texture2D(uMask, vUv).r;
  // Never blur sky, horizon, or dynamic ocean background pixels
  if (cMask < 0.05) {
    gl_FragColor = cVal;
    return;
  }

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
      float sMask = texture2D(uMask, suv).r;
      if (sMask < 0.2) continue;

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

// Full-resolution dramatic storm stratocumulus deck + exact cloud-gap transmission mask (alpha) for God Rays
const STORM_CLOUDS_FRAG = /* glsl */ `
uniform vec2 uSunScreenPos;
uniform float uHorizonY;
uniform float uCloudDensity;
uniform vec3 uSunColor;
varying vec2 vUv;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 6; i++) {
    v += vnoise(p) * a;
    p = rot * p * 2.06 + vec2(13.7, 9.2);
    a *= 0.5;
  }
  return v;
}

void main() {
  float skyH = max(0.001, vUv.y - (uHorizonY - 0.03));
  // Perspective projection stretches dramatic stratocumulus bands naturally across the sky
  vec2 p = vec2((vUv.x - 0.5) * 4.4, skyH * 2.8) / (0.34 + skyH * 1.35);
  float nBase = fbm(p * 1.15 + vec2(2.4, 1.3));
  float nFine = fbm(p * 2.75 + vec2(nBase * 1.45, -nBase * 0.72) + vec2(6.8, 3.1));
  float cloudField = nBase * 0.64 + nFine * 0.36;

  // Gently thin the storm bank near the sun direction so natural organic FBM rifts open (ZERO oval cutouts)
  float sunDx = (vUv.x - uSunScreenPos.x) * 2.2;
  float sunZone = exp(-sunDx * sunDx) * smoothstep(uHorizonY + 0.09, 0.96, vUv.y);
  float cloudCut = mix(0.41, 0.32, clamp(uCloudDensity, 0.0, 1.0)) + sunZone * 0.085;
  float rawCloud = smoothstep(cloudCut - 0.036, cloudCut + 0.092, cloudField);
  // Keep heavy storm ceiling in upper sky, softening gracefully into misty Atlantic horizon
  float horizonFade = smoothstep(uHorizonY - 0.008, uHorizonY + 0.055, vUv.y);
  float finalCloud = rawCloud * horizonFade;

  // Deep dramatic sky behind the storm cloud breaks (rich warm gold, no whiteout bar)
  vec2 toSun = (vUv - vec2(uSunScreenPos.x, 0.92)) * vec2(1.25, 1.0);
  float sunDist = length(toSun);
  vec3 clearZenith = vec3(0.035, 0.075, 0.155);
  vec3 clearHorizon = vec3(0.18, 0.16, 0.15);
  vec3 skyCol = mix(clearHorizon, clearZenith, smoothstep(uHorizonY, 0.98, vUv.y));
  float sunHalo = exp(-sunDist * sunDist * 8.2) * 0.68 + exp(-sunDist * sunDist * 2.6) * 0.24;
  skyCol += uSunColor * sunHalo;

  // Thick brooding slate-navy storm cloud bellies with warm golden-silver rims ONLY on organic rifts (never along horizon!)
  float selfShadow = smoothstep(cloudCut + 0.18, cloudCut - 0.04, fbm(p * 1.15 + vec2(2.4, 1.3) + vec2(0.0, 0.26)));
  vec3 cloudBelly = vec3(0.016, 0.026, 0.050);
  vec3 cloudMid = vec3(0.075, 0.105, 0.158);
  vec3 cloudRimGold = uSunColor * 1.08;
  vec3 cloudCol = mix(cloudBelly, cloudMid, selfShadow * 0.65);
  float rimEdge = smoothstep(0.06, 0.55, 1.0 - rawCloud) * smoothstep(0.02, 0.50, rawCloud) * 2.3;
  rimEdge *= (0.32 + 0.85 * exp(-sunDist * sunDist * 3.0)) * smoothstep(uHorizonY + 0.06, uHorizonY + 0.18, vUv.y);
  cloudCol = mix(cloudCol, cloudRimGold, clamp(rimEdge, 0.0, 0.88));

  vec3 outColor = mix(skyCol, cloudCol, finalCloud);
  // Seamless moody Atlantic mist at the horizon (eliminates bright horizontal band between dark clouds and sea!)
  vec3 mistHorizon = vec3(0.095, 0.125, 0.175);
  outColor = mix(mistHorizon, outColor, smoothstep(uHorizonY - 0.008, uHorizonY + 0.115, vUv.y));

  // Alpha channel = EXACT organic cloud-gap transmission mask (1.0 inside crisp storm rifts, 0.0 behind heavy clouds)
  float gapMask = (1.0 - smoothstep(0.08, 0.62, rawCloud));
  gapMask *= smoothstep(uHorizonY + 0.05, uHorizonY + 0.18, vUv.y);
  gapMask *= (0.34 + 0.88 * exp(-pow((vUv.x - uSunScreenPos.x) * 1.65, 2.0)));
  // Subtle fine crease modulation splits broad rifts into crisp distinct shafts
  float streakMod = 0.50 + 0.50 * smoothstep(0.32, 0.58, nFine);
  float gapEmit = gapMask * streakMod * 1.15;
  gl_FragColor = vec4(outColor, clamp(gapEmit, 0.0, 1.0));
}
`;

// Composite denoised BVH path-traced hard-surface entities + HDR mood sky (or high-res storm clouds) over relit dynamic ocean waves & afterburners
const COMPOSITE_FRAG = /* glsl */ `
uniform sampler2D uRealtime;
uniform sampler2D uPathtraced;
uniform sampler2D uMask;
uniform sampler2D uStormClouds;
uniform vec2 uTexelSize;
uniform float uHorizonY;
uniform vec3 uSeaTint;
uniform vec3 uHorizonHaze;
uniform vec3 uSunColor;
uniform vec2 uSunScreenPos;
uniform float uUseMoodSky;
uniform float uUseStormCloudDeck;
varying vec2 vUv;

void main() {
  vec3 rt = max(vec3(0.0), texture2D(uRealtime, vUv).rgb);
  vec3 pt = max(vec3(0.0), texture2D(uPathtraced, vUv).rgb);

  // Soft 1-pixel edge feather around entity silhouette
  float m = texture2D(uMask, vUv).r * 0.5;
  m += texture2D(uMask, clamp(vUv + vec2(uTexelSize.x, 0.0), vec2(0.0), vec2(1.0))).r * 0.125;
  m += texture2D(uMask, clamp(vUv - vec2(uTexelSize.x, 0.0), vec2(0.0), vec2(1.0))).r * 0.125;
  m += texture2D(uMask, clamp(vUv + vec2(0.0, uTexelSize.y), vec2(0.0), vec2(1.0))).r * 0.125;
  m += texture2D(uMask, clamp(vUv - vec2(0.0, uTexelSize.y), vec2(0.0), vec2(1.0))).r * 0.125;

  // Align sky/ocean transition tightly with the real PT horizon (eliminates the flat dark stripe!)
  float oceanEdgeY = uHorizonY - 0.005;
  float aboveHorizon = smoothstep(oceanEdgeY - 0.012, oceanEdgeY + 0.010, vUv.y);
  float distToHorizon = smoothstep(oceanEdgeY - 0.22, oceanEdgeY, vUv.y);
  vec3 relitSea = rt * mix(vec3(1.0), uSeaTint, mix(0.72, 0.90, uUseStormCloudDeck) * uUseMoodSky);
  // Deepen sea slightly under storm deck so golden leaking beams POP dramatically
  if (uUseStormCloudDeck > 0.5) {
    relitSea *= mix(0.42, 0.80, smoothstep(0.0, 0.48, dot(rt, vec3(0.299, 0.587, 0.114))));
  }

  // Sunlit reflection path shimmering on the ocean beneath the sun azimuth
  float dx = abs(vUv.x - uSunScreenPos.x);
  float shimmerBand = exp(-dx * dx * 12.0) * smoothstep(oceanEdgeY - 0.45, oceanEdgeY - 0.01, vUv.y) * (1.0 - aboveHorizon);
  float waveSpark = smoothstep(0.24, 0.68, dot(rt, vec3(0.299, 0.587, 0.114)));
  relitSea += uSunColor * shimmerBand * (0.08 + 0.30 * waveSpark) * uUseMoodSky;

  // Seamless atmospheric haze blending far ocean waves smoothly directly into the HDR sky horizon
  vec3 hazeColor = mix(uHorizonHaze, vec3(0.095, 0.125, 0.175), uUseStormCloudDeck);
  relitSea = mix(relitSea, hazeColor, distToHorizon * distToHorizon * 0.86 * uUseMoodSky);

  // Use high-res storm clouds sky when active for God Rays, otherwise HDR PT sky
  vec3 skyBg = uUseStormCloudDeck > 0.5 ? texture2D(uStormClouds, vUv).rgb : pt;
  vec3 bg = mix(relitSea, skyBg, aboveHorizon * uUseMoodSky);

  // Preserve bright emissive flame / nav light bloom sitting over or behind hard surfaces
  float rtLuma = dot(rt, vec3(0.299, 0.587, 0.114));
  float ptLuma = dot(pt, vec3(0.299, 0.587, 0.114));
  float emissiveProtect = smoothstep(0.95, 2.0, rtLuma - ptLuma);
  vec3 blended = mix(bg, pt, clamp(m * (1.0 - emissiveProtect * 0.8), 0.0, 1.0));
  gl_FragColor = vec4(blended, 1.0);
}
`;

// Final cinematic optics & tone mapping (clamped subtle clarity to prevent canopy edge sparkle)
const FINAL_OPTICS_FRAG = /* glsl */ `
uniform sampler2D uColor;
uniform sampler2D uGBuf;
uniform sampler2D uMask;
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
uniform float uGodRaysIntensity;
uniform vec3 uGodRaysColor;
uniform vec2 uSunScreenPos;
uniform float uSunVisible;
uniform sampler2D uStormClouds;
uniform float uUseStormCloudDeck;
uniform float uHorizonY;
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
  v = pow(max(v, vec3(0.0)), vec3(2.2));
  return clamp(v, 0.0, 1.0);
}

void main() {
  vec2 centered = vUv - 0.5;
  vec3 col = max(vec3(0.0), texture2D(uColor, vUv).rgb);
  float mask = texture2D(uMask, vUv).r;

  // Clamped micro-clarity ONLY on entity pixels (prevents canopy specular pinpoints & sky softening)
  if (mask > 0.25) {
    vec3 nL = max(vec3(0.0), texture2D(uColor, clamp(vUv - vec2(uTexelSize.x, 0.0), vec2(0.0), vec2(1.0))).rgb);
    vec3 nR = max(vec3(0.0), texture2D(uColor, clamp(vUv + vec2(uTexelSize.x, 0.0), vec2(0.0), vec2(1.0))).rgb);
    vec3 nU = max(vec3(0.0), texture2D(uColor, clamp(vUv + vec2(0.0, uTexelSize.y), vec2(0.0), vec2(1.0))).rgb);
    vec3 nD = max(vec3(0.0), texture2D(uColor, clamp(vUv - vec2(0.0, uTexelSize.y), vec2(0.0), vec2(1.0))).rgb);
    vec3 detail = clamp(col - (nL + nR + nU + nD) * 0.25, vec3(-0.08), vec3(0.08));
    col = max(vec3(0.0), col + detail * 0.16);
  }

  // Optional Physical DoF (off by default, protects sky/horizon depth >= 0.96)
  if (uDofEnabled > 0.5) {
    float depth = texture2D(uGBuf, vUv).w;
    if (depth < 0.96) {
      float fCenter = texture2D(uGBuf, vec2(0.5, 0.5)).w;
      float fMid = texture2D(uGBuf, vec2(0.5, 0.36)).w;
      float fLow = texture2D(uGBuf, vec2(0.5, 0.22)).w;
      float focusSample = min(fCenter, min(fMid, fLow));
      float effFocus = focusSample < 0.90 ? focusSample : uFocusNorm;
      float coc = clamp(max(0.0, abs(depth - effFocus) * (3.6 / max(1.8, uAperture)) - 0.09), 0.0, 1.0);
      if (coc > 0.02) {
        vec3 blur = col;
        float w = 1.0;
        float rMax = coc * 5.0;
        for (int i = 1; i <= 12; i++) {
          float fi = float(i);
          float a = fi * 2.39996323;
          float r = sqrt(fi / 12.0) * rMax;
          vec2 suv = clamp(vUv + vec2(cos(a), sin(a)) * uTexelSize * r, vec2(0.0), vec2(1.0));
          vec3 sc = max(vec3(0.0), texture2D(uColor, suv).rgb);
          blur += sc;
          w += 1.0;
        }
        col = blur / w;
      }
    }
  }

  // TRUE Cloud-Gap Occluded Volumetric Crepuscular Light Shafts ("God Rays" / 耶稣光)
  if (uGodRaysIntensity > 0.01 && uSunVisible > 0.01) {
    vec2 sunUv = uSunScreenPos;
    if (uUseStormCloudDeck > 0.5) {
      // Place sun origin high above the clouds so beams fan DOWNWARD diagonally onto the sea!
      vec2 highSunUv = vec2(sunUv.x, 1.38);
      vec2 toSun = highSunUv - vUv;
      // Per-pixel interleaved gradient noise eliminates any fixed-step banding completely
      float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      const int STEPS = 48;
      vec2 deltaUv = toSun * (0.94 / float(STEPS));
      vec2 sampleUv = vUv + deltaUv * (ign - 0.5);
      float illumDecay = 1.0;
      float rayAccum = 0.0;
      float wSum = 0.0;
      for (int i = 0; i < STEPS; i++) {
        sampleUv += deltaUv;
        // Continuous boundary fade (ZERO discrete break jump banding!)
        float yValid = smoothstep(1.00, 0.88, sampleUv.y) * smoothstep(uHorizonY - 0.02, uHorizonY + 0.14, sampleUv.y);
        float xValid = smoothstep(-0.04, 0.06, sampleUv.x) * smoothstep(1.04, 0.94, sampleUv.x);
        float w = illumDecay * yValid * xValid;
        vec2 cuv = clamp(sampleUv, vec2(0.0), vec2(1.0));
        float gap = texture2D(uStormClouds, cuv).a;
        float occ = 1.0 - texture2D(uMask, cuv).r * 0.92;
        rayAccum += gap * occ * w;
        wSum += max(0.02, w) * 0.52;
        illumDecay *= 0.986;
      }
      float normRay = rayAccum / max(0.01, wSum);
      // Crisp high-contrast narrow shafts that stay airy and translucent (do not wash out aircraft!)
      float shaped = pow(clamp(normRay * 1.12, 0.0, 2.0), 2.08);
      float entitySoft = 1.0 - texture2D(uMask, vUv).r * 0.92;
      float airFade = smoothstep(0.02, 0.72, vUv.y);
      float shaftStrength = 0.46 * uGodRaysIntensity;
      col += uGodRaysColor * shaped * (0.28 + 0.72 * airFade) * shaftStrength * entitySoft;

      // Matching sunlit golden shimmer pools where narrow crepuscular shafts hit the dark Atlantic waves
      float isSea = 1.0 - smoothstep(uHorizonY - 0.022, uHorizonY + 0.008, vUv.y);
      if (isSea > 0.01) {
        float pool = pow(clamp(normRay * 1.18, 0.0, 2.0), 2.25);
        float distSea = smoothstep(0.05, uHorizonY - 0.015, vUv.y);
        float waveTex = 0.34 + 1.05 * smoothstep(0.14, 0.52, dot(col, vec3(0.299, 0.587, 0.114)));
        col += uGodRaysColor * pool * distSea * isSea * waveTex * 0.40 * uGodRaysIntensity * entitySoft;
      }
    } else {
      // Gentle natural atmospheric scatter for Golden Afternoon / Dusk / Dawn
      vec2 deltaUv = (vUv - sunUv) * (0.82 / 28.0);
      vec2 sampleUv = vUv;
      float illumDecay = 1.0;
      float rays = 0.0;
      for (int i = 0; i < 28; i++) {
        sampleUv -= deltaUv;
        vec2 cuv = clamp(sampleUv, vec2(0.0), vec2(1.0));
        float occ = 1.0 - texture2D(uMask, cuv).r * 0.85;
        vec3 sc = max(vec3(0.0), texture2D(uColor, cuv).rgb);
        float sLuma = dot(sc, vec3(0.299, 0.587, 0.114));
        float skyEmitter = smoothstep(0.32, 1.05, sLuma) * smoothstep(0.54, 0.82, cuv.y);
        rays += skyEmitter * occ * illumDecay * 0.05;
        illumDecay *= 0.94;
      }
      float entitySoft = 1.0 - texture2D(uMask, vUv).r * 0.72;
      float dist = length(vUv - sunUv);
      float coreGlow = exp(-dist * dist * 12.0) * 0.35;
      col += uGodRaysColor * (coreGlow + min(0.6, rays) * smoothstep(0.95, 0.15, dist)) * uGodRaysIntensity * uSunVisible * entitySoft;
    }
  }

  // High-threshold HDR luminance bloom (bright sun glints & afterburners only — keeps horizon crisp)
  if (uBloomIntensity > 0.01) {
    vec3 bloom = vec3(0.0);
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.78539816;
      vec2 o1 = vec2(cos(a), sin(a)) * uTexelSize * 6.0;
      vec2 o2 = vec2(cos(a + 0.39), sin(a + 0.39)) * uTexelSize * 14.0;
      vec3 c1 = max(vec3(0.0), texture2D(uColor, clamp(vUv + o1, vec2(0.0), vec2(1.0))).rgb);
      vec3 c2 = max(vec3(0.0), texture2D(uColor, clamp(vUv + o2, vec2(0.0), vec2(1.0))).rgb);
      float l1 = max(0.0, dot(c1, vec3(0.299, 0.587, 0.114)) - 0.92);
      float l2 = max(0.0, dot(c2, vec3(0.299, 0.587, 0.114)) - 1.05);
      bloom += c1 * l1 * 0.65 + c2 * l2 * 0.35;
    }
    col += (bloom / 8.0) * uBloomIntensity * 1.15;
  }

  // Exposure & tone mapping
  col *= uExposure;
  col = uToneMapping > 0.5 ? agxToneMap(col) : acesToneMap(col);

  // Linear -> sRGB display encoding
  col = linearToSRGB(col);

  // Multiplicative split-toning
  float luma = dot(col, vec3(0.299, 0.587, 0.114));
  vec3 shadowMult = vec3(1.0) + vec3(-0.08, 0.015, 0.10) * uTealShadow;
  vec3 highMult = vec3(1.0) + vec3(0.10, 0.04, -0.09) * uWarmth;
  col *= mix(shadowMult, highMult, smoothstep(0.16, 0.84, luma));

  // Contrast & saturation
  col = clamp((col - 0.5) * uContrast + 0.5, 0.0, 1.0);
  float l2 = dot(col, vec3(0.299, 0.587, 0.114));
  col = clamp(mix(vec3(l2), col, uSaturation), 0.0, 1.0);

  // Vignette
  float dist = length(centered * vec2(1.15, 1.0));
  col *= 1.0 - smoothstep(0.42, 1.0, dist) * uVignette;

  // Anti-banding dither + optional film grain
  float dither = (hash12(vUv * uResolution) - 0.5) * (1.2 / 255.0);
  float g = uFilmGrain > 0.001 ? (hash12(vUv * uResolution + 17.3) - 0.5) * uFilmGrain * 0.045 : 0.0;
  col = clamp(col + vec3(dither + g), 0.0, 1.0);

  // Optional 2.39:1 cinemascope letterbox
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

function isObjectEffectivelyVisible(obj: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (!cur.visible) return false;
    cur = cur.parent;
  }
  return true;
}

function shouldSkipMeshForBvh(mesh: THREE.Mesh): boolean {
  if (!isObjectEffectivelyVisible(mesh)) return true;
  if (!mesh.geometry || !mesh.geometry.attributes?.position) return true;
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  if (!mat) return true;

  const n = (mesh.name || "").toLowerCase();
  let pName = "";
  let cur: THREE.Object3D | null = mesh.parent;
  while (cur) {
    if (cur.name) pName += " " + cur.name.toLowerCase();
    cur = cur.parent;
  }
  const combined = `${n} ${pName}`;
  // Skip dynamic shader ocean, sky dome, clouds, radar sweep cones, particles, plumes, and additive glows
  if (/ocean|sea|water|sky|cloud|fog|aurora|storm|rain|bolt|radar|cone|ring|grid|wake|foam|smoke|plume|trail|flare|chaff|flame|exhaust|flash|spark|tracer|glow|atmosphere|backdrop/.test(combined)) {
    return true;
  }
  // Skip custom shader materials and additive/transparent VFX meshes
  if (mat instanceof THREE.ShaderMaterial) return true;
  if (mat.blending === THREE.AdditiveBlending) return true;
  if (mat.transparent && (mat.opacity ?? 1) < 0.72) return true;
  // Skip huge flat background planes (ocean/grid) and enclosing sky domes/spheres
  const box = mesh.geometry.boundingBox ?? (mesh.geometry.computeBoundingBox(), mesh.geometry.boundingBox);
  if (box) {
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    if (Math.max(size.x, size.z) > 650 && size.y < 12) return true;
    if (maxDim > 650) return true;
    if (mat.side === THREE.BackSide && maxDim > 120) return true;
  }
  return false;
}

function toSafeStandardMaterial(src: THREE.Material): THREE.MeshStandardMaterial {
  if (src instanceof THREE.MeshStandardMaterial || src instanceof THREE.MeshPhysicalMaterial) {
    const m = src.clone();
    // Enhance metallic/roughness response subtly for convincing BVH ray-traced reflections
    m.envMapIntensity = 1.0;
    return m;
  }
  const anyMat = src as THREE.MeshLambertMaterial & { color?: THREE.Color; map?: THREE.Texture; emissive?: THREE.Color; emissiveIntensity?: number };
  return new THREE.MeshStandardMaterial({
    color: anyMat.color ? anyMat.color.clone() : new THREE.Color(0x9aa4ad),
    map: anyMat.map ?? null,
    roughness: 0.48,
    metalness: 0.32,
    emissive: anyMat.emissive ? anyMat.emissive.clone() : new THREE.Color(0x000000),
    emissiveIntensity: anyMat.emissiveIntensity ?? 0,
    side: src.side,
  });
}

function extractBvhScene(sourceScene: THREE.Scene): {
  ptScene: THREE.Scene;
  meshCount: number;
  triangleCount: number;
  dispose: () => void;
} {
  sourceScene.updateMatrixWorld(true);
  const ptScene = new THREE.Scene();
  const disposables: Array<{ dispose: () => void }> = [];
  let meshCount = 0;
  let triangleCount = 0;

  sourceScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj instanceof THREE.InstancedMesh) return;
    if (shouldSkipMeshForBvh(obj)) return;

    const srcGeo = obj.geometry;
    const pos = srcGeo.attributes.position;
    if (!pos || pos.count < 3) return;

    const geo = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
    if (!geo.attributes.normal) {
      geo.computeVertexNormals();
    }
    // Strip extra custom attributes that can confuse BufferGeometry merge in pathtracer
    for (const key of Object.keys(geo.attributes)) {
      if (key !== "position" && key !== "normal" && key !== "uv") {
        geo.deleteAttribute(key);
      }
    }
    disposables.push(geo);

    const srcMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const mat = toSafeStandardMaterial(srcMat);
    disposables.push(mat);

    const cloned = new THREE.Mesh(geo, mat);
    cloned.matrixAutoUpdate = false;
    cloned.matrix.copy(obj.matrixWorld);
    cloned.matrixWorld.copy(obj.matrixWorld);
    ptScene.add(cloned);

    meshCount++;
    triangleCount += Math.floor(geo.attributes.position.count / 3);
  });

  ptScene.updateMatrixWorld(true);
  return {
    ptScene,
    meshCount,
    triangleCount,
    dispose: () => {
      for (const d of disposables) {
        try { d.dispose(); } catch { /* ignore */ }
      }
    },
  };
}

export class BvhPathTracerEngine {
  private readonly quadScene = new THREE.Scene();
  private readonly quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quadGeo = new THREE.PlaneGeometry(2, 2);
  private readonly quadMesh = new THREE.Mesh(this.quadGeo);

  constructor() {
    this.quadScene.add(this.quadMesh);
  }

  async detectBackend(): Promise<"bvh-pathtracer"> {
    return "bvh-pathtracer";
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
      progress: 0.03,
      backend: "bvh-pathtracer",
      elapsedMs: performance.now() - t0,
    });

    const hdrOpts: THREE.RenderTargetOptions = {
      type: THREE.HalfFloatType,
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

    const rtRealtime = new THREE.WebGLRenderTarget(width, height, hdrOpts);
    const rtGBuf = new THREE.WebGLRenderTarget(width, height, byteOpts);
    const rtMask = new THREE.WebGLRenderTarget(width, height, byteOpts);
    const rtDenoiseA = new THREE.WebGLRenderTarget(width, height, hdrOpts);
    const rtDenoiseB = new THREE.WebGLRenderTarget(width, height, hdrOpts);
    const rtComposite = new THREE.WebGLRenderTarget(width, height, hdrOpts);
    const rtStormClouds = new THREE.WebGLRenderTarget(width, height, hdrOpts);
    const rtFinal = new THREE.WebGLRenderTarget(width, height, byteOpts);

    const gbufMat = new THREE.ShaderMaterial({
      vertexShader: GBUFFER_VERT,
      fragmentShader: GBUFFER_FRAG,
      uniforms: {
        uNear: { value: camera.near },
        uFar: { value: Math.min(camera.far, 900) },
      },
    });
    const maskMat = new THREE.ShaderMaterial({
      vertexShader: GBUFFER_VERT,
      fragmentShader: MASK_FRAG,
    });
    const atrousMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: ATROUS_SKYSAFE_FRAG,
      uniforms: {
        uColor: { value: rtRealtime.texture },
        uGBuf: { value: rtGBuf.texture },
        uMask: { value: rtMask.texture },
        uTexelSize: { value: new THREE.Vector2(1 / width, 1 / height) },
        uStepWidth: { value: 1 },
        uSigmaColor: { value: 0.22 },
        uSigmaNormal: { value: 48 },
        uSigmaDepth: { value: 0.015 },
      },
    });
    const mood = settings.skyMood ?? "auto";
    const pal = getSkyMoodPalette(mood, settings.sunElevationDeg);
    const sunDirWorld = anglesDegToSunDirection(settings.sunElevationDeg, settings.sunAzimuthDeg);
    const camDir = new THREE.Vector3();
    camera.getWorldDirection(camDir);
    const ptCamera = camera.clone();
    ptCamera.aspect = width / height;
    ptCamera.updateProjectionMatrix();
    ptCamera.updateMatrixWorld(true);

    // Project distant 3D sun position into UV screen space for volumetric God Rays & sea glint
    const sunWorldPt = ptCamera.position.clone().addScaledVector(sunDirWorld, 900);
    const sunNdc = sunWorldPt.project(ptCamera);
    const rawSunFacing = camDir.dot(sunDirWorld);
    const sunScreenPos = (rawSunFacing > 0.08 && mood !== "god-rays")
      ? new THREE.Vector2(
        THREE.MathUtils.clamp(sunNdc.x * 0.5 + 0.5, 0.12, 0.88),
        THREE.MathUtils.clamp(sunNdc.y * 0.5 + 0.5, 0.55, 0.94),
      )
      : new THREE.Vector2(
        mood === "god-rays" ? 0.58 : THREE.MathUtils.clamp(0.5 + sunDirWorld.x * 0.45, 0.18, 0.82),
        mood === "god-rays" ? 0.86 : 0.78,
      );
    const sunVisible = mood === "god-rays"
      ? 1.0
      : mood === "dusk"
        ? Math.max(0.75, THREE.MathUtils.smoothstep(rawSunFacing, -0.35, 0.35))
        : THREE.MathUtils.smoothstep(rawSunFacing, -0.25, 0.35);

    // Project horizon point along camera horizontal forward direction
    const horizFwd = new THREE.Vector3(camDir.x, 0, camDir.z);
    if (horizFwd.lengthSq() < 1e-4) horizFwd.set(0, 0, -1);
    horizFwd.normalize();
    const horizonNdc = ptCamera.position.clone().addScaledVector(horizFwd, 1000).project(ptCamera);
    const horizonY = THREE.MathUtils.clamp(horizonNdc.y * 0.5 + 0.5, 0.15, 0.85);
    const useMoodSky = mood === "auto" ? 0.0 : 1.0;
    const useStormCloudDeck = mood === "god-rays" ? 1.0 : 0.0;

    const stormCloudsMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: STORM_CLOUDS_FRAG,
      uniforms: {
        uSunScreenPos: { value: sunScreenPos.clone() },
        uHorizonY: { value: horizonY },
        uCloudDensity: { value: settings.cloudDensity ?? 0.85 },
        uSunColor: { value: pal.sunColor.clone() },
      },
    });

    const compositeMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: COMPOSITE_FRAG,
      uniforms: {
        uRealtime: { value: rtRealtime.texture },
        uPathtraced: { value: rtDenoiseA.texture },
        uMask: { value: rtMask.texture },
        uStormClouds: { value: rtStormClouds.texture },
        uTexelSize: { value: new THREE.Vector2(1 / width, 1 / height) },
        uHorizonY: { value: horizonY },
        uSeaTint: { value: pal.seaRelightTint.clone() },
        uHorizonHaze: { value: pal.horizonHaze.clone() },
        uSunColor: { value: pal.sunColor.clone() },
        uSunScreenPos: { value: sunScreenPos.clone() },
        uUseMoodSky: { value: useMoodSky },
        uUseStormCloudDeck: { value: useStormCloudDeck },
      },
    });
    const focusNorm = Math.max(
      0,
      Math.min(1, (settings.focusDistance - camera.near) / Math.max(0.001, Math.min(camera.far, 900) - camera.near)),
    );
    const finalMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: FINAL_OPTICS_FRAG,
      uniforms: {
        uColor: { value: rtComposite.texture },
        uGBuf: { value: rtGBuf.texture },
        uMask: { value: rtMask.texture },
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
        uGodRaysIntensity: { value: settings.godRaysIntensity ?? 0 },
        uGodRaysColor: { value: pal.godRaysColor.clone() },
        uSunScreenPos: { value: sunScreenPos.clone() },
        uSunVisible: { value: sunVisible },
        uStormClouds: { value: rtStormClouds.texture },
        uUseStormCloudDeck: { value: useStormCloudDeck },
        uHorizonY: { value: horizonY },
      },
    });

    const prevTarget = renderer.getRenderTarget();
    const prevOverride = scene.overrideMaterial;
    const prevToneMapping = renderer.toneMapping;
    const prevExposure = renderer.toneMappingExposure;
    const prevSize = renderer.getSize(new THREE.Vector2());
    const prevPixelRatio = renderer.getPixelRatio();

    const extracted = extractBvhScene(scene);
    const envTex = buildPhysicalSkyEnvTexture({
      sunElevationDeg: settings.sunElevationDeg,
      sunAzimuthDeg: settings.sunAzimuthDeg,
      sunIntensity: settings.sunIntensity,
      isNightOrTwilight: settings.sunElevationDeg < 4,
      mood,
      cloudDensity: settings.cloudDensity,
    });
    extracted.ptScene.environment = envTex;
    extracted.ptScene.background = envTex;

    let pathTracer: WebGLPathTracer | null = null;
    try {
      // 1. Capture live realtime HDR frame (includes dynamic ocean, clouds, volumetric fog, afterburners, explosions)
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.setRenderTarget(rtRealtime);
      renderer.render(scene, camera);

      // Save BEFORE reference (neutral ACES + sRGB)
      const saveFinal = {
        tone: finalMat.uniforms.uToneMapping.value,
        exp: finalMat.uniforms.uExposure.value,
        bloom: finalMat.uniforms.uBloomIntensity.value,
        dof: finalMat.uniforms.uDofEnabled.value,
        grain: finalMat.uniforms.uFilmGrain.value,
        vig: finalMat.uniforms.uVignette.value,
        letter: finalMat.uniforms.uLetterbox.value,
        sat: finalMat.uniforms.uSaturation.value,
        con: finalMat.uniforms.uContrast.value,
        warm: finalMat.uniforms.uWarmth.value,
        teal: finalMat.uniforms.uTealShadow.value,
        godRays: finalMat.uniforms.uGodRaysIntensity.value,
      };
      finalMat.uniforms.uColor.value = rtRealtime.texture;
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
      finalMat.uniforms.uGodRaysIntensity.value = 0.0;
      this.renderQuad(renderer, finalMat, rtFinal);
      const beforeDataUrl = this.readTargetToDataUrl(renderer, rtFinal, settings.format);
      finalMat.uniforms.uToneMapping.value = saveFinal.tone;
      finalMat.uniforms.uExposure.value = saveFinal.exp;
      finalMat.uniforms.uBloomIntensity.value = saveFinal.bloom;
      finalMat.uniforms.uDofEnabled.value = saveFinal.dof;
      finalMat.uniforms.uFilmGrain.value = saveFinal.grain;
      finalMat.uniforms.uVignette.value = saveFinal.vig;
      finalMat.uniforms.uLetterbox.value = saveFinal.letter;
      finalMat.uniforms.uSaturation.value = saveFinal.sat;
      finalMat.uniforms.uContrast.value = saveFinal.con;
      finalMat.uniforms.uWarmth.value = saveFinal.warm;
      finalMat.uniforms.uTealShadow.value = saveFinal.teal;
      finalMat.uniforms.uGodRaysIntensity.value = saveFinal.godRays;

      // 2. Render G-buffer (normal + linear depth) & entity silhouette mask from exact BVH geometry
      extracted.ptScene.background = null;
      extracted.ptScene.overrideMaterial = gbufMat;
      renderer.setRenderTarget(rtGBuf);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.render(extracted.ptScene, ptCamera);

      extracted.ptScene.overrideMaterial = maskMat;
      renderer.setRenderTarget(rtMask);
      renderer.clear();
      renderer.render(extracted.ptScene, ptCamera);
      extracted.ptScene.overrideMaterial = null;
      extracted.ptScene.background = envTex;

      // 3. Build BVH & initialize real Monte Carlo WebGLPathTracer
      onProgress?.({
        phase: "building-bvh",
        sample: 0,
        totalSamples: settings.samples,
        progress: 0.08,
        backend: "bvh-pathtracer",
        elapsedMs: performance.now() - t0,
        meshCount: extracted.meshCount,
        triangleCount: extracted.triangleCount,
      });
      await new Promise((r) => requestAnimationFrame(() => r(undefined)));

      renderer.setPixelRatio(1);
      renderer.setSize(width, height, false);

      pathTracer = new WebGLPathTracer(renderer);
      pathTracer.bounces = Math.max(1, Math.min(8, Math.round(settings.bounces)));
      pathTracer.multipleImportanceSampling = true;
      pathTracer.filterGlossyFactor = 0.5;
      pathTracer.renderScale = 1;
      pathTracer.dynamicLowRes = false;
      pathTracer.renderDelay = 0;
      pathTracer.fadeDuration = 0;
      pathTracer.tiles.set(1, 1);
      pathTracer.setScene(extracted.ptScene, ptCamera);

      const total = Math.max(4, Math.min(128, Math.round(settings.samples)));
      for (let i = 0; i < total; i++) {
        if (signal?.aborted) {
          onProgress?.({
            phase: "cancelled",
            sample: i,
            totalSamples: total,
            progress: i / total,
            backend: "bvh-pathtracer",
            elapsedMs: performance.now() - t0,
          });
          if (i < 2) return null;
          break;
        }
        pathTracer.renderSample();

        const completed = Math.floor(pathTracer.samples) || (i + 1);
        if (onPreview && (i === 0 || (i + 1) % 4 === 0 || i === total - 1)) {
          finalMat.uniforms.uColor.value = pathTracer.target.texture;
          finalMat.uniforms.uBloomIntensity.value = 0.0;
          finalMat.uniforms.uDofEnabled.value = 0.0;
          this.renderQuad(renderer, finalMat, rtFinal);
          onPreview(this.readTargetToDataUrl(renderer, rtFinal, "webp"));
          finalMat.uniforms.uBloomIntensity.value = saveFinal.bloom;
          finalMat.uniforms.uDofEnabled.value = saveFinal.dof;
        }

        onProgress?.({
          phase: "tracing",
          sample: Math.min(total, completed),
          totalSamples: total,
          progress: 0.12 + ((i + 1) / total) * 0.68,
          backend: "bvh-pathtracer",
          elapsedMs: performance.now() - t0,
          meshCount: extracted.meshCount,
          triangleCount: extracted.triangleCount,
        });
        await new Promise((r) => requestAnimationFrame(() => r(undefined)));
      }

      // 4. Optional sky-safe À-Trous ray reconstruction denoiser (only denoises BVH entities)
      onProgress?.({
        phase: "reconstructing",
        sample: total,
        totalSamples: total,
        progress: 0.84,
        backend: "bvh-pathtracer",
        elapsedMs: performance.now() - t0,
        meshCount: extracted.meshCount,
        triangleCount: extracted.triangleCount,
      });

      let ptResultTex: THREE.Texture = pathTracer.target.texture;
      if (settings.denoiseEnabled) {
        let srcTex: THREE.Texture = pathTracer.target.texture;
        let dst = rtDenoiseA;
        for (let iter = 0; iter < 3; iter++) {
          atrousMat.uniforms.uColor.value = srcTex;
          atrousMat.uniforms.uStepWidth.value = 1 << iter;
          atrousMat.uniforms.uSigmaColor.value = 0.24 * Math.pow(0.7, iter);
          this.renderQuad(renderer, atrousMat, dst);
          srcTex = dst.texture;
          dst = dst === rtDenoiseA ? rtDenoiseB : rtDenoiseA;
        }
        ptResultTex = srcTex;
      }

      // 5. Render PT RAW output (shows pure BVH path tracer against HDR physical sky)
      finalMat.uniforms.uColor.value = ptResultTex;
      finalMat.uniforms.uUseStormCloudDeck.value = 0.0;
      this.renderQuad(renderer, finalMat, rtFinal);
      const ptRawDataUrl = this.readTargetToDataUrl(renderer, rtFinal, settings.format);
      finalMat.uniforms.uUseStormCloudDeck.value = useStormCloudDeck;

      // 6. Render high-resolution storm cloud deck + gap occlusion mask (only for God Rays mood)
      if (useStormCloudDeck > 0.5) {
        this.renderQuad(renderer, stormCloudsMat, rtStormClouds);
      }

      // 7. Render COMPOSITE output (ray-traced hard-surface entities seamlessly over live sea/sky/afterburners)
      compositeMat.uniforms.uRealtime.value = rtRealtime.texture;
      compositeMat.uniforms.uPathtraced.value = ptResultTex;
      this.renderQuad(renderer, compositeMat, rtComposite);

      finalMat.uniforms.uColor.value = rtComposite.texture;
      this.renderQuad(renderer, finalMat, rtFinal);
      const compositeDataUrl = this.readTargetToDataUrl(renderer, rtFinal, settings.format);

      const elapsedMs = performance.now() - t0;
      onProgress?.({
        phase: "done",
        sample: Math.min(total, Math.floor(pathTracer.samples) || total),
        totalSamples: total,
        progress: 1,
        backend: "bvh-pathtracer",
        elapsedMs,
        meshCount: extracted.meshCount,
        triangleCount: extracted.triangleCount,
      });

      const afterDataUrl = settings.viewMode === "pt-raw" ? ptRawDataUrl : compositeDataUrl;
      return {
        beforeDataUrl,
        afterDataUrl,
        ptRawDataUrl,
        compositeDataUrl,
        width,
        height,
        backend: "bvh-pathtracer",
        samples: Math.min(total, Math.floor(pathTracer.samples) || total),
        elapsedMs,
        format: settings.format,
        meshCount: extracted.meshCount,
        triangleCount: extracted.triangleCount,
      };
    } finally {
      try { pathTracer?.dispose(); } catch { /* ignore */ }
      extracted.dispose();
      envTex.dispose();
      renderer.setPixelRatio(prevPixelRatio);
      renderer.setSize(prevSize.x, prevSize.y, false);
      renderer.setRenderTarget(prevTarget);
      renderer.toneMapping = prevToneMapping;
      renderer.toneMappingExposure = prevExposure;
      scene.overrideMaterial = prevOverride;
      rtRealtime.dispose();
      rtGBuf.dispose();
      rtMask.dispose();
      rtDenoiseA.dispose();
      rtDenoiseB.dispose();
      rtComposite.dispose();
      rtStormClouds.dispose();
      rtFinal.dispose();
      gbufMat.dispose();
      maskMat.dispose();
      atrousMat.dispose();
      stormCloudsMat.dispose();
      compositeMat.dispose();
      finalMat.dispose();
    }
  }

  dispose(): void {
    this.quadGeo.dispose();
  }
}
