import { chromium } from "playwright-core";

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
  args: ["--enable-unsafe-webgpu", "--disable-gpu-sandbox", "--renderer-process-limit=1"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
page.on("pageerror", (error) => errors.push(error.message));

try {
  const base = process.env.APP_URL ?? "http://127.0.0.1:5173/";
  const sep = base.includes("?") ? "&" : "?";
  await page.goto(`${base}${sep}tier=webgpu-ultra`, { waitUntil: "domcontentloaded", timeout: 20_000 });
  await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active", null, { timeout: 30_000 });
  await page.locator("#sbStartPureAir").click();
  await page.waitForFunction(() => Number(document.querySelector("#scene")?.dataset.webGpuRenderedFrames ?? 0) >= 10, null, { timeout: 30_000 });
  const result = await page.locator("#scene").evaluate((canvas) => ({
    status: canvas.dataset.webGpuUltraStatus,
    backend: canvas.dataset.webGpuUltraBackend,
    detail: canvas.dataset.webGpuUltraCloudDetail,
    volume: canvas.dataset.webGpuUltraCloudVolume,
    depth: canvas.dataset.webGpuUltraDepth,
    temporal: canvas.dataset.webGpuUltraTemporal,
    internalScale: canvas.dataset.webGpuUltraInternalScale,
    cloudShadows: canvas.dataset.webGpuUltraCloudShadows,
    froxel: canvas.dataset.webGpuUltraFroxel,
    froxelSpace: canvas.dataset.webGpuUltraFroxelSpace,
    froxelUpdates: Number(canvas.dataset.webGpuUltraFroxelUpdates ?? 0),
    lighting: canvas.dataset.webGpuUltraLighting,
    clustered: canvas.dataset.webGpuUltraClustered,
    ocean: canvas.dataset.webGpuUltraOcean,
    oceanCompute: canvas.dataset.webGpuUltraOceanCompute,
    particles: canvas.dataset.webGpuParticles,
    atmosphere: canvas.dataset.webGpuUltraAtmosphere,
    hiz: canvas.dataset.webGpuUltraHiZ,
    hizLevels: Number(canvas.dataset.webGpuUltraHiZLevels ?? 0),
    hizConsumers: Number(canvas.dataset.webGpuUltraHiZConsumers ?? 0),
    renderedFrames: Number(canvas.dataset.webGpuRenderedFrames ?? 0),
    adapter: canvas.dataset.webGpuUltraAdapter,
    highQuality: canvas.dataset.highQualityEnvironment,
    clouds: Number(canvas.dataset.environmentCloudCount ?? 0),
  }));
  result.errors = errors;
  console.log(JSON.stringify(result, null, 2));
  if (process.env.CAPTURE_SCREENSHOT) {
    await page.screenshot({ path: process.env.CAPTURE_SCREENSHOT });
  }
  const ok =
    errors.length === 0 &&
    result.status === "active" &&
    result.backend === "WEBGPU_NATIVE" &&
    result.detail === "STORAGE_FBM_128_ZERO_READBACK" &&
    result.volume === "STORAGE3D_64X32X64_ZERO_READBACK" &&
    result.depth === "OPAQUE_LAYER_DEPTH_NATIVE" &&
    /^NATIVE_TRAA_1\.00?X$/.test(result.temporal ?? "") &&
    result.internalScale === "1.00" &&
    result.cloudShadows === "VOLUME_PROJECTED_3_LAYER" &&
    result.froxel === "STORAGE3D_120X68X48_24_LIGHT" &&
    result.froxelSpace === "WORLD_LOG_STORAGE3D_ZERO_READBACK" &&
    result.froxelUpdates >= 1 &&
    result.lighting === "NATIVE_CLUSTERED_LIGHTING" &&
    result.clustered === "NATIVE_CLUSTERED_1024_32_24_64" &&
    result.ocean === "FFT_16X64_TSL_ZERO_READBACK" &&
    result.oceanCompute === "COMPUTE_RADIX2_ZERO_READBACK" &&
    result.particles === "STORAGE_131072_ZERO_READBACK" &&
    result.atmosphere === "COMPUTE_BRUNETON_3_LUT_ZERO_READBACK" &&
    result.hiz === "MIN_MAX_DEPTH_STORAGE_ZERO_READBACK" &&
    result.hizLevels >= 6 &&
    result.hizConsumers >= 2 &&
    result.renderedFrames >= 10 &&
    Boolean(result.adapter) &&
    result.highQuality === "true" &&
    result.clouds === 16;
  if (!ok) process.exitCode = 1;
} finally {
  await browser.close();
}
