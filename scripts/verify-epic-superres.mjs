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
    upscaler: el.dataset.webGpuUpscaler ?? "",
    scale: el.dataset.webGpuUltraInternalScale ?? "",
    internalRes: el.dataset.webGpuUltraInternalRes ?? "",
    outputRes: el.dataset.webGpuUltraOutputRes ?? "",
    clamped: el.dataset.webGpuUltraScaleClamped ?? "",
    epicCine: el.dataset.webGpuEpicCine ?? "",
    ssgi: el.dataset.webGpuUltraSsgi ?? "",
    temporal: el.dataset.webGpuUltraTemporal ?? "",
  }));
}

async function waitFrames(page, count = 4) {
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
    ctx.font = "bold 16px monospace";
    ctx.fillText("EPIC SUPER-RES & OBSERVATORY CINEMATOGRAPHY — 2x2 COMPARISON", 14, 28);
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
      ctx.font = "bold 12px monospace";
      ctx.fillText(list[i].label, x + 10, y + h + 17);
    }
    return canvas.toDataURL("image/png").split(",")[1];
  }, b64List);
  return Buffer.from(dataUrl, "base64");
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

const browser = await launchBrowser();
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(err.message));

  await page.goto(url("tier=webgpu-epic&epicForce=1&gpuStats=on&timeOfDay=dusk"), {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  });
  await page.waitForFunction(
    () => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active",
    null,
    { timeout: 45_000 },
  );
  await waitFrames(page, 6);

  const initial = await readTelemetry(page);
  assert.equal(initial.tier, "webgpu-epic");
  assert.equal(initial.epicStatus, "active");
  assert.equal(initial.epicCine, "on", "EPIC should default cinematography ON");
  assert.equal(initial.ssgi, "SSGI_RECURRENT_1.0X_4X16_SSR");
  assert.equal(initial.scale, "1.00");

  // Dismiss lobby / hide overlays for clean frame comparison while keeping profiler visible on first check
  const hasProfilerButtons = await page.locator("#gpuProfEpicPresets button").count();
  assert.equal(hasProfilerButtons, 6, "Expected 6 EPIC preset buttons in profiler HUD");

  const shots = [];
  const results = { initial };

  // Start scenario & hide UI chrome for crisp screenshot comparison
  await page.locator("#sbStart").click();
  await waitFrames(page, 4);
  await page.evaluate(() => {
    document.querySelector("#gpuProfClose")?.click?.();
    const hud = document.querySelector("#hudRoot");
    if (hud) hud.style.visibility = "hidden";
    const tod = document.querySelector("#todBar");
    if (tod) tod.style.visibility = "hidden";
  });
  // Zoom in closer toward CGN-9 so masts, bridge, wake & ocean horizon are all clearly inspectable
  await page.mouse.move(640, 360);
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel(0, -180);
    await waitFrames(page, 1);
  }
  await waitFrames(page, 3);

  // Switch cleanly via settings controls so user path is verified end-to-end
  const setPresetAndCine = async (preset, cine) => {
    await page.evaluate(
      ({ p, c }) => {
        const sel = document.querySelector("#cfgUpscaler");
        if (sel) {
          sel.value = p;
          sel.dispatchEvent(new Event("change", { bubbles: true }));
        }
        const chk = document.querySelector("#cfgEpicCine");
        if (chk) {
          chk.checked = c;
          chk.dispatchEvent(new Event("change", { bubbles: true }));
        }
      },
      { p: preset, c: cine },
    );
    await waitFrames(page, 5);
    return readTelemetry(page);
  };

  const t10Off = await setPresetAndCine("traa", false);
  assert.equal(t10Off.scale, "1.00");
  assert.equal(t10Off.epicCine, "off");
  assert.equal(t10Off.ssgi, "SSGI_RECURRENT_0.75X_4X16_SSR");
  shots.push({ label: `1.0x NATIVE TRAA | CINE OFF (${t10Off.internalRes})`, buffer: await page.locator("#scene").screenshot() });
  results.t10Off = t10Off;

  const t085On = await setPresetAndCine("taau-0.85", true);
  assert.equal(t085On.upscaler, "taau");
  assert.equal(t085On.scale, "0.85");
  assert.equal(t085On.epicCine, "on");
  assert.equal(t085On.ssgi, "SSGI_RECURRENT_1.0X_4X16_SSR");
  shots.push({ label: `0.85x TAAU-HQ | CINE ON (${t085On.internalRes})`, buffer: await page.locator("#scene").screenshot() });
  results.t085On = t085On;

  const t125On = await setPresetAndCine("taau-1.25", true);
  assert.equal(t125On.upscaler, "taau");
  assert.equal(t125On.scale, "1.25");
  results.t125On = t125On;

  const t15On = await setPresetAndCine("taau-1.5", true);
  assert.equal(t15On.upscaler, "taau");
  assert.equal(t15On.scale, "1.50");
  shots.push({ label: `1.5x ULTRA SSAA | CINE ON (${t15On.internalRes})`, buffer: await page.locator("#scene").screenshot() });
  results.t15On = t15On;

  const t20On = await setPresetAndCine("taau-2.0", true);
  assert.equal(t20On.upscaler, "taau");
  assert.ok(Number(t20On.scale) >= 1.5 && Number(t20On.scale) <= 2.0, `Expected 2.0x (or clamped), got ${t20On.scale}`);
  shots.push({ label: `${t20On.scale}x NUCLEAR SSAA | CINE ON (${t20On.internalRes})${t20On.clamped === "true" ? " [CLAMPED]" : ""}`, buffer: await page.locator("#scene").screenshot() });
  results.t20On = t20On;

  const diffCine = await computeMeanDiff(page, shots[0].buffer, shots[2].buffer);
  assert.ok(diffCine > 0.35, `Expected visible difference between 1.0x CINE OFF and 1.5x CINE ON, got ${diffCine}`);

  const gridBuf = await buildGrid(page, shots);
  const gridPath = path.join(outDir, "epic-superres-comparison.png");
  fs.writeFileSync(gridPath, gridBuf);

  console.log(JSON.stringify({ ok: errors.length === 0, gridPath, diffCine, errors, results }, null, 2));
  if (errors.length) process.exitCode = 1;
} finally {
  await browser.close();
}
