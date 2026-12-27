import {
  ACESFilmicToneMapping,
  AmbientLight,
  BufferGeometry,
  BoxGeometry,
  Clock,
  Color,
  DirectionalLight,
  Layers,
  Mesh,
  MeshStandardNodeMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  PostProcessing,
  Scene,
  Points,
  PointsNodeMaterial,
  StorageBufferAttribute,
  Vector3,
  WebGPURenderer,
} from "three/webgpu";
import { Fn, If, Loop, cameraPosition, color, cross, dot, exp, float, fract, instanceIndex, int, metalness, mix, mrt, mul, normalView, normalWorld, normalize, output, pass, perspectiveDepthToViewZ, positionLocal, positionWorld, positionWorldDirection, pow, screenUV, smoothstep, storage, texture, texture3D, uniform, uv, vec2, vec3, vec4, velocity } from "three/tsl";
import { ClusteredLighting } from "three/addons/lighting/ClusteredLighting.js";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { ssr } from "three/addons/tsl/display/SSRNode.js";
import { traa } from "three/addons/tsl/display/TRAANode.js";
import { createWebGpuOceanSpectrum } from "./webgpu-ocean-spectrum";
import { createWebGpuAtmosphereLuts } from "./webgpu-atmosphere-luts";
import { createWebGpuHiZRuntime, type WebGpuHiZRuntime } from "./webgpu-hiz";
import { createWebGpuFroxelVolume } from "./webgpu-froxel-volume";

const canvas = document.querySelector("#webgpu-lab") as HTMLCanvasElement;
const status = document.querySelector("#status") as HTMLElement;

async function startWebGpuLab() {
  try {
    const query = new URLSearchParams(location.search);
    const temporalTest = query.get("temporalTest") === "on";
    const ssrTest = query.get("ssrTest") === "on";
    const froxelTest = query.get("froxelTest") === "on";
    const froxelMode = query.get("froxel") ?? "off";
    const froxelEnabled = froxelMode === "on" || froxelMode === "debug";
    const simulationTime = uniform(temporalTest ? 3.25 : 0);
    const scene = new Scene();
    const sunDirection = uniform(new Vector3(-0.707, 0.469, -0.526).normalize());
    const camera = new PerspectiveCamera(48, innerWidth / innerHeight, 0.1, 500);
    camera.position.set(28, 20, 34);
    camera.lookAt(0, 4, 0);
    if (ssrTest) {
      camera.position.set(34, 8.5, 38);
      camera.lookAt(0, 2.5, 0);
    }
    const renderer = new WebGPURenderer({ canvas, antialias: false });
    renderer.lighting = new ClusteredLighting(1024, 32, 24, 64);
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    renderer.setSize(innerWidth, innerHeight);
    await renderer.init();

    const device = (renderer.backend as any).device;
    if (!device) throw new Error("The native WebGPU backend did not expose its device");
    const [fftSpectrum, atmosphereLuts] = await Promise.all([
      createWebGpuOceanSpectrum(device),
      createWebGpuAtmosphereLuts(device),
    ]);
const fftAtlas = texture(fftSpectrum.texture);
const transmittanceLut = texture(atmosphereLuts.transmittance);
const singleScatteringLut = texture(atmosphereLuts.singleScattering);
const multipleScatteringLut = texture(atmosphereLuts.multipleScattering);

scene.backgroundNode = Fn(() => {
  const direction = normalize(positionWorldDirection);
  const viewMu = direction.y.clamp(-0.08, 1);
  const sunMu = sunDirection.y.clamp(-0.18, 1);
  const scatterUv = vec2(sunMu.add(0.18).div(1.18), viewMu.add(0.08).div(1.08));
  const transmittance = transmittanceLut.sample(vec2(viewMu.add(0.12).div(1.12).clamp(0, 1), 0.045)).rgb;
  const singleScatter = singleScatteringLut.sample(scatterUv).rgb;
  const multipleScatter = multipleScatteringLut.sample(scatterUv).rgb;
  const altitude = direction.y.mul(0.5).add(0.5).clamp(0, 1);
  const horizonToZenith = smoothstep(0.04, 0.82, altitude);
  const clearSky = mix(color(0x91aebc), color(0x174b85), horizonToZenith);
  const brunetonScatter = singleScatter.mul(1.7).add(multipleScatter.mul(1.15));
  const sunAmount = dot(direction, sunDirection).max(0);
  const mieHalo = pow(sunAmount, 42).mul(color(0xffbd78)).mul(0.45);
  const sunDisk = smoothstep(0.99972, 0.99991, sunAmount).mul(color(0xffe0ad)).mul(3.4);
  return clearSky.mul(transmittance.mul(0.2).add(0.82)).add(brunetonScatter).add(mieHalo).add(sunDisk);
})();

scene.add(new AmbientLight(0x6f91a8, 1.2));
const sun = new DirectionalLight(0xffd29b, 2.2);
sun.position.set(-20, 30, 18);
scene.add(sun);
const localLights: PointLight[] = [];
for (let index = 0; index < 24; index++) {
  const warm = index % 5 < 2;
  const light = new PointLight(warm ? 0xff6a28 : 0x55bfff, warm ? 2.4 : 1.25, warm ? 9 : 6);
  light.position.set(Math.sin(index * 2.17) * (9 + index % 7), 4.5 + (index % 5) * 2.3, Math.cos(index * 1.73) * (8 + index % 9));
  localLights.push(light);
  scene.add(light);
}
if (froxelTest) {
  localLights[0].position.set(10, 7.5, 12);
  localLights[0].intensity = 18;
  localLights[0].distance = 24;
  localLights[0].visible = false;
}
const froxelVolume = froxelEnabled ? await createWebGpuFroxelVolume(renderer) : null;
froxelVolume?.update(camera, localLights, 0);
if (froxelVolume) {
  void froxelVolume.readCenter().then((value) => {
    canvas.dataset.froxelCenter = Array.from(value).map((channel) => channel.toFixed(6)).join(",");
  });
}

const hullMaterial = new MeshStandardNodeMaterial({ color: 0x68777c, metalness: 0.35, roughness: 0.42 });
const hull = new Mesh(new BoxGeometry(22, 3.5, 7), hullMaterial);
hull.position.y = 1.8;
hull.rotation.y = -0.18;
hull.layers.enable(1);
scene.add(hull);
const deck = new Mesh(new BoxGeometry(9, 5, 5), new MeshStandardNodeMaterial({ color: 0x839094, metalness: 0.25, roughness: 0.5 }));
deck.position.set(-2, 4.25, 0);
deck.layers.enable(1);
hull.add(deck);
const temporalTarget = new Mesh(
  new BoxGeometry(2.8, 0.32, 0.32),
  new MeshStandardNodeMaterial({ color: 0xf4f7ff, emissive: 0xff5a18, emissiveIntensity: 4.5, roughness: 0.28 }),
);
temporalTarget.position.set(-18, 10.5, -2);
scene.add(temporalTarget);
const seaMaterial = new MeshStandardNodeMaterial({ metalness: 0.38, roughness: 0.24 });
const splashOrigin = vec2(18, -12);
const wavePosition = Fn(() => {
  const p = positionLocal.toVar();
  const x = p.x;
  const z = p.y;
  const fftUv = fract(vec2(x, z).div(420).add(0.5));
  const atlasFrame = fract(simulationTime.mul(0.7).div(16)).mul(16);
  const frame0 = atlasFrame.floor();
  const frame1 = frame0.add(1).mod(16);
  const frameBlend = fract(atlasFrame);
  const spectral0 = fftAtlas.sample(vec2(fftUv.x, frame0.add(fftUv.y).div(16)));
  const spectral1 = fftAtlas.sample(vec2(fftUv.x, frame1.add(fftUv.y).div(16)));
  const spectral = mix(spectral0, spectral1, frameBlend);
  const displacement = spectral.rgb.mul(2).sub(1);
  const phaseA = x.mul(0.105).add(z.mul(0.041)).add(simulationTime.mul(0.72));
  const phaseB = x.mul(-0.074).add(z.mul(0.162)).add(simulationTime.mul(1.08));
  const phaseC = x.mul(0.31).add(z.mul(-0.19)).add(simulationTime.mul(1.74));
  const residualHeight = phaseA.sin().mul(0.16).add(phaseB.sin().mul(0.08)).add(phaseC.sin().mul(0.025));
  const shipX = x.mul(0.984).sub(z.mul(0.179));
  const shipZ = x.mul(0.179).add(z.mul(0.984));
  const aftDistance = shipX.add(11).max(0);
  const wakeEnvelope = smoothstep(0, 7, aftDistance).mul(float(1).sub(smoothstep(24, 62, aftDistance)));
  const wakeCenter = float(1).sub(smoothstep(0.55, 3.2, shipZ.abs())).mul(wakeEnvelope);
  const kelvinArmDistance = shipZ.abs().sub(aftDistance.mul(0.27)).abs();
  const kelvinArms = float(1).sub(smoothstep(0.12, 0.62, kelvinArmDistance)).mul(wakeEnvelope);
  const wakeHeight = z.mul(1.8).add(aftDistance.mul(0.72)).add(simulationTime.mul(4.1)).sin().mul(wakeCenter.mul(0.18).add(kelvinArms.mul(0.27)));
  const bowEnvelope = float(1).sub(smoothstep(0, 8, shipX.add(11).abs())).mul(float(1).sub(smoothstep(1.2, 6, shipZ.abs())));
  const bowWave = shipZ.abs().mul(1.25).sub(shipX.add(11).mul(0.45)).add(simulationTime.mul(2.2)).sin().mul(bowEnvelope).mul(0.11);
  const splashAge = fract(simulationTime.div(7.5));
  const splashRadius = splashAge.mul(22).add(0.8);
  const splashDelta = vec2(x, z).sub(splashOrigin);
  const splashDistance = splashDelta.length();
  const angularBreakup = splashDelta.x.mul(0.93).add(splashDelta.y.mul(1.47)).add(simulationTime.mul(0.8)).sin().mul(0.5).add(0.5);
  const splashRing = float(1).sub(smoothstep(0.12, 0.68, splashDistance.sub(splashRadius).abs())).mul(float(1).sub(splashAge)).mul(angularBreakup.mul(0.55).add(0.25)).mul(0.22);
  return vec3(x.add(displacement.x.mul(1.15)), z.add(displacement.y.mul(1.15)), residualHeight.add(displacement.z.mul(0.74)).add(wakeHeight).add(bowWave).add(splashRing));
})();
seaMaterial.positionNode = ssrTest ? positionLocal : wavePosition;
if (!ssrTest) seaMaterial.normalNode = Fn(() => {
  const p = positionLocal;
  const epsilon = float(2.4);
  const fftUv = fract(vec2(p.x, p.y).div(420).add(0.5));
  const atlasFrame = fract(simulationTime.mul(0.7).div(16)).mul(16).floor();
  const sampleHeight = (offsetX: any, offsetY: any) => fftAtlas.sample(vec2(fract(fftUv.x.add(offsetX.div(420))), atlasFrame.add(fract(fftUv.y.add(offsetY.div(420)))).div(16))).b.mul(2).sub(1).mul(0.74);
  const dx = sampleHeight(epsilon, float(0)).sub(sampleHeight(epsilon.negate(), float(0))).div(epsilon.mul(2));
  const dz = sampleHeight(float(0), epsilon).sub(sampleHeight(float(0), epsilon.negate())).div(epsilon.mul(2));
  return normalize(cross(vec3(1, 0, dx), vec3(0, 1, dz)));
})();
seaMaterial.colorNode = ssrTest ? color(0x123c4a) : Fn(() => {
  const distance = cameraPosition.distance(positionWorld);
  const viewDirection = normalize(cameraPosition.sub(positionWorld));
  const facing = dot(normalWorld, viewDirection).max(0);
  const fresnel = float(0.035).add(float(0.965).mul(pow(float(1).sub(facing), 5)));
  const water = mix(color(0x082c3e), color(0x1b6b7e), facing.mul(0.32));
  const environmentReflection = mix(color(0x7798a8), color(0x244c70), normalWorld.y.clamp(0, 1)).mul(fresnel.mul(0.72));
  const fftUv = fract(vec2(positionLocal.x, positionLocal.y).div(420).add(0.5));
  const atlasFrame = fract(simulationTime.mul(0.7).div(16)).mul(16).floor();
  const jacobianFoam = fftAtlas.sample(vec2(fftUv.x, atlasFrame.add(fftUv.y).div(16))).a;
  const shipX = positionLocal.x.mul(0.984).sub(positionLocal.y.mul(0.179));
  const shipZ = positionLocal.x.mul(0.179).add(positionLocal.y.mul(0.984));
  const aftDistance = shipX.add(11).max(0);
  const wakeEnvelope = smoothstep(0, 7, aftDistance).mul(float(1).sub(smoothstep(24, 62, aftDistance)));
  const wakeCenter = float(1).sub(smoothstep(0.35, 2.8, shipZ.abs())).mul(wakeEnvelope);
  const kelvinArmDistance = shipZ.abs().sub(aftDistance.mul(0.27)).abs();
  const kelvinArms = float(1).sub(smoothstep(0.1, 0.58, kelvinArmDistance)).mul(wakeEnvelope);
  const bowFoam = float(1).sub(smoothstep(0, 6.5, shipX.add(11).abs())).mul(float(1).sub(smoothstep(0.8, 5.2, shipZ.abs())));
  const breakup = positionLocal.x.mul(1.37).add(positionLocal.y.mul(2.11)).add(simulationTime.mul(1.8)).sin().mul(0.5).add(0.5);
  const splashAge = fract(simulationTime.div(7.5));
  const splashRadius = splashAge.mul(22).add(0.8);
  const splashDelta = vec2(positionLocal.x, positionLocal.y).sub(splashOrigin);
  const splashDistance = splashDelta.length();
  const angularBreakup = splashDelta.x.mul(0.93).add(splashDelta.y.mul(1.47)).add(simulationTime.mul(0.8)).sin().mul(0.5).add(0.5);
  const primaryRing = float(1).sub(smoothstep(0.12, 0.72, splashDistance.sub(splashRadius).abs()));
  const secondaryRing = float(1).sub(smoothstep(0.2, 0.9, splashDistance.sub(splashRadius.mul(0.72)).abs())).mul(0.32);
  const splashFoam = primaryRing.add(secondaryRing).mul(float(1).sub(splashAge)).mul(angularBreakup.mul(0.7).add(0.12)).mul(0.14);
  const foam = smoothstep(0.14, 0.48, jacobianFoam).mul(0.28).add(wakeCenter.mul(0.14)).add(kelvinArms.mul(0.2).mul(breakup.mul(0.45).add(0.55))).add(bowFoam.mul(0.16)).add(splashFoam);
  const crest = foam.clamp(0, 0.42).mul(color(0xb7d6dc));
  const aerial = smoothstep(55, 170, distance);
  return mix(water.add(environmentReflection).add(crest), color(0x6f8997), aerial.mul(0.2));
})();
if (ssrTest) {
  seaMaterial.metalness = 0.92;
  seaMaterial.roughness = 0.06;
  hullMaterial.metalness = 0;
  (deck.material as MeshStandardNodeMaterial).metalness = 0;
}
seaMaterial.emissiveNode = mul(vec3(0.08, 0.14, 0.16), 0.26);
const sea = new Mesh(new PlaneGeometry(420, 420, 256, 256), seaMaterial);
sea.rotation.x = -Math.PI / 2;
scene.add(sea);

const particleCount = 32768;
const positionAttribute = new StorageBufferAttribute(particleCount, 3);
const velocityAttribute = new StorageBufferAttribute(particleCount, 3);
const ageAttribute = new StorageBufferAttribute(particleCount, 1);
const positions = storage(positionAttribute, "vec3");
const velocities = storage(velocityAttribute, "vec3");
const ages = storage(ageAttribute, "float");
const deltaTime = uniform(1 / 60);
const initializeParticles = Fn(() => {
  const index = float(instanceIndex);
  const angle = index.mul(2.399963).mod(6.283185);
  const spread = pow(fract(index.mul(0.618034)), 1.7);
  const phase = fract(index.mul(0.754877));
  const launchSpeed = mix(float(6.5), float(12), fract(index.mul(0.414214)));
  const radialSpeed = mix(float(0.45), float(3.8), spread);
  const age = phase.mul(1.45);
  const initialVelocity = vec3(angle.cos().mul(radialSpeed), launchSpeed, angle.sin().mul(radialSpeed));
  positions.element(instanceIndex).assign(vec3(18, 0.12, -12).add(initialVelocity.mul(age)).add(vec3(0, age.mul(age).mul(-4.9), 0)));
  velocities.element(instanceIndex).assign(initialVelocity.add(vec3(0, age.mul(-9.8), 0)));
  ages.element(instanceIndex).assign(age);
})().compute(particleCount);
const updateParticles = Fn(() => {
  const position = positions.element(instanceIndex);
  const velocity = velocities.element(instanceIndex);
  const age = ages.element(instanceIndex);
  const index = float(instanceIndex);
  age.addAssign(deltaTime);
  velocity.y.subAssign(deltaTime.mul(9.8));
  velocity.x.mulAssign(float(1).sub(deltaTime.mul(0.16)));
  velocity.z.mulAssign(float(1).sub(deltaTime.mul(0.16)));
  position.addAssign(velocity.mul(deltaTime));
  If(age.greaterThan(1.55), () => {
    const angle = index.mul(2.399963).add(simulationTime.mul(0.21)).mod(6.283185);
    const spread = pow(fract(index.mul(0.618034)), 1.7);
    const radialSpeed = mix(float(0.45), float(3.8), spread);
    const launchSpeed = mix(float(6.5), float(12), fract(index.mul(0.414214)));
    position.assign(vec3(18, 0.12, -12));
    velocity.assign(vec3(angle.cos().mul(radialSpeed), launchSpeed, angle.sin().mul(radialSpeed)));
    age.assign(0);
  });
})().compute(particleCount);
const particleGeometry = new BufferGeometry();
particleGeometry.setAttribute("position", positionAttribute);
particleGeometry.setDrawRange(0, particleCount);
const particleMaterial = new PointsNodeMaterial({ transparent: true, depthWrite: false, size: 2.15, sizeAttenuation: true });
particleMaterial.colorNode = mix(color(0x78aebc), color(0xf4ffff), smoothstep(0.1, 8, positionLocal.y));
particleMaterial.opacityNode = smoothstep(0.02, 0.45, positionLocal.y).mul(float(1).sub(smoothstep(5.5, 8.5, positionLocal.y))).mul(0.64);
const particles = new Points(particleGeometry, particleMaterial);
particles.frustumCulled = false;
scene.add(particles);
await renderer.computeAsync(initializeParticles);
const traaEnabled = query.get("traa") !== "off";
const baselinePass = pass(scene, camera);
baselinePass.setMRT(mrt({ output, normal: normalView, metalness, velocity }));
const temporalNode = traa(
  baselinePass.getTextureNode("output"),
  baselinePass.getTextureNode("depth"),
  baselinePass.getTextureNode("velocity"),
  camera,
);
const gtaoMode = query.get("gtao") ?? "on";
const gtaoEnabled = gtaoMode !== "off";
const geometryPass = pass(scene, camera);
geometryPass.setMRT(mrt({ output, normal: normalView }));
const gtaoLayers = new Layers();
gtaoLayers.set(1);
geometryPass.setLayers(gtaoLayers);
const gtaoPass = ao(geometryPass.getTextureNode("depth"), geometryPass.getTextureNode("normal"), camera);
gtaoPass.resolutionScale = 0.5;
gtaoPass.samples.value = 16;
gtaoPass.radius.value = 1.8;
gtaoPass.thickness.value = 1.6;
gtaoPass.scale.value = 2.1;
const postProcessing = new PostProcessing(renderer);
const boundedAo = gtaoPass.getTextureNode().mul(0.32).add(0.68);
const colorPass = traaEnabled ? temporalNode : baselinePass.getTextureNode("output");
const ssrMode = query.get("ssr") ?? "off";
const hizMode = query.get("hiz") ?? "off";
const mdiMode = query.get("mdi") === "on";
const mdiCount = Math.max(16, Math.min(4096, Number(query.get("mdiCount") ?? 256) || 256));
const hizEnabled = mdiMode || hizMode === "on" || hizMode === "depth-debug" || hizMode === "range-debug";
let hizRuntime: WebGpuHiZRuntime | null = hizEnabled ? await createWebGpuHiZRuntime(renderer, canvas.width, canvas.height, camera.near, camera.far, { enableSubgroups: true }) : null;
const hizTexture = hizRuntime ? texture(hizRuntime.texture) : null;

// Experimental GPU-Driven Hi-Z + Frustum Culling benchmark (?mdi=on)
let mdiCullRuntime: {
  run(viewProj: Float32Array, hizGpuView: any): void;
  readStats(): Promise<{ visible: number; ms: number }>;
  dispose(): void;
} | null = null;
const mdiSupported = Boolean(device.features?.has?.("chromium-experimental-multi-draw-indirect"));
const mdiSubgroups = Boolean(device.features?.has?.("subgroups"));
if (mdiMode && hizRuntime) {
  const usage = (globalThis as any).GPUBufferUsage;
  const mapMode = (globalThis as any).GPUMapMode;
  const spheres = new Float32Array(mdiCount * 4);
  for (let i = 0; i < mdiCount; i++) {
    const gx = (i % 16) - 8;
    const gz = Math.floor(i / 16) - 8;
    // Place fleet across both near visible, behind hull occluded, and behind camera frustum zones.
    spheres[i * 4] = gx * 9.5;
    spheres[i * 4 + 1] = 2.0 + (i % 3) * 0.8;
    spheres[i * 4 + 2] = gz * 9.5;
    spheres[i * 4 + 3] = 3.2;
  }
  const sphereBuffer = device.createBuffer({ size: spheres.byteLength, usage: usage.STORAGE | usage.COPY_DST });
  device.queue.writeBuffer(sphereBuffer, 0, spheres);
  const visibleBuffer = device.createBuffer({ size: mdiCount * 4, usage: usage.STORAGE });
  const indirectBuffer = device.createBuffer({ size: 16, usage: usage.STORAGE | usage.COPY_DST | usage.COPY_SRC });
  const uniformBuffer = device.createBuffer({ size: 80, usage: usage.UNIFORM | usage.COPY_DST });
  const readBuffer = device.createBuffer({ size: 16, usage: usage.COPY_DST | usage.MAP_READ });
  const hasTq = Boolean(device.features?.has?.("timestamp-query"));
  const qs = hasTq ? device.createQuerySet({ type: "timestamp", count: 2 }) : null;
  const qsResolve = hasTq ? device.createBuffer({ size: 16, usage: usage.QUERY_RESOLVE | usage.COPY_SRC }) : null;
  const qsRead = hasTq ? device.createBuffer({ size: 16, usage: usage.COPY_DST | usage.MAP_READ }) : null;

  const cullShader = device.createShaderModule({
    code: `
      ${mdiSubgroups ? "enable subgroups;" : ""}
      struct Params { viewProj: mat4x4<f32>, info: vec4<f32> };
      struct Indirect { count: atomic<u32>, inst: u32, first: u32, base: u32 };
      @group(0) @binding(0) var<storage, read> spheres: array<vec4<f32>>;
      @group(0) @binding(1) var<storage, read_write> visibleIds: array<u32>;
      @group(0) @binding(2) var<storage, read_write> indirect: Indirect;
      @group(0) @binding(3) var<uniform> params: Params;
      @group(0) @binding(4) var hizTex: texture_2d<f32>;

      @compute @workgroup_size(64)
      fn main(@builtin(global_invocation_id) id: vec3<u32>) {
        let total = u32(params.info.x);
        var visible = 0u;
        if (id.x < total) {
          let s = spheres[id.x];
          let clip = params.viewProj * vec4<f32>(s.xyz, 1.0);
          if (clip.w > 0.1) {
            let ndc = clip.xyz / clip.w;
            let margin = s.w / max(clip.w, 1.0) * 2.0;
            let inFrustum = abs(ndc.x) <= 1.0 + margin && abs(ndc.y) <= 1.0 + margin && ndc.z >= 0.0 && ndc.z <= 1.0;
            if (inFrustum) {
              let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
              let mipDim = textureDimensions(hizTex, 2);
              let coord = clamp(vec2<i32>(uv * vec2<f32>(mipDim)), vec2<i32>(0), vec2<i32>(mipDim) - vec2<i32>(1));
              let hizRange = textureLoad(hizTex, coord, 2).rg;
              let nearDist = clip.w - s.w;
              // Occluded only if sphere near face is strictly behind conservative max depth.
              if (hizRange.y <= 0.001 || nearDist <= hizRange.y + 4.0) {
                visible = 1u;
              }
            }
          }
        }
        ${mdiSubgroups ? `
        let sgOff = subgroupExclusiveAdd(visible);
        let sgCnt = subgroupAdd(visible);
        var sgBase = 0u;
        if (subgroupElect() && sgCnt > 0u) {
          sgBase = atomicAdd(&indirect.count, sgCnt);
        }
        sgBase = subgroupBroadcastFirst(sgBase);
        if (visible == 1u) {
          visibleIds[sgBase + sgOff] = id.x;
        }
        ` : `
        if (visible == 1u) {
          let slot = atomicAdd(&indirect.count, 1u);
          visibleIds[slot] = id.x;
        }
        `}
      }
    `,
  });
  const cullPipeline = device.createComputePipeline({ layout: "auto", compute: { module: cullShader, entryPoint: "main" } });
  const resetArgs = new Uint32Array([0, 1, 0, 0]);
  const paramsData = new Float32Array(20);
  let lastCullMs = 0;

  mdiCullRuntime = {
    run(viewProj, hizGpuView) {
      paramsData.set(viewProj, 0);
      paramsData.set([mdiCount, 0, 0, 0], 16);
      device.queue.writeBuffer(uniformBuffer, 0, paramsData);
      device.queue.writeBuffer(indirectBuffer, 0, resetArgs);
      const bg = device.createBindGroup({
        layout: cullPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: sphereBuffer } },
          { binding: 1, resource: { buffer: visibleBuffer } },
          { binding: 2, resource: { buffer: indirectBuffer } },
          { binding: 3, resource: { buffer: uniformBuffer } },
          { binding: 4, resource: hizGpuView },
        ],
      });
      const enc = device.createCommandEncoder();
      const pass = enc.beginComputePass(qs ? {
        timestampWrites: { querySet: qs, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 },
      } : undefined);
      pass.setPipeline(cullPipeline);
      pass.setBindGroup(0, bg);
      pass.dispatchWorkgroups(Math.ceil(mdiCount / 64));
      pass.end();
      if (qs && qsResolve && qsRead) {
        enc.resolveQuerySet(qs, 0, 2, qsResolve, 0);
        enc.copyBufferToBuffer(qsResolve, 0, qsRead, 0, 16);
      }
      device.queue.submit([enc.finish()]);
    },
    async readStats() {
      const enc = device.createCommandEncoder();
      enc.copyBufferToBuffer(indirectBuffer, 0, readBuffer, 0, 16);
      device.queue.submit([enc.finish()]);
      await readBuffer.mapAsync(mapMode.READ);
      const visible = new Uint32Array(readBuffer.getMappedRange())[0];
      readBuffer.unmap();
      if (qsRead) {
        try {
          await qsRead.mapAsync(mapMode.READ);
          const ts = new BigUint64Array(qsRead.getMappedRange());
          if (ts[1] >= ts[0] && ts[0] > 0n) lastCullMs = Number(ts[1] - ts[0]) / 1_000_000;
          qsRead.unmap();
        } catch { /* ignore */ }
      }
      return { visible, ms: lastCullMs };
    },
    dispose() {
      sphereBuffer.destroy();
      visibleBuffer.destroy();
      indirectBuffer.destroy();
      uniformBuffer.destroy();
      readBuffer.destroy();
      qs?.destroy();
      qsResolve?.destroy();
      qsRead?.destroy();
    },
  };
}
const ssrPass = ssr(
  baselinePass.getTextureNode("output"),
  baselinePass.getTextureNode("depth"),
  baselinePass.getTextureNode("normal").rgb,
  { metalnessNode: baselinePass.getTextureNode("metalness").r, camera },
);
ssrPass.resolutionScale = 0.5;
ssrPass.maxDistance.value = 36;
ssrPass.thickness.value = 0.45;
const ssrTexture = ssrPass.getTextureNode();
const baseComposite = gtaoEnabled ? colorPass.mul(boundedAo) : colorPass;
const froxelComposite = froxelVolume ? Fn(() => {
  const coordinates = uv();
  const sceneDepth = baselinePass.getTextureNode("depth").sample(coordinates).r;
  const sceneDistance = mul(
    perspectiveDepthToViewZ(sceneDepth, float(camera.near), float(camera.far)),
    float(-1),
  ).clamp(camera.near, camera.far);
  const accumulated = vec4(0).toVar();
  Loop({ start: int(0), end: int(froxelVolume.slices), type: "int", condition: "<" }, ({ i }) => {
    const slice = float(i).add(0.5).div(froxelVolume.slices);
    const nextSlice = float(i).add(1).div(froxelVolume.slices);
    const distance = float(camera.near).mul(pow(camera.far / camera.near, slice));
    const nextDistance = float(camera.near).mul(pow(camera.far / camera.near, nextSlice));
    const stepLength = nextDistance.sub(distance);
    const sample = texture3D(froxelVolume.texture, vec3(coordinates, slice));
    const coverage = sceneDistance.sub(distance).div(stepLength).clamp(0, 1);
    const opticalDepth = sample.a.mul(stepLength).mul(coverage).clamp(0, 0.22);
    const transmittance = exp(accumulated.a.mul(-1));
    accumulated.rgb.addAssign(sample.rgb.mul(stepLength).mul(transmittance).mul(coverage));
    accumulated.a.addAssign(opticalDepth);
  });
  return accumulated;
})() : vec4(0);
const compositeWithHiZSource = froxelEnabled
  ? vec4(
      mix(
        baseComposite.rgb,
        froxelComposite.rgb.mul(1.6),
        0.22,
      ),
      baseComposite.a,
    )
  : baseComposite;
const debugRange = hizRuntime ? texture(hizRuntime.texture, screenUV).level(float(4)) : null;
postProcessing.outputNode = froxelMode === "debug"
  ? vec4(froxelComposite.rgb.mul(1.6), 1)
  : hizMode === "range-debug"
  ? vec3(float(1).sub(debugRange!.r.div(camera.far)), debugRange!.g.sub(debugRange!.r).div(80), float(1).sub(debugRange!.g.div(camera.far))).clamp(0, 1)
      .add(vec3(geometryPass.getTextureNode("depth").r).mul(0.000001))
  : hizMode === "depth-debug"
  ? vec3(float(1).sub(texture(hizRuntime!.texture, screenUV).level(float(0)).r.div(camera.far)).clamp(0, 1))
      .add(vec3(geometryPass.getTextureNode("depth").r).mul(0.000001))
  : ssrMode === "debug"
  ? ssrTexture
  : gtaoMode === "debug"
  ? gtaoPass.getTextureNode()
  : ssrMode === "on" ? mix(compositeWithHiZSource, ssrTexture, ssrTexture.a.mul(0.48)) : compositeWithHiZSource;

canvas.dataset.backend = renderer.backend.constructor.name === "WebGPUBackend" ? "WEBGPU" : "FALLBACK";
canvas.dataset.pbr = "MESH_STANDARD_NODE";
canvas.dataset.tiledLights = "24";
canvas.dataset.storageParticles = String(particleCount);
canvas.dataset.storageParticleRole = "EVENT_SPLASH_WATER_COLUMN";
canvas.dataset.storageParticlePath = "COMPUTE_TO_POINTS_ZERO_READBACK";
canvas.dataset.temporalPipeline = traaEnabled ? "NATIVE_TRAA_VELOCITY_MRT_NEIGHBOR_CLAMP" : "OFF_AB_BASELINE";
canvas.dataset.temporalResolution = "1.0_TO_1.0";
canvas.dataset.temporalTest = temporalTest ? "FROZEN_BACKGROUND_FAST_TARGET" : "OFF";
canvas.dataset.ssrTest = ssrTest ? "CONTROLLED_FLAT_SEA_LOW_ANGLE" : "FFT_DYNAMIC_SCENE";
canvas.dataset.froxelTest = froxelTest ? "CONTROLLED_WORLD_EXPLOSION_LIGHT" : "DYNAMIC_SCENE_LIGHTS";
canvas.dataset.froxel = froxelVolume ? `WORLD_LOG_STORAGE3D_${froxelVolume.width}X${froxelVolume.height}X${froxelVolume.depth}_24_LIGHT` : "OFF";
canvas.dataset.froxelPath = froxelVolume ? "WORLD_RECONSTRUCT_COMPUTE_TO_TSL_ZERO_READBACK" : "OFF";
canvas.dataset.gtao = gtaoMode === "debug" ? "DEBUG_AO_OUTPUT" : gtaoEnabled ? "NATIVE_HALF_RES_16_SAMPLE" : "OFF_AB_BASELINE";
canvas.dataset.gtaoLayers = "OPAQUE_HULL_ONLY";
canvas.dataset.ssr = ssrMode === "debug" ? "DEBUG_FIXED_STEP_OUTPUT" : ssrMode === "on" ? "FIXED_STEP_BASELINE_HALF_RES" : "OFF";
canvas.dataset.hiz = hizRuntime ? `MIN_MAX_DEPTH_COMPUTE_${hizRuntime.levels}_LEVEL` : "OFF";
canvas.dataset.hizSpace = hizRuntime ? `LINEAR_VIEW_DISTANCE_${camera.near}_${camera.far}` : "OFF";
canvas.dataset.hizConsumer = hizTexture ? "TSL_ZERO_READBACK_MIP_SAMPLING" : "NONE";
canvas.dataset.mdiMode = mdiMode ? (mdiSupported ? "EXPERIMENTAL_MDI_HIZ_CULL" : "INDIRECT_FALLBACK_HIZ_CULL") : "OFF";
canvas.dataset.mdiSupported = String(mdiSupported);
canvas.dataset.mdiSubgroups = String(mdiSubgroups);
canvas.dataset.mdiTotalInstances = mdiMode ? String(mdiCount) : "0";
canvas.dataset.depthOcclusion = "SHARED_RENDERER_DEPTH";
canvas.dataset.tslOcean = "FFT_JACOBIAN_KELVIN_WAKE_SPLASH_RING";
canvas.dataset.splashInput = "LOCAL_EVENT_DISPLACEMENT_FOAM";
canvas.dataset.fftOceanResource = `GPU_COMPUTE_READBACK_UPLOAD_${fftSpectrum.frames}X${fftSpectrum.resolution}`;
canvas.dataset.tslSky = "BRUNETON_3_LUT_AFTERNOON";
canvas.dataset.brunetonResource = `${atmosphereLuts.backend}_READBACK_UPLOAD`;
status.textContent = `WEBGPU NATIVE\nFFT OCEAN + BRUNETON SKY\nSTORAGE PARTICLES ${particleCount}`;
    const clock = new Clock();
    const targetScreenScratch = new Vector3();
    let renderedFrames = 0;
    let elapsed = 0;
    let hizUpdates = 0;
    let hizReadbackPending = false;
    let hizResizeGeneration = 0;
    let consecutiveFrameErrors = 0;
    async function frame() {
      try {
        deltaTime.value = Math.min(clock.getDelta(), 0.05);
        elapsed += deltaTime.value;
        if (!temporalTest) simulationTime.value += deltaTime.value;
        temporalTarget.position.x = temporalTest ? -18 + (renderedFrames * 0.72) % 36 : -18;
        localLights.forEach((light, index) => {
          const base = froxelTest && index === 0 ? 18 : index % 5 < 2 ? 2.1 : 1.05;
          light.intensity = temporalTest || froxelTest ? base : base + Math.sin(performance.now() * 0.002 + index * 1.37) * base * 0.22;
        });
        froxelVolume?.update(camera, localLights, elapsed);
        if (!temporalTest && !ssrTest && !froxelTest) renderer.compute(updateParticles);
        await postProcessing.renderAsync();
        if (hizRuntime) {
          const sourceDepth = (renderer.backend as any).get(geometryPass.getTexture("depth")).texture;
          if (sourceDepth && sourceDepth.width === hizRuntime.width && sourceDepth.height === hizRuntime.height) {
            canvas.dataset.hizSource = `${sourceDepth.format}_${sourceDepth.width}X${sourceDepth.height}_S${sourceDepth.sampleCount}`;
            hizRuntime.update(sourceDepth, sourceDepth.sampleCount);
            hizUpdates++;
            canvas.dataset.hizUpdates = String(hizUpdates);
            if (mdiCullRuntime && hizUpdates === 3) {
              camera.updateMatrixWorld();
              const vp = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse);
              const hizGpuTex = (renderer.backend as any).get(hizRuntime.texture)?.texture;
              if (hizGpuTex) {
                mdiCullRuntime.run(new Float32Array(vp.elements), hizGpuTex.createView());
                void mdiCullRuntime.readStats().then(({ visible, ms }) => {
                  canvas.dataset.mdiVisibleInstances = String(visible);
                  canvas.dataset.mdiCulledRatio = (((mdiCount - visible) / mdiCount) * 100).toFixed(1);
                  canvas.dataset.mdiCullMs = ms.toFixed(4);
                });
              }
            }
            if (hizUpdates === 2 && !hizReadbackPending) {
              hizReadbackPending = true;
              void Promise.all([hizRuntime.readLastRange(), hizRuntime.readBaseCenter()]).then(([range, center]) => {
                const minimum = range.minimum;
                canvas.dataset.hizLastMinimum = String(minimum);
                canvas.dataset.hizLastMaximum = String(range.maximum);
                canvas.dataset.hizBaseCenter = String(center);
              }).catch(() => {
                hizReadbackPending = false;
              });
            }
          }
        }
        renderedFrames++;
        consecutiveFrameErrors = 0;
        const targetScreen = temporalTarget.getWorldPosition(targetScreenScratch).project(camera);
        canvas.dataset.temporalTargetX = String((targetScreen.x * 0.5 + 0.5) * canvas.clientWidth);
        canvas.dataset.temporalTargetY = String((-targetScreen.y * 0.5 + 0.5) * canvas.clientHeight);
        canvas.dataset.renderedFrames = String(renderedFrames);
        canvas.dataset.drawCalls = String(renderer.info.render.calls);
      } catch (error) {
        consecutiveFrameErrors++;
        const message = error instanceof Error ? error.message : String(error);
        console.error("WebGPU lab frame error:", error);
        status.textContent = `WEBGPU LAB FRAME ERROR\n${message}`;
      } finally {
        if ((!temporalTest || renderedFrames < 40) && consecutiveFrameErrors < 10) {
          requestAnimationFrame(frame);
        }
      }
    }
    (window as any).__stepWebgpuLab = () => requestAnimationFrame(frame);
    requestAnimationFrame(frame);

    addEventListener("resize", () => {
      camera.aspect = innerWidth / innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(innerWidth, innerHeight);
      if (hizEnabled && (hizRuntime?.width !== canvas.width || hizRuntime?.height !== canvas.height)) {
        const generation = ++hizResizeGeneration;
        hizRuntime?.dispose();
        hizRuntime = null;
        void createWebGpuHiZRuntime(renderer, canvas.width, canvas.height, camera.near, camera.far)
          .then((nextRuntime) => {
            if (generation !== hizResizeGeneration) {
              nextRuntime.dispose();
              return;
            }
            hizRuntime = nextRuntime;
            if (hizTexture) hizTexture.value = nextRuntime.texture;
            canvas.dataset.hiz = `MIN_MAX_DEPTH_COMPUTE_${nextRuntime.levels}_LEVEL`;
          })
          .catch((error) => {
            console.error("WebGPU lab Hi-Z resize error:", error);
          });
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("WebGPU lab initialization error:", error);
    canvas.dataset.backend = "ERROR";
    status.textContent = `WEBGPU LAB ERROR\n${message}`;
    const { showWebGpuFallbackCard } = await import("./asset-viewer");
    showWebGpuFallbackCard(message);
  }
}

void import("./asset-viewer").then(({ mountViewerShell }) => {
  mountViewerShell({ activePage: "webgpu" });
});
void startWebGpuLab();
