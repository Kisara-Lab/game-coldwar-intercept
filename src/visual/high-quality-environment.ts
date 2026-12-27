import * as THREE from "three";
import { MeshBasicNodeMaterial } from "three/webgpu";
import {
  Break,
  Fn,
  If,
  Loop,
  abs,
  clamp,
  dot,
  asin,
  atan,
  cos,
  exp,
  float,
  floor,
  fract,
  int,
  max,
  min,
  mix,
  normalize,
  positionLocal,
  pow,
  screenCoordinate,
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

export interface HighQualityEnvironment {
  readonly object: THREE.Group;
  readonly cloudCount: number;
  readonly fogVolumeCount: number;
  setEnabled(enabled: boolean): void;
  setUltraDetail(texture: THREE.Texture | null, volumeTexture?: THREE.Data3DTexture | THREE.Texture | null): void;
  setAtmosphereLuts(transmittance: THREE.Texture | null, singleScattering: THREE.Texture | null, multipleScattering: THREE.Texture | null): void;
  setDynamicSkyViewLut(texture: THREE.Texture | null): void;
  setCelestialSkyTexture(texture: THREE.Texture | null): void;
  setAuroraMode(enabled: boolean, intensity?: number): void;
  setLightingEnvironment(preset: LightingEnvironmentPreset): void;
  setWeatherFronts(fronts: readonly { center: THREE.Vector3; radius: number; intensity: number; cloudBase: number; cloudTop: number }[]): void;
  update(time: number, cameraPosition: THREE.Vector3): void;
  dispose(): void;
}

function seeded(index: number, salt: number) {
  const value = Math.sin(index * 91.731 + salt * 17.137) * 43758.5453;
  return value - Math.floor(value);
}

function buildTslSkyMaterial(
  sunDirection: THREE.Vector3,
  neutralDetail: THREE.Texture,
  epic = false,
) {
  const uTopColor = uniform(new THREE.Color(0x173c68));
  const uHorizonColor = uniform(new THREE.Color(0x7899ac));
  const uSunColor = uniform(new THREE.Color(0xffd6a0));
  const uSunDir = uniform(sunDirection.clone());
  const uMoonDir = uniform(new THREE.Vector3(0.4, 0.5, 0.7).normalize());
  const uMoonColor = uniform(new THREE.Color(0xbcd8f5));
  const uMoonIntensity = uniform(0);
  const uStarIntensity = uniform(0);
  const uStarRotation = uniform(0);
  const uAuroraAuto = uniform(0);
  const uLutMix = uniform(0);
  const uSkyViewMix = uniform(0);
  const uCelestialMix = uniform(0);
  const uTime = uniform(0);
  const uNightMix = uniform(0);
  const uAuroraMode = uniform(0);
  const transNode = texture(neutralDetail);
  const singleNode = texture(neutralDetail);
  const multiNode = texture(neutralDetail);
  const skyViewNode = texture(neutralDetail);
  const celestialNode = texture(neutralDetail);

  const evalSky = Fn(() => {
    const viewDir = normalize(positionLocal);
    const mu = max(dot(viewDir, uSunDir), 0);
    const altitude = clamp(viewDir.y.mul(0.5).add(0.5), 0, 1);
    const rayleighPhase = float(0.75).mul(float(1.0).add(mu.mul(mu)));
    const g = 0.76;
    const mieDenom = max(float(0.035), float(1.0 + g * g).sub(mu.mul(2.0 * g)));
    const miePhase = float((1.0 - g * g) / (4.0 * 3.14159)).div(pow(mieDenom, 1.5));
    const opticalDepth = exp(max(viewDir.y, 0).negate().mul(3.4));
    const zenith = mix(uHorizonColor, uTopColor, smoothstep(0.08, 0.78, altitude));
    const rayleigh = vec3(0.18, 0.38, 0.72).mul(rayleighPhase).mul(float(0.18).add(opticalDepth.mul(0.56)));
    const mie = uSunColor.mul(miePhase).mul(float(0.12).add(opticalDepth.mul(0.7)));
    const sunVis = smoothstep(-0.04, 0.04, uSunDir.y);
    const disk = smoothstep(0.99972, 0.99991, mu).mul(sunVis);
    const halo = pow(mu, 72.0).mul(0.72).mul(sunVis);
    let col = zenith.add(rayleigh.mul(0.72)).add(mie.mul(0.62)).add(uSunColor.mul(disk.mul(4.8).add(halo.mul(0.7))));
    col = col.add(vec3(0.22, 0.3, 0.36).mul(pow(float(1.0).sub(altitude), 5.0)));

    const viewMu = clamp(viewDir.y, -0.08, 1.0);
    const sunMu = clamp(uSunDir.y, -0.18, 1.0);
    const scatterUv = vec2(sunMu.add(0.18).div(1.18), viewMu.add(0.08).div(1.08));
    const trans = transNode.sample(vec2(clamp(viewMu.add(0.12).div(1.12), 0, 1), 0.045)).rgb;
    const single = singleNode.sample(scatterUv).rgb;
    const multi = multiNode.sample(scatterUv).rgb;
    const rawRad = single.mul(0.36).add(multi.mul(0.28));
    const rad = vec3(1.0).sub(exp(rawRad.mul(vec3(0.88, 0.96, 1.08)).negate()));
    const physGrad = mix(vec3(0.54, 0.61, 0.62), vec3(0.035, 0.16, 0.38), smoothstep(-0.015, 0.72, viewMu));
    let physSky = physGrad.mul(vec3(0.58).add(trans.mul(0.31))).add(rad.mul(0.72)).add(uSunColor.mul(disk.mul(4.9).add(halo.mul(0.22))));
    const sunsetBand = exp(abs(viewMu).negate().mul(7.0)).mul(smoothstep(-0.14, 0.28, sunMu));
    physSky = physSky.add(vec3(0.34, 0.16, 0.055).mul(sunsetBand.mul(0.22)));
    col = mix(col, physSky, uLutMix);

    // Live WebGPU Compute Sky-View LUT (Rayleigh + Mie + Ozone Chappuis + lunar scattering + subtle aurora)
    const svAz = atan(viewDir.x, viewDir.z);
    const svU = fract(svAz.div(6.2831853).add(0.5));
    const svElev = asin(clamp(viewDir.y, -1.0, 1.0)).div(1.5707963);
    const svSign = svElev.greaterThanEqual(0).select(float(1.0), float(-1.0));
    const svV = clamp(svSign.mul(pow(max(abs(svElev), 0.0001), 0.5)).mul(0.5).add(0.5), 0.002, 0.998);
    const skyViewCol = skyViewNode.sample(vec2(svU, svV)).rgb.add(uSunColor.mul(disk.mul(2.4).add(halo.mul(0.18))));
    col = mix(col, skyViewCol, uSkyViewMix);

    // Crisp lunar disk + silver halo
    const moonMu = max(dot(viewDir, uMoonDir), 0);
    const moonVis = smoothstep(-0.03, 0.06, uMoonDir.y).mul(uMoonIntensity);
    const moonDisk = smoothstep(0.99955, 0.99982, moonMu).mul(moonVis);
    const moonHalo = pow(moonMu, 48.0).mul(0.45).mul(moonVis);
    col = col.add(uMoonColor.mul(moonDisk.mul(2.8).add(moonHalo)));

    // 62°N North Atlantic Celestial Sphere + Local Sidereal Time (LST)
    const sinLat = float(0.8829476);
    const cosLat = float(0.4694716);
    const north = viewDir.z.negate();
    const west = viewDir.x.negate();
    const up = viewDir.y;
    const sinDec = clamp(up.mul(sinLat).add(north.mul(cosLat)), -1.0, 1.0);
    const southMerid = up.mul(cosLat).sub(north.mul(sinLat));
    // Calibrate Midnight 00:30 to LST ~ 21.5h (autumn North Atlantic: Cygnus-Cassiopeia Milky Way arching high)
    const lst = uStarRotation.add(5.50);
    const cosLst = cos(lst);
    const sinLst = sin(lst);
    const eqX = southMerid.mul(cosLst).add(west.mul(sinLst));
    const eqY = southMerid.mul(sinLst).sub(west.mul(cosLst));
    const raU = fract(atan(eqY, eqX).div(6.2831853).add(1.0));
    const decV = clamp(asin(sinDec).div(3.14159265).add(0.5), 0.001, 0.999);

    // Physical twilight emergence: ZERO stars at bright pink dusk, 1st-mag stars at Blue Hour, Milky Way in deep night
    const brightStarVis = max(
      smoothstep(0.015, -0.09, uSunDir.y).mul(max(uStarIntensity, uNightMix)),
      uAuroraMode.mul(0.85),
    );
    const deepSkyVis = max(
      smoothstep(-0.065, -0.21, uSunDir.y).mul(uStarIntensity),
      uAuroraMode.mul(0.75),
    );
    const horizonFade = smoothstep(0.01, 0.14, viewDir.y).mul(
      exp(float(-0.14).div(max(float(0.09), viewDir.y.add(0.04)))),
    );
    const moonWash = float(1.0).sub(
      clamp(moonHalo.mul(0.55).add(pow(moonMu, 4.0).mul(0.18).mul(moonVis)), 0.0, 0.62),
    );

    // GPU-computed 2048x1024 HDR Milky Way + J2000 bright-star catalog
    const celSample = celestialNode.sample(vec2(raU, decV));
    const scintPhase = sin(uTime.mul(3.4).add(eqX.mul(190.0)).add(eqY.mul(230.0))).mul(
      sin(uTime.mul(2.1).sub(sinDec.mul(170.0))),
    );
    const scintAmp = mix(float(0.24), float(0.05), smoothstep(0.06, 0.48, viewDir.y));
    const twinkle = float(1.0).add(scintPhase.mul(scintAmp).mul(celSample.a));
    const brightPart = celSample.rgb.mul(celSample.a).mul(brightStarVis).mul(twinkle);
    const deepPart = celSample.rgb.mul(float(1.0).sub(celSample.a)).mul(deepSkyVis).mul(moonWash);
    const celContrib = brightPart.add(deepPart).mul(horizonFade);

    // Circular pinpoint procedural fallback (only active if celestial texture is unset)
    const fbScale = float(96.0);
    const fbUv = vec2(raU.mul(fbScale.mul(2.0)), decV.mul(fbScale));
    const fbCell = floor(fbUv);
    const fbFrac = fract(fbUv).sub(0.5);
    const fbHash = fract(sin(dot(fbCell, vec2(127.1, 311.7))).mul(43758.5453));
    const fbDist = fbFrac.length();
    const fbStar = step(float(0.985), fbHash).mul(exp(fbDist.mul(fbDist).negate().mul(28.0)));
    const fbMilky = exp(pow(eqX.mul(0.6).add(sinDec.mul(0.5)).sub(eqY.mul(0.35)), 2.0).negate().mul(14.0)).mul(0.10);
    const fallbackNightSky = vec3(0.76, 0.86, 1.0).mul(fbStar.mul(1.1).add(fbMilky)).mul(deepSkyVis).mul(horizonFade);

    col = col.add(mix(fallbackNightSky, celContrib, uCelestialMix));

    // EPIC Observatory occasional Perseid shooting star streak across upper dark night sky
    if (epic) {
      const mPeriod = float(7.5);
      const mCycle = floor(uTime.div(mPeriod));
      const mLocal = fract(uTime.div(mPeriod));
      const mActive = step(mLocal, float(0.14));
      const mT = clamp(mLocal.div(0.14), 0.0, 1.0);
      const mHashA = fract(sin(mCycle.mul(12.9898)).mul(43758.5453));
      const mHashB = fract(sin(mCycle.mul(78.233)).mul(43758.5453));
      const mStartAz = mHashA.mul(6.2831853);
      const mStartEl = float(0.42).add(mHashB.mul(0.42));
      const mDir = normalize(vec3(sin(mStartAz).mul(cos(mStartEl)), sin(mStartEl), cos(mStartAz).mul(cos(mStartEl))));
      const mTan = normalize(vec3(cos(mStartAz), float(-0.34), sin(mStartAz).negate()));
      const mHead = normalize(mDir.add(mTan.mul(mT.mul(0.44))));
      const mTail = normalize(mDir.add(mTan.mul(max(float(0.0), mT.sub(0.18)).mul(0.44))));
      const mSeg = mHead.sub(mTail);
      const mSegLen = max(mSeg.length(), float(0.0001));
      const mProj = clamp(dot(viewDir.sub(mTail), mSeg).div(mSegLen.mul(mSegLen)), 0.0, 1.0);
      const mDist = viewDir.sub(mTail.add(mSeg.mul(mProj))).length();
      const mGlow = exp(mDist.mul(mDist).negate().div(0.0000045)).mul(pow(mProj, 2.2));
      const mFade = smoothstep(0.0, 0.25, mT).mul(float(1.0).sub(smoothstep(0.75, 1.0, mT)));
      const meteorCol = mix(vec3(0.48, 0.96, 0.80), vec3(1.0, 0.98, 0.94), mProj);
      col = col.add(meteorCol.mul(mGlow.mul(mFade).mul(mActive).mul(deepSkyVis).mul(horizonFade).mul(1.8)));
    }

    // Legacy fallback dark night blend only when Sky-View LUT is inactive
    const legacyNight = mix(vec3(0.008, 0.014, 0.045), vec3(0.025, 0.075, 0.105), pow(float(1.0).sub(abs(viewDir.y)), 3.0))
      .add(fallbackNightSky);
    const legacyBlend = max(uNightMix, uAuroraMode).mul(float(1.0).sub(uSkyViewMix));
    col = mix(col, legacyNight, legacyBlend);
    return vec4(col, 1.0);
  })();

  const material = new MeshBasicNodeMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  material.colorNode = evalSky.rgb;
  return {
    material,
    uTopColor,
    uHorizonColor,
    uSunColor,
    uSunDir,
    uMoonDir,
    uMoonColor,
    uMoonIntensity,
    uStarIntensity,
    uStarRotation,
    uAuroraAuto,
    uLutMix,
    uSkyViewMix,
    uCelestialMix,
    uTime,
    uNightMix,
    uAuroraMode,
    transNode,
    singleNode,
    multiNode,
    skyViewNode,
    celestialNode,
  };
}

function buildTslCloudMaterial(
  seedValue: number,
  sunDirection: THREE.Vector3,
  neutralDetail: THREE.Texture,
  neutralVolume: THREE.Data3DTexture,
  epic = false,
) {
  const uCameraLocal = uniform(new THREE.Vector3());
  const uTime = uniform(0);
  const uSeed = uniform(seedValue);
  const uProximityFade = uniform(1);
  const uNightMix = uniform(0);
  const uSunDir = uniform(sunDirection.clone());
  const uCloudLitColor = uniform(new THREE.Color(0xfff0d0));
  const uCloudDarkColor = uniform(new THREE.Color(0x3b4e63));
  const uUltraMix = uniform(0);
  const detailNode = texture(neutralDetail);
  const volumeNode = texture3D(neutralVolume);

  const hash31: (p0: any) => any = (p0: any) => {
    const p: any = fract(p0.mul(0.3183099).add(vec3(0.1, 0.2, 0.3))).mul(17.0);
    return fract(p.x.mul(p.y).mul(p.z).mul(p.x.add(p.y).add(p.z)));
  };
  const noise3: (p: any) => any = (p: any) => {
    const i: any = floor(p);
    const f: any = fract(p);
    const u: any = f.mul(f).mul(float(3).sub(f.mul(2)));
    const a: any = mix(hash31(i), hash31(i.add(vec3(1, 0, 0))), u.x);
    const b: any = mix(hash31(i.add(vec3(0, 1, 0))), hash31(i.add(vec3(1, 1, 0))), u.x);
    const c: any = mix(hash31(i.add(vec3(0, 0, 1))), hash31(i.add(vec3(1, 0, 1))), u.x);
    const d: any = mix(hash31(i.add(vec3(0, 1, 1))), hash31(i.add(vec3(1, 1, 1))), u.x);
    return mix(mix(a, b, u.y), mix(c, d, u.y), u.z);
  };
  const fbm3 = (p0: any) => {
    let n: any = float(0);
    let a = 0.55;
    let p: any = p0;
    for (let i = 0; i < 3; i++) {
      n = n.add(noise3(p).mul(a));
      p = p.mul(2.03).add(vec3(7.1, 3.7, 5.9));
      a *= 0.5;
    }
    return n;
  };
  const sampleVolume = (p: any) => {
    const uv = vec3(
      fract(p.x.mul(0.5).add(0.5).add(uSeed.mul(0.013)).add(uTime.mul(0.0007))),
      clamp(p.y.mul(0.5).add(0.5), 0, 1),
      fract(p.z.mul(0.5).add(0.5).add(uSeed.mul(0.021)).sub(uTime.mul(0.0004))),
    );
    return volumeNode.sample(uv);
  };
  const evalDensity = (p: any) => {
    const base = fbm3(p.mul(2.25).add(vec3(uTime.mul(0.012), uSeed, uTime.mul(0.006))));
    const procedural = noise3(p.mul(6.2).sub(vec3(uTime.mul(0.018), uSeed.mul(0.3), 0)));
    const edgeWarp = base.sub(0.5).mul(0.24).add(procedural.sub(0.5).mul(0.16));
    const radial = p.mul(vec3(0.82, 1.55, 0.82)).length().add(edgeWarp);
    const detailUv = p.xz.mul(1.7).add(vec2(uSeed.mul(0.017), uTime.mul(0.002)));
    const gpuDetail = detailNode.sample(detailUv).r;
    const vol = sampleVolume(p);
    const irregularEdge = float(1.0).sub(smoothstep(float(0.54).add(procedural.mul(0.09)).add(gpuDetail.mul(0.035)), float(0.88).add(base.mul(0.055)), radial));
    const detail = mix(procedural, gpuDetail, uUltraMix.mul(0.45));
    const proceduralDensity = max(float(0), base.mul(0.74).add(detail.mul(0.26)).sub(0.445).mul(3.55));
    const volumeCoverage = smoothstep(0.035, 0.42, vol.r.sub(vol.g.mul(0.16)));
    const macroMod = mix(float(1.0), float(0.74).add(volumeCoverage.mul(0.42)), uUltraMix);
    const erosion = mix(float(1.0), smoothstep(0.16, 0.78, procedural.mul(0.78).add(gpuDetail.mul(0.22))), uUltraMix.mul(0.16));
    return proceduralDensity.mul(macroMod).mul(irregularEdge).mul(erosion);
  };

  const evalCloud = Fn(() => {
    const rawRay = positionLocal.sub(uCameraLocal);
    const ray = normalize(rawRay);
    const safeX = ray.x.greaterThanEqual(0).select(max(abs(ray.x), 1e-5), max(abs(ray.x), 1e-5).negate());
    const safeY = ray.y.greaterThanEqual(0).select(max(abs(ray.y), 1e-5), max(abs(ray.y), 1e-5).negate());
    const safeZ = ray.z.greaterThanEqual(0).select(max(abs(ray.z), 1e-5), max(abs(ray.z), 1e-5).negate());
    const inv = vec3(float(1).div(safeX), float(1).div(safeY), float(1).div(safeZ));
    const t0 = vec3(-1).sub(uCameraLocal).mul(inv);
    const t1 = vec3(1).sub(uCameraLocal).mul(inv);
    const tn = min(t0, t1);
    const tf = max(t0, t1);
    const nearT = max(max(max(tn.x, tn.y), tn.z), float(0));
    const farT = min(min(tf.x, tf.y), tf.z);
    const cloudSteps = epic ? 40 : 24;
    const stepSize = max(farT.sub(nearT), 0.0001).div(float(cloudSteps));
    const stableJitter = fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715)));
    const trans = float(1.0).toVar();
    const color = vec3(0.0).toVar();
    const sunN = normalize(uSunDir);

    If(farT.greaterThan(nearT), () => {
      Loop({ start: int(0), end: int(cloudSteps), type: "int", condition: "<" }, ({ i }) => {
        const q = uCameraLocal.add(ray.mul(nearT.add(float(i).add(stableJitter).mul(stepSize))));
        const d = evalDensity(q);
        If(d.greaterThan(0.005), () => {
          const lightD = evalDensity(q.add(sunN.mul(0.075)));
          const computedLight = exp(lightD.negate().mul(4.8));
          const volumeLight = sampleVolume(q).b;
          const light = mix(float(0.2), float(0.94), mix(computedLight, volumeLight, uUltraMix.mul(0.72)));
          const powder = float(1.0).sub(exp(d.negate().mul(2.8))).mul(exp(lightD.negate().mul(0.8)));
          const forwardSilver = pow(max(dot(ray, sunN.negate()), 0), 7.0).mul(float(1.0).sub(trans));
          const alpha = float(1.0).sub(exp(d.negate().mul(stepSize).mul(2.55)));
          const silverGain = epic ? 0.34 : 0.24;
          const daylight = mix(uCloudDarkColor, uCloudLitColor, clamp(light.add(powder.mul(0.16)).add(forwardSilver.mul(silverGain)), 0, 1));
          const twilight = mix(uCloudDarkColor.mul(0.55), uCloudLitColor.mul(0.72), clamp(light.mul(0.72).add(powder.mul(0.08)), 0, 1));
          const cloudCol = mix(daylight, twilight, uNightMix);
          color.addAssign(trans.mul(alpha).mul(cloudCol));
          trans.mulAssign(float(1.0).sub(alpha));
          If(trans.lessThan(0.02), () => { Break(); });
        });
      });
    });

    const opacity = float(1.0).sub(trans).mul(uProximityFade);
    return vec4(color.div(max(float(1.0).sub(trans), 0.001)), min(float(0.58), opacity));
  })();

  const material = new MeshBasicNodeMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    fog: false,
  });
  material.colorNode = evalCloud.rgb;
  material.opacityNode = evalCloud.a;
  return {
    material,
    uCameraLocal,
    uTime,
    uProximityFade,
    uNightMix,
    uSunDir,
    uCloudLitColor,
    uCloudDarkColor,
    uUltraMix,
    detailNode,
    volumeNode,
  };
}

export function createHighQualityEnvironment(options?: { nativeWebGpu?: boolean; epic?: boolean }): HighQualityEnvironment {
  const nativeWebGpu = Boolean(options?.nativeWebGpu);
  const isEpic = nativeWebGpu && Boolean(options?.epic);
  const object = new THREE.Group();
  object.name = "high-quality-environment";
  const atmosphericSunDirection = AFTERNOON_SUN_DIRECTION.clone();

  const neutralDetail = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, THREE.RGBAFormat);
  neutralDetail.needsUpdate = true;
  const neutralVolume = new THREE.Data3DTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, 1);
  neutralVolume.format = THREE.RGBAFormat;
  neutralVolume.needsUpdate = true;

  let glSkyMaterial: THREE.ShaderMaterial | null = null;
  let tslSky: ReturnType<typeof buildTslSkyMaterial> | null = null;
  let skyMaterial: THREE.Material;
  if (nativeWebGpu) {
    tslSky = buildTslSkyMaterial(atmosphericSunDirection, neutralDetail, isEpic);
    skyMaterial = tslSky.material;
  } else {
    glSkyMaterial = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x173c68) },
        horizonColor: { value: new THREE.Color(0x7899ac) },
        sunColor: { value: new THREE.Color(0xffd6a0) },
        sunDirection: { value: atmosphericSunDirection },
        atmosphereTransmittance: { value: null },
        atmosphereSingleScattering: { value: null },
        atmosphereMultipleScattering: { value: null },
        atmosphereLutMix: { value: 0 },
        nightMix: { value: 0 },
        starIntensity: { value: 0 },
        starRotation: { value: 0 },
        auroraMode: { value: 0 },
      },
      vertexShader: `varying vec3 vDirection; void main(){vDirection=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
      fragmentShader: `
        varying vec3 vDirection;uniform vec3 topColor;uniform vec3 horizonColor;uniform vec3 sunColor;uniform vec3 sunDirection;uniform sampler2D atmosphereTransmittance;uniform sampler2D atmosphereSingleScattering;uniform sampler2D atmosphereMultipleScattering;uniform float atmosphereLutMix;uniform float nightMix;uniform float starIntensity;uniform float starRotation;uniform float auroraMode;
        float hash21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
        float noise2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x),mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),f.x),f.y);}
        void main(){
          vec3 viewDir=normalize(vDirection);float mu=max(dot(viewDir,sunDirection),0.0);
          float altitude=clamp(viewDir.y*.5+.5,0.0,1.0);
          float rayleighPhase=.75*(1.0+mu*mu);
          float g=.76;float miePhase=(1.0-g*g)/(4.0*3.14159*pow(max(.035,1.0+g*g-2.0*g*mu),1.5));
          float opticalDepth=exp(-max(viewDir.y,0.0)*3.4);
          vec3 zenith=mix(horizonColor,topColor,smoothstep(.08,.78,altitude));
          vec3 rayleigh=vec3(.18,.38,.72)*rayleighPhase*(.18+.56*opticalDepth);
          vec3 mie=sunColor*miePhase*(.12+.7*opticalDepth);
          float disk=smoothstep(.99972,.99991,mu),halo=pow(mu,72.0)*.72;
          vec3 color=zenith+rayleigh*.72+mie*.62+sunColor*(disk*4.8+halo*.7);
          color+=vec3(.22,.3,.36)*pow(1.0-altitude,5.0);
          float viewMu=clamp(viewDir.y,-.08,1.0);float sunMu=clamp(sunDirection.y,-.18,1.0);vec2 scatterUv=vec2((sunMu+.18)/1.18,(viewMu+.08)/1.08);
          vec3 transmittance=texture2D(atmosphereTransmittance,vec2(clamp((viewMu+.12)/1.12,0.,1.),.045)).rgb;
          vec3 singleScatter=texture2D(atmosphereSingleScattering,scatterUv).rgb;vec3 multipleScatter=texture2D(atmosphereMultipleScattering,scatterUv).rgb;
          vec3 radiance=singleScatter*.36+multipleScatter*.28;
          radiance=vec3(1.)-exp(-radiance*vec3(.88,.96,1.08));
          vec3 physicalGradient=mix(vec3(.54,.61,.62),vec3(.035,.16,.38),smoothstep(-.015,.72,viewMu));
          vec3 physicalSky=physicalGradient*(.58+transmittance*.31)+radiance*.72+sunColor*(disk*4.9+halo*.22);
          float sunsetBand=exp(-abs(viewMu)*7.)*smoothstep(-.14,.28,sunMu);physicalSky+=vec3(.34,.16,.055)*sunsetBand*.22;
          color=mix(color,physicalSky,atmosphereLutMix);
          // 62N equatorial tilt + circular pinpoint stars & dark-rift Milky Way for WebGL High parity
          float sinLat=.8829476,cosLat=.4694716;float north=-viewDir.z,west=-viewDir.x,up=viewDir.y;
          float sinDec=clamp(up*sinLat+north*cosLat,-1.,1.);float southMerid=up*cosLat-north*sinLat;
          float lst=starRotation+5.5;float eqX=southMerid*cos(lst)+west*sin(lst);float eqY=southMerid*sin(lst)-west*cos(lst);
          vec3 eqDir=normalize(vec3(eqX,eqY,sinDec));
          float galZ=-.86766615*eqDir.x-.19807637*eqDir.y+.45598378*eqDir.z;
          float galX=-.05487556*eqDir.x-.87343709*eqDir.y-.48383502*eqDir.z;
          float mwCloud=noise2(vec2(galX*4.5+galZ*2.,eqY*4.5))*0.6+noise2(vec2(galX*11.,eqX*11.))*0.4;
          float mwBand=exp(-pow(abs(galZ)/.22,1.8))*smoothstep(.22,.82,mwCloud);
          float mwRift=exp(-pow(galZ/.065,2.))*smoothstep(.4,.8,noise2(vec2(galX*7.,eqY*7.)));
          vec3 mwCol=mix(vec3(.45,.62,.92),vec3(.92,.78,.62),clamp(galX*.5+.5,0.,1.))*mwBand*(1.-mwRift*.68)*.26;
          vec2 stUv=vec2(atan(eqY,eqX)/6.2831853+.5,asin(sinDec)/3.14159265+.5)*vec2(190.,95.);
          vec2 stF=fract(stUv)-.5;float stH=hash21(floor(stUv));float stD=length(stF);
          float stCore=step(.972,stH)*exp(-stD*stD*36.)*(.45+fract(stH*91.3)*.95);
          vec3 stTint=mix(vec3(.72,.84,1.),vec3(1.,.86,.66),fract(stH*37.1));
          float starVis=max(smoothstep(-.01,-.14,sunDirection.y)*max(starIntensity,nightMix),auroraMode*.8);
          float horFade=smoothstep(.01,.16,viewDir.y);
          vec3 nightSky=(mwCol+stTint*stCore)*starVis*horFade;
          vec3 night=mix(vec3(.008,.014,.045),vec3(.025,.075,.105),pow(1.-abs(viewDir.y),3.))+nightSky;
          color=mix(color,night,max(nightMix,auroraMode));
          gl_FragColor=vec4(color,1.0);
        }`,
    });
    skyMaterial = glSkyMaterial;
  }

  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1450, isEpic ? 48 : 32, isEpic ? 32 : 20),
    skyMaterial,
  );
  sky.frustumCulled = false;
  object.add(sky);

  const cloudGeometry = new THREE.SphereGeometry(1, isEpic ? 32 : 24, isEpic ? 20 : 16);
  const cloudCount = isEpic ? 24 : 16;
  const cloudVolumes: THREE.Mesh[] = [];
  const glCloudMaterials: THREE.ShaderMaterial[] = [];
  const tslClouds: Array<ReturnType<typeof buildTslCloudMaterial>> = [];
  const cloudMaterials: THREE.Material[] = [];
  const cloudOrigins: THREE.Vector3[] = [];
  let weatherFronts: readonly { center: THREE.Vector3; radius: number; intensity: number; cloudBase: number; cloudTop: number }[] = [];

  for (let index = 0; index < cloudCount; index++) {
    const seedValue = seeded(index, 20) * 80;
    let material: THREE.Material;
    if (nativeWebGpu) {
      const built = buildTslCloudMaterial(seedValue, atmosphericSunDirection, neutralDetail, neutralVolume, isEpic);
      tslClouds.push(built);
      material = built.material;
    } else {
      const glMat = new THREE.ShaderMaterial({
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        uniforms: {
          cameraLocal: { value: new THREE.Vector3() },
          time: { value: 0 },
          seed: { value: seedValue },
          proximityFade: { value: 1 },
          nightMix: { value: 0 },
          sunDirection: { value: atmosphericSunDirection },
          ultraDetail: { value: neutralDetail },
          ultraVolume: { value: neutralVolume },
          ultraMix: { value: 0 },
        },
        glslVersion: THREE.GLSL3,
        vertexShader: `out vec3 vLocal;void main(){vLocal=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
        fragmentShader: `
          precision highp float;
          in vec3 vLocal; out vec4 outColor; uniform vec3 cameraLocal; uniform float time; uniform float seed; uniform float proximityFade; uniform float nightMix; uniform vec3 sunDirection; uniform sampler2D ultraDetail; uniform sampler3D ultraVolume; uniform float ultraMix;
          float hash(vec3 p){p=fract(p*.3183099+vec3(.1,.2,.3));p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
          float noise(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);}
          float fbm(vec3 p){float n=0.,a=.55;for(int i=0;i<4;i++){n+=noise(p)*a;p=p*2.03+vec3(7.1,3.7,5.9);a*=.5;}return n;}
          vec4 volumeSample(vec3 p){vec3 uv=vec3(fract(p.x*.5+.5+seed*.013+time*.0007),clamp(p.y*.5+.5,0.,1.),fract(p.z*.5+.5+seed*.021-time*.0004));return texture(ultraVolume,uv);}
          float density(vec3 p){float base=fbm(p*2.25+vec3(time*.012,seed,time*.006));float procedural=fbm(p*6.2-vec3(time*.018,seed*.3,0.));float edgeWarp=(base-.5)*.24+(procedural-.5)*.16;float radial=length(p*vec3(.82,1.55,.82))+edgeWarp;vec2 detailUv=p.xz*1.7+vec2(seed*.017,time*.002);float gpuDetail=texture(ultraDetail,detailUv).r;vec4 volume=volumeSample(p);float irregularEdge=1.-smoothstep(.54+procedural*.09+gpuDetail*.035,.88+base*.055,radial);float detail=mix(procedural,gpuDetail,ultraMix*.45);float proceduralDensity=max(0.,(base*.74+detail*.26-.445)*3.55);float volumeCoverage=smoothstep(.035,.42,volume.r-volume.g*.16);float macroModulation=mix(1.,.74+volumeCoverage*.42,ultraMix);float erosion=mix(1.,smoothstep(.16,.78,procedural*.78+gpuDetail*.22),ultraMix*.16);return proceduralDensity*macroModulation*irregularEdge*erosion;}
          void main(){vec3 rawRay=vLocal-cameraLocal;float rayLen=length(rawRay);vec3 ray=rayLen>1e-5?rawRay/rayLen:vec3(0.,0.,1.);vec3 raySign=mix(vec3(1.),vec3(-1.),lessThan(ray,vec3(0.)));vec3 safeRay=raySign*max(abs(ray),vec3(1e-5));vec3 p=cameraLocal;vec3 inv=1./safeRay;vec3 t0=(-vec3(1.)-p)*inv,t1=(vec3(1.)-p)*inv;vec3 tn=min(t0,t1),tf=max(t0,t1);float nearT=max(max(tn.x,tn.y),tn.z),farT=min(min(tf.x,tf.y),tf.z);nearT=max(nearT,0.);if(farT<=nearT)discard;float stepSize=(farT-nearT)/32.;float stableJitter=fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)));float trans=1.;vec3 color=vec3(0.);for(int i=0;i<32;i++){vec3 q=p+ray*(nearT+(float(i)+stableJitter)*stepSize);float d=density(q);if(d>.005){float lightD=density(q+normalize(sunDirection)*.075);float computedLight=exp(-lightD*4.8);float volumeLight=volumeSample(q).b;float light=mix(.2,.94,mix(computedLight,volumeLight,ultraMix*.72));float powder=(1.-exp(-d*2.8))*exp(-lightD*.8);float forwardSilver=pow(max(dot(ray,-normalize(sunDirection)),0.),7.)*(1.-trans);float alpha=1.-exp(-d*stepSize*2.55);vec3 daylight=mix(vec3(.18,.28,.38),vec3(1.04,.95,.79),clamp(light+powder*.16+forwardSilver*.24,0.,1.));vec3 twilight=mix(vec3(.035,.065,.11),vec3(.24,.31,.40),clamp(light*.72+powder*.08,0.,1.));vec3 cloudColor=mix(daylight,twilight,nightMix);color+=trans*alpha*cloudColor;trans*=1.-alpha;if(trans<.018)break;}}float opacity=(1.-trans)*proximityFade;if(opacity<.012)discard;outColor=vec4(color/max(1.-trans,.001),min(.58,opacity));}
        `,
      });
      glCloudMaterials.push(glMat);
      material = glMat;
    }

    const cloud = new THREE.Mesh(cloudGeometry, material);
    cloud.userData.temporalReactive = true;
    cloud.position.set((seeded(index, 1) - 0.5) * 1000, 172 + seeded(index, 2) * 72, (seeded(index, 3) - 0.5) * 1000);
    cloud.scale.set(58 + seeded(index, 4) * 72, 17 + seeded(index, 5) * 18, 48 + seeded(index, 6) * 68);
    cloud.rotation.y = seeded(index, 7) * Math.PI;
    cloud.renderOrder = -5;
    cloudOrigins.push(cloud.position.clone());
    cloudVolumes.push(cloud);
    cloudMaterials.push(material);
    object.add(cloud);
  }

  const fogVolumeCount = 0;
  object.visible = false;
  const scratchLocalCamera = new THREE.Vector3();

  return {
    object,
    cloudCount,
    fogVolumeCount,
    setEnabled: (enabled) => { object.visible = enabled; },
    setUltraDetail: (tex, volumeTexture) => {
      glCloudMaterials.forEach((material) => {
        material.uniforms.ultraDetail.value = tex ?? neutralDetail;
        material.uniforms.ultraVolume.value = volumeTexture ?? neutralVolume;
        material.uniforms.ultraMix.value = tex && volumeTexture ? 1 : 0;
      });
      tslClouds.forEach((c) => {
        c.detailNode.value = tex ?? neutralDetail;
        c.volumeNode.value = (volumeTexture ?? neutralVolume) as any;
        c.uUltraMix.value = tex && volumeTexture ? 1 : 0;
      });
    },
    setAtmosphereLuts: (transmittance, singleScattering, multipleScattering) => {
      if (glSkyMaterial) {
        glSkyMaterial.uniforms.atmosphereTransmittance.value = transmittance;
        glSkyMaterial.uniforms.atmosphereSingleScattering.value = singleScattering;
        glSkyMaterial.uniforms.atmosphereMultipleScattering.value = multipleScattering;
        glSkyMaterial.uniforms.atmosphereLutMix.value = transmittance && singleScattering && multipleScattering ? 1 : 0;
      }
      if (tslSky) {
        tslSky.transNode.value = transmittance ?? neutralDetail;
        tslSky.singleNode.value = singleScattering ?? neutralDetail;
        tslSky.multiNode.value = multipleScattering ?? neutralDetail;
        tslSky.uLutMix.value = transmittance && singleScattering && multipleScattering ? 1 : 0;
      }
    },
    setDynamicSkyViewLut: (tex) => {
      if (tslSky) {
        tslSky.skyViewNode.value = tex ?? neutralDetail;
        tslSky.uSkyViewMix.value = tex ? 1 : 0;
      }
    },
    setCelestialSkyTexture: (tex) => {
      if (tslSky) {
        tslSky.celestialNode.value = tex ?? neutralDetail;
        tslSky.uCelestialMix.value = tex ? 1 : 0;
      }
    },
    setAuroraMode: (enabled, intensity = 1) => {
      const val = enabled ? THREE.MathUtils.clamp(0.18 + intensity * 0.28, 0.18, 0.5) : 0;
      if (glSkyMaterial) glSkyMaterial.uniforms.auroraMode.value = val;
      if (tslSky) tslSky.uAuroraMode.value = val;
      cloudVolumes.forEach((cloud) => { cloud.visible = true; });
    },
    setLightingEnvironment: (preset) => {
      atmosphericSunDirection.copy(preset.sunDirection);
      if (glSkyMaterial) {
        glSkyMaterial.uniforms.topColor.value.setHex(preset.skyTopColor);
        glSkyMaterial.uniforms.horizonColor.value.setHex(preset.skyHorizonColor);
        glSkyMaterial.uniforms.sunColor.value.setHex(preset.sunColor);
        glSkyMaterial.uniforms.nightMix.value = preset.nightMix;
        glSkyMaterial.uniforms.starIntensity.value = preset.starIntensity ?? preset.nightMix;
        glSkyMaterial.uniforms.starRotation.value = ((preset.hourOfDay ?? 16) / 24) * Math.PI * 2;
      }
      if (tslSky) {
        tslSky.uSunDir.value.copy(preset.sunDirection);
        tslSky.uTopColor.value.setHex(preset.skyTopColor);
        tslSky.uHorizonColor.value.setHex(preset.skyHorizonColor);
        tslSky.uSunColor.value.setHex(preset.sunColor);
        tslSky.uNightMix.value = preset.nightMix;
        if (preset.moonDirection) tslSky.uMoonDir.value.copy(preset.moonDirection);
        if (preset.moonColor !== undefined) tslSky.uMoonColor.value.setHex(preset.moonColor);
        tslSky.uMoonIntensity.value = preset.moonIntensity ?? 0;
        tslSky.uStarIntensity.value = preset.starIntensity ?? preset.nightMix;
        tslSky.uStarRotation.value = ((preset.hourOfDay ?? 16) / 24) * Math.PI * 2;
        tslSky.uAuroraAuto.value = preset.auroraAutoIntensity ?? 0;
      }
      glCloudMaterials.forEach((material) => { material.uniforms.nightMix.value = preset.nightMix; });
      tslClouds.forEach((c) => {
        c.uNightMix.value = preset.nightMix;
        c.uSunDir.value.copy(preset.sunDirection);
        if (preset.cloudLitColor !== undefined) c.uCloudLitColor.value.setHex(preset.cloudLitColor);
        if (preset.cloudDarkColor !== undefined) c.uCloudDarkColor.value.setHex(preset.cloudDarkColor);
      });
    },
    setWeatherFronts: (fronts) => { weatherFronts = fronts; },
    update: (time, cameraPosition) => {
      if (!object.visible) return;
      sky.position.copy(cameraPosition);
      if (tslSky) tslSky.uTime.value = time;
      cloudVolumes.forEach((cloud, index) => {
        const origin = cloudOrigins[index];
        const front = weatherFronts.length ? weatherFronts[index % weatherFronts.length] : undefined;
        if (front) {
          const bandIndex = index % 2;
          const slot = Math.floor(index / 2);
          const slotsPerBand = Math.ceil(cloudCount / 2);
          const angle = (slot / slotsPerBand) * Math.PI * 2 + bandIndex * 0.22 + time * 0.00045;
          const radial = front.radius * (0.31 + bandIndex * 0.18 + (seeded(index, 31) - 0.5) * 0.055);
          const thickness = Math.max(4, front.cloudTop - front.cloudBase);
          const scale = 0.72 + front.intensity * 0.46;
          const verticalRadius = Math.min(8.5, thickness * (0.12 + seeded(index, 33) * 0.08));
          const centerMin = front.cloudBase + verticalRadius;
          const centerMax = Math.max(centerMin, front.cloudTop - verticalRadius);
          cloud.position.set(front.center.x + Math.cos(angle) * radial, THREE.MathUtils.lerp(centerMin, centerMax, seeded(index, 32)), front.center.z + Math.sin(angle) * radial);
          cloud.rotation.y = -angle + seeded(index, 36) * 0.18;
          cloud.scale.set((58 + seeded(index, 34) * 28) * scale, verticalRadius, (25 + seeded(index, 35) * 13) * scale);
        } else {
          const windDistance = time * (0.72 + (index % 3) * 0.12);
          cloud.position.x = THREE.MathUtils.euclideanModulo(origin.x + windDistance + 700, 1400) - 700;
          cloud.position.y = origin.y;
          cloud.position.z = origin.z + Math.sin(time * 0.006 + index * 1.7) * 3.5;
        }
        cloud.updateMatrixWorld();
        const localCamera = cloud.worldToLocal(scratchLocalCamera.copy(cameraPosition));
        const boxDistance = Math.max(Math.abs(localCamera.x), Math.abs(localCamera.y), Math.abs(localCamera.z));
        const proxFade = THREE.MathUtils.smoothstep(boxDistance, 1.35, 2.35);
        if (glCloudMaterials[index]) {
          glCloudMaterials[index].uniforms.time.value = time;
          glCloudMaterials[index].uniforms.cameraLocal.value.copy(localCamera);
          glCloudMaterials[index].uniforms.proximityFade.value = proxFade;
        }
        if (tslClouds[index]) {
          tslClouds[index].uTime.value = time;
          tslClouds[index].uCameraLocal.value.copy(localCamera);
          tslClouds[index].uProximityFade.value = proxFade;
        }
      });
    },
    dispose: () => {
      sky.geometry.dispose();
      skyMaterial.dispose();
      cloudGeometry.dispose();
      neutralDetail.dispose();
      neutralVolume.dispose();
      cloudMaterials.forEach((material) => material.dispose());
    },
  };
}
