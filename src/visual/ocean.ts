import * as THREE from "three";
import { MeshBasicNodeMaterial } from "three/webgpu";
import {
  Fn,
  abs,
  asin,
  atan,
  cameraPosition,
  clamp,
  cos,
  cross,
  dot,
  exp,
  float,
  floor,
  fract,
  max,
  min,
  mix,
  mod,
  modelWorldMatrix,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  reflect,
  reflector,
  screenUV,
  sin,
  smoothstep,
  step,
  texture,
  texture3D,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { AFTERNOON_SUN_DIRECTION } from "./sunlight";
import type { LightingEnvironmentPreset } from "./environment-presets";

export type OceanBackend = "webgl-cpu-waves" | "webgl-hq-gerstner" | "webgpu-fft";

export interface OceanSurface {
  readonly object: THREE.Object3D;
  readonly backend: OceanBackend;
  setHighQuality(enabled: boolean): void;
  setUltraCloudVolume(texture: THREE.Data3DTexture | THREE.Texture | null, detailTexture?: THREE.Texture | null): void;
  setUltraSpectrum(texture: THREE.Texture | null, frameCount?: number): void;
  setDynamicSkyViewLut(texture: THREE.Texture | null): void;
  setPlanarReflectionsEnabled(enabled: boolean): void;
  getPlanarReflectionsEnabled(): boolean;
  setPlanarReflectionBudget(resolutionScale: number, updateInterval: number): void;
  forcePlanarReflectionRefresh(): void;
  setPlanarExcludedObjects(objects: readonly THREE.Object3D[]): void;
  setPlanarExclusionCollector(collector: ((out: THREE.Object3D[]) => void) | null): void;
  setAuroraMode(enabled: boolean, intensity?: number): void;
  setLightingEnvironment(preset: LightingEnvironmentPreset): void;
  setVesselWake(position: THREE.Vector3, heading: number, speedRatio: number): void;
  addSplash(position: THREE.Vector3, energy: number): void;
  update(time: number, cameraPosition?: THREE.Vector3): void;
  resize(width: number, height: number): void;
  dispose(): void;
}

class WebGpuTslOcean implements OceanSurface {
  readonly backend = "webgpu-fft" as const;
  readonly object: THREE.Mesh;
  private readonly objectGeo: THREE.PlaneGeometry;
  private readonly geometry: THREE.PlaneGeometry;
  private readonly material: MeshBasicNodeMaterial;
  private readonly isEpic: boolean;
  private readonly neutralCloudVolume = new THREE.Data3DTexture(new Uint8Array([0, 128, 255, 255]), 1, 1, 1);
  private readonly neutralCloudDetail = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, THREE.RGBAFormat);
  private readonly neutralSkyLut = new THREE.DataTexture(new Uint8Array([36, 72, 108, 255]), 1, 1, THREE.RGBAFormat);
  private readonly splashes = Array.from({ length: 8 }, () => ({ position: new THREE.Vector3(), energy: 0, startedAt: -100 }));
  private readonly uTime = uniform(0);
  private readonly uSunDir = uniform(AFTERNOON_SUN_DIRECTION.clone());
  private readonly uSunColor = uniform(new THREE.Color(0xffd09a));
  private readonly uSunStrength = uniform(1.0);
  private readonly uMoonDir = uniform(new THREE.Vector3(0.4, 0.5, 0.7).normalize());
  private readonly uMoonColor = uniform(new THREE.Color(0xbcd8f5));
  private readonly uMoonStrength = uniform(0.0);
  private readonly uNightMix = uniform(0.0);
  private readonly uDeepColor = uniform(new THREE.Color(0x071f2d));
  private readonly uShallowColor = uniform(new THREE.Color(0x176477));
  private readonly uSkyColor = uniform(new THREE.Color(0x88b7d2));
  private readonly uSkyLutMix = uniform(0.0);
  private readonly uPlanarReflMix = uniform(1.0);
  private readonly uFogColor = uniform(new THREE.Color(0x8298a4));
  private readonly uFogDensity = uniform(0.00072);
  private readonly uSpectrumMix = uniform(0);
  private readonly uSpectrumFrames = uniform(1);
  private readonly uCloudMix = uniform(0);
  private readonly uAuroraMix = uniform(0);
  private readonly uWakePos = uniform(new THREE.Vector2());
  private readonly uWakeDir = uniform(new THREE.Vector2(1, 0));
  private readonly uWakeStrength = uniform(0);
  private readonly uSplashes = Array.from({ length: 8 }, () => uniform(new THREE.Vector4(0, 0, -100, 0)));
  private readonly spectrumTexNode: any;
  private readonly cloudVolTexNode: any;
  private readonly cloudDetailTexNode: any;
  private readonly skyViewLutNode: any;
  private readonly planarReflector: any;
  private planarReflectionsEnabled = true;
  private planarScale: number;
  private planarScaleDirty = false;
  private planarUpdateInterval = 1;
  private planarFrameCounter = 0;
  private planarForceRefresh = true;
  private planarExcludedObjects: readonly THREE.Object3D[] = [];
  private planarExclusionCollector: ((out: THREE.Object3D[]) => void) | null = null;
  private readonly planarDynamicScratch: THREE.Object3D[] = [];
  private readonly planarHiddenScratch: THREE.Object3D[] = [];
  private currentTime = 0;

  constructor(epic = false) {
    this.isEpic = epic;
    this.geometry = new THREE.PlaneGeometry(epic ? 2400 : 2200, epic ? 2400 : 2200, epic ? 384 : 256, epic ? 384 : 256);
    this.objectGeo = this.geometry;
    this.neutralCloudVolume.format = THREE.RGBAFormat;
    this.neutralCloudVolume.needsUpdate = true;
    this.neutralCloudDetail.needsUpdate = true;
    this.neutralSkyLut.needsUpdate = true;

    this.spectrumTexNode = texture(this.neutralCloudDetail);
    this.cloudVolTexNode = texture3D(this.neutralCloudVolume);
    this.cloudDetailTexNode = texture(this.neutralCloudDetail);
    this.skyViewLutNode = texture(this.neutralSkyLut);
    this.planarScale = epic ? 0.75 : 0.5;
    this.planarReflector = reflector({ resolutionScale: this.planarScale, bounces: false });
    const origUpdateBefore = this.planarReflector.reflector.updateBefore.bind(this.planarReflector.reflector);
    this.planarReflector.reflector.updateBefore = (frame: any) => {
      if (!this.planarReflectionsEnabled) return;
      if (this.planarScaleDirty) {
        this.planarScaleDirty = false;
        this.planarReflector.reflector.resolutionScale = this.planarScale;
        const target = this.planarReflector.reflector.getRenderTarget?.() ?? this.planarReflector.reflector.target;
        if (target && frame?.renderer && typeof this.planarReflector.reflector._updateResolution === "function") {
          this.planarReflector.reflector._updateResolution(target, frame.renderer);
        }
        this.planarForceRefresh = true;
      }
      if (!this.planarForceRefresh && this.planarUpdateInterval > 1 && (this.planarFrameCounter % this.planarUpdateInterval) !== 0) {
        this.planarFrameCounter++;
        return;
      }
      this.planarForceRefresh = false;
      this.planarFrameCounter++;
      // Temporarily hide excluded objects (volumetric cloud spheres, micro-details) during planar reflection pass
      const hidden = this.planarHiddenScratch;
      hidden.length = 0;
      for (let i = 0; i < this.planarExcludedObjects.length; i++) {
        const obj = this.planarExcludedObjects[i];
        if (obj.visible) {
          obj.visible = false;
          hidden.push(obj);
        }
      }
      if (this.planarExclusionCollector) {
        const dyn = this.planarDynamicScratch;
        dyn.length = 0;
        this.planarExclusionCollector(dyn);
        for (let i = 0; i < dyn.length; i++) {
          const obj = dyn[i];
          if (obj.visible) {
            obj.visible = false;
            hidden.push(obj);
          }
        }
        dyn.length = 0;
      }
      // Disable shadow map auto-updates inside the planar reflection pass so it reuses
      // the frame's shadow maps instead of rebuilding 16-tile shadows + godray shadow again!
      const shadowMap = frame?.renderer?.shadowMap;
      const prevShadowAuto = shadowMap ? shadowMap.autoUpdate : true;
      if (shadowMap) shadowMap.autoUpdate = false;
      try {
        return origUpdateBefore(frame);
      } finally {
        if (shadowMap) shadowMap.autoUpdate = prevShadowAuto;
        for (let i = 0; i < hidden.length; i++) hidden[i].visible = true;
        hidden.length = 0;
      }
    };

    const hash21: (p: any) => any = (p: any) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453));
    const noise2: (p: any) => any = (p: any) => {
      const i: any = floor(p);
      const f: any = fract(p);
      const u: any = f.mul(f).mul(float(3).sub(f.mul(2)));
      return mix(
        mix(hash21(i), hash21(i.add(vec2(1, 0))), u.x),
        mix(hash21(i.add(vec2(0, 1))), hash21(i.add(vec2(1, 1))), u.x),
        u.y,
      );
    };

    const sampleSpectrum: (p: any, frame: any) => any = (p: any, frame: any) => {
      const uv: any = fract(p.div(420.0).add(0.5));
      const row: any = mod(frame, this.uSpectrumFrames).add(uv.y).div(this.uSpectrumFrames);
      return this.spectrumTexNode.sample(vec2(uv.x, row));
    };

    const waveStep = (p: any, dirX: number, dirY: number, steep: number, len: number, speed: number) => {
      const dLen = Math.hypot(dirX, dirY);
      const dx = dirX / dLen;
      const dy = dirY / dLen;
      const k = 6.283185 / len;
      const phase = dot(vec2(dx, dy), p).sub(this.uTime.mul(speed)).mul(k);
      const a = steep / k;
      const s = sin(phase);
      const c = cos(phase);
      const offset = vec3(c.mul(dx * a), s.mul(a), c.mul(dy * a));
      const dT = vec3(s.mul(-dx * dx * steep), c.mul(dx * steep), s.mul(-dx * dy * steep));
      const dB = vec3(s.mul(-dx * dy * steep), c.mul(dy * steep), s.mul(-dy * dy * steep));
      return { offset, dT, dB };
    };

    const evalDisplacement = Fn(() => {
      const origin: any = modelWorldMatrix.mul(vec4(0, 0, 0, 1));
      const p: any = vec2(positionLocal.x.add(origin.x), origin.z.sub(positionLocal.y));

      const w0 = waveStep(p, 0.88, 0.34, 0.31, 52.0, 5.4);
      const w1 = waveStep(p, 0.35, 0.94, 0.2, 24.0, 3.5);
      const w2 = waveStep(p, -0.62, 0.78, 0.12, 11.0, 2.1);
      const w3 = waveStep(p, 0.96, -0.27, 0.06, 4.8, 1.2);

      const gScale = mix(float(1.0), float(0.34), this.uSpectrumMix);
      let offset: any = w0.offset.add(w1.offset).add(w2.offset).add(w3.offset).mul(gScale);
      const rawT = vec3(1, 0, 0).add(w0.dT).add(w1.dT).add(w2.dT).add(w3.dT);
      const rawB = vec3(0, 0, 1).add(w0.dB).add(w1.dB).add(w2.dB).add(w3.dB);
      let tangent: any = mix(rawT, vec3(1, 0, 0), this.uSpectrumMix.mul(0.66));
      let binormal: any = mix(rawB, vec3(0, 0, 1), this.uSpectrumMix.mul(0.66));

      const frameTime: any = mod(this.uTime.mul(0.7), this.uSpectrumFrames);
      const frame0: any = floor(frameTime);
      const frame1: any = frame0.add(1.0);
      const frameBlend: any = fract(frameTime);
      const sp: any = mix(sampleSpectrum(p, frame0), sampleSpectrum(p, frame1), frameBlend);
      const spX: any = mix(sampleSpectrum(p.add(vec2(3, 0)), frame0), sampleSpectrum(p.add(vec2(3, 0)), frame1), frameBlend);
      const spZ: any = mix(sampleSpectrum(p.add(vec2(0, 3)), frame0), sampleSpectrum(p.add(vec2(0, 3)), frame1), frameBlend);

      const fftOff = vec3(sp.r.mul(2).sub(1), sp.b.mul(2).sub(1), sp.g.mul(2).sub(1));
      offset = offset.add(fftOff.mul(vec3(1.35, 0.82, 1.35)).mul(this.uSpectrumMix));
      tangent = vec3(tangent.x, tangent.y.add(spX.b.sub(sp.b).mul(0.61).mul(this.uSpectrumMix)), tangent.z);
      binormal = vec3(binormal.x, binormal.y.add(spZ.b.sub(sp.b).mul(0.61).mul(this.uSpectrumMix)), binormal.z);

      const rel = p.sub(this.uWakePos);
      const longitudinal = dot(rel, this.uWakeDir);
      const lateral = dot(rel, vec2(this.uWakeDir.y.negate(), this.uWakeDir.x));
      const trail = step(longitudinal, float(0)).mul(exp(longitudinal.mul(0.009)));
      const armWidth = max(float(3.0), longitudinal.negate().mul(0.22));
      const kelvinArm = trail.mul(smoothstep(1.7, 0.0, abs(abs(lateral).sub(armWidth))));
      const turbulent = trail.mul(exp(abs(lateral).negate().div(max(float(1.6), longitudinal.negate().mul(0.018)))));
      const bow = exp(dot(rel, rel).negate().mul(0.022));
      const wakeHeight = sin(longitudinal.mul(0.58).add(abs(lateral).mul(0.74))).mul(kelvinArm).mul(0.22)
        .add(sin(longitudinal.mul(0.9)).mul(turbulent).mul(0.07))
        .add(bow.mul(0.18))
        .mul(this.uWakeStrength);

      let splashHeight: any = float(0);
      let splashFoam: any = float(0);
      for (let i = 0; i < 8; i++) {
        const s = this.uSplashes[i];
        const age = this.uTime.sub(s.z);
        const energy = s.w;
        const radius = age.mul(float(5.0).add(energy.mul(2.0)));
        const d = p.sub(s.xy).length();
        const alive = step(float(0), age).mul(step(age, float(5.0)));
        const sigma = max(float(0.7), float(0.8).add(age.mul(0.28)));
        const ringArg = d.sub(radius).div(sigma);
        const ring = exp(ringArg.mul(ringArg).negate()).mul(alive).mul(energy).mul(exp(age.mul(-0.42)));
        splashHeight = splashHeight.add(ring.mul(sin(d.sub(radius).mul(1.8))).mul(0.42));
        splashFoam = splashFoam.add(ring);
      }

      const finalY = offset.y.add(wakeHeight).add(splashHeight);
      const displaced = vec3(positionLocal.x.add(offset.x), positionLocal.y.add(offset.z), finalY);
      return displaced;
    });

    this.material = new MeshBasicNodeMaterial({ fog: false });
    this.material.positionNode = evalDisplacement();

    const evalColor = Fn(() => {
      const worldPos = positionWorld;
      const toCam = cameraPosition.sub(worldPos);
      const distCam = toCam.length();
      const viewDir = toCam.div(max(distCam, float(0.001)));
      const detailFade = float(1.0).sub(smoothstep(180.0, 780.0, distCam));

      // 3-octave directional capillary ripple noise (distance-attenuated to prevent moire)
      const microA = noise2(worldPos.xz.mul(0.19).add(vec2(this.uTime.mul(0.09), this.uTime.mul(-0.055))));
      const microB = noise2(worldPos.xz.mul(0.52).sub(vec2(this.uTime.mul(0.14), this.uTime.mul(0.085))));
      const microC = noise2(worldPos.xz.mul(1.28).add(vec2(this.uTime.mul(-0.18), this.uTime.mul(0.12))));
      const microAx = noise2(worldPos.xz.add(vec2(0.45, 0)).mul(0.19).add(vec2(this.uTime.mul(0.09), this.uTime.mul(-0.055))));
      const microAz = noise2(worldPos.xz.add(vec2(0, 0.45)).mul(0.19).add(vec2(this.uTime.mul(0.09), this.uTime.mul(-0.055))));
      const microBx = noise2(worldPos.xz.add(vec2(0.28, 0)).mul(0.52).sub(vec2(this.uTime.mul(0.14), this.uTime.mul(0.085))));
      const microBz = noise2(worldPos.xz.add(vec2(0, 0.28)).mul(0.52).sub(vec2(this.uTime.mul(0.14), this.uTime.mul(0.085))));
      const capDx = microAx.sub(microA).mul(0.42).add(microBx.sub(microB).mul(0.28).mul(detailFade)).add(microC.sub(0.5).mul(0.045).mul(detailFade));
      const capDz = microAz.sub(microA).mul(0.42).add(microBz.sub(microB).mul(0.28).mul(detailFade)).add(microC.sub(0.5).mul(0.045).mul(detailFade));

      // Primary 420m swell FFT cascade
      const spUv = fract(worldPos.xz.div(420.0).add(0.5));
      const spFrame = floor(mod(this.uTime.mul(0.7), this.uSpectrumFrames));
      const spCenter: any = this.spectrumTexNode.sample(vec2(spUv.x, spFrame.add(spUv.y).div(this.uSpectrumFrames)));
      const spSlopeX: any = this.spectrumTexNode.sample(vec2(fract(spUv.x.add(3.0 / 420.0)), spFrame.add(spUv.y).div(this.uSpectrumFrames)));
      const spSlopeZ: any = this.spectrumTexNode.sample(vec2(spUv.x, spFrame.add(fract(spUv.y.add(3.0 / 420.0))).div(this.uSpectrumFrames)));
      const swellDx: any = spSlopeX.b.sub(spCenter.b).mul(2.1).mul(this.uSpectrumMix);
      const swellDz: any = spSlopeZ.b.sub(spCenter.b).mul(2.1).mul(this.uSpectrumMix);

      // Rotated secondary 68m chop FFT cascade (zero extra texture allocation)
      const rotX = worldPos.x.mul(0.8).add(worldPos.z.mul(0.6));
      const rotZ = worldPos.x.mul(-0.6).add(worldPos.z.mul(0.8));
      const spUv2 = fract(vec2(rotX, rotZ).div(68.0).add(0.37));
      const spFrame2 = floor(mod(this.uTime.mul(1.15).add(5.0), this.uSpectrumFrames));
      const spChop: any = this.spectrumTexNode.sample(vec2(spUv2.x, spFrame2.add(spUv2.y).div(this.uSpectrumFrames)));
      const spChopX: any = this.spectrumTexNode.sample(vec2(fract(spUv2.x.add(2.0 / 68.0)), spFrame2.add(spUv2.y).div(this.uSpectrumFrames)));
      const spChopZ: any = this.spectrumTexNode.sample(vec2(spUv2.x, spFrame2.add(fract(spUv2.y.add(2.0 / 68.0))).div(this.uSpectrumFrames)));
      const chopDx: any = spChopX.b.sub(spChop.b).mul(1.15).mul(this.uSpectrumMix).mul(detailFade);
      const chopDz: any = spChopZ.b.sub(spChop.b).mul(1.15).mul(this.uSpectrumMix).mul(detailFade);

      // EPIC 3rd crisp 18m wind-ripple FFT cascade (distance-faded past 140m to avoid aliasing)
      let rippleDx: any = float(0.0);
      let rippleDz: any = float(0.0);
      if (this.isEpic) {
        const nearFade = float(1.0).sub(smoothstep(55.0, 185.0, distCam));
        const r3x = worldPos.x.mul(0.34).sub(worldPos.z.mul(0.94));
        const r3z = worldPos.x.mul(0.94).add(worldPos.z.mul(0.34));
        const spUv3 = fract(vec2(r3x, r3z).div(18.0).add(0.19));
        const spFrame3 = floor(mod(this.uTime.mul(1.65).add(9.0), this.uSpectrumFrames));
        const spRip: any = this.spectrumTexNode.sample(vec2(spUv3.x, spFrame3.add(spUv3.y).div(this.uSpectrumFrames)));
        const spRipX: any = this.spectrumTexNode.sample(vec2(fract(spUv3.x.add(1.5 / 18.0)), spFrame3.add(spUv3.y).div(this.uSpectrumFrames)));
        const spRipZ: any = this.spectrumTexNode.sample(vec2(spUv3.x, spFrame3.add(fract(spUv3.y.add(1.5 / 18.0))).div(this.uSpectrumFrames)));
        rippleDx = spRipX.b.sub(spRip.b).mul(0.75).mul(this.uSpectrumMix).mul(nearFade);
        rippleDz = spRipZ.b.sub(spRip.b).mul(0.75).mul(this.uSpectrumMix).mul(nearFade);
      }

      const n = normalize(vec3(
        capDx.negate().sub(swellDx).sub(chopDx).sub(rippleDx),
        float(1.0),
        capDz.negate().sub(swellDz).sub(chopDz).sub(rippleDz),
      ));

      const ndv = max(dot(n, viewDir), 0.001);
      const fresnel = float(0.02).add(pow(float(1.0).sub(ndv), 5.0).mul(0.98));

      // Live HDR Compute Sky-View LUT reflection using exact Hillaire non-linear UV mapping
      const reflDir = reflect(viewDir.negate(), n);
      const reflNorm = normalize(vec3(reflDir.x, max(reflDir.y, float(0.015)), reflDir.z));
      const svAz = atan(reflNorm.x, reflNorm.z);
      const svU = fract(svAz.div(6.2831853).add(0.5));
      const svElev = asin(clamp(reflNorm.y, -1.0, 1.0)).div(1.5707963);
      const svSign = svElev.greaterThanEqual(0).select(float(1.0), float(-1.0));
      const svV = clamp(svSign.mul(pow(max(abs(svElev), 0.0001), 0.5)).mul(0.5).add(0.5), 0.002, 0.998);
      const skyLutSample = this.skyViewLutNode.sample(vec2(svU, svV)).rgb;
      const fallbackSky = this.uSkyColor.mul(float(0.35).add(max(n.y, 0).mul(0.28)));
      const skyRefl = mix(fallbackSky, skyLutSample, this.uSkyLutMix);

      // Hybrid planar reflection (0.5x ReflectorNode) with wave distortion & vertical light-streak softening
      const baseReflUv = vec2(float(1.0).sub(screenUV.x), screenUV.y);
      const distortScale = mix(float(0.024), float(0.058), smoothstep(40.0, 320.0, distCam));
      const uv0 = clamp(
        baseReflUv.add(vec2(n.x.mul(distortScale), n.z.mul(distortScale.mul(1.35)))),
        vec2(0.002),
        vec2(0.998),
      );
      const streakSpan = mix(float(0.0035), float(0.015), fresnel);
      const tap0 = this.planarReflector.sample(uv0).rgb;
      const tap1 = this.planarReflector.sample(clamp(uv0.add(vec2(n.x.mul(0.003), streakSpan)), vec2(0.002), vec2(0.998))).rgb;
      const tap2 = this.planarReflector.sample(clamp(uv0.sub(vec2(n.x.mul(0.003), streakSpan)), vec2(0.002), vec2(0.998))).rgb;
      let planarRaw: any;
      if (this.isEpic) {
        const tap3 = this.planarReflector.sample(clamp(uv0.add(vec2(n.x.mul(0.006), streakSpan.mul(1.9))), vec2(0.002), vec2(0.998))).rgb;
        const tap4 = this.planarReflector.sample(clamp(uv0.sub(vec2(n.x.mul(0.006), streakSpan.mul(1.9))), vec2(0.002), vec2(0.998))).rgb;
        planarRaw = tap0.mul(0.36).add(tap1.mul(0.20)).add(tap2.mul(0.20)).add(tap3.mul(0.12)).add(tap4.mul(0.12));
      } else {
        planarRaw = tap0.mul(0.5).add(tap1.mul(0.25)).add(tap2.mul(0.25));
      }
      const planarLum = dot(planarRaw, vec3(0.2126, 0.7152, 0.0722));
      const nightBoost = float(1.0).add(this.uNightMix.mul(0.45).mul(smoothstep(0.28, 0.92, planarLum)));
      const planarCol = planarRaw.mul(nightBoost);
      const edgeFade = smoothstep(0.0, 0.04, baseReflUv.x)
        .mul(smoothstep(1.0, 0.96, baseReflUv.x))
        .mul(smoothstep(0.0, 0.04, baseReflUv.y))
        .mul(smoothstep(1.0, 0.96, baseReflUv.y));
      const distFade = float(1.0).sub(smoothstep(480.0, 960.0, distCam));
      const planarWeight = this.uPlanarReflMix.mul(edgeFade).mul(distFade);
      const reflected = mix(skyRefl, planarCol, planarWeight);

      // Dual-layer physical sun & moon specular highlights
      const halfVec = normalize(viewDir.add(this.uSunDir));
      const ndh = max(dot(n, halfVec), 0);
      const glitter = pow(ndh, 900.0).mul(3.8).mul(this.uSunStrength);
      const broad = pow(ndh, 88.0).mul(0.28).mul(this.uSunStrength);
      const moonHalf = normalize(viewDir.add(this.uMoonDir));
      const ndmh = max(dot(n, moonHalf), 0);
      const moonGlitter = pow(ndmh, 520.0).mul(2.2).mul(this.uMoonStrength);
      const moonBroad = pow(ndmh, 58.0).mul(0.22).mul(this.uMoonStrength);
      const depthFacing = smoothstep(0.05, 0.82, ndv);

      // Volumetric cloud shadow projection
      const cloudUv = vec2(
        fract(worldPos.x.mul(0.0014).add(this.uTime.mul(0.00105))),
        fract(worldPos.z.mul(0.0014).sub(this.uTime.mul(0.00004))),
      );
      const cLow = this.cloudVolTexNode.sample(vec3(cloudUv.x, 0.24, cloudUv.y));
      const cMid = this.cloudVolTexNode.sample(vec3(cloudUv.x, 0.43, cloudUv.y));
      const cHigh = this.cloudVolTexNode.sample(vec3(cloudUv.x, 0.62, cloudUv.y));
      const erosionUv = fract(cloudUv.mul(2.17).add(vec2(0.31, 0.67)));
      const fineErosion = this.cloudVolTexNode.sample(vec3(erosionUv.x, 0.48, erosionUv.y)).g;
      const detailErosion = this.cloudDetailTexNode.sample(cloudUv.mul(4.3).add(vec2(this.uTime.mul(0.0003), this.uTime.mul(-0.0001)))).r;
      const projectedDensity = max(
        cLow.r.sub(cLow.g.mul(0.22)),
        max(cMid.r.sub(cMid.g.mul(0.22)), cHigh.r.sub(cHigh.g.mul(0.22))),
      );
      const coverage = smoothstep(0.018, 0.31, projectedDensity.sub(fineErosion.mul(0.04)).sub(detailErosion.mul(0.075)));
      const cloudShadow = mix(float(1.0), float(0.64), coverage.mul(this.uCloudMix));

      // Ship wake + oriented hull waterline contact foam
      const wakeRel = worldPos.xz.sub(this.uWakePos);
      const wakeLong = dot(wakeRel, this.uWakeDir);
      const wakeLat = dot(wakeRel, vec2(this.uWakeDir.y.negate(), this.uWakeDir.x));
      const wakeTrail = step(wakeLong, float(0)).mul(exp(wakeLong.mul(0.009)));
      const wakeArm = max(float(3.0), wakeLong.negate().mul(0.22));
      const wakePixel = wakeTrail.mul(smoothstep(1.7, 0.0, abs(abs(wakeLat).sub(wakeArm)))).mul(0.42)
        .add(wakeTrail.mul(exp(abs(wakeLat).negate().div(max(float(1.6), wakeLong.negate().mul(0.018))))).mul(0.1))
        .mul(this.uWakeStrength);

      const hullEllip = wakeLong.div(37.0).mul(wakeLong.div(37.0)).add(wakeLat.div(5.4).mul(wakeLat.div(5.4))).sqrt();
      const surfRing = exp(pow(hullEllip.sub(1.04).div(0.16), 2.0).negate());
      const hullContactFoam = surfRing.mul(smoothstep(0.28, 0.78, microB.mul(0.55).add(microC.mul(0.45)))).mul(0.72);

      let splashPixel: any = float(0);
      for (let i = 0; i < 8; i++) {
        const s = this.uSplashes[i];
        const age = this.uTime.sub(s.z);
        const radius = age.mul(float(5.0).add(s.w.mul(2.0)));
        const d = worldPos.xz.sub(s.xy).length();
        const alive = step(float(0), age).mul(step(age, float(5.0)));
        const sigma = max(float(0.7), float(0.8).add(age.mul(0.28)));
        const ringArg = d.sub(radius).div(sigma);
        splashPixel = splashPixel.add(exp(ringArg.mul(ringArg).negate()).mul(alive).mul(s.w).mul(exp(age.mul(-0.42))).mul(0.68));
      }

      // Fine broken foam (eliminates blocky 64x64 white patches)
      const jacSample = spCenter.a.mul(0.72).add(spChop.a.mul(0.48)).mul(this.uSpectrumMix);
      const foamGrain = smoothstep(0.36, 0.76, microB.mul(0.55).add(microC.mul(0.45)));
      const fineWhitecap = smoothstep(0.28, 0.88, jacSample).mul(foamGrain).mul(0.62);
      const foam = max(
        max(fineWhitecap, hullContactFoam),
        max(wakePixel, splashPixel),
      );
      const foamTint = mix(
        vec3(0.78, 0.87, 0.90),
        this.uSkyColor.mul(0.75).add(vec3(0.22)),
        0.35,
      ).mul(mix(float(1.0), float(0.28), this.uNightMix));

      // Beer-Lambert wave-crest subsurface scattering (emerald/amber backlit crests)
      const waveCrest = clamp(spCenter.b.sub(0.48).mul(2.2).add(spChop.b.sub(0.5).mul(0.9)), 0.0, 1.0);
      const backLight = pow(clamp(dot(viewDir.negate(), this.uSunDir), 0.0, 1.0), 3.0);
      const sssTerm = waveCrest.mul(float(0.28).add(backLight.mul(0.72))).mul(float(1.0).sub(fresnel.mul(0.6))).mul(this.uSunStrength);
      const sssColor = mix(
        vec3(0.04, 0.34, 0.36),
        vec3(this.uSunColor.r.mul(0.42), this.uSunColor.g.mul(0.56), this.uSunColor.b.mul(0.38)),
        backLight,
      );

      const waterBase = mix(this.uDeepColor, this.uShallowColor, depthFacing.mul(0.34).add(microA.mul(0.04)));
      const water = waterBase.add(sssColor.mul(sssTerm.mul(0.42))).mul(mix(float(1.0), cloudShadow, this.uCloudMix.mul(0.55)));
      const reflShaded = reflected.mul(mix(float(1.0), cloudShadow, this.uCloudMix.mul(0.22).mul(float(1.0).sub(planarWeight.mul(0.7)))));
      const glitterAtt = glitter.mul(mix(float(1.0), float(0.44), coverage.mul(this.uCloudMix)));
      const sunSpecTint = this.isEpic
        ? vec3(this.uSunColor.r.mul(1.05), this.uSunColor.g, this.uSunColor.b.mul(0.94))
        : vec3(this.uSunColor.r, this.uSunColor.g, this.uSunColor.b);

      let col = mix(water, reflShaded, clamp(fresnel.mul(0.92).add(0.06), 0.0, 0.96))
        .add(sunSpecTint.mul(glitterAtt.add(broad)))
        .add(this.uMoonColor.mul(moonGlitter.add(moonBroad)))
        .add(foamTint.mul(foam.mul(0.58)));
      col = col.add(this.uSkyColor.mul(float(1.0).sub(cloudShadow)).mul(0.018).mul(this.uCloudMix));

      // Subtle procedural aurora ripple (scaled down when planar reflector already captures live sky aurora)
      const auroraWarp = sin(worldPos.z.mul(0.006).add(this.uTime.mul(0.018))).mul(1.7)
        .add(noise2(worldPos.xz.mul(0.006).add(vec2(this.uTime.mul(0.006), 0))).mul(2.2));
      const auroraBandA = pow(sin(worldPos.x.mul(0.019).add(auroraWarp)).mul(0.5).add(0.5), 9.0);
      const auroraBandB = pow(sin(worldPos.x.mul(0.011).sub(auroraWarp.mul(0.7)).add(2.4)).mul(0.5).add(0.5), 13.0);
      const auroraRipple = float(0.48).add(noise2(worldPos.xz.mul(0.055).add(vec2(this.uTime.mul(0.014), this.uTime.mul(-0.009)))).mul(0.52));
      const auroraColor = mix(vec3(0.025, 0.46, 0.22), vec3(0.045, 0.24, 0.62), auroraBandB);
      const auroraScale = mix(float(1.0), float(0.35), planarWeight);
      const auroraRefl = auroraBandA.mul(0.58).add(auroraBandB.mul(0.34)).mul(auroraRipple).mul(float(0.11).add(fresnel.mul(0.52))).mul(this.uAuroraMix).mul(auroraScale);
      col = mix(col, water.mul(0.55), this.uAuroraMix.mul(0.22).mul(auroraScale)).add(auroraColor.mul(auroraRefl.mul(0.62)));

      const fogTerm = this.uFogDensity.mul(distCam);
      const fogFactor = clamp(float(1.0).sub(exp(fogTerm.mul(fogTerm).negate())), 0.0, 1.0);
      return vec4(mix(col, this.uFogColor, fogFactor), 1.0);
    })();

    this.material.colorNode = evalColor.rgb;

    this.object = new THREE.Mesh(this.geometry, this.material);
    this.object.name = "native-webgpu-fft-ocean";
    this.object.userData.screenSpaceWater = true;
    this.object.userData.temporalReactive = true;
    this.object.rotation.x = -Math.PI / 2;
    this.object.receiveShadow = true;
    // Attach reflector target to ocean plane so local +Z aligns with world +Y and tracks XZ snapping
    this.object.add(this.planarReflector.target);
  }

  setHighQuality(_enabled: boolean) {}

  setUltraCloudVolume(tex: THREE.Data3DTexture | THREE.Texture | null, detailTexture?: THREE.Texture | null) {
    this.cloudVolTexNode.value = (tex ?? this.neutralCloudVolume) as any;
    this.cloudDetailTexNode.value = detailTexture ?? this.neutralCloudDetail;
    this.uCloudMix.value = tex ? 1 : 0;
  }

  setUltraSpectrum(tex: THREE.Texture | null, frameCount = 1) {
    this.spectrumTexNode.value = tex ?? this.neutralCloudDetail;
    this.uSpectrumMix.value = tex ? 1 : 0;
    this.uSpectrumFrames.value = Math.max(1, frameCount);
  }

  setDynamicSkyViewLut(tex: THREE.Texture | null) {
    this.skyViewLutNode.value = tex ?? this.neutralSkyLut;
    this.uSkyLutMix.value = tex ? 1 : 0;
  }

  setPlanarReflectionsEnabled(enabled: boolean) {
    this.planarReflectionsEnabled = Boolean(enabled);
    this.uPlanarReflMix.value = this.planarReflectionsEnabled ? 1 : 0;
    if (this.planarReflectionsEnabled) this.planarForceRefresh = true;
  }

  getPlanarReflectionsEnabled(): boolean {
    return this.planarReflectionsEnabled;
  }

  setPlanarReflectionBudget(resolutionScale: number, updateInterval: number) {
    const clampedScale = THREE.MathUtils.clamp(resolutionScale, 0.25, 1.0);
    if (Math.abs(clampedScale - this.planarScale) > 0.005) {
      this.planarScale = clampedScale;
      this.planarScaleDirty = true;
    }
    const nextInterval = Math.max(1, Math.round(updateInterval));
    if (nextInterval !== this.planarUpdateInterval) {
      this.planarUpdateInterval = nextInterval;
      this.planarForceRefresh = true;
    }
  }

  forcePlanarReflectionRefresh() {
    this.planarForceRefresh = true;
  }

  setPlanarExcludedObjects(objects: readonly THREE.Object3D[]) {
    this.planarExcludedObjects = objects;
  }

  setPlanarExclusionCollector(collector: ((out: THREE.Object3D[]) => void) | null) {
    this.planarExclusionCollector = collector;
  }

  setAuroraMode(enabled: boolean, intensity = 1) {
    this.uAuroraMix.value = enabled ? THREE.MathUtils.clamp(intensity * 0.24, 0.035, 0.3) : 0;
  }

  setLightingEnvironment(preset: LightingEnvironmentPreset) {
    this.uSunDir.value.copy(preset.sunDirection);
    this.uSunColor.value.setHex(preset.sunColor);
    this.uSunStrength.value = THREE.MathUtils.clamp((preset.sunAltitudeDeg + 4) / 14, 0, 1);
    if (preset.moonDirection) this.uMoonDir.value.copy(preset.moonDirection);
    if (preset.moonColor !== undefined) this.uMoonColor.value.setHex(preset.moonColor);
    this.uMoonStrength.value = (preset.moonIntensity ?? 0) * preset.nightMix;
    this.uNightMix.value = preset.nightMix ?? 0;
    this.uDeepColor.value.setHex(preset.oceanDeepColor);
    this.uShallowColor.value.setHex(preset.oceanShallowColor);
    this.uSkyColor.value.setHex(preset.oceanSkyColor);
    this.uFogColor.value.setHex(preset.fogColor);
    this.uFogDensity.value = preset.fogDensity;
  }

  setVesselWake(position: THREE.Vector3, heading: number, speedRatio: number) {
    this.uWakePos.value.set(position.x, position.z);
    this.uWakeDir.value.set(Math.cos(heading), -Math.sin(heading)).normalize();
    this.uWakeStrength.value = THREE.MathUtils.clamp(speedRatio, 0, 1);
  }

  addSplash(position: THREE.Vector3, energy: number) {
    const splash = this.splashes.reduce((oldest, candidate) => (candidate.startedAt < oldest.startedAt ? candidate : oldest));
    splash.position.copy(position);
    splash.energy = THREE.MathUtils.clamp(energy, 0.15, 2);
    splash.startedAt = this.currentTime;
  }

  update(time: number, camPos?: THREE.Vector3) {
    this.currentTime = time;
    this.uTime.value = time;
    this.splashes.forEach((splash, index) => {
      this.uSplashes[index].value.set(splash.position.x, splash.position.z, splash.startedAt, splash.energy);
    });
    if (camPos) {
      this.object.position.x = Math.round(camPos.x / 120) * 120;
      this.object.position.z = Math.round(camPos.z / 120) * 120;
    }
  }

  resize(_width: number, _height: number) {}

  dispose() {
    this.planarReflector?.dispose?.();
    this.geometry.dispose();
    this.material.dispose();
    this.neutralCloudVolume.dispose();
    this.neutralCloudDetail.dispose();
    this.neutralSkyLut.dispose();
  }
}

class WebglOcean implements OceanSurface {
  readonly backend = "webgl-hq-gerstner" as const;
  readonly object: THREE.Mesh;
  private readonly geometry = new THREE.PlaneGeometry(2200, 2200, 256, 256);
  private readonly standardMaterial = new THREE.MeshStandardMaterial({ color: 0x0a3340, roughness: 0.68, metalness: 0.18 });
  private readonly highQualityMaterial: THREE.ShaderMaterial;
  private readonly neutralCloudVolume = new THREE.Data3DTexture(new Uint8Array([0, 128, 255, 255]), 1, 1, 1);
  private readonly neutralCloudDetail = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, THREE.RGBAFormat);
  private readonly splashes = Array.from({ length: 8 }, () => ({ position: new THREE.Vector3(), energy: 0, startedAt: -100 }));
  private currentTime = 0;

  constructor() {
    this.neutralCloudVolume.format = THREE.RGBAFormat;
    this.neutralCloudVolume.needsUpdate = true;
    this.neutralCloudDetail.needsUpdate = true;
    this.highQualityMaterial = new THREE.ShaderMaterial({
      lights: false,
      fog: true,
      uniforms: {
        time: { value: 0 },
        sunDirection: { value: AFTERNOON_SUN_DIRECTION.clone() },
        sunColor: { value: new THREE.Color(0xffd09a) },
        deepColor: { value: new THREE.Color(0x071f2d) },
        shallowColor: { value: new THREE.Color(0x176477) },
        skyColor: { value: new THREE.Color(0x88b7d2) },
        fogColor: { value: new THREE.Color(0x8298a4) },
        fogDensity: { value: 0.00072 },
        ultraCloudVolume: { value: this.neutralCloudVolume },
        ultraCloudDetail: { value: this.neutralCloudDetail },
        ultraCloudMix: { value: 0 },
        ultraSpectrum: { value: this.neutralCloudDetail },
        ultraSpectrumMix: { value: 0 },
        auroraMix: { value: 0 },
        spectrumFrames: { value: 1 },
        wakePosition: { value: new THREE.Vector2() },
        wakeDirection: { value: new THREE.Vector2(1, 0) },
        wakeStrength: { value: 0 },
        splashes: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, -100, 0)) },
      },
      glslVersion: THREE.GLSL3,
      vertexShader: `
        out vec3 vWorldPosition; out vec3 vWorldNormal; out float vCrest;out float vJacobianFoam;out float vWakeFoam;
        uniform float time;uniform sampler2D ultraSpectrum;uniform float ultraSpectrumMix;uniform float spectrumFrames;uniform vec2 wakePosition;uniform vec2 wakeDirection;uniform float wakeStrength;uniform vec4 splashes[8];
        vec4 spectrum(vec2 p,float frame){vec2 uv=fract(p/420.+.5);float row=(mod(frame,spectrumFrames)+uv.y)/spectrumFrames;return texture(ultraSpectrum,vec2(uv.x,row));}
        vec3 wave(vec2 p,vec2 dir,float steep,float length,float speed,inout vec3 tangent,inout vec3 binormal){
          float k=6.283185/length;float phase=k*(dot(dir,p)-speed*time);float a=steep/k;
          float s=sin(phase),c=cos(phase);
          tangent+=vec3(-dir.x*dir.x*steep*s,dir.x*steep*c,-dir.x*dir.y*steep*s);
          binormal+=vec3(-dir.x*dir.y*steep*s,dir.y*steep*c,-dir.y*dir.y*steep*s);
          return vec3(dir.x*a*c,a*s,dir.y*a*c);
        }
        void main(){vec2 p=vec2(position.x+modelMatrix[3].x,modelMatrix[3].z-position.y);vec3 tangent=vec3(1,0,0),binormal=vec3(0,0,1),offset=vec3(0);
          offset+=wave(p,normalize(vec2(.88,.34)),.31,52.,5.4,tangent,binormal);
          offset+=wave(p,normalize(vec2(.35,.94)),.20,24.,3.5,tangent,binormal);
          offset+=wave(p,normalize(vec2(-.62,.78)),.12,11.,2.1,tangent,binormal);
          offset+=wave(p,normalize(vec2(.96,-.27)),.06,4.8,1.2,tangent,binormal);
          offset*=mix(1.,.34,ultraSpectrumMix);tangent=mix(tangent,vec3(1,0,0),.66*ultraSpectrumMix);binormal=mix(binormal,vec3(0,0,1),.66*ultraSpectrumMix);float frameTime=mod(time*.7,spectrumFrames);float frame0=floor(frameTime),frame1=ceil(frameTime),frameBlend=fract(frameTime);vec4 spectral=mix(spectrum(p,frame0),spectrum(p,frame1),frameBlend);vec4 spectralX=mix(spectrum(p+vec2(3.,0.),frame0),spectrum(p+vec2(3.,0.),frame1),frameBlend);vec4 spectralZ=mix(spectrum(p+vec2(0.,3.),frame0),spectrum(p+vec2(0.,3.),frame1),frameBlend);vec2 relative=p-wakePosition;float longitudinal=dot(relative,wakeDirection);float lateral=dot(relative,vec2(-wakeDirection.y,wakeDirection.x));float trail=step(longitudinal,0.)*exp(longitudinal*.009);float armWidth=max(3.0,-longitudinal*.22);float kelvinArm=trail*smoothstep(1.7,0.,abs(abs(lateral)-armWidth));float turbulent=trail*exp(-abs(lateral)/max(1.6,-longitudinal*.018));float bow=exp(-dot(relative,relative)*.022);float wakeHeight=(sin(longitudinal*.58+abs(lateral)*.74)*kelvinArm*.22+sin(longitudinal*.9)*turbulent*.07+bow*.18)*wakeStrength;float splashHeight=0.,splashFoam=0.;for(int i=0;i<8;i++){float age=time-splashes[i].z;float energy=splashes[i].w;float radius=age*(5.+energy*2.);float d=length(p-splashes[i].xy);float alive=step(0.,age)*step(age,5.);float ring=exp(-pow((d-radius)/max(.7,.8+age*.28),2.))*alive*energy*exp(-age*.42);splashHeight+=ring*sin((d-radius)*1.8)*.42;splashFoam+=ring;}vec3 fftOffset=vec3(spectral.r*2.-1.,spectral.b*2.-1.,spectral.g*2.-1.);offset+=fftOffset*vec3(1.35,.82,1.35)*ultraSpectrumMix;offset.y+=wakeHeight+splashHeight;tangent.y+=(spectralX.b-spectral.b)*.61*ultraSpectrumMix;binormal.y+=(spectralZ.b-spectral.b)*.61*ultraSpectrumMix;vJacobianFoam=max(spectral.a*ultraSpectrumMix,clamp(splashFoam*.68,0.,1.));vWakeFoam=clamp((kelvinArm*.42+turbulent*.1)*wakeStrength+bow*wakeStrength*.28,0.,1.);
          vec3 displaced=vec3(position.x+offset.x,position.y+offset.z,offset.y);
          vec4 world=modelMatrix*vec4(displaced,1.);vWorldPosition=world.xyz;
          vWorldNormal=normalize(mat3(modelMatrix)*normalize(cross(binormal,tangent)));vCrest=smoothstep(.48,1.18,offset.y);
          gl_Position=projectionMatrix*viewMatrix*world;}
      `,
      fragmentShader: `
        precision highp float; in vec3 vWorldPosition;in vec3 vWorldNormal;in float vCrest;in float vJacobianFoam;in float vWakeFoam;out vec4 outColor;
        uniform float time;uniform vec3 sunDirection;uniform vec3 sunColor;uniform vec3 deepColor;uniform vec3 shallowColor;uniform vec3 skyColor;uniform vec3 fogColor;uniform float fogDensity;uniform sampler3D ultraCloudVolume;uniform sampler2D ultraCloudDetail;uniform float ultraCloudMix;uniform float auroraMix;uniform vec2 wakePosition;uniform vec2 wakeDirection;uniform float wakeStrength;uniform vec4 splashes[8];
        float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
        float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1)),f.x),f.y);}
        void main(){vec3 viewDir=normalize(cameraPosition-vWorldPosition);vec3 n=normalize(vWorldNormal);
          float microA=noise(vWorldPosition.xz*.18+vec2(time*.08,-time*.05));float microB=noise(vWorldPosition.xz*.43-vec2(time*.11,time*.07));
          n=normalize(n+vec3((microA-.5)*.075,0.,(microB-.5)*.075));
          float ndv=max(dot(n,viewDir),0.);float fresnel=.02+.98*pow(1.-ndv,5.);
          vec3 halfVector=normalize(viewDir+sunDirection);float glitter=pow(max(dot(n,halfVector),0.),680.)*3.6;
          float broad=pow(max(dot(n,halfVector),0.),92.)*.24;float depthFacing=smoothstep(.05,.82,ndv);
          vec2 cloudUv=vec2(fract(vWorldPosition.x*.0014+time*.00105),fract(vWorldPosition.z*.0014-time*.00004));vec4 cloudLow=texture(ultraCloudVolume,vec3(cloudUv.x,.24,cloudUv.y));vec4 cloudMid=texture(ultraCloudVolume,vec3(cloudUv.x,.43,cloudUv.y));vec4 cloudHigh=texture(ultraCloudVolume,vec3(cloudUv.x,.62,cloudUv.y));vec2 erosionUv=fract(cloudUv*2.17+vec2(.31,.67));float fineErosion=texture(ultraCloudVolume,vec3(erosionUv.x,.48,erosionUv.y)).g;float detailErosion=texture(ultraCloudDetail,cloudUv*4.3+vec2(time*.0003,-time*.0001)).r;float projectedDensity=max(cloudLow.r-cloudLow.g*.22,max(cloudMid.r-cloudMid.g*.22,cloudHigh.r-cloudHigh.g*.22));float coverage=smoothstep(.018,.31,projectedDensity-fineErosion*.04-detailErosion*.075);float cloudShadow=mix(1.,.64,coverage*ultraCloudMix);
          vec3 water=mix(deepColor,shallowColor,depthFacing*.32+microA*.035);vec3 reflected=skyColor*(.32+.24*max(n.y,0.));vec2 wakeRelative=vWorldPosition.xz-wakePosition;float wakeLong=dot(wakeRelative,wakeDirection);float wakeLat=dot(wakeRelative,vec2(-wakeDirection.y,wakeDirection.x));float wakeTrail=step(wakeLong,0.)*exp(wakeLong*.009);float wakeArm=max(3.,-wakeLong*.22);float wakePixel=wakeTrail*smoothstep(1.7,0.,abs(abs(wakeLat)-wakeArm))*.42;wakePixel+=wakeTrail*exp(-abs(wakeLat)/max(1.6,-wakeLong*.018))*.1;float splashPixel=0.;for(int i=0;i<8;i++){float age=time-splashes[i].z;float radius=age*(5.+splashes[i].w*2.);float d=length(vWorldPosition.xz-splashes[i].xy);float alive=step(0.,age)*step(age,5.);splashPixel+=exp(-pow((d-radius)/max(.7,.8+age*.28),2.))*alive*splashes[i].w*exp(-age*.42)*.68;}
          glitter*=mix(1.,.46,coverage*ultraCloudMix);float foam=max(smoothstep(.88,1.0,vCrest)*smoothstep(.72,.94,microA*.55+microB*.45),max(vJacobianFoam,max(wakePixel*wakeStrength,splashPixel)));vec3 color=mix(water,reflected,fresnel*.64)+sunColor*(glitter+broad)+vec3(.72,.84,.86)*foam*.5;
          color*=mix(1.,cloudShadow,ultraCloudMix*.62);color+=skyColor*(1.-cloudShadow)*.022*ultraCloudMix;
          float auroraWarp=sin(vWorldPosition.z*.006+time*.018)*1.7+noise(vWorldPosition.xz*.006+vec2(time*.006,0.))*2.2;float auroraBandA=pow(.5+.5*sin(vWorldPosition.x*.019+auroraWarp),9.);float auroraBandB=pow(.5+.5*sin(vWorldPosition.x*.011-auroraWarp*.7+2.4),13.);float auroraRipple=.48+.52*noise(vWorldPosition.xz*.055+vec2(time*.014,-time*.009));vec3 auroraColor=mix(vec3(.025,.46,.22),vec3(.045,.24,.62),auroraBandB);float auroraReflection=(auroraBandA*.58+auroraBandB*.34)*auroraRipple*(.11+fresnel*.52)*auroraMix;color=mix(color,water*.5,auroraMix*.30)+auroraColor*auroraReflection*.62;
          float distanceToCamera=length(cameraPosition-vWorldPosition);float fogFactor=1.-exp(-fogDensity*fogDensity*distanceToCamera*distanceToCamera);
          outColor=vec4(mix(color,fogColor,clamp(fogFactor,0.,1.)),1.);}
      `,
    });
    this.object = new THREE.Mesh(this.geometry, this.standardMaterial);
    this.object.userData.screenSpaceWater = true;
    this.object.userData.temporalReactive = true;
    this.object.rotation.x = -Math.PI / 2;
    this.object.receiveShadow = true;
  }

  setHighQuality(enabled: boolean) { this.object.material = enabled ? this.highQualityMaterial : this.standardMaterial; }
  setUltraCloudVolume(texture: THREE.Data3DTexture | THREE.Texture | null, detailTexture?: THREE.Texture | null) {
    this.highQualityMaterial.uniforms.ultraCloudVolume.value = texture ?? this.neutralCloudVolume;
    this.highQualityMaterial.uniforms.ultraCloudDetail.value = detailTexture ?? this.neutralCloudDetail;
    this.highQualityMaterial.uniforms.ultraCloudMix.value = texture ? 1 : 0;
  }
  setUltraSpectrum(texture: THREE.Texture | null, frameCount = 1) {
    this.highQualityMaterial.uniforms.ultraSpectrum.value = texture ?? this.neutralCloudDetail;
    this.highQualityMaterial.uniforms.ultraSpectrumMix.value = texture ? 1 : 0;
    this.highQualityMaterial.uniforms.spectrumFrames.value = Math.max(1, frameCount);
  }
  setDynamicSkyViewLut(_texture: THREE.Texture | null) {}
  setPlanarReflectionsEnabled(_enabled: boolean) {}
  getPlanarReflectionsEnabled(): boolean { return false; }
  setPlanarReflectionBudget(_resolutionScale: number, _updateInterval: number) {}
  forcePlanarReflectionRefresh() {}
  setPlanarExcludedObjects(_objects: readonly THREE.Object3D[]) {}
  setPlanarExclusionCollector(_collector: ((out: THREE.Object3D[]) => void) | null) {}
  setAuroraMode(enabled: boolean, intensity = 1) {
    this.highQualityMaterial.uniforms.auroraMix.value = enabled
      ? THREE.MathUtils.clamp(intensity * 0.24, 0.035, 0.3)
      : 0;
  }
  setLightingEnvironment(preset: LightingEnvironmentPreset) {
    const uniforms = this.highQualityMaterial.uniforms;
    uniforms.sunDirection.value.copy(preset.sunDirection);
    uniforms.sunColor.value.setHex(preset.sunColor);
    uniforms.deepColor.value.setHex(preset.oceanDeepColor);
    uniforms.shallowColor.value.setHex(preset.oceanShallowColor);
    uniforms.skyColor.value.setHex(preset.oceanSkyColor);
    uniforms.fogColor.value.setHex(preset.fogColor);
    uniforms.fogDensity.value = preset.fogDensity;
    this.standardMaterial.color.setHex(preset.oceanDeepColor);
  }
  setVesselWake(position: THREE.Vector3, heading: number, speedRatio: number) {
    this.highQualityMaterial.uniforms.wakePosition.value.set(position.x, position.z);
    this.highQualityMaterial.uniforms.wakeDirection.value.set(Math.cos(heading), -Math.sin(heading)).normalize();
    this.highQualityMaterial.uniforms.wakeStrength.value = THREE.MathUtils.clamp(speedRatio, 0, 1);
  }
  addSplash(position: THREE.Vector3, energy: number) {
    const splash = this.splashes.reduce((oldest, candidate) => (candidate.startedAt < oldest.startedAt ? candidate : oldest));
    splash.position.copy(position);
    splash.energy = THREE.MathUtils.clamp(energy, 0.15, 2);
    splash.startedAt = this.currentTime;
  }
  update(time: number, cameraPosition?: THREE.Vector3) {
    this.currentTime = time;
    this.highQualityMaterial.uniforms.time.value = time;
    const uniforms = this.highQualityMaterial.uniforms.splashes.value as THREE.Vector4[];
    this.splashes.forEach((splash, index) => uniforms[index].set(splash.position.x, splash.position.z, splash.startedAt, splash.energy));
    if (cameraPosition) {
      this.object.position.x = Math.round(cameraPosition.x / 120) * 120;
      this.object.position.z = Math.round(cameraPosition.z / 120) * 120;
    }
  }
  resize(_width: number, _height: number) {}
  dispose() { this.geometry.dispose(); this.standardMaterial.dispose(); this.highQualityMaterial.dispose(); this.neutralCloudVolume.dispose(); this.neutralCloudDetail.dispose(); }
}

export function createOceanSurface(options?: { nativeWebGpu?: boolean; epic?: boolean }): OceanSurface {
  return options?.nativeWebGpu ? new WebGpuTslOcean(Boolean(options.epic)) : new WebglOcean();
}
