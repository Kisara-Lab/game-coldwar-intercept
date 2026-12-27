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
    viewMode: el.dataset.cameraViewMode ?? "",
    freeCam: el.dataset.cameraFreeCam === "true",
    pitchDeg: Number(el.dataset.cameraPitchDeg ?? 0),
    yawDeg: Number(el.dataset.cameraYawDeg ?? 0),
    posY: Number(el.dataset.cameraPosY ?? 0),
    scenicUiHidden: el.dataset.scenicUiHidden === "true",
    hour: Number(el.dataset.timeOfDayHour ?? 0),
  }));
}

async function readUiState(page) {
  return page.evaluate(() => {
    const hud = document.querySelector("#hudRoot");
    const tod = document.querySelector("#todBar");
    const restore = document.querySelector("#scenicRestoreBtn");
    const hudStyle = hud ? getComputedStyle(hud) : null;
    const todStyle = tod ? getComputedStyle(tod) : null;
    const restoreStyle = restore ? getComputedStyle(restore) : null;
    return {
      bodyScenic: document.body.classList.contains("scenic-ui-hidden"),
      bodyTodHover: document.body.classList.contains("scenic-tod-hover"),
      hudVisibility: hudStyle?.visibility ?? "",
      hudOpacity: Number(hudStyle?.opacity ?? 1),
      todOpacity: Number(todStyle?.opacity ?? 1),
      restoreDisplay: restoreStyle?.display ?? "",
      restoreOpacity: Number(restoreStyle?.opacity ?? 0),
    };
  });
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
      ctx.fillStyle = "#eaf6ff";
      ctx.font = "bold 18px monospace";
      ctx.fillText(
        "FREE CAMERA (SKY-LOOK / RMB FREE-LOOK / V FREE-CAM) + ONE-CLICK HIDE UI SCENIC MODE",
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

function yawDeltaDeg(a, b) {
  let d = Math.abs(a - b) % 360;
  if (d > 180) d = 360 - d;
  return d;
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

  // Set golden dusk hour so sky, clouds, and hull read clearly in every shot
  await page.evaluate(() => {
    document.querySelector("#gpuProfClose")?.click?.();
    window.__setTimeOfDay?.(18.6, 0);
  });
  await page.waitForTimeout(700);

  // Shot 1: Default 3/4 flagship framing with normal HUD visible
  const t1 = await readTelemetry(page);
  const s1Buf = await page.screenshot();
  fs.writeFileSync(path.join(outDir, "cam-01-default.png"), s1Buf);

  // Shot 2: LMB Orbit + Sky-Look Elevation Unlock (drag horizontally and UP twice)
  await page.mouse.move(640, 520);
  await page.mouse.down({ button: "left" });
  await page.mouse.move(500, 120, { steps: 14 });
  await page.mouse.up({ button: "left" });
  await page.waitForTimeout(180);
  await page.mouse.move(640, 520);
  await page.mouse.down({ button: "left" });
  await page.mouse.move(610, 140, { steps: 12 });
  await page.mouse.up({ button: "left" });
  await page.waitForTimeout(650);
  const t2 = await readTelemetry(page);
  const s2Buf = await page.screenshot();
  fs.writeFileSync(path.join(outDir, "cam-02-sky-look.png"), s2Buf);

  // Shot 3: Reset to key "1", then RMB in-place Free-Look left & upward
  await page.keyboard.press("1");
  await page.waitForTimeout(500);
  const t3Before = await readTelemetry(page);
  await page.mouse.move(640, 420);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(430, 220, { steps: 12 });
  await page.mouse.up({ button: "right" });
  await page.waitForTimeout(550);
  const t3 = await readTelemetry(page);
  const s3Buf = await page.screenshot();
  fs.writeFileSync(path.join(outDir, "cam-03-rmb-freelook.png"), s3Buf);

  // Shot 4: V Free-Cam + WASD/QE flight climb & pan toward fleet
  await page.keyboard.press("1");
  await page.waitForTimeout(450);
  const t4Before = await readTelemetry(page);
  await page.keyboard.press("v");
  await page.waitForTimeout(200);
  const t4Entered = await readTelemetry(page);
  await page.keyboard.down("w");
  await page.keyboard.down("e");
  await page.waitForTimeout(750);
  await page.keyboard.up("w");
  await page.keyboard.up("e");
  await page.waitForTimeout(250);
  // Look slightly down to admire the ship & sea from the climbed altitude
  await page.mouse.move(640, 320);
  await page.mouse.down({ button: "left" });
  await page.mouse.move(580, 410, { steps: 8 });
  await page.mouse.up({ button: "left" });
  await page.waitForTimeout(450);
  const t4 = await readTelemetry(page);
  const s4Buf = await page.screenshot();
  fs.writeFileSync(path.join(outDir, "cam-04-freecam-fly.png"), s4Buf);

  // Shot 5: H One-Click Hide UI / Scenic Mode (wait past toast so frame is 100% clean)
  await page.keyboard.press("h");
  await page.waitForTimeout(2500);
  const t5 = await readTelemetry(page);
  const ui5 = await readUiState(page);
  const s5Buf = await page.screenshot();
  fs.writeFileSync(path.join(outDir, "cam-05-scenic-hidden.png"), s5Buf);

  // Shot 6: Top-Edge Hover reveals #todBar in Scenic Mode -> click midnight preset
  await page.mouse.move(640, 10);
  await page.waitForTimeout(450);
  const ui6 = await readUiState(page);
  await page.locator('.tod-preset-btn[data-hour="23.5"], .tod-preset-btn[data-hour="0.5"], .tod-preset-btn[data-hour="0"]').first().click();
  await page.waitForTimeout(650);
  const t6 = await readTelemetry(page);
  const s6Buf = await page.screenshot();
  fs.writeFileSync(path.join(outDir, "cam-06-scenic-tod-hover.png"), s6Buf);

  // Restore via Escape, then verify button click hide -> restore pill click
  await page.keyboard.press("Escape");
  await page.waitForTimeout(350);
  const uiRestoredEsc = await readUiState(page);

  await page.locator("#flowScenicUi").click();
  await page.waitForTimeout(350);
  const uiHiddenBtn = await readUiState(page);

  await page.locator("#scenicRestoreBtn").click();
  await page.waitForTimeout(350);
  const uiRestoredBtn = await readUiState(page);

  const skyDiff = await computeMeanDiff(
    page,
    s1Buf.toString("base64"),
    s2Buf.toString("base64"),
  );
  const scenicDiff = await computeMeanDiff(
    page,
    s4Buf.toString("base64"),
    s5Buf.toString("base64"),
  );

  const sheet = await buildContactSheet(page, [
    {
      label: `1 DEFAULT | y=${t1.posY.toFixed(1)} pitch=${t1.pitchDeg.toFixed(1)}°`,
      buffer: s1Buf,
    },
    {
      label: `2 SKY-LOOK | y=${t2.posY.toFixed(1)} pitch=${t2.pitchDeg.toFixed(1)}° diff=${skyDiff.toFixed(1)}`,
      buffer: s2Buf,
    },
    {
      label: `3 RMB FREE-LOOK | yaw=${t3.yawDeg.toFixed(1)}° pitch=${t3.pitchDeg.toFixed(1)}°`,
      buffer: s3Buf,
    },
    {
      label: `4 FREE-CAM (V) | y=${t4Before.posY.toFixed(1)}->${t4.posY.toFixed(1)} mode=${t4.viewMode}`,
      buffer: s4Buf,
    },
    {
      label: `5 HIDE UI (H) | hidden=${ui5.bodyScenic} hud=${ui5.hudVisibility} tod=${ui5.todOpacity.toFixed(2)}`,
      buffer: s5Buf,
    },
    {
      label: `6 TOP HOVER TOD | todOp=${ui6.todOpacity.toFixed(2)} hr=${t6.hour.toFixed(1)}`,
      buffer: s6Buf,
    },
  ]);
  fs.writeFileSync(path.join(outDir, "camera_scenic_ui_contact_sheet.png"), sheet);

  assert.equal(t1.status, "active", "WebGPU Ultra must be active");
  assert(t2.posY >= 1.99, `Sky-look must clamp safely above ocean surface, got y=${t2.posY}`);
  assert(t2.pitchDeg > 15, `Sky-look must tilt upward toward sky (>15°), got ${t2.pitchDeg}°`);
  assert(skyDiff > 8, `Expected clear visual change in sky-look view, diff=${skyDiff.toFixed(2)}`);

  assert.equal(t3.freeCam, false, "RMB free-look must remain in non-free-cam mode");
  assert(
    yawDeltaDeg(t3Before.yawDeg, t3.yawDeg) > 15,
    `RMB free-look must change yaw >15° (${t3Before.yawDeg} -> ${t3.yawDeg})`,
  );
  assert(
    t3.pitchDeg - t3Before.pitchDeg > 10,
    `RMB free-look dragging up must raise pitch >10° (${t3Before.pitchDeg} -> ${t3.pitchDeg})`,
  );

  assert.equal(t4Entered.freeCam, true, "V key must enter Free-Cam mode");
  assert.equal(t4Entered.viewMode, "free", "Free-Cam viewMode telemetry must be 'free'");
  assert(
    t4.posY > t4Before.posY + 8,
    `Free-Cam W+E climb must raise Y > +8 (${t4Before.posY} -> ${t4.posY})`,
  );

  assert.equal(t5.scenicUiHidden, true, "H key must enable scenicUiHidden");
  assert.equal(ui5.bodyScenic, true, "body.scenic-ui-hidden must be set");
  assert(
    ui5.hudVisibility === "hidden" || ui5.hudOpacity === 0,
    `#hudRoot must be hidden in scenic mode (vis=${ui5.hudVisibility}, op=${ui5.hudOpacity})`,
  );
  assert(ui5.todOpacity < 0.1, `#todBar must be hidden initially in scenic mode (op=${ui5.todOpacity})`);
  assert(ui5.restoreDisplay !== "none", "#scenicRestoreBtn must be visible in scenic mode");

  assert(ui6.bodyTodHover, "Top-edge hover must set body.scenic-tod-hover");
  assert(ui6.todOpacity > 0.8, `#todBar must reveal on top-edge hover (op=${ui6.todOpacity})`);

  assert.equal(uiRestoredEsc.bodyScenic, false, "Escape must exit scenic mode");
  assert.equal(uiHiddenBtn.bodyScenic, true, "#flowScenicUi click must hide UI");
  assert.equal(uiRestoredBtn.bodyScenic, false, "#scenicRestoreBtn click must restore UI");
  assert.equal(errors.length, 0, `Console/page errors: ${errors.join(" | ")}`);

  console.log(
    JSON.stringify(
      {
        ok: true,
        outDir,
        skyLook: { posY: t2.posY, pitchDeg: t2.pitchDeg, diff: Number(skyDiff.toFixed(2)) },
        rmbFreeLook: {
          yawBefore: t3Before.yawDeg,
          yawAfter: t3.yawDeg,
          pitchBefore: t3Before.pitchDeg,
          pitchAfter: t3.pitchDeg,
        },
        freeCam: { posYBefore: t4Before.posY, posYAfter: t4.posY, mode: t4.viewMode },
        scenic: {
          hudVisibility: ui5.hudVisibility,
          todHiddenOpacity: ui5.todOpacity,
          todHoverOpacity: ui6.todOpacity,
          scenicDiff: Number(scenicDiff.toFixed(2)),
          restoredByEsc: !uiRestoredEsc.bodyScenic,
          hiddenByBtn: uiHiddenBtn.bodyScenic,
          restoredByPill: !uiRestoredBtn.bodyScenic,
        },
        consoleErrors: 0,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
