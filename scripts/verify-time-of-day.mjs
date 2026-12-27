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
    hour: Number(el.dataset.timeOfDayHour ?? 0),
    phase: el.dataset.timeOfDayPhase ?? "",
    flowRate: Number(el.dataset.timeOfDayFlowRate ?? 0),
    sunAlt: Number(el.dataset.sunAltitudeDeg ?? 0),
    moonAlt: Number(el.dataset.moonAltitudeDeg ?? 0),
    shadowCaster: el.dataset.shadowCaster ?? "",
    dynamicSkyUpdates: Number(el.dataset.dynamicSkyUpdates ?? 0),
    dynamicIblActive: el.dataset.dynamicIblActive === "true",
    shipNocturnalFactor: Number(el.dataset.shipNocturnalFactor ?? 0),
    nightOpticalPenalty: Number(el.dataset.nightOpticalPenalty ?? 0),
    clusteredLights: Number(el.dataset.clusteredLightCount ?? el.dataset.froxelLightCount ?? 0),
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
      const w = 160;
      const h = 90;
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
        sum += Math.abs(dA[i] - dB[i]) + Math.abs(dA[i + 1] - dB[i + 1]) + Math.abs(dA[i + 2] - dB[i + 2]);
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
      ctx.fillStyle = "#eaf6ff";
      ctx.font = "bold 18px monospace";
      ctx.fillText("WEBGPU ULTRA — 24H DYNAMIC TIME-OF-DAY (COMPUTE SKY-VIEW LUT + IBL + FROXEL + SEARCHLIGHT)", 14, 28);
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
        ctx.strokeRect(x + 0.5, y + 0.5, cellW - 1, cellH + labelH - 1);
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

const KEY_HOURS = [
  { hour: 5.5, file: "tod-01.png", title: "05:30 DAWN" },
  { hour: 12.0, file: "tod-02.png", title: "12:00 NOON" },
  { hour: 16.0, file: "tod-03.png", title: "16:00 GOLDEN" },
  { hour: 18.75, file: "tod-04.png", title: "18:45 DUSK" },
  { hour: 19.75, file: "tod-05.png", title: "19:45 BLUE HR" },
  { hour: 0.5, file: "tod-06.png", title: "00:30 MIDNIGHT" },
];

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

  // Collapse side rails and GPU profiler so ship + sky + horizon are completely unobstructed
  await page.evaluate(() => {
    document.querySelector("#gpuProfClose")?.click?.();
    document.querySelector("#leftRailCollapseBtn")?.click?.();
    document.querySelector("#rightRailCollapseBtn")?.click?.();
    const hud = document.querySelector("#hudRoot");
    if (hud) hud.style.visibility = "hidden";
    const bar = document.querySelector("#todBar");
    if (bar) bar.style.visibility = "visible";
  });

  // Position a crisp 3/4 hero framing on CG-57 showing hull, superstructure, sea, and horizon sky
  await page.keyboard.press("1");
  await page.waitForTimeout(200);
  await page.mouse.move(640, 360);
  await page.mouse.down();
  await page.mouse.move(460, 330, { steps: 8 });
  await page.mouse.up();
  await page.mouse.wheel(0, 260);
  await page.waitForTimeout(250);

  const captures = [];
  const report = [];
  for (const item of KEY_HOURS) {
    await page.evaluate((h) => window.__setTimeOfDay(h, 0), item.hour);
    // Give WebGPU Compute Sky-View LUT, IBL, TileShadow, Froxel, and SSGI several frames to converge
    await page.waitForTimeout(550);
    const t = await readTelemetry(page);
    const buffer = await page.screenshot();
    fs.writeFileSync(path.join(outDir, item.file), buffer);
    captures.push({
      label: `${item.title} | sun=${t.sunAlt.toFixed(0)}° moon=${t.moonAlt.toFixed(0)}° shd=${t.shadowCaster} lights=${t.shipNocturnalFactor.toFixed(1)}`,
      buffer,
      b64: buffer.toString("base64"),
      telemetry: t,
    });
    report.push({ hour: item.hour, title: item.title, telemetry: t });
  }

  // Verify every pair of keyframe screenshots differs significantly
  let minPairDiff = Infinity;
  for (let i = 0; i < captures.length; i++) {
    for (let j = i + 1; j < captures.length; j++) {
      const diff = await computeMeanDiff(page, captures[i].b64, captures[j].b64);
      minPairDiff = Math.min(minPairDiff, diff);
    }
  }

  const sheet = await buildContactSheet(page, captures);
  fs.writeFileSync(path.join(outDir, "tod-24h-storyboard.png"), sheet);

  const noon = report.find((r) => r.hour === 12.0).telemetry;
  const golden = report.find((r) => r.hour === 16.0).telemetry;
  const midnight = report.find((r) => r.hour === 0.5).telemetry;

  // Verify continuous live flow progression at 360x
  await page.evaluate(() => window.__setTimeOfDay(16.0, 360));
  await page.waitForTimeout(1500);
  const afterFlow = await readTelemetry(page);

  assert.equal(midnight.status, "active", "WebGPU Ultra must be active");
  assert(midnight.dynamicSkyUpdates >= 6, `Expected >= 6 dynamic Sky-View LUT updates, got ${midnight.dynamicSkyUpdates}`);
  assert.equal(noon.shadowCaster, "sun", "Noon shadow caster must be sun");
  assert.equal(midnight.shadowCaster, "moon", "Midnight shadow caster must be moon");
  assert(noon.sunAlt > 30 && midnight.sunAlt < -10, `Sun altitude must span day to night (noon=${noon.sunAlt}, midnight=${midnight.sunAlt})`);
  assert(midnight.shipNocturnalFactor >= 0.9, `Expected midnight shipNocturnalFactor >= 0.9, got ${midnight.shipNocturnalFactor}`);
  assert(midnight.nightOpticalPenalty > 0 && golden.nightOpticalPenalty === 0, "Expected mild CIWS optical penalty at midnight only");
  assert(minPairDiff > 4.0, `Expected significant visual difference across all 6 hours, minPairDiff=${minPairDiff.toFixed(2)}`);
  assert(afterFlow.hour > 16.08, `Expected clock to advance at 360x, got ${afterFlow.hour}`);
  assert.equal(errors.length, 0, `Console/page errors: ${errors.join(" | ")}`);

  console.log(
    JSON.stringify(
      {
        ok: true,
        outDir,
        dynamicSkyUpdates: midnight.dynamicSkyUpdates,
        dynamicIblActive: midnight.dynamicIblActive,
        minPairDiff: Number(minPairDiff.toFixed(2)),
        flowCheck: { start: 16.0, after1_5s: afterFlow.hour },
        summary: report.map((r) => ({
          title: r.title,
          sunAlt: r.telemetry.sunAlt,
          moonAlt: r.telemetry.moonAlt,
          shadowCaster: r.telemetry.shadowCaster,
          shipLights: r.telemetry.shipNocturnalFactor,
          opticalPenalty: r.telemetry.nightOpticalPenalty,
        })),
        consoleErrors: 0,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
