import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const base = process.env.APP_URL ?? "http://127.0.0.1:5188/";
const outDir = process.env.AB_OUT_DIR ?? path.resolve("tmp-ssgi-tileshadow-ab");
fs.mkdirSync(outDir, { recursive: true });

function buildUrl(query) {
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}${query}`;
}

async function launchBrowser() {
  return chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
    args: ["--enable-unsafe-webgpu", "--disable-gpu-sandbox", "--renderer-process-limit=1"],
  });
}

async function waitFrames(page, count) {
  const start = await page.locator("#scene").evaluate((el) => Number(el.dataset.webGpuRenderedFrames ?? 0));
  await page.waitForFunction(
    (target) => Number(document.querySelector("#scene")?.dataset.webGpuRenderedFrames ?? 0) >= target,
    start + count,
    { timeout: 45_000 },
  );
}

async function readTelemetry(page) {
  return page.locator("#scene").evaluate((el) => ({
    status: el.dataset.webGpuUltraStatus,
    backend: el.dataset.webGpuUltraBackend,
    upscaler: el.dataset.webGpuUpscaler,
    internalScale: el.dataset.webGpuUltraInternalScale,
    ssgi: el.dataset.webGpuUltraSsgi,
    tileShadow: el.dataset.webGpuUltraTileShadow,
    shadowRes: el.dataset.webGpuUltraShadowRes,
    aoMode: el.dataset.environmentAoMode,
    shadowMode: el.dataset.environmentShadowMode,
    renderedFrames: Number(el.dataset.webGpuRenderedFrames ?? 0),
    gpuFrameMs: Number(el.dataset.gpuFrameMs ?? 0),
    gpuFroxelMs: Number(el.dataset.gpuFroxelMs ?? 0),
    gpuHizMs: Number(el.dataset.gpuHizMs ?? 0),
    gpuParticlesMs: Number(el.dataset.gpuParticlesMs ?? 0),
    gpuFps: Number(el.dataset.gpuFps ?? 0),
    aurora: el.dataset.auroraEnvironment,
  }));
}

async function frameFlagshipCloseup(page) {
  // Switch to Ship view (key 1), orbit slightly toward the sunlit starboard-bow 3/4 side, and zoom closer.
  await page.keyboard.press("1");
  await page.waitForTimeout(250);
  await page.mouse.move(640, 360);
  await page.mouse.down();
  await page.mouse.move(860, 410, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(100);
  for (let i = 0; i < 8; i++) {
    await page.mouse.wheel(0, -180);
    await page.waitForTimeout(50);
  }
  await page.evaluate(() => {
    const closeProf = document.querySelector("#gpuProfClose");
    closeProf?.click?.();
    const left = document.querySelector("#leftRailCollapseBtn");
    const right = document.querySelector("#rightRailCollapseBtn");
    left?.click?.();
    right?.click?.();
    const hud = document.querySelector("#hudRoot");
    if (hud) hud.style.visibility = "hidden";
    const prof = document.querySelector("#gpuProfilerOverlay");
    if (prof) prof.hidden = true;
  });
}

async function captureState(browser, config) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(err.message));

  try {
    const query = `tier=webgpu-ultra&ssgi=${config.ssgi}&tileShadow=${config.tileShadow}&gpuStats=on${config.extra ? "&" + config.extra : ""}`;
    await page.goto(buildUrl(query), { waitUntil: "domcontentloaded", timeout: 25_000 });
    await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active", null, { timeout: 35_000 });

    if (config.aurora) {
      await page.locator("#sbAuroraEnvironment").check();
    }
    if (config.ship === "cg57") {
      const opt = await page.locator("#sbShip option").evaluateAll((opts) =>
        opts.find((o) => o.textContent?.includes("CG-57"))?.value,
      );
      if (opt) await page.locator("#sbShip").selectOption(opt);
    }

    await page.locator("#sbStart").click();
    if (config.aurora) {
      await page.waitForFunction(() => document.querySelector("#scene")?.dataset.auroraEnvironment === "true", null, { timeout: 25_000 });
    }

    await waitFrames(page, config.warmupFrames ?? 18);

    if (config.combatDelayMs) {
      await page.waitForTimeout(config.combatDelayMs);
    }
    if (config.pause) {
      await page.keyboard.press("Space");
      await page.waitForTimeout(100);
    }

    const beforeHide = await readTelemetry(page);
    await frameFlagshipCloseup(page);
    await waitFrames(page, 18);

    const pngBuffer = await page.locator("#scene").screenshot();
    const afterShot = await readTelemetry(page);

    if (config.outFile) {
      fs.writeFileSync(path.join(outDir, config.outFile), pngBuffer);
    }

    return {
      label: config.label,
      buffer: pngBuffer,
      telemetry: { ...afterShot, gpuFrameMs: afterShot.gpuFrameMs || beforeHide.gpuFrameMs, gpuFps: afterShot.gpuFps || beforeHide.gpuFps },
      errors,
    };
  } finally {
    await page.close();
  }
}

async function composeImagesAndMetrics(browser, { daylight, combat, aurora }) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    const toDataUrl = (buf) => `data:image/png;base64,${buf.toString("base64")}`;

    const daylightResult = await page.evaluate(async (items) => {
      const load = (src) => new Promise((res, rej) => {
        const img = new Image();
        img.onload = () => res(img);
        img.onerror = rej;
        img.src = src;
      });
      const imgs = await Promise.all(items.map((it) => load(it.dataUrl)));
      const w = imgs[0].width;
      const h = imgs[0].height;

      // Pixel stats vs baseline (index 0)
      const getPixels = (img) => {
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d");
        ctx.drawImage(img, 0, 0);
        return ctx.getImageData(0, 0, w, h).data;
      };
      const px = imgs.map(getPixels);
      const basePx = px[0];
      const stats = px.map((data, idx) => {
        let lumaSum = 0;
        let diffSum = 0;
        let changed = 0;
        const n = w * h;
        for (let i = 0; i < data.length; i += 4) {
          const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
          lumaSum += lum;
          const d = (Math.abs(data[i] - basePx[i]) + Math.abs(data[i + 1] - basePx[i + 1]) + Math.abs(data[i + 2] - basePx[i + 2])) / 3;
          diffSum += d;
          if (d >= 4) changed++;
        }
        return {
          label: items[idx].label,
          meanLuma: Number((lumaSum / n).toFixed(2)),
          meanAbsDiffVsBase: Number((diffSum / n).toFixed(2)),
          pctChangedGe4: Number(((changed / n) * 100).toFixed(2)),
        };
      });

      // 2x2 grid
      const grid = document.createElement("canvas");
      grid.width = w * 2;
      grid.height = h * 2;
      const gctx = grid.getContext("2d");
      imgs.forEach((img, idx) => {
        const gx = (idx % 2) * w;
        const gy = Math.floor(idx / 2) * h;
        gctx.drawImage(img, gx, gy);
        gctx.fillStyle = "rgba(4,12,20,0.76)";
        gctx.fillRect(gx + 12, gy + 12, 430, 42);
        gctx.fillStyle = "#7be8ff";
        gctx.font = "bold 20px monospace";
        gctx.fillText(items[idx].title, gx + 22, gy + 40);
      });

      // 2x zoomed crops (center ship superstructure & hull/waterline bounce)
      const cropX = Math.round(w * 0.26);
      const cropY = Math.round(h * 0.22);
      const cropW = Math.round(w * 0.48);
      const cropH = Math.round(h * 0.50);
      const scale = 2;
      const cw = cropW * scale;
      const ch = cropH * scale;
      const cropCanvas = document.createElement("canvas");
      cropCanvas.width = cw * 2;
      cropCanvas.height = ch * 2;
      const cctx = cropCanvas.getContext("2d");
      cctx.imageSmoothingEnabled = false;
      imgs.forEach((img, idx) => {
        const gx = (idx % 2) * cw;
        const gy = Math.floor(idx / 2) * ch;
        cctx.drawImage(img, cropX, cropY, cropW, cropH, gx, gy, cw, ch);
        cctx.fillStyle = "rgba(4,12,20,0.78)";
        cctx.fillRect(gx + 12, gy + 12, 470, 42);
        cctx.fillStyle = "#7be8ff";
        cctx.font = "bold 20px monospace";
        cctx.fillText(`${items[idx].title} [2x]`, gx + 22, gy + 40);
      });

      return {
        stats,
        gridPng: grid.toDataURL("image/png").split(",")[1],
        cropPng: cropCanvas.toDataURL("image/png").split(",")[1],
      };
    }, daylight.map((d) => ({
      label: d.label,
      title: `${d.label.toUpperCase()} (${d.telemetry.gpuFrameMs.toFixed(1)}ms / ${d.telemetry.gpuFps.toFixed(0)}fps)`,
      dataUrl: toDataUrl(d.buffer),
    })));

    fs.writeFileSync(path.join(outDir, "ab-daylight-4way.png"), Buffer.from(daylightResult.gridPng, "base64"));
    fs.writeFileSync(path.join(outDir, "ab-daylight-crops-2x.png"), Buffer.from(daylightResult.cropPng, "base64"));

    const stitchPair = async (pair, fileName) => {
      const result = await page.evaluate(async (items) => {
        const load = (src) => new Promise((res, rej) => {
          const img = new Image();
          img.onload = () => res(img);
          img.onerror = rej;
          img.src = src;
        });
        const imgs = await Promise.all(items.map((it) => load(it.dataUrl)));
        const w = imgs[0].width;
        const h = imgs[0].height;
        const canvas = document.createElement("canvas");
        canvas.width = w * 2;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        imgs.forEach((img, idx) => {
          const gx = idx * w;
          ctx.drawImage(img, gx, 0);
          ctx.fillStyle = "rgba(4,12,20,0.78)";
          ctx.fillRect(gx + 12, 12, 460, 42);
          ctx.fillStyle = "#7be8ff";
          ctx.font = "bold 20px monospace";
          ctx.fillText(items[idx].title, gx + 22, 40);
        });
        // Stats
        const sample = (img) => {
          const c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          const k = c.getContext("2d");
          k.drawImage(img, 0, 0);
          return k.getImageData(0, 0, w, h).data;
        };
        const a = sample(imgs[0]);
        const b = sample(imgs[1]);
        let lumaA = 0, lumaB = 0, diff = 0, clippedB = 0;
        const n = w * h;
        for (let i = 0; i < a.length; i += 4) {
          lumaA += 0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2];
          lumaB += 0.2126 * b[i] + 0.7152 * b[i + 1] + 0.0722 * b[i + 2];
          if (b[i] >= 253 && b[i + 1] >= 253 && b[i + 2] >= 253) clippedB++;
          diff += (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3;
        }
        return {
          png: canvas.toDataURL("image/png").split(",")[1],
          meanLumaBaseline: Number((lumaA / n).toFixed(2)),
          meanLumaFull: Number((lumaB / n).toFixed(2)),
          meanAbsDiff: Number((diff / n).toFixed(2)),
          pctClippedWhiteFull: Number(((clippedB / n) * 100).toFixed(3)),
        };
      }, pair.map((p) => ({
        title: `${p.label.toUpperCase()} (${p.telemetry.gpuFrameMs.toFixed(1)}ms / ${p.telemetry.gpuFps.toFixed(0)}fps)`,
        dataUrl: toDataUrl(p.buffer),
      })));
      fs.writeFileSync(path.join(outDir, fileName), Buffer.from(result.png, "base64"));
      return {
        meanLumaBaseline: result.meanLumaBaseline,
        meanLumaFull: result.meanLumaFull,
        meanAbsDiff: result.meanAbsDiff,
        pctClippedWhiteFull: result.pctClippedWhiteFull,
      };
    };

    const combatStats = await stitchPair(combat, "ab-combat-baseline-vs-full.png");
    const auroraStats = await stitchPair(aurora, "ab-aurora-night.png");

    return { daylightStats: daylightResult.stats, combatStats, auroraStats };
  } finally {
    await page.close();
  }
}

async function testUpscalersAndRuntimeToggles(browser) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(err.message));

  try {
    await page.goto(buildUrl("tier=webgpu-ultra&ssgi=on&tileShadow=on&gpuStats=on"), { waitUntil: "domcontentloaded", timeout: 25_000 });
    await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active", null, { timeout: 35_000 });
    await page.locator("#sbStart").click();
    await waitFrames(page, 12);

    const upscalerResults = {};
    for (const mode of ["traa", "taau", "fsr1"]) {
      await page.locator(`#gpuProfUpscalers [data-upscaler="${mode}"]`).click();
      await waitFrames(page, 10);
      upscalerResults[mode] = await readTelemetry(page);
    }

    // Toggle SSGI and TileShadow via GPU Profiler HUD buttons
    await page.locator("#gpuProfSsgiBtn").click();
    await waitFrames(page, 6);
    const ssgiOff = await readTelemetry(page);

    await page.locator("#gpuProfShadowBtn").click();
    await waitFrames(page, 6);
    const bothOff = await readTelemetry(page);

    await page.locator("#gpuProfSsgiBtn").click();
    await page.locator("#gpuProfShadowBtn").click();
    await waitFrames(page, 6);
    const bothOnAgain = await readTelemetry(page);

    // Check Settings modal checkboxes sync
    const cfgChecked = await page.evaluate(() => ({
      ssgi: document.querySelector("#cfgSsgi")?.checked,
      tileShadow: document.querySelector("#cfgTileShadow")?.checked,
    }));

    return { upscalerResults, ssgiOff, bothOff, bothOnAgain, cfgChecked, errors };
  } finally {
    await page.close();
  }
}

const browser = await launchBrowser();
try {
  // 1. Daylight Flagship 4-way A/B
  const daylight = [];
  for (const cfg of [
    { label: "baseline", ssgi: "off", tileShadow: "off", pause: true, outFile: "daylight-baseline.png" },
    { label: "tileShadow", ssgi: "off", tileShadow: "on", pause: true, outFile: "daylight-tileshadow.png" },
    { label: "ssgi", ssgi: "on", tileShadow: "off", pause: true, outFile: "daylight-ssgi.png" },
    { label: "full", ssgi: "on", tileShadow: "on", pause: true, outFile: "daylight-full.png" },
  ]) {
    daylight.push(await captureState(browser, cfg));
  }

  // 2. Combat Launch / Fire Glow (baseline vs full)
  const combat = [
    await captureState(browser, { label: "combat-baseline", ssgi: "off", tileShadow: "off", combatDelayMs: 2800, pause: false, outFile: "combat-baseline.png" }),
    await captureState(browser, { label: "combat-full", ssgi: "on", tileShadow: "on", combatDelayMs: 2800, pause: false, outFile: "combat-full.png" }),
  ];

  // 3. Aurora Night (baseline vs full)
  const aurora = [
    await captureState(browser, { label: "aurora-baseline", ssgi: "off", tileShadow: "off", aurora: true, ship: "cg57", pause: true, outFile: "aurora-baseline.png" }),
    await captureState(browser, { label: "aurora-full", ssgi: "on", tileShadow: "on", aurora: true, ship: "cg57", pause: true, outFile: "aurora-full.png" }),
  ];

  const visualMetrics = await composeImagesAndMetrics(browser, { daylight, combat, aurora });
  const toggles = await testUpscalersAndRuntimeToggles(browser);

  const allErrors = [
    ...daylight.flatMap((d) => d.errors.map((e) => `[${d.label}] ${e}`)),
    ...combat.flatMap((d) => d.errors.map((e) => `[${d.label}] ${e}`)),
    ...aurora.flatMap((d) => d.errors.map((e) => `[${d.label}] ${e}`)),
    ...toggles.errors.map((e) => `[toggles] ${e}`),
  ];

  const summary = {
    outDir,
    daylight: daylight.map((d) => ({ label: d.label, telemetry: d.telemetry })),
    combat: combat.map((d) => ({ label: d.label, telemetry: d.telemetry })),
    aurora: aurora.map((d) => ({ label: d.label, telemetry: d.telemetry })),
    visualMetrics,
    upscalerMatrix: Object.fromEntries(
      Object.entries(toggles.upscalerResults).map(([k, v]) => [k, { upscaler: v.upscaler, scale: v.internalScale, ssgi: v.ssgi, tileShadow: v.tileShadow, frameMs: v.gpuFrameMs }]),
    ),
    runtimeToggles: {
      ssgiOff: toggles.ssgiOff.ssgi,
      bothOff: { ssgi: toggles.bothOff.ssgi, tileShadow: toggles.bothOff.tileShadow, shadowRes: toggles.bothOff.shadowRes },
      bothOnAgain: { ssgi: toggles.bothOnAgain.ssgi, tileShadow: toggles.bothOnAgain.tileShadow, shadowRes: toggles.bothOnAgain.shadowRes },
      cfgChecked: toggles.cfgChecked,
    },
    errors: allErrors,
  };
  console.log(JSON.stringify(summary, null, 2));

  const ok =
    allErrors.length === 0 &&
    daylight[0].telemetry.ssgi === "GTAO_FALLBACK" &&
    daylight[0].telemetry.tileShadow === "SINGLE_2048" &&
    daylight[3].telemetry.ssgi === "SSGI_RECURRENT_0.5X" &&
    daylight[3].telemetry.tileShadow === "TILE_2X2_4096_FOLLOW" &&
    daylight[3].telemetry.shadowRes === "4096x4096" &&
    toggles.ssgiOff.ssgi === "GTAO_FALLBACK" &&
    toggles.bothOff.tileShadow === "SINGLE_2048" &&
    toggles.bothOnAgain.ssgi === "SSGI_RECURRENT_0.5X" &&
    toggles.bothOnAgain.tileShadow === "TILE_2X2_4096_FOLLOW" &&
    toggles.cfgChecked.ssgi === true &&
    toggles.cfgChecked.tileShadow === true &&
    visualMetrics.auroraStats.pctClippedWhiteFull < 5.0;

  if (!ok) process.exitCode = 1;
} finally {
  await browser.close();
}
