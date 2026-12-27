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
    celestialSky: el.dataset.webGpuUltraCelestialSky ?? "",
    waterRefl: el.dataset.webGpuUltraWaterRefl ?? "",
    hour: Number(el.dataset.timeOfDayHour ?? 0),
    pitchDeg: Number(el.dataset.cameraPitchDeg ?? 0),
    yawDeg: Number(el.dataset.cameraYawDeg ?? 0),
    sunAlt: Number(el.dataset.sunAltitudeDeg ?? 0),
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

async function computeUpperSkyStats(page, b64) {
  return page.evaluate(async (src) => {
    const img = await new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = rej;
      im.src = `data:image/png;base64,${src}`;
    });
    const w = 320;
    const h = 180;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0, w, h);
    const uh = Math.floor(h * 0.6);
    const d = ctx.getImageData(0, 0, w, uh).data;
    let sum = 0;
    let sumSq = 0;
    let brightPixels = 0;
    const n = w * uh;
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      sum += lum;
      sumSq += lum * lum;
      if (lum > 140) brightPixels++;
    }
    const mean = sum / n;
    const variance = Math.max(0, sumSq / n - mean * mean);
    return {
      mean: Number(mean.toFixed(2)),
      stdDev: Number(Math.sqrt(variance).toFixed(2)),
      brightPixels,
    };
  }, b64);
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
        "62°N HDR CELESTIAL SKY — 2048x1024 COMPUTE MILKY WAY + J2000 STAR CATALOG + TWILIGHT EXTINCTION",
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

  await page.evaluate(() => {
    document.querySelector("#gpuProfClose")?.click?.();
    window.__setShipSearchlight?.(false);
  });
  await page.keyboard.press("h");
  await page.waitForTimeout(2400);
  await page.keyboard.press("Space");

  // Frame clean low 3/4 horizon view for Dusk, Blue Hour, and Midnight ocean reflection
  await page.keyboard.press("1");
  await page.waitForTimeout(250);
  await page.mouse.move(640, 360);
  await page.mouse.down({ button: "left" });
  await page.mouse.move(480, 345, { steps: 10 });
  await page.mouse.up({ button: "left" });
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(500);

  // Shot 1: Dusk 18:36 (should have clean pink sky, zero premature stars)
  await page.evaluate(() => window.__setTimeOfDay?.(18.6, 0));
  await page.waitForTimeout(750);
  const tDusk = await readTelemetry(page);
  const sDusk = await page.screenshot();
  fs.writeFileSync(path.join(outDir, "sky-01-dusk.png"), sDusk);
  const duskStats = await computeUpperSkyStats(page, sDusk.toString("base64"));

  // Shot 2: Blue Hour 19:45 (1st-mag stars emerging gracefully)
  await page.evaluate(() => window.__setTimeOfDay?.(19.75, 0));
  await page.waitForTimeout(750);
  const tBlue = await readTelemetry(page);
  const sBlue = await page.screenshot();
  fs.writeFileSync(path.join(outDir, "sky-02-bluehour.png"), sBlue);

  // Shot 3: Midnight 00:30 (cruiser + starry ocean reflection + aurora)
  await page.evaluate(() => window.__setTimeOfDay?.(0.5, 0));
  await page.waitForTimeout(850);
  const tMidOcean = await readTelemetry(page);
  const sMidOcean = await page.screenshot();
  fs.writeFileSync(path.join(outDir, "sky-03-midnight-ocean.png"), sMidOcean);

  // Shot 4: Midnight 00:30 Sky-Look upward to Milky Way arch & Great Rift
  await page.mouse.move(640, 560);
  await page.mouse.down({ button: "left" });
  await page.mouse.move(640, 130, { steps: 14 });
  await page.mouse.up({ button: "left" });
  await page.waitForTimeout(200);
  await page.mouse.move(640, 540);
  await page.mouse.down({ button: "left" });
  await page.mouse.move(640, 160, { steps: 10 });
  await page.mouse.up({ button: "left" });
  await page.waitForTimeout(800);
  const tZenith = await readTelemetry(page);
  const sZenith = await page.screenshot();
  fs.writeFileSync(path.join(outDir, "sky-04-midnight-milkyway.png"), sZenith);
  const zenithStats = await computeUpperSkyStats(page, sZenith.toString("base64"));

  // Shot 6 (before moving camera): Same zenith view at 03:30 to verify sidereal rotation
  await page.evaluate(() => window.__setTimeOfDay?.(3.5, 0));
  await page.waitForTimeout(800);
  const tLate = await readTelemetry(page);
  const sLate = await page.screenshot();
  fs.writeFileSync(path.join(outDir, "sky-06-sidereal-0330.png"), sLate);
  const siderealDiff = await computeMeanDiff(
    page,
    sZenith.toString("base64"),
    sLate.toString("base64"),
  );

  // Shot 5: Midnight 00:30 looking North (~62°N Polaris + Cassiopeia/Big Dipper)
  await page.evaluate(() => window.__setTimeOfDay?.(0.5, 0));
  await page.keyboard.press("1");
  await page.waitForTimeout(350);
  await page.mouse.move(640, 480);
  await page.mouse.down({ button: "left" });
  // Rotate azimuth to look roughly due north (-Z) and tilt upward ~38°
  await page.mouse.move(545, 190, { steps: 14 });
  await page.mouse.up({ button: "left" });
  await page.waitForTimeout(800);
  const tNorth = await readTelemetry(page);
  const sNorth = await page.screenshot();
  fs.writeFileSync(path.join(outDir, "sky-05-north-pole.png"), sNorth);

  const sheet = await buildContactSheet(page, [
    { label: `1 DUSK 18:36 | sun=${tDusk.sunAlt.toFixed(1)}° bright=${duskStats.brightPixels}`, buffer: sDusk },
    { label: `2 BLUE HR 19:45 | sun=${tBlue.sunAlt.toFixed(1)}°`, buffer: sBlue },
    { label: `3 MIDNIGHT 00:30 | OCEAN REFL + STARS`, buffer: sMidOcean },
    { label: `4 MIDNIGHT ZENITH | pitch=${tZenith.pitchDeg.toFixed(0)}° std=${zenithStats.stdDev}`, buffer: sZenith },
    { label: `5 NORTH ~62°N POLARIS | yaw=${tNorth.yawDeg.toFixed(0)}° pitch=${tNorth.pitchDeg.toFixed(0)}°`, buffer: sNorth },
    { label: `6 03:30 SIDEREAL ROT | diff=${siderealDiff.toFixed(2)}`, buffer: sLate },
  ]);
  fs.writeFileSync(path.join(outDir, "night_sky_milkyway_contact_sheet.png"), sheet);

  assert.equal(tMidOcean.status, "active", "WebGPU Ultra must be active");
  assert.equal(
    tMidOcean.celestialSky,
    "COMPUTE_CELESTIAL_2048X1024_HDR_ZERO_READBACK",
    `Expected celestial sky backend, got ${tMidOcean.celestialSky}`,
  );
  assert(
    zenithStats.stdDev > 4.0,
    `Expected rich Milky Way + starfield variance at midnight zenith, got stdDev=${zenithStats.stdDev}`,
  );
  assert(
    siderealDiff > 2.5,
    `Expected visible sidereal rotation between 00:30 and 03:30, got diff=${siderealDiff.toFixed(2)}`,
  );
  assert.equal(errors.length, 0, `Console/page errors: ${errors.join(" | ")}`);

  console.log(
    JSON.stringify(
      {
        ok: true,
        outDir,
        celestialSky: tMidOcean.celestialSky,
        duskStats,
        zenithStats,
        zenithPitchDeg: tZenith.pitchDeg,
        siderealDiff: Number(siderealDiff.toFixed(2)),
        northView: { yawDeg: tNorth.yawDeg, pitchDeg: tNorth.pitchDeg },
        consoleErrors: 0,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
