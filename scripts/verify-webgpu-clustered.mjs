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
  const baseUrl = process.env.APP_URL ?? "http://127.0.0.1:5173/";
  await page.goto(`${baseUrl}${baseUrl.includes("?") ? "&" : "?"}tier=webgpu-ultra&shortAirValidation=1&clusteredValidation=explosion`, { waitUntil: "domcontentloaded", timeout: 20_000 });
  await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active", null, { timeout: 30_000 });
  await page.locator("#sbStart").click();
  await page.keyboard.press("1");
  await page.waitForFunction(() => Number(document.querySelector("#scene")?.dataset.webGpuUltraClusteredLights ?? 0) >= 1, null, { timeout: 25_000 });
  const result = await page.locator("#scene").evaluate((canvas) => ({
    status: canvas.dataset.webGpuUltraStatus,
    backend: canvas.dataset.webGpuUltraBackend,
    lighting: canvas.dataset.webGpuUltraLighting,
    clustered: canvas.dataset.webGpuUltraClustered,
    lights: Number(canvas.dataset.webGpuUltraClusteredLights ?? 0),
    renderedFrames: Number(canvas.dataset.webGpuRenderedFrames ?? 0),
  }));
  result.errors = errors;
  console.log(JSON.stringify(result, null, 2));
  if (
    errors.length ||
    result.status !== "active" ||
    result.backend !== "WEBGPU_NATIVE" ||
    result.lighting !== "NATIVE_CLUSTERED_LIGHTING" ||
    result.clustered !== "NATIVE_CLUSTERED_1024_32_24_64" ||
    result.lights < 1 ||
    result.renderedFrames < 1
  ) {
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
