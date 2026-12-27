import * as THREE from "three";
import {
  Layers,
  PostProcessing,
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
  int,
  max,
  min,
  mix,
  mrt,
  mul,
  normalView,
  output,
  pass,
  perspectiveDepthToViewZ,
  rtt,
  sample,
  screenUV,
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
import { traa } from "three/addons/tsl/display/TRAANode.js";
import { taau } from "three/addons/tsl/display/TAAUNode.js";
import { fsr1 } from "three/addons/tsl/display/FSR1Node.js";
import { sharpen } from "three/addons/tsl/display/SharpenNode.js";
import type { UpscalerMode } from "../ui/settings";
import type { NativeWebGpuUltraResources } from "./webgpu-ultra";
import type { GpuTimestampPassHook } from "./webgpu-profiler";

export const OPAQUE_HULL_LAYER = 1;

export interface NativeWebGpuPostPipeline {
  readonly postProcessing: PostProcessing;
  readonly uSunPosition: any;
  readonly uGodRayStrength: any;
  readonly uChromaticAberration: any;
  readonly uResolution: any;
  readonly uSunScreenDir: any;
  readonly upscalerMode: UpscalerMode;
  readonly internalScale: number;
  readonly traaEnabled: boolean;
  readonly ssgiEnabled: boolean;
  readonly ssgiSupported: boolean;
  readonly ssgiScale: number;
  readonly ssrEnabled: boolean;
  readonly hizEffectsEnabled: boolean;
  readonly hizConsumersCount: number;
  readonly hizMode: string;
  readonly froxelEnabled: boolean;
  setUpscaler(mode: UpscalerMode, scale?: number): void;
  setSsgiEnabled(enabled: boolean): void;
  setHiZTexture(tex: THREE.Texture): void;
  updateHiZ(passTimer?: GpuTimestampPassHook | null): void;
  setCamera(camera: PerspectiveCamera): void;
  renderAsync(): Promise<void>;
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

export function tagOpaqueHullLayers(root: THREE.Object3D) {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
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
): { mode: UpscalerMode; scale: number } {
  const params = new URLSearchParams(location.search);
  const rawMode = params.get("upscaler");
  const mode: UpscalerMode =
    rawMode === "taau" || rawMode === "fsr1" || rawMode === "traa"
      ? rawMode
      : params.get("traa") === "off"
        ? "fsr1"
        : settingsMode;
  const rawScale = Number(params.get("scale"));
  const defaultScale = mode === "traa" ? 1.0 : settingsScale;
  const scale = Number.isFinite(rawScale)
    ? THREE.MathUtils.clamp(rawScale, 0.5, 1.0)
    : mode === "traa"
      ? 1.0
      : THREE.MathUtils.clamp(defaultScale, 0.67, 1.0);
  return { mode, scale };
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
): NativeWebGpuPostPipeline {
  const isEpic = resources.preset === "epic";
  const params = new URLSearchParams(location.search);
  const ssrFlag = params.get("ssr");
  const ssrEnabled = ssrFlag === "off"
    ? false
    : isEpic || ssrFlag === "on" || params.get("hizConsumers") === "ssr";
  const hizEffectsEnabled = params.get("hizEffects") !== "off";
  const hizDebug = params.get("hizDebug") ?? "off";
  const hizConsumerMode = params.get("hizConsumers") ?? "both";
  const hizUseAo = hizEffectsEnabled && hizConsumerMode !== "contact";
  const hizUseContact = hizEffectsEnabled && hizConsumerMode !== "ao";
  const ultraAtmosphereMode = params.get("ultraAtmosphere") ?? "both";
  const froxelEnabled = ultraAtmosphereMode !== "none" && ultraAtmosphereMode !== "scatter";

  const rawSsgiScale = Number(params.get("ssgiScale"));
  const ssgiScale = Number.isFinite(rawSsgiScale)
    ? THREE.MathUtils.clamp(rawSsgiScale, 0.35, 1.0)
    : isEpic
      ? 0.75
      : 0.5;
  const rawSsgiGi = Number(params.get("ssgiGi"));
  const ssgiGiIntensity = Number.isFinite(rawSsgiGi) ? THREE.MathUtils.clamp(rawSsgiGi, 0.0, 20.0) : 6.5;
  const ssgiSupported = initialSsgi.supported;
  let ssgiEnabled = ssgiSupported && initialSsgi.enabled;

  const uSunPosition = uniform(new THREE.Vector2(0.5, 0.82));
  const uGodRayStrength = uniform(0.72);
  const uChromaticAberration = uniform(0.0);
  const uResolution = uniform(new THREE.Vector2(Math.max(1, innerWidth), Math.max(1, innerHeight)));
  const uSunScreenDir = uniform(new THREE.Vector2(-0.72, 0.48).normalize());

  let activeMode: UpscalerMode = initialUpscaler.mode;
  let activeScale = activeMode === "traa" ? 1.0 : THREE.MathUtils.clamp(initialUpscaler.scale, 0.5, 1.0);

  // 1. Primary scene pass with velocity + normal MRT for TRAA/TAAU/FSR1 and full-scene SSGI raymarching
  const scenePass = pass(scene, camera);
  scenePass.setMRT(mrt({ output, velocity, normal: normalView }));
  scenePass.setResolutionScale(activeScale);
  const colorTex = scenePass.getTextureNode("output");
  const depthTex = scenePass.getTextureNode("depth");
  const velocityTex = scenePass.getTextureNode("velocity");
  const sceneNormalTex = scenePass.getTextureNode("normal");

  // 2. Full-res opaque hull-only pass (Layer 1) for clean GTAO, SSGI temporal denoise guides & Hi-Z depth
  const opaquePass = pass(scene, camera);
  opaquePass.setMRT(mrt({ output, velocity, normal: normalView, diffuseColor }));
  const opaqueLayers = new Layers();
  opaqueLayers.set(OPAQUE_HULL_LAYER);
  opaquePass.setLayers(opaqueLayers);
  const opaqueDepthTex = opaquePass.getTextureNode("depth");
  const opaqueVelocityTex = opaquePass.getTextureNode("velocity");
  const opaqueNormalTex = opaquePass.getTextureNode("normal");
  const opaqueDiffuseTex = opaquePass.getTextureNode("diffuseColor");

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
  let ssgiPass: ReturnType<typeof ssgi> | null = null;
  let ssgiPacked: ReturnType<typeof rtt> | null = null;
  let ssgiReproject: ReturnType<typeof temporalReproject> | null = null;
  let ssgiDenoise: ReturnType<typeof recurrentDenoise> | null = null;
  if (ssgiSupported) {
    ssgiPass = ssgi(colorTex, depthTex, sceneNormalTex, camera);
    ssgiPass.resolutionScale = ssgiScale;
    ssgiPass.sliceCount.value = isEpic ? 4 : 2;
    ssgiPass.stepCount.value = isEpic ? 16 : 8;
    ssgiPass.useTemporalFiltering = true;
    ssgiPass.radius.value = isEpic ? 22 : 18;
    ssgiPass.thickness.value = 1.8;
    ssgiPass.useScreenSpaceSampling.value = true;
    ssgiPass.backfaceLighting.value = 0.2;
    ssgiPass.aoIntensity.value = 1.15;
    ssgiPass.giIntensity.value = ssgiGiIntensity;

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
        // normalView MRT stores signed view-space normals (not [0,1]-packed), so normalize directly.
        normalDecode: (v: any) => v.rgb.normalize(),
      },
    );
    ssgiReproject.maxFrames.value = 16;
    ssgiReproject.flickerSuppression.value = 1.0;

    const opaqueNormalSample = sample((uvNode: any) => opaqueNormalTex.sample(uvNode).rgb.normalize());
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
        const occl = smoothstep(0.08, 0.9, delta).mul(float(1.0).sub(smoothstep(5.0, 14.0, delta)));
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
        const hit = smoothstep(0.06, 0.6, delta).mul(float(1.0).sub(smoothstep(4.0, 11.0, delta)));
        contactAccum.assign(max(contactAccum, hit.mul(Math.exp(-i * 0.16))));
      }
    }

    const isHull = float(1.0).sub(smoothstep(0.9985, 0.9998, rawDepth));
    const factor = float(1.0)
      .sub(aoAccum.mul(0.22).mul(isHull))
      .sub(contactAccum.mul(0.24).mul(isHull));
    return clamp(factor, 0.58, 1.0);
  })() : float(1.0);

  // 4. Optional SSR (enabled by default in EPIC Observatory for metallic/wet hulls; ?ssr=on for Ultra)
  const ssrNode = ssrEnabled
    ? ssr(
        scenePass.getTextureNode("output"),
        opaquePass.getTextureNode("depth"),
        opaquePass.getTextureNode("normal") as any,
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
    ssrNode.resolutionScale = isEpic ? 0.75 : 0.5;
    ssrNode.maxDistance.value = isEpic ? 64 : 48;
    ssrNode.thickness.value = 0.6;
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

  // 6. 16^3 Cinematic LUT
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

  // Pre-build the 3 upscaler outputs cleanly so switching is instant and deterministic.
  const traaColorNode = traa(colorTex, depthTex, velocityTex, camera);
  const taauBaseNode = taau(colorTex, depthTex, velocityTex, camera);
  const taauColorNode = sharpen(taauBaseNode.getTextureNode(), 0.25, true);
  const fsr1ColorNode = (fsr1(colorTex, 0.22, false) as any).getTextureNode();

  const postProcessing = new PostProcessing(renderer);

  const buildOutputGraph = (mode: UpscalerMode, useSsgi: boolean) => {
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
    const upscaledColor: any = mode === "taau"
      ? taauColorNode
      : mode === "fsr1"
        ? fsr1ColorNode
        : traaColorNode;

    let shadedBase: any;
    if (useSsgi && ssgiDenoise) {
      const isHull = float(1.0).sub(smoothstep(0.9985, 0.9998, opaqueDepthTex.sample(screenUV).r));
      const ssgiSample = (ssgiDenoise as any).getTextureNode().sample(screenUV);
      const ssgiAo = mix(float(1.0), clamp(ssgiSample.a, 0.0, 1.0).mul(0.30).add(0.70), isHull);
      const albedo = clamp(opaqueDiffuseTex.sample(screenUV).rgb, 0.0, 1.0);
      const giBounce = albedo.mul(min(max(ssgiSample.rgb, vec3(0.0)), vec3(2.2))).mul(isHull);
      shadedBase = upscaledColor.rgb.mul(ssgiAo).mul(hizShading).add(giBounce);
    } else {
      shadedBase = upscaledColor.rgb.mul(boundedAo).mul(hizShading);
    }
    if (ssrNode) {
      const isHullSsr = float(1.0).sub(smoothstep(0.9985, 0.9998, opaqueDepthTex.sample(screenUV).r));
      const ssrTex = ssrNode.getTextureNode();
      // Mask hull SSR onto opaque hulls only so ocean keeps pure hybrid planar + Sky-View LUT reflection
      shadedBase = mix(shadedBase, ssrTex.rgb, ssrTex.a.mul(isEpic ? 0.28 : 0.42).mul(isHullSsr));
    }
    const atmosphericColor = froxelEnabled
      ? shadedBase.mul(float(1.0).sub(froxelNode.a.mul(0.32))).add(froxelNode.rgb.mul(0.75))
      : shadedBase;

    const bloomNode = bloom(vec4(atmosphericColor, 1.0), 0.48, 0.42, 1.08);
    const bloomedColor = atmosphericColor.add(bloomNode.rgb);

    return Fn(() => {
      const uv = screenUV;
      const base = bloomedColor;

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
      const withRays = caBase.add(vec3(1.0, 0.76, 0.48).mul(rays));

      const graded = sampleLut(withRays);
      const vignette = smoothstep(0.92, 0.28, uv.sub(0.5).length());
      return vec4(graded.mul(mix(float(0.86), float(1.0), vignette)), 1.0);
    })();
  };

  postProcessing.outputNode = buildOutputGraph(activeMode, ssgiEnabled);

  return {
    postProcessing,
    uSunPosition,
    uGodRayStrength,
    uChromaticAberration,
    uResolution,
    uSunScreenDir,
    get upscalerMode() {
      return activeMode;
    },
    get internalScale() {
      return activeScale;
    },
    get traaEnabled() {
      return activeMode === "traa";
    },
    get ssgiEnabled() {
      return ssgiEnabled;
    },
    ssgiSupported,
    ssgiScale,
    ssrEnabled,
    hizEffectsEnabled,
    hizConsumersCount: (hizUseAo ? 1 : 0) + (hizUseContact ? 1 : 0) + (ssrEnabled ? 1 : 0),
    hizMode: hizDebug,
    froxelEnabled,
    setUpscaler(mode, scale) {
      const nextScale = mode === "traa"
        ? 1.0
        : THREE.MathUtils.clamp(scale ?? 0.75, 0.5, 1.0);
      if (mode === activeMode && Math.abs(nextScale - activeScale) < 0.001) return;
      activeMode = mode;
      activeScale = nextScale;
      scenePass.setResolutionScale(activeScale);
      postProcessing.outputNode = buildOutputGraph(activeMode, ssgiEnabled);
      postProcessing.needsUpdate = true;
    },
    setSsgiEnabled(enabled) {
      const next = ssgiSupported && enabled;
      if (next === ssgiEnabled) return;
      ssgiEnabled = next;
      postProcessing.outputNode = buildOutputGraph(activeMode, ssgiEnabled);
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
    setCamera(nextCamera) {
      camera = nextCamera;
    },
    async renderAsync() {
      await postProcessing.renderAsync();
    },
    dispose() {
      (ssgiDenoise as any)?.dispose?.();
      (ssgiReproject as any)?.dispose?.();
      (ssgiPacked as any)?.dispose?.();
      (ssgiPass as any)?.dispose?.();
      (gtaoPass as any)?.dispose?.();
      lutTexture.dispose();
      postProcessing.dispose();
    },
  };
}
