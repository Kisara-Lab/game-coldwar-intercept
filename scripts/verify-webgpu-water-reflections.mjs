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
    status: el.dataset.webGpuUltraStatus,
    ocean: el.dataset.webGpuUltraOcean ?? "",
    waterRefl: el.dataset.webGpuUltraWaterRefl ?? "",
    hour: Number(el.dataset.timeOfDayHour ?? 0),
    frameMs: Number(el.dataset.gpuFrameMs ?? 0),
    fps: Number(el.dataset.gpuFps ?? 0),
  }));
}

async function computeWaterBandDiff(page, b64A, b64B) {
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
      // Sample lower water foreground band beneath cruiser hull (y = 55%..95%)
      const yStart = Math.floor(h * 0.55);
      const yHeight = Math.floor(h * 0.4);
      const dA = ctxA.getImageData(0, yStart, w, yHeight).data;
      const dB = ctxB.getImageData(0, yStart, w, yHeight).data;
      let sum = 0;
      for (let i = 0; i < dA.length; i += 4) {
        sum +=
          Math.abs(dA[i] - dB[i]) +
          Math.abs(dA[i + 1] - dB[i + 1]) +
          Math.abs(dA[i + 2] - dB[i + 2]);
      }
      return sum / (w * yHeight * 3);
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
      ctx.fillStyle = "#eaf6ff";
      ctx.font = "bold 18px monospace";
      ctx.fillText(
        "WEBGPU ULTRA — HYBRID WATER REFLECTIONS (0.5x PLANAR REFLECTOR + HDR SKY-VIEW LUT + DUAL FFT)",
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
        ctx.strokeStyle = "rgba(98, 200, 255, 0.35)";
        ctx.strokeRect(x + 0.5, y + cellH + 0.5, cellW - 1, labelH - 1);
        ctx.fillStyle = "#a3e4ff";
        ctx.font = "600 13px monospace";
        ctx.fillText(list[i].label, x + 8, y + cellH + 17);
      }
      return canvas.toDataURL("image/png");
    },
    { list: b64List, cols, rows, cellW, cellH },
  );
  return Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ""), "base64");
}

const browser = await launchBrowser();
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  const errors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(err.message));

  await page.goto(
    originUrl("/?tier=webgpu-ultra&ssgi=on&tileShadow=on&timeCycleDemo=1"),
    { waitUntil: "domcontentloaded", timeout: 25_000 },
  );
  await page.waitForFunction(
    () => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active",
    null,
    { timeout: 35_000 },
  );
  await page.locator("#sbStart").click();

  // Hide UI for unobstructed scenic water framing & pause sim motion slightly after start so A/B matches tightly
  await page.evaluate(() => {
    document.querySelector("#gpuProfClose")?.click?.();
  });
  await page.keyboard.press("h");
  await page.waitForTimeout(2400);

  // Frame low 3/4 scenic angle showcasing hull, superstructure, masts, sky horizon & foreground reflection band
  await page.keyboard.press("1");
  await page.waitForTimeout(250);
  await page.mouse.move(640, 360);
  await page.mouse.down({ button: "left" });
  await page.mouse.move(480, 345, { steps: 10 });
  await page.mouse.up({ button: "left" });
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(550);

  // Freeze time & sim to keep ship pose identical for crisp A/B comparison
  await page.keyboard.press("Space");
  await page.waitForTimeout(200);

  // Shot 1: Dusk 18:36 — Planar Reflections OFF (Sky-View LUT only)
  await page.evaluate(() => {
    window.__setTimeOfDay?.(18.6, 0);
    window.__setShipSearchlight?.(false);
    window.__setWaterReflections?.(false);
  });
  await page.waitForTimeout(800);
  const tOff = await readTelemetry(page);
  const sOff = await page.screenshot();
  fs.writeFileSync(path.join(outDir, "water-01-dusk-off.png"), sOff);

  // Shot 2: Dusk 18:36 — Planar Reflections ON (0.5x Reflector + Sky-View LUT)
  await page.evaluate(() => {
    window.__setWaterReflections?.(true);
  });
  await page.waitForTimeout(850);
  const tOn = await readTelemetry(page);
  const sOn = await page.screenshot();
  fs.writeFileSync(path.join(outDir, "water-02-dusk-on.png"), sOn);

  const waterBandDiff = await computeWaterBandDiff(
    page,
    sOff.toString("base64"),
    sOn.toString("base64"),
  );

  // Shot 3: Noon 12:00 — Planar ON
  await page.evaluate(() => {
    window.__setTimeOfDay?.(12.0, 0);
  });
  await page.waitForTimeout(750);
  const tNoon = await readTelemetry(page);
  const sNoon = await page.screenshot();
  fs.writeFileSync(path.join(outDir, "water-03-noon.png"), sNoon);

  // Shot 4: Golden 16:45 — Planar ON
  await page.evaluate(() => {
    window.__setTimeOfDay?.(16.75, 0);
  });
  await page.waitForTimeout(750);
  const tGolden = await readTelemetry(page);
  const sGolden = await page.screenshot();
  fs.writeFileSync(path.join(outDir, "water-04-golden.png"), sGolden);

  // Shot 5: Blue Hour 19:45 — Planar ON
  await page.evaluate(() => {
    window.__setTimeOfDay?.(19.75, 0);
  });
  await page.waitForTimeout(750);
  const tBlue = await readTelemetry(page);
  const sBlue = await page.screenshot();
  fs.writeFileSync(path.join(outDir, "water-05-bluehour.png"), sBlue);

  // Shot 6: Midnight 00:30 — Planar ON + Searchlight ON
  await page.evaluate(() => {
    window.__setTimeOfDay?.(0.5, 0);
    window.__setShipSearchlight?.(true);
  });
  await page.waitForTimeout(850);
  const tMidnight = await readTelemetry(page);
  const sMidnight = await page.screenshot();
  fs.writeFileSync(path.join(outDir, "water-06-midnight.png"), sMidnight);

  // Verify GPU Profiler overlay toggle button flips waterRefl cleanly
  await page.keyboard.press("h"); // restore UI so profiler overlay is visible
  await page.waitForTimeout(300);
  await page.keyboard.press("p");
  await page.waitForTimeout(300);
  const btn = page.locator("#gpuProfWaterReflBtn");
  const beforeLabel = await btn.textContent();
  await btn.click();
  await page.waitForTimeout(350);
  const tAfterToggleOff = await readTelemetry(page);
  const afterOffLabel = await btn.textContent();
  await btn.click();
  await page.waitForTimeout(350);
  const tAfterToggleOn = await readTelemetry(page);

  const sheet = await buildContactSheet(page, [
    { label: `1 DUSK 18:36 OFF (${tOff.waterRefl}) | ${tOff.frameMs.toFixed(1)}ms`, buffer: sOff },
    { label: `2 DUSK 18:36 ON (${tOn.waterRefl}) | diff=${waterBandDiff.toFixed(1)} ${tOn.frameMs.toFixed(1)}ms`, buffer: sOn },
    { label: `3 NOON 12:00 ON | ${tNoon.frameMs.toFixed(1)}ms`, buffer: sNoon },
    { label: `4 GOLDEN 16:45 ON | ${tGolden.frameMs.toFixed(1)}ms`, buffer: sGolden },
    { label: `5 BLUE HOUR 19:45 ON | ${tBlue.frameMs.toFixed(1)}ms`, buffer: sBlue },
    { label: `6 MIDNIGHT 00:30 ON + BEAM | ${tMidnight.frameMs.toFixed(1)}ms`, buffer: sMidnight },
  ]);
  fs.writeFileSync(path.join(outDir, "water_reflections_contact_sheet.png"), sheet);

  assert.equal(tOff.status, "active", "WebGPU Ultra must be active");
  assert.equal(tOff.ocean, "FFT_16X64_TSL_ZERO_READBACK", "Preserve FFT ocean telemetry contract");
  assert.equal(tOff.waterRefl, "SKY_LUT_ONLY", `Expected SKY_LUT_ONLY when off, got ${tOff.waterRefl}`);
  assert.equal(tOn.waterRefl, "PLANAR_0.5X_SKY_LUT", `Expected PLANAR_0.5X_SKY_LUT when on, got ${tOn.waterRefl}`);
  assert.equal(tAfterToggleOff.waterRefl, "SKY_LUT_ONLY", "Profiler button must disable planar reflections");
  assert.equal(tAfterToggleOn.waterRefl, "PLANAR_0.5X_SKY_LUT", "Profiler button must re-enable planar reflections");
  assert(
    waterBandDiff > 3.5,
    `Expected visible hull/sky reflection difference in foreground water band (>3.5), got ${waterBandDiff.toFixed(2)}`,
  );
  assert.equal(errors.length, 0, `Console/page errors: ${errors.join(" | ")}`);

  console.log(
    JSON.stringify(
      {
        ok: true,
        outDir,
        waterBandDiff: Number(waterBandDiff.toFixed(2)),
        offFrameMs: tOff.frameMs,
        onFrameMs: tOn.frameMs,
        offFps: tOff.fps,
        onFps: tOn.fps,
        profilerToggle: { beforeLabel, afterOffLabel },
        consoleErrors: 0,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
