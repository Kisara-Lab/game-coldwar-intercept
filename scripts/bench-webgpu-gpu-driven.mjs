import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const BASE = (process.env.APP_URL ?? "http://127.0.0.1:5188/").replace(/\/$/, "");
const CHROME = process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const SCREENSHOT_DIR = process.env.BENCH_SCREENSHOT_DIR ?? "";

const cases = [
  { id: "traa-1.0-hw", query: "tier=webgpu-ultra&upscaler=traa&gpuStats=on", waitFrames: 25, shot: "bench-traa-hud.png" },
  { id: "taau-0.75-hw", query: "tier=webgpu-ultra&upscaler=taau&scale=0.75&gpuStats=on", waitFrames: 25, shot: "bench-taau-0.75.png" },
  { id: "fsr1-0.75-hw", query: "tier=webgpu-ultra&upscaler=fsr1&scale=0.75&gpuStats=on", waitFrames: 25, shot: "bench-fsr1-0.75.png" },
  { id: "taau-0.75-sw", query: "tier=webgpu-ultra&upscaler=taau&scale=0.75&f16=off&subgroups=off", waitFrames: 25, shot: "" },
];

const results = [];

const browser = await chromium.launch({
  headless: true,
  executablePath: CHROME,
  args: ["--enable-unsafe-webgpu", "--disable-gpu-sandbox", "--renderer-process-limit=1"],
});

try {
  for (const c of cases) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const errors = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${BASE}/?${c.query}`, { waitUntil: "domcontentloaded", timeout: 20_000 });
    await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active", null, { timeout: 30_000 });
    await page.locator("#sbStartPureAir").click();
    await page.keyboard.press("1");
    await page.waitForFunction(
      (target) => Number(document.querySelector("#scene")?.dataset.webGpuRenderedFrames ?? 0) >= target,
      c.waitFrames,
      { timeout: 45_000 },
    );
    await page.waitForTimeout(450);
    const data = await page.locator("#scene").evaluate((el) => ({
      upscaler: el.dataset.webGpuUpscaler,
      scale: el.dataset.webGpuUltraInternalScale,
      f16: el.dataset.webGpuF16,
      subgroups: el.dataset.webGpuSubgroups,
      tq: el.dataset.webGpuTimestampQuery,
      indirect: el.dataset.webGpuIndirectParticles,
      bundle: el.dataset.webGpuBundleGroup,
      frameMs: Number(el.dataset.gpuFrameMs ?? 0),
      froxelMs: Number(el.dataset.gpuFroxelMs ?? 0),
      hizMs: Number(el.dataset.gpuHizMs ?? 0),
      particlesMs: Number(el.dataset.gpuParticlesMs ?? 0),
      fps: Number(el.dataset.gpuFps ?? 0),
      frames: Number(el.dataset.webGpuRenderedFrames ?? 0),
    }));
    if (SCREENSHOT_DIR && c.shot) {
      fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, c.shot) });
    }
    results.push({ id: c.id, ...data, errors: errors.length, errorSample: errors[0] ?? "" });
    await page.close();
  }

  // Experimental Hi-Z Occlusion Culling + MDI benchmark in /webgpu-lab.html
  const labPage = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const labErrors = [];
  labPage.on("console", (m) => { if (m.type() === "error") labErrors.push(m.text()); });
  labPage.on("pageerror", (e) => labErrors.push(e.message));
  await labPage.goto(`${BASE}/webgpu-lab.html?hiz=on&mdi=on&mdiCount=256`, { waitUntil: "domcontentloaded", timeout: 20_000 });
  await labPage.waitForFunction(() => document.querySelector("#webgpu-lab")?.dataset.mdiVisibleInstances !== undefined, null, { timeout: 30_000 });
  const labData = await labPage.locator("#webgpu-lab").evaluate((el) => ({
    mdiMode: el.dataset.mdiMode,
    mdiSupported: el.dataset.mdiSupported,
    mdiSubgroups: el.dataset.mdiSubgroups,
    total: Number(el.dataset.mdiTotalInstances ?? 0),
    visible: Number(el.dataset.mdiVisibleInstances ?? 0),
    culledRatio: el.dataset.mdiCulledRatio,
    cullMs: el.dataset.mdiCullMs,
    hiz: el.dataset.hiz,
    renderedFrames: Number(el.dataset.renderedFrames ?? 0),
  }));
  if (SCREENSHOT_DIR) {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    await labPage.screenshot({ path: path.join(SCREENSHOT_DIR, "bench-lab-mdi.png") });
  }
  await labPage.close();

  console.log(JSON.stringify({ cases: results, labMdi: { ...labData, errors: labErrors.length, errorSample: labErrors[0] ?? "" } }, null, 2));
  console.log("\n| Case | Upscaler | Scale | f16 | subgroups | Frame ms | Froxel ms | Hi-Z ms | Particles ms | FPS | Indirect | Bundle | Errors |");
  console.log("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
  for (const r of results) {
    console.log(`| ${r.id} | ${r.upscaler} | ${r.scale} | ${r.f16} | ${r.subgroups} | ${r.frameMs.toFixed(2)} | ${r.froxelMs.toFixed(3)} | ${r.hizMs.toFixed(3)} | ${r.particlesMs.toFixed(3)} | ${r.fps.toFixed(1)} | ${r.indirect} | ${r.bundle} | ${r.errors} |`);
  }
  const failed = results.some((r) => r.errors > 0) || labErrors.length > 0;
  if (failed) process.exitCode = 1;
} finally {
  await browser.close();
}
