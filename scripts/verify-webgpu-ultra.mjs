import { chromium } from "playwright-core";

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
  args: ["--use-angle=swiftshader", "--renderer-process-limit=1"],
});
const page = await browser.newPage({ viewport: { width: 1120, height: 700 } });
const errors = [];
page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
page.on("pageerror", (error) => errors.push(error.message));

try {
  const base = process.env.APP_URL ?? "http://127.0.0.1:5173/";
  const sep = base.includes("?") ? "&" : "?";
  await page.goto(`${base}${sep}tier=webgpu-ultra`, { waitUntil: "domcontentloaded", timeout: 20_000 });
  await page.waitForFunction(() => {
    const status = document.querySelector("#scene")?.dataset.webGpuUltraStatus;
    return status === "active" || status === "unsupported" || status === "failed";
  }, null, { timeout: 20_000 });
  await page.locator("#sbStartPureAir").click();
  await page.waitForFunction(() => document.querySelector("#scene")?.dataset.highQualityEnvironment === "true", null, { timeout: 15_000 });
  const result = await page.locator("#scene").evaluate((canvas) => ({
    requested: canvas.dataset.webGpuUltraRequested,
    status: canvas.dataset.webGpuUltraStatus,
    backend: canvas.dataset.webGpuUltraBackend,
    detail: canvas.dataset.webGpuUltraCloudDetail,
    volume: canvas.dataset.webGpuUltraCloudVolume,
    depth: canvas.dataset.webGpuUltraDepth,
    temporal: canvas.dataset.webGpuUltraTemporal,
    lighting: canvas.dataset.webGpuUltraLighting,
    froxel: canvas.dataset.webGpuUltraFroxel,
    hiz: canvas.dataset.webGpuUltraHiZ,
    ocean: canvas.dataset.webGpuUltraOcean,
    atmosphere: canvas.dataset.webGpuUltraAtmosphere,
    adapter: canvas.dataset.webGpuUltraAdapter,
    error: canvas.dataset.webGpuUltraError,
    highQuality: canvas.dataset.highQualityEnvironment,
  }));
  result.errors = errors;
  console.log(JSON.stringify(result, null, 2));
  const validActive =
    result.status === "active" &&
    result.backend === "WEBGPU_NATIVE" &&
    result.detail === "STORAGE_FBM_128_ZERO_READBACK" &&
    result.volume === "STORAGE3D_64X32X64_ZERO_READBACK" &&
    result.depth === "OPAQUE_LAYER_DEPTH_NATIVE" &&
    /^NATIVE_TRAA_1\.00?X$/.test(result.temporal ?? "") &&
    result.lighting === "NATIVE_CLUSTERED_LIGHTING" &&
    result.froxel === "STORAGE3D_120X68X48_24_LIGHT" &&
    result.hiz === "MIN_MAX_DEPTH_STORAGE_ZERO_READBACK";
  const validFallback =
    ["unsupported", "failed"].includes(result.status) &&
    result.backend === "WEBGL2" &&
    result.detail === "OFF" &&
    result.volume === "OFF" &&
    result.depth === "OFF" &&
    result.temporal === "OFF" &&
    result.froxel === "OFF" &&
    result.hiz === "OFF" &&
    Boolean(result.error);
  if (errors.length || result.requested !== "true" || result.highQuality !== "true" || (!validActive && !validFallback)) {
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
