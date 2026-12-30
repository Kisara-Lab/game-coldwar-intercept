/**
 * Multi-frame RR dataset collector for CDI-nDLSS 2.2 (NDS2 v4).
 * Captures dynamic 4-frame sequences (40 frame sets total across 10 diverse naval domains):
 *   - EPIC 2.0x SSAA GT (4x16 SSGI + 0.75x Stochastic SSR + dual RecurrentDenoiseNode)
 *   - EPIC 0.62x direct HDR + raw 2x6 SSGI + raw AO + raw 0.5x SSR + Albedo + G-Buffer + Velocity
 *   - High-WebGPU direct HDR + raw 1x4 0.25x SSGI + raw AO + raw 0.35x SSR + Albedo + G-Buffer + Velocity
 *
 * Usage: APP_URL=http://127.0.0.1:5188/ node scripts/capture-cdi-ndlss22-dataset.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const base = process.env.APP_URL ?? "http://127.0.0.1:5188/";
const origin = new URL(base).origin;
const outDir = path.resolve(
  process.env.OUT_DIR ??
    "C:/Users/AI-Center-A01/.gemini/antigravity/brain/1dd7f15e-5c79-4f16-a166-383be3e832b9/scratch/ndlss22-dataset",
);
fs.mkdirSync(outDir, { recursive: true });

const W = 640;
const H = 360;
const SEQ_FRAMES = 4;

const DOMAINS = [
  { id: "01_dawn_wide", hour: 6.2, key: "0", dragX: 0, dragY: 0, zoom: 0 },
  { id: "02_noon_fleet", hour: 13.0, key: "0", dragX: 40, dragY: -10, zoom: 1 },
  { id: "03_golden_masts", hour: 17.35, key: "1", dragX: -45, dragY: 4, zoom: 8 },
  { id: "04_blue_hour", hour: 19.6, key: "1", dragX: 30, dragY: -8, zoom: 4 },
  { id: "05_midnight", hour: 1.5, key: "1", dragX: -20, dragY: 0, zoom: 5 },
  { id: "06_ship_vls_deck", hour: 14.5, key: "1", dragX: 75, dragY: 18, zoom: 9 },
  { id: "07_ship_super_close", hour: 10.5, key: "2", dragX: -55, dragY: 10, zoom: 7 },
  { id: "08_combat_smoke", hour: 15.0, key: "1", dragX: -30, dragY: -5, zoom: 3 },
  { id: "09_twilight_horizon", hour: 18.4, key: "0", dragX: -85, dragY: -12, zoom: 2 },
  { id: "10_f14a_chase", hour: 16.0, key: "3", dragX: -35, dragY: 6, zoom: 4 },
];

const waitFrames = async (page, n) => {
  await page.evaluate(
    (count) =>
      new Promise((resolve) => {
        let left = count;
        const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step));
        requestAnimationFrame(step);
      }),
    n,
  );
};

const setupCamera = async (page, dom) => {
  await waitFrames(page, 6);
  await page.locator("#sbStart").click();
  await waitFrames(page, 3);
  await page.keyboard.press(dom.key);
  await waitFrames(page, 2);
  if (dom.dragX || dom.dragY) {
    await page.mouse.move(W / 2, H / 2);
    await page.mouse.down({ button: "left" });
    await page.mouse.move(W / 2 + dom.dragX, H / 2 + dom.dragY, { steps: 6 });
    await page.mouse.up({ button: "left" });
  }
  for (let i = 0; i < dom.zoom; i++) {
    await page.mouse.wheel(0, -180);
    await waitFrames(page, 1);
  }
  await page.evaluate(() => {
    const hud = document.querySelector("#hudRoot");
    if (hud) hud.style.visibility = "hidden";
    const tod = document.querySelector("#todBar");
    if (tod) tod.style.visibility = "hidden";
  });
  await waitFrames(page, 4);
  await page.locator("#flowPause").click().catch(() => {});
  await waitFrames(page, 2);
};

const orbitStep = async (page, stepIdx) => {
  if (stepIdx === 0) return;
  // Gentle 6px camera orbit per frame to create realistic non-zero velocity vectors
  await page.mouse.move(W / 2, H / 2);
  await page.mouse.down({ button: "left" });
  await page.mouse.move(W / 2 + 6, H / 2 + 1, { steps: 2 });
  await page.mouse.up({ button: "left" });
  await waitFrames(page, 2);
};

const saveTex = (dir, name, b64) => {
  if (!b64) return null;
  fs.writeFileSync(path.join(dir, name), Buffer.from(b64, "base64"));
  return name;
};

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
  args: ["--enable-unsafe-webgpu", "--disable-gpu-sandbox", "--renderer-process-limit=1"],
});

const consoleErrors = [];
const pageErrors = [];
const manifest = { width: W, height: H, seqFrames: SEQ_FRAMES, domains: [] };

try {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  for (const dom of DOMAINS) {
    const domDir = path.join(outDir, dom.id);
    fs.mkdirSync(domDir, { recursive: true });
    const entry = { id: dom.id, hour: dom.hour, frames: [] };

    // Pass A: EPIC 2.0x SSAA GT (with full legacy 4x16 SSGI + 0.75x Stochastic SSR + dual RecurrentDenoise)
    await page.goto(
      `${origin}/?tier=webgpu-epic&epicForce=1&rrBypass=1&upscaler=taau&scale=2.0&ndlssFg=off&timeOfDayHour=${dom.hour}&timeFlowRate=0`,
      { waitUntil: "domcontentloaded", timeout: 30_000 },
    );
    await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active", null, { timeout: 60_000 });
    await setupCamera(page, dom);
    // Warm temporal denoisers for crisp GT (stay on TAAU 2.0x so capture skips RR pass)
    await waitFrames(page, 6);

    for (let t = 0; t < SEQ_FRAMES; t++) {
      await orbitStep(page, t);
      const f = await page.evaluate(() => window.__captureCdiNdlss2Frame?.());
      if (!f) throw new Error(`Missing GT frame ${dom.id} t=${t}`);
      saveTex(domDir, `gt_rgb_t${t}.bin`, f.rgbB64);
      entry.frames.push({ t, near: f.near, far: f.far, gtW: f.width, gtH: f.height });
    }

    // Pass B: EPIC 0.62x RR Raw Probes (2x6 SSGI + 0.5x SSR, NO RecurrentDenoise)
    await page.goto(
      `${origin}/?tier=webgpu-epic&epicForce=1&upscaler=cdi-ndlss&scale=0.62&ndlssFg=off&timeOfDayHour=${dom.hour}&timeFlowRate=0`,
      { waitUntil: "domcontentloaded", timeout: 30_000 },
    );
    await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active", null, { timeout: 60_000 });
    await setupCamera(page, dom);
    for (let t = 0; t < SEQ_FRAMES; t++) {
      await orbitStep(page, t);
      const f = await page.evaluate(() => window.__captureCdiNdlss2Frame?.());
      if (!f) throw new Error(`Missing EPIC RR frame ${dom.id} t=${t}`);
      saveTex(domDir, `epic_rgb_t${t}.bin`, f.rgbB64);
      saveTex(domDir, `epic_depth_t${t}.bin`, f.depthB64);
      saveTex(domDir, `epic_normal_t${t}.bin`, f.normalB64);
      saveTex(domDir, `epic_mr_t${t}.bin`, f.mrB64);
      saveTex(domDir, `epic_alb_t${t}.bin`, f.albedoB64);
      saveTex(domDir, `epic_vel_t${t}.bin`, f.velB64);
      saveTex(domDir, `epic_gi_t${t}.bin`, f.rawGiB64);
      saveTex(domDir, `epic_ao_t${t}.bin`, f.rawAoB64);
      saveTex(domDir, `epic_ssr_t${t}.bin`, f.rawSsrB64);
      saveTex(domDir, `epic_rev_t${t}.bin`, f.revB64);
      Object.assign(entry.frames[t], {
        epicGiFmt: f.rawGiFmt, epicGiW: f.rawGiW, epicGiH: f.rawGiH,
        epicAoW: f.rawAoW, epicAoH: f.rawAoH,
        epicSsrW: f.rawSsrW, epicSsrH: f.rawSsrH,
        epicVelW: f.velW, epicVelH: f.velH,
        hasEpicRev: Boolean(f.revB64),
      });
    }

    // Pass C: High-WebGPU RR Raw Probes (0.25x 1x4 SSGI + 0.35x SSR)
    await page.goto(
      `${origin}/?tier=high-quality&upscaler=cdi-ndlss&scale=0.62&ndlssFg=off&timeOfDayHour=${dom.hour}&timeFlowRate=0`,
      { waitUntil: "domcontentloaded", timeout: 30_000 },
    );
    await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuHighBase === "active", null, { timeout: 60_000 });
    await setupCamera(page, dom);
    for (let t = 0; t < SEQ_FRAMES; t++) {
      await orbitStep(page, t);
      const f = await page.evaluate(() => window.__captureCdiNdlss2Frame?.());
      if (!f) throw new Error(`Missing High RR frame ${dom.id} t=${t}`);
      saveTex(domDir, `high_rgb_t${t}.bin`, f.rgbB64);
      saveTex(domDir, `high_depth_t${t}.bin`, f.depthB64);
      saveTex(domDir, `high_normal_t${t}.bin`, f.normalB64);
      saveTex(domDir, `high_mr_t${t}.bin`, f.mrB64);
      saveTex(domDir, `high_alb_t${t}.bin`, f.albedoB64);
      saveTex(domDir, `high_vel_t${t}.bin`, f.velB64);
      saveTex(domDir, `high_gi_t${t}.bin`, f.rawGiB64);
      saveTex(domDir, `high_ao_t${t}.bin`, f.rawAoB64);
      saveTex(domDir, `high_ssr_t${t}.bin`, f.rawSsrB64);
      Object.assign(entry.frames[t], {
        highGiFmt: f.rawGiFmt, highGiW: f.rawGiW, highGiH: f.rawGiH,
        highAoW: f.rawAoW, highAoH: f.rawAoH,
        highSsrW: f.rawSsrW, highSsrH: f.rawSsrH,
        highVelW: f.velW, highVelH: f.velH,
      });
    }

    manifest.domains.push(entry);
    console.log(`Captured ${dom.id} (${SEQ_FRAMES}x3 aligned frames)`);
  }

  fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify({ ok: true, domains: manifest.domains.length, consoleErrors, pageErrors }));
  if (consoleErrors.length || pageErrors.length) process.exitCode = 1;
} finally {
  await browser.close();
}
