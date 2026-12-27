import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const base = process.env.APP_URL ?? "http://127.0.0.1:5188/";
const outDir =
  process.env.AB_OUT_DIR ??
  "C:/Users/AI-Center-A01/.gemini/antigravity/brain/1dd7f15e-5c79-4f16-a166-383be3e832b9/scratch";
fs.mkdirSync(outDir, { recursive: true });

function originUrl(pathname) {
  return `${new URL(base).origin}${pathname}`;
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
    epicRiskAccepted: el.dataset.webGpuEpicRiskAccepted ?? "",
    epicRiskGate: el.dataset.webGpuEpicRiskGate ?? "",
    epicWarnings: el.dataset.webGpuEpicWarnings ?? "",
    cloudDetail: el.dataset.webGpuUltraCloudDetail ?? "",
    cloudVolume: el.dataset.webGpuUltraCloudVolume ?? "",
    clouds: Number(el.dataset.environmentCloudCount ?? 0),
    ssgi: el.dataset.webGpuUltraSsgi ?? "",
    tileShadow: el.dataset.webGpuUltraTileShadow ?? "",
    shadowRes: el.dataset.webGpuUltraShadowRes ?? "",
    froxel: el.dataset.webGpuUltraFroxel ?? "",
    ocean: el.dataset.webGpuUltraOcean ?? "",
    waterRefl: el.dataset.webGpuUltraWaterRefl ?? "",
    particles: el.dataset.webGpuParticles ?? "",
    celestialSky: el.dataset.webGpuUltraCelestialSky ?? "",
    frameMs: Number(el.dataset.gpuFrameMs ?? 0),
    fps: Number(el.dataset.gpuFps ?? 0),
  }));
}

async function computeMeanDiff(page, b64A, b64B) {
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
    { a: b64A, b: b64B },
  );
}

async function buildContactSheet(page, items) {
  const cols = 3;
  const rows = 2;
  const cellW = 640;
  const cellH = 360;
  const b64List = items.map((item) => ({
    label: item.label,
    src: `data:image/png;base64,${item.buffer.toString("base64")}`,
  }));
  const dataUrl = await page.evaluate(
    async ({ list, cols, rows, cellW, cellH }) => {
      const headerH = 44;
      const labelH = 26;
      const canvas = document.createElement("canvas");
      canvas.width = cols * cellW;
      canvas.height = headerH + rows * (cellH + labelH);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#08121b";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#ffd88a";
      ctx.font = "bold 18px monospace";
      ctx.fillText(
        "EPIC • NORTH ATLANTIC OBSERVATORY — 4K SKY / 8K SHADOW / 128² 3-CASCADE FFT / 0.75x SSGI+SSR+REFL / 262K",
        14,
        28,
      );
      for (let i = 0; i < list.length; i++) {
        const img = new Image();
        await new Promise((res, rej) => {
          img.onload = res;
          img.onerror = rej;
          img.src = list[i].src;
        });
        const x = (i % cols) * cellW;
        const y = headerH + Math.floor(i / cols) * (cellH + labelH);
        ctx.drawImage(img, x, y, cellW, cellH);
        ctx.fillStyle = "rgba(8, 18, 28, 0.94)";
        ctx.fillRect(x, y + cellH, cellW, labelH);
        ctx.strokeStyle = "rgba(255, 216, 138, 0.35)";
        ctx.strokeRect(x + 0.5, y + cellH + 0.5, cellW - 1, labelH - 1);
        ctx.fillStyle = "#ffe6ad";
        ctx.font = "600 12px monospace";
        ctx.fillText(list[i].label, x + 8, y + cellH + 17);
      }
      return canvas.toDataURL("image/png");
    },
    { list: b64List, cols, rows, cellW, cellH },
  );
  return Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ""), "base64");
}

async function frameHeroHorizon(page) {
  await page.keyboard.press("1");
  await page.waitForTimeout(250);
  await page.mouse.move(640, 360);
  await page.mouse.down({ button: "left" });
  await page.mouse.move(480, 345, { steps: 10 });
  await page.mouse.up({ button: "left" });
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(600);
}

const errors = [];
const browser = await launchBrowser();
try {
  // ==================== PASS A: WEBGPU ULTRA BASELINE ====================
  const pageUltra = await browser.newPage({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  pageUltra.on("console", (m) => { if (m.type() === "error") errors.push(`[ultra] ${m.text()}`); });
  pageUltra.on("pageerror", (e) => errors.push(`[ultra] ${e.message}`));

  await pageUltra.goto(
    originUrl("/?tier=webgpu-ultra&ssgi=on&tileShadow=on&timeCycleDemo=1"),
    { waitUntil: "domcontentloaded", timeout: 30_000 },
  );
  await pageUltra.waitForFunction(
    () => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active",
    null,
    { timeout: 45_000 },
  );
  await pageUltra.locator("#sbStart").click();
  await pageUltra.evaluate(() => {
    document.querySelector("#gpuProfClose")?.click?.();
    window.__setTimeOfDay?.(12.0, 0);
  });
  await pageUltra.keyboard.press("h");
  await pageUltra.waitForTimeout(2300);
  await pageUltra.keyboard.press("Space");
  await frameHeroHorizon(pageUltra);
  await pageUltra.waitForTimeout(600);
  const tUltra = await readTelemetry(pageUltra);
  const sUltraNoon = await pageUltra.screenshot();
  fs.writeFileSync(path.join(outDir, "epic-01-ultra-noon.png"), sUltraNoon);
  await pageUltra.close();

  // ==================== PASS B0 + B: RISK GATE -> EPIC • NORTH ATLANTIC OBSERVATORY ====================
  const pageEpic = await browser.newPage({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  pageEpic.on("console", (m) => { if (m.type() === "error") errors.push(`[epic] ${m.text()}`); });
  pageEpic.on("pageerror", (e) => errors.push(`[epic] ${e.message}`));

  await pageEpic.goto(
    originUrl("/?tier=webgpu-epic&timeCycleDemo=1"),
    { waitUntil: "domcontentloaded", timeout: 35_000 },
  );
  await pageEpic.waitForFunction(
    () => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active",
    null,
    { timeout: 60_000 },
  );
  await pageEpic.waitForSelector("#epicRiskGateModal", { state: "visible", timeout: 10_000 });
  const tGate = await readTelemetry(pageEpic);
  assert.equal(tGate.epicStatus, "off", "EPIC must NOT activate silently without risk checkbox confirmation");
  assert.equal(tGate.epicRiskGate, "pending", "webGpuEpicRiskGate must be pending before confirmation");
  assert.equal(await pageEpic.locator("#epicGateConfirmBtn").isDisabled(), true, "Confirm button must be disabled until risk checkbox is checked");

  await pageEpic.locator("#epicGateAcceptRisk").check();
  assert.equal(await pageEpic.locator("#epicGateConfirmBtn").isDisabled(), false, "Confirm button must enable after checking risk checkbox");

  await Promise.all([
    pageEpic.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 30_000 }),
    pageEpic.locator("#epicGateConfirmBtn").click(),
  ]);
  await pageEpic.waitForFunction(
    () => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active" && document.querySelector("#scene")?.dataset.webGpuEpicObservatory === "active",
    null,
    { timeout: 60_000 },
  );
  assert.equal(await pageEpic.locator("#sbWebGpuEpicAcceptRisk").isChecked(), true, "Start briefing EPIC risk checkbox must persist checked after reload");
  await pageEpic.locator("#sbStart").click();
  await pageEpic.evaluate(() => {
    document.querySelector("#gpuProfClose")?.click?.();
    window.__setTimeOfDay?.(12.0, 0);
  });
  await pageEpic.keyboard.press("h");
  await pageEpic.waitForTimeout(2300);
  await pageEpic.keyboard.press("Space");
  await frameHeroHorizon(pageEpic);
  await pageEpic.waitForTimeout(900);

  const tEpicNoon = await readTelemetry(pageEpic);
  const sEpicNoon = await pageEpic.screenshot();
  fs.writeFileSync(path.join(outDir, "epic-02-epic-noon.png"), sEpicNoon);

  const noonDiff = await computeMeanDiff(
    pageEpic,
    sUltraNoon.toString("base64"),
    sEpicNoon.toString("base64"),
  );

  // Shot 3: EPIC Dusk 18:36 (0.75x 5-tap planar reflection)
  await pageEpic.evaluate(() => window.__setTimeOfDay?.(18.6, 0));
  await pageEpic.waitForTimeout(950);
  const tEpicDusk = await readTelemetry(pageEpic);
  const sEpicDusk = await pageEpic.screenshot();
  fs.writeFileSync(path.join(outDir, "epic-03-epic-dusk.png"), sEpicDusk);

  // Shot 4: EPIC Midnight 00:30 + Feathered Volumetric Searchlight ON + Dual-Curtain Aurora
  await pageEpic.evaluate(() => {
    window.__setTimeOfDay?.(0.5, 0);
    window.__setShipSearchlight?.(true);
  });
  await pageEpic.waitForTimeout(1000);
  const tEpicMid = await readTelemetry(pageEpic);
  const sEpicMid = await pageEpic.screenshot();
  fs.writeFileSync(path.join(outDir, "epic-04-epic-midnight-beam.png"), sEpicMid);

  // Shot 5: EPIC 4K Milky Way Zenith (4-point spikes, M31/M42/Double Cluster, dual aurora)
  await pageEpic.evaluate(() => window.__setShipSearchlight?.(false));
  await pageEpic.mouse.move(640, 560);
  await pageEpic.mouse.down({ button: "left" });
  await pageEpic.mouse.move(640, 130, { steps: 14 });
  await pageEpic.mouse.up({ button: "left" });
  await pageEpic.waitForTimeout(200);
  await pageEpic.mouse.move(640, 540);
  await pageEpic.mouse.down({ button: "left" });
  await pageEpic.mouse.move(640, 160, { steps: 10 });
  await pageEpic.mouse.up({ button: "left" });
  await pageEpic.waitForTimeout(1000);
  const sEpicSky = await pageEpic.screenshot();
  fs.writeFileSync(path.join(outDir, "epic-05-epic-4k-milkyway.png"), sEpicSky);

  // Shot 6: Restore UI + open GPU Profiler showing EPIC • OBSERVATORY badge
  await pageEpic.keyboard.press("h");
  await pageEpic.keyboard.press("1");
  await pageEpic.evaluate(() => window.__setTimeOfDay?.(16.0, 0));
  await pageEpic.waitForTimeout(500);
  await pageEpic.keyboard.press("p");
  await pageEpic.waitForTimeout(600);
  const sEpicProf = await pageEpic.screenshot();
  fs.writeFileSync(path.join(outDir, "epic-06-epic-profiler.png"), sEpicProf);

  const profTitle = await pageEpic.locator("#gpuProfTitle").textContent();

  const sheet = await buildContactSheet(pageEpic, [
    { label: `1 ULTRA NOON 12:00 | ${tUltra.shadowRes} ${tUltra.clouds}cl ${tUltra.frameMs.toFixed(1)}ms`, buffer: sUltraNoon },
    { label: `2 EPIC NOON 12:00 | ${tEpicNoon.shadowRes} ${tEpicNoon.clouds}cl diff=${noonDiff.toFixed(1)}`, buffer: sEpicNoon },
    { label: `3 EPIC DUSK 18:36 | ${tEpicDusk.waterRefl} ${tEpicDusk.frameMs.toFixed(1)}ms`, buffer: sEpicDusk },
    { label: `4 EPIC MIDNIGHT + FEATHERED BEAM | DUAL AURORA`, buffer: sEpicMid },
    { label: `5 EPIC 4K MILKY WAY | SPIKES + M31/M42/DOUBLE CLUSTER`, buffer: sEpicSky },
    { label: `6 EPIC PROFILER | ${profTitle}`, buffer: sEpicProf },
  ]);
  fs.writeFileSync(path.join(outDir, "epic_observatory_contact_sheet.png"), sheet);

  assert.equal(tEpicNoon.status, "active", "EPIC must boot active");
  assert.equal(tEpicNoon.epicStatus, "active", "webGpuEpicObservatory must be active");
  assert.equal(tEpicNoon.epicRiskAccepted, "true", "webGpuEpicRiskAccepted must be true after confirmation");
  assert.equal(tEpicNoon.epicRiskGate, "clear", "webGpuEpicRiskGate must be clear after confirmation");
  assert.equal(tEpicNoon.cloudDetail, "STORAGE_FBM_256_ZERO_READBACK");
  assert.equal(tEpicNoon.cloudVolume, "STORAGE3D_128X48X128_ZERO_READBACK");
  assert.equal(tEpicNoon.clouds, 24, `Expected 24 volumetric clouds in EPIC, got ${tEpicNoon.clouds}`);
  assert.equal(tEpicNoon.shadowRes, "8192x8192", `Expected 8192x8192 shadow, got ${tEpicNoon.shadowRes}`);
  assert.equal(tEpicNoon.tileShadow, "TILE_4X4_8192_FOLLOW");
  assert.equal(tEpicNoon.froxel, "STORAGE3D_160X90X64_32_LIGHT");
  assert.equal(tEpicNoon.ocean, "FFT_16X128_3CASCADE_TSL_ZERO_READBACK");
  assert.equal(tEpicNoon.waterRefl, "PLANAR_0.75X_5TAP_SKY_LUT");
  assert.equal(tEpicNoon.particles, "STORAGE_262144_ZERO_READBACK");
  assert.equal(tEpicNoon.celestialSky, "COMPUTE_CELESTIAL_4096X2048_EPIC_OBSERVATORY_ZERO_READBACK");
  assert(profTitle?.includes("EPIC"), `Expected EPIC profiler badge, got ${profTitle}`);
  assert.equal(errors.length, 0, `Console/WebGPU errors: ${errors.join(" | ")}`);

  console.log(
    JSON.stringify(
      {
        ok: true,
        outDir,
        ultraFrameMs: tUltra.frameMs,
        epicFrameMs: tEpicNoon.frameMs,
        noonDiff: Number(noonDiff.toFixed(2)),
        epicTelemetry: tEpicNoon,
        profilerTitle: profTitle,
        consoleErrors: 0,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
