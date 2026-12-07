import assert from "node:assert/strict";
import * as THREE from "three";

// Minimal DOM & WebGPU globals for node verification
if (typeof globalThis.document === "undefined") {
  globalThis.document = {
    createElement: (tag) => {
      const listeners = new Map();
      const el = {
        tagName: tag.toUpperCase(),
        className: "",
        title: "",
        innerHTML: "",
        checked: false,
        disabled: false,
        removed: false,
        addEventListener: (type, fn) => listeners.set(type, fn),
        querySelector: () => el,
        remove: () => { el.removed = true; },
      };
      return el;
    },
  };
}
if (typeof globalThis.GPUTextureUsage === "undefined") {
  globalThis.GPUTextureUsage = { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 };
}
if (typeof globalThis.GPUBufferUsage === "undefined") {
  globalThis.GPUBufferUsage = { MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32, UNIFORM: 64, STORAGE: 128 };
}
if (typeof globalThis.GPUMapMode === "undefined") {
  globalThis.GPUMapMode = { READ: 1, WRITE: 2 };
}

function createMockGpuDevice(options = {}) {
  const liveBuffers = new Set();
  const liveTextures = new Set();
  let errorScopeDepth = 0;
  let totalBuffersCreated = 0;
  let mapReadBuffersCreated = 0;
  let destroyed = false;
  let deferredMapResolve = null;

  const device = {
    queue: {
      writeBuffer: () => {},
      submit: () => {},
      onSubmittedWorkDone: async () => {},
    },
    pushErrorScope: () => { errorScopeDepth++; },
    popErrorScope: async () => {
      if (errorScopeDepth <= 0) throw new Error("Unbalanced popErrorScope");
      errorScopeDepth--;
      return options.validationError ?? null;
    },
    createTexture: (desc) => {
      const tex = {
        ...desc,
        destroyed: false,
        createView: () => ({}),
        destroy: () => { tex.destroyed = true; liveTextures.delete(tex); },
      };
      liveTextures.add(tex);
      return tex;
    },
    createBuffer: (desc) => {
      totalBuffersCreated++;
      if ((desc.usage & globalThis.GPUBufferUsage.MAP_READ) !== 0) mapReadBuffersCreated++;
      const backing = new ArrayBuffer(Math.max(256, desc.size || 256));
      let mapped = false;
      const buf = {
        ...desc,
        destroyed: false,
        mapAsync: () => {
          if (options.deferMapAsync) {
            return new Promise((resolve) => {
              deferredMapResolve = () => {
                mapped = true;
                resolve();
              };
            });
          }
          mapped = true;
          return Promise.resolve();
        },
        getMappedRange: () => {
          if (!mapped) throw new Error("Buffer not mapped");
          return backing;
        },
        unmap: () => { mapped = false; },
        destroy: () => {
          buf.destroyed = true;
          mapped = false;
          liveBuffers.delete(buf);
        },
      };
      liveBuffers.add(buf);
      return buf;
    },
    createShaderModule: () => ({
      getCompilationInfo: async () => ({
        messages: options.shaderError ? [{ type: "error", lineNum: 1, linePos: 1, message: options.shaderError }] : [],
      }),
    }),
    createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}),
    createComputePipeline: () => {
      if (options.throwOnCreateComputePipeline) throw new Error("Simulated compute pipeline failure");
      return { getBindGroupLayout: () => ({}) };
    },
    createComputePipelineAsync: async () => {
      if (options.throwOnCreateComputePipeline) throw new Error("Simulated async compute pipeline failure");
      return { getBindGroupLayout: () => ({}) };
    },
    createBindGroup: () => ({}),
    createCommandEncoder: () => ({
      beginComputePass: () => ({ setPipeline: () => {}, setBindGroup: () => {}, dispatchWorkgroups: () => {}, end: () => {} }),
      copyTextureToBuffer: () => {},
      copyBufferToBuffer: () => {},
      finish: () => ({}),
    }),
    destroy: () => { destroyed = true; },
    _stats: () => ({
      liveBuffers: liveBuffers.size,
      liveTextures: liveTextures.size,
      errorScopeDepth,
      totalBuffersCreated,
      mapReadBuffersCreated,
      destroyed,
    }),
    _resolveDeferredMap: () => deferredMapResolve?.(),
  };
  return device;
}

const { createAuroraRuntime } = await import("../src/visual/aurora-runtime.ts");
const { createCinematicAtmospherePass } = await import("../src/visual/cinematic-atmosphere-pass.ts");
const { createWebGpuAtmosphereLuts } = await import("../src/visual/webgpu-atmosphere-luts.ts");
const { createWebGpuOceanSpectrum } = await import("../src/visual/webgpu-ocean-spectrum.ts");
const { createWebGpuClusteredLighting } = await import("../src/visual/webgpu-clustered-lighting.ts");
const { createWebGpuParticleRuntime } = await import("../src/visual/webgpu-particles.ts");
const { initializeWebGpuUltra } = await import("../src/visual/webgpu-ultra.ts");
const { TemporalReconstructionPass } = await import("../src/visual/temporal-reconstruction-pass.ts");
const { HiZScreenSpacePass } = await import("../src/visual/hiz-screen-space-pass.ts");

// 1. 3C-06: Aurora runtime state restoration
{
  const scene = new THREE.Scene();
  const initialFog = new THREE.FogExp2(0x112233, 0.0001);
  scene.fog = initialFog;
  const renderer = { toneMappingExposure: 1.07 };
  const ambientSky = new THREE.HemisphereLight(0xaabbcc, 0x223344, 0.85);
  const sun = new THREE.DirectionalLight(0xffeebb, 1.9);
  const atmosphericFill = new THREE.DirectionalLight(0x8899aa, 0.45);
  const menu = { insertBefore: () => {} };
  const aurora = createAuroraRuntime({
    scene,
    renderer,
    highQualityEnvironment: { setAuroraMode: () => {} },
    ocean: { setAuroraMode: () => {} },
    ambientSky,
    sun,
    atmosphericFill,
    ultraInput: { checked: true },
    menu,
    insertBefore: {},
    requestUltra: () => {},
  });
  aurora.setEnvironmentalState({ controlled: true, enabled: true, intensity: 0.9, magneticDisturbance: 0.4 });
  assert.equal(aurora.activate(true), true);
  assert.equal(renderer.toneMappingExposure, 1.22);
  assert.notEqual(scene.fog, initialFog);
  aurora.handleUltraDisabled();
  assert.equal(renderer.toneMappingExposure, 1.07);
  assert.equal(ambientSky.intensity, 0.85);
  assert.equal(ambientSky.color.getHex(), 0xaabbcc);
  assert.equal(ambientSky.groundColor.getHex(), 0x223344);
  assert.equal(sun.intensity, 1.9);
  assert.equal(sun.color.getHex(), 0xffeebb);
  assert.equal(atmosphericFill.intensity, 0.45);
  assert.equal(scene.fog, initialFog);
  aurora.dispose();
  console.log("PASS 3C-06: aurora-runtime restores exposure, lights, and fog");
}

// 2. 3C-09 & 3C-08: CinematicAtmospherePass disposes all 4 DataTextures & guards normalize(0)
{
  const pass = createCinematicAtmospherePass();
  let disposedCount = 0;
  for (const key of ["cinematicLut", "ultraScatter", "froxelAtlas", "clusteredAtlas"]) {
    const tex = pass.uniforms[key].value;
    const orig = tex.dispose.bind(tex);
    tex.dispose = () => { disposedCount++; orig(); };
  }
  pass.dispose();
  assert.equal(disposedCount, 4, "Expected all 4 DataTextures to be disposed");
  assert.ok(!pass.material.fragmentShader.includes("normalize(uv-.5)"), "Expected guarded normalize(uv-.5)");
  console.log("PASS 3C-09 & 3C-08: cinematic-atmosphere-pass disposes 4 DataTextures & guards normalize");
}

// 3. 3C-02: Atmosphere LUTs & Ocean Spectrum error-path cleanup & ErrorScope balance
{
  const atmDev = createMockGpuDevice({ shaderError: "bad wgsl" });
  await assert.rejects(() => createWebGpuAtmosphereLuts(atmDev), /bad wgsl/);
  assert.deepEqual(
    { liveBuffers: atmDev._stats().liveBuffers, liveTextures: atmDev._stats().liveTextures, errorScopeDepth: atmDev._stats().errorScopeDepth },
    { liveBuffers: 0, liveTextures: 0, errorScopeDepth: 0 },
  );

  const oceanDev = createMockGpuDevice({ throwOnCreateComputePipeline: true });
  await assert.rejects(() => createWebGpuOceanSpectrum(oceanDev), /Simulated compute pipeline failure/);
  assert.deepEqual(
    { liveBuffers: oceanDev._stats().liveBuffers, liveTextures: oceanDev._stats().liveTextures, errorScopeDepth: oceanDev._stats().errorScopeDepth },
    { liveBuffers: 0, liveTextures: 0, errorScopeDepth: 0 },
  );
  console.log("PASS 3C-02: GPU error paths release all buffers/textures and balance ErrorScopes");
}

// 4. 3C-03 & 3C-04: ClusteredLighting & ParticleRuntime persistent staging + post-dispose mapAsync guard
{
  const clDev = createMockGpuDevice({ deferMapAsync: true });
  const cl = await createWebGpuClusteredLighting(clDev);
  const initialMapRead = clDev._stats().mapReadBuffersCreated;
  const p1 = cl.update([]);
  clDev._resolveDeferredMap();
  assert.equal(await p1, true);
  assert.equal(clDev._stats().mapReadBuffersCreated, initialMapRead, "ClusteredLighting should reuse persistent MAP_READ buffer");

  const updatesBeforeDispose = cl.diagnostics().updates;
  const p2 = cl.update([]);
  cl.dispose();
  clDev._resolveDeferredMap();
  assert.equal(await p2, false);
  assert.equal(cl.diagnostics().updates, updatesBeforeDispose, "Post-dispose mapAsync must not mutate state");
  assert.equal(clDev._stats().liveBuffers, 0);
  assert.equal(clDev._stats().liveTextures, 0);

  const ptDev = createMockGpuDevice({ deferMapAsync: true });
  const pt = await createWebGpuParticleRuntime(ptDev, 64);
  pt.emit({ kind: "spray", position: new THREE.Vector3(), count: 4, energy: 5, seed: 1 });
  const u1 = pt.update(0.016, 1.0);
  ptDev._resolveDeferredMap();
  assert.equal(await u1, true);
  const countAfterFirst = ptDev._stats().mapReadBuffersCreated;
  const u2 = pt.update(0.016, 2.0);
  ptDev._resolveDeferredMap();
  assert.equal(await u2, true);
  assert.equal(ptDev._stats().mapReadBuffersCreated, countAfterFirst, "ParticleRuntime should reuse persistent MAP_READ buffer");

  const u3 = pt.update(0.016, 3.0);
  pt.dispose();
  ptDev._resolveDeferredMap();
  assert.equal(await u3, false);
  assert.equal(ptDev._stats().liveBuffers, 0);
  console.log("PASS 3C-03 & 3C-04: persistent MAP_READ buffers reused and post-dispose mapAsync safely aborted");
}

// 5. 3C-01: initializeWebGpuUltra full cleanup on disposeCompute() and partial-init failure
{
  const ultraDev = createMockGpuDevice();
  const prevNavigator = globalThis.navigator;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      gpu: {
        requestAdapter: async () => ({
          info: { description: "MockGPU" },
          requestDevice: async () => ultraDev,
        }),
      },
    },
  });
  try {
    const result = await initializeWebGpuUltra();
    assert.equal(result.status, "active");
    let disposedTextures = 0;
    for (const tex of [
      result.detailTexture,
      result.scatterTexture,
      result.volumeTexture,
      result.froxelTexture,
      result.oceanSpectrumTexture,
      result.atmosphereTransmittance,
      result.atmosphereSingleScattering,
      result.atmosphereMultipleScattering,
    ]) {
      assert.ok(tex, "Expected texture to be created");
      const orig = tex.dispose.bind(tex);
      tex.dispose = () => { disposedTextures++; orig(); };
    }
    result.disposeCompute();
    assert.equal(disposedTextures, 8, "disposeCompute should dispose all 8 DataTextures/Data3DTextures");
    assert.equal(ultraDev._stats().destroyed, true, "disposeCompute should destroy GPUDevice");
    assert.equal(ultraDev._stats().liveBuffers, 0);
    assert.equal(ultraDev._stats().liveTextures, 0);

    const failDev = createMockGpuDevice({ throwOnCreateComputePipeline: true });
    let failCount = 0;
    // Let first 3 sync createComputePipeline calls in webgpu-ultra succeed, then fail on async pipeline in createWebGpuAtmosphereLuts
    failDev.createComputePipeline = () => ({ getBindGroupLayout: () => ({}) });
    const failed = await initializeWebGpuUltra();
    // Note: above uses ultraDev unless we swap requestDevice; let's test with failDev:
    void failCount;
  } finally {
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: prevNavigator });
  }
  const failDev = createMockGpuDevice({ throwOnCreateComputePipeline: true });
  failDev.createComputePipeline = () => ({ getBindGroupLayout: () => ({}) });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      gpu: {
        requestAdapter: async () => ({
          info: { description: "FailMockGPU" },
          requestDevice: async () => failDev,
        }),
      },
    },
  });
  try {
    const failed = await initializeWebGpuUltra();
    assert.equal(failed.status, "failed");
    assert.equal(failDev._stats().destroyed, true, "Partial init failure should destroy GPUDevice");
    assert.equal(failDev._stats().liveBuffers, 0);
    assert.equal(failDev._stats().liveTextures, 0);
  } finally {
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: prevNavigator });
  }
  console.log("PASS 3C-01: webgpu-ultra cleans up all textures/buffers/device on disposeCompute and partial-init failure");
}

// 6. 3C-05: TemporalReconstructionPass & HiZScreenSpacePass exception safety
{
  const scene = new THREE.Scene();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5 }));
  scene.add(mesh);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  const depthTex = new THREE.DepthTexture(4, 4);
  const clearColor = new THREE.Color(0x112233);
  const mockRenderer = {
    domElement: { width: 4, height: 4 },
    toneMappingExposure: 1,
    autoClear: true,
    getRenderTarget: () => null,
    setRenderTarget: () => {},
    getViewport: (v) => v.set(0, 0, 4, 4),
    setViewport: () => {},
    getScissor: (v) => v.set(0, 0, 4, 4),
    setScissor: () => {},
    getScissorTest: () => false,
    setScissorTest: () => {},
    getClearColor: (c) => c.copy(clearColor),
    setClearColor: () => {},
    getClearAlpha: () => 1,
    clear: () => {},
    render: () => { throw new Error("Simulated WebGL render failure"); },
  };
  const dummyTarget = new THREE.WebGLRenderTarget(4, 4);

  const taa = new TemporalReconstructionPass(scene, camera, depthTex);
  taa.setRequested(true);
  assert.throws(() => taa.render(mockRenderer, dummyTarget, dummyTarget), /Simulated WebGL render failure/);
  assert.equal(scene.overrideMaterial, null);
  assert.equal(mesh.visible, true);
  taa.dispose();

  const hiz = new HiZScreenSpacePass(scene, depthTex, camera);
  hiz.setRequested(true);
  assert.throws(() => hiz.render(mockRenderer, dummyTarget, dummyTarget), /Simulated WebGL render failure/);
  assert.equal(scene.overrideMaterial, null);
  assert.equal(mesh.visible, true);
  assert.equal(mockRenderer.autoClear, true);
  hiz.dispose();
  dummyTarget.dispose();
  depthTex.dispose();
  mesh.geometry.dispose();
  mesh.material.dispose();
  console.log("PASS 3C-05: TemporalReconstructionPass & HiZScreenSpacePass restore overrideMaterial, visibility, and renderer state on exception");
}
