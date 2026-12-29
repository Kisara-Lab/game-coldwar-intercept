import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const base = process.env.APP_URL ?? "http://127.0.0.1:5188/";
const outDir =
  process.env.AB_OUT_DIR ??
  "C:/Users/AI-Center-A01/.gemini/antigravity/brain/1dd7f15e-5c79-4f16-a166-383be3e832b9/scratch";
fs.mkdirSync(outDir, { recursive: true });

function url(query) {
  return `${new URL(base).origin}/?${query}`;
}

async function launchBrowser() {
  return chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_PATH ??
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
    args: [
      "--enable-unsafe-webgpu",
      "--disable-gpu-sandbox",
      "--renderer-process-limit=1",
    ],
  });
}

async function readTelemetry(page) {
  return page.locator("#scene").evaluate((el) => ({
    status: el.dataset.webGpuUltraStatus ?? "",
    tier: el.dataset.graphicsTier ?? "",
    epicStatus: el.dataset.webGpuEpicObservatory ?? "",
    godrays3d: el.dataset.webGpuEpicGodrays3d ?? "",
    ssrMode: el.dataset.webGpuEpicSsrMode ?? "",
    oit: el.dataset.webGpuEpicOit ?? "",
    softPt: el.dataset.webGpuSoftParticles ?? "",
    multiBounce: el.dataset.webGpuMultiBounceSsgi ?? "",
    godrayStrength: el.dataset.environmentGodRayStrength ?? "",
    epicCine: el.dataset.webGpuEpicCine ?? "",
    scale: el.dataset.webGpuUltraInternalScale ?? "",
    ssgi: el.dataset.webGpuUltraSsgi ?? "",
  }));
}

async function waitFrames(page, count = 6) {
  await page.evaluate(
    (n) =>
      new Promise((resolve) => {
        let left = n;
        const step = () => {
          if (--left <= 0) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    count,
  );
}

async function computeMeanDiff(page, bufA, bufB) {
  return page.evaluate(
    async ({ a, b }) => {
      const load = (src) =>
        new Promise((res, rej) => {
          const img = new Image();
          img.onload = () => res(img);
          img.onerror = rej;
          img.src = `data:image/png;base64,${src}`;
        });
      const [imgA, imgB] = await Promise.all([load(a), load(b)]);
      const w = 320;
      const h = 180;
      const cA = document.createElement("canvas");
      const cB = document.createElement("canvas");
      cA.width = cB.width = w;
      cA.height = cB.height = h;
      const ctxA = cA.getContext("2d");
      const ctxB = cB.getContext("2d");
      ctxA.drawImage(imgA, 0, 0, w, h);
      ctxB.drawImage(imgB, 0, 0, w, h);
      const dA = ctxA.getImageData(0, 0, w, h).data;
      const dB = ctxB.getImageData(0, 0, w, h).data;
      let sum = 0;
      for (let i = 0; i < dA.length; i += 4) {
        sum +=
          Math.abs(dA[i] - dB[i]) +
          Math.abs(dA[i + 1] - dB[i + 1]) +
          Math.abs(dA[i + 2] - dB[i + 2]);
      }
      return sum / (w * h * 3);
    },
    { a: bufA.toString("base64"), b: bufB.toString("base64") },
  );
}

async function buildGrid(page, shots) {
  const b64List = shots.map((s) => ({
    label: s.label,
    src: `data:image/png;base64,${s.buffer.toString("base64")}`,
  }));
  const dataUrl = await page.evaluate(async (list) => {
    const w = 640;
    const h = 360;
    const headerH = 44;
    const labelH = 26;
    const canvas = document.createElement("canvas");
    canvas.width = w * 2;
    canvas.height = headerH + (h + labelH) * 2;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#061119";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#ffd88a";
    ctx.font = "bold 15px monospace";
    ctx.fillText("EPIC ROUND 1 — STOCHASTIC GGX SSR / 2B-SSGI / 3D GODRAYS / OIT / SOFT PARTICLES", 14, 28);
    for (let i = 0; i < list.length; i++) {
      const img = new Image();
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = rej;
        img.src = list[i].src;
      });
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = col * w;
      const y = headerH + row * (h + labelH);
      ctx.drawImage(img, x, y, w, h);
      ctx.fillStyle = "#0d2233";
      ctx.fillRect(x, y + h, w, labelH);
      ctx.fillStyle = "#ffe6b3";
      ctx.font = "bold 11.5px monospace";
      ctx.fillText(list[i].label, x + 10, y + h + 17);
    }
    return canvas.toDataURL("image/png").split(",")[1];
  }, b64List);
  return Buffer.from(dataUrl, "base64");
}

async function hideChrome(page) {
  await page.evaluate(() => {
    const prof = document.querySelector("#gpuProfilerOverlay");
    if (prof) prof.style.visibility = "hidden";
    const hud = document.querySelector("#hudRoot");
    if (hud) hud.style.visibility = "hidden";
    const tod = document.querySelector("#todBar");
    if (tod) tod.style.visibility = "hidden";
  });
}

async function zoomAndOrbit(page, wheelSteps = 5, dragX = 0, dragY = 0) {
  await page.mouse.move(640, 360);
  if (dragX !== 0 || dragY !== 0) {
    await page.mouse.down({ button: "left" });
    await page.mouse.move(640 + dragX, 360 + dragY, { steps: 8 });
    await page.mouse.up({ button: "left" });
    await waitFrames(page, 2);
  }
  for (let i = 0; i < wheelSteps; i++) {
    await page.mouse.wheel(0, -180);
    await waitFrames(page, 1);
  }
  await waitFrames(page, 4);
}

const browser = await launchBrowser();
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(err.message));

  // Scene A: Golden-hour backlit CGN-9 with all Round 1 physics ON
  await page.goto(url("tier=webgpu-epic&epicForce=1&gpuStats=on&timeOfDayHour=17.35&timeFlowRate=0&upscaler=taau&scale=1.5"), {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  });
  await page.waitForFunction(
    () => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active",
    null,
    { timeout: 60_000 },
  );
  await waitFrames(page, 8);

  const tInit = await readTelemetry(page);
  assert.equal(tInit.tier, "webgpu-epic");
  assert.equal(tInit.godrays3d, "on");
  assert.equal(tInit.ssrMode, "STOCHASTIC_GGX_DENOISED");
  assert.equal(tInit.oit, "on");
  assert.equal(tInit.softPt, "on");
  assert.equal(tInit.multiBounce, "on");

  await page.locator("#sbStart").click();
  await waitFrames(page, 4);
  await hideChrome(page);
  await zoomAndOrbit(page, 4, 80, -16);
  await waitFrames(page, 6);
  const tOn = await readTelemetry(page);
  const bufOn = await page.locator("#scene").screenshot();

  // Panel 2: Same camera, toggle 3D Godrays -> 2D and SSR GGX -> MIRROR via Profiler buttons
  await page.evaluate(() => {
    document.querySelector("#gpuProfGodraysBtn")?.click?.();
    document.querySelector("#gpuProfSsrModeBtn")?.click?.();
  });
  await waitFrames(page, 8);
  const tOff = await readTelemetry(page);
  assert.equal(tOff.godrays3d, "off");
  assert.equal(tOff.ssrMode, "MIRROR_SSR");
  const bufOff = await page.locator("#scene").screenshot();
  const abDiff = await computeMeanDiff(page, bufOn, bufOff);

  // Panel 3: Re-enable GGX + 3D Godrays and zoom close onto bridge/radomes/launch smoke
  await page.evaluate(() => {
    document.querySelector("#gpuProfGodraysBtn")?.click?.();
    document.querySelector("#gpuProfSsrModeBtn")?.click?.();
  });
  await waitFrames(page, 4);
  await zoomAndOrbit(page, 4, -55, 10);
  await page.keyboard.press(" ");
  await waitFrames(page, 8);
  const tClose = await readTelemetry(page);
  const bufClose = await page.locator("#scene").screenshot();

  // Scene B: Midnight starry Milky Way — verify zero godray pollution
  const nightPage = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  nightPage.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`[night] ${msg.text()}`);
  });
  nightPage.on("pageerror", (err) => errors.push(`[night] ${err.message}`));
  await nightPage.goto(url("tier=webgpu-epic&epicForce=1&timeOfDayHour=0.5&timeFlowRate=0&upscaler=taau&scale=1.25"), {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  });
  await nightPage.waitForFunction(
    () => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active",
    null,
    { timeout: 60_000 },
  );
  await waitFrames(nightPage, 6);
  await nightPage.locator("#sbStart").click();
  await waitFrames(nightPage, 4);
  await hideChrome(nightPage);
  await zoomAndOrbit(nightPage, 1, 0, -90);
  await waitFrames(nightPage, 6);
  const tNight = await readTelemetry(nightPage);
  assert.equal(tNight.godrayStrength, "0.00", `Midnight godray strength must be 0.00, got ${tNight.godrayStrength}`);
  const bufNight = await nightPage.locator("#scene").screenshot();
  await nightPage.close();

  const gridBuf = await buildGrid(page, [
    { label: `A1: GOLDEN 1.5x | 3D RAY ON + GGX SSR + OIT + SOFT PT (ray=${tOn.godrayStrength})`, buffer: bufOn },
    { label: `A2: GOLDEN 1.5x | 2D RAY + MIRROR SSR (A/B diff=${abDiff.toFixed(2)})`, buffer: bufOff },
    { label: `A3: CLOSE-UP | GGX RADOME/BRIDGE + OIT/SOFT PARTICLE PLUME`, buffer: bufClose },
    { label: `B1: MIDNIGHT 1.25x | RAY=${tNight.godrayStrength} (ZERO POLLUTION CHECK)`, buffer: bufNight },
  ]);
  const gridPath = path.join(outDir, "epic-round1-physics.png");
  fs.writeFileSync(gridPath, gridBuf);

  console.log(JSON.stringify({ ok: errors.length === 0, gridPath, abDiff, errors, tOn, tOff, tClose, tNight }, null, 2));
  if (errors.length) process.exitCode = 1;
} finally {
  await browser.close();
}
