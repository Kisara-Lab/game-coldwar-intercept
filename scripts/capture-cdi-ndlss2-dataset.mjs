/**
 * Captures 12 real-game aligned domains for CDI-nDLSS 2 training & WGSL/NumPy parity check:
 *   - EPIC 2.0x SSAA Ground Truth (FP16 linear HDR)
 *   - EPIC 0.62x input + G-Buffer (depth, normalView, metalRough, oitRevealage)
 *   - High-WebGPU input + G-Buffer (depth, normalView, metalRough)
 * Also saves one `srOut` FP16 buffer on domain 0 for exact WGSL vs NumPy forward parity checking.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const base = process.env.APP_URL ?? "http://127.0.0.1:5188/";
const origin = new URL(base).origin;
const outDir = path.resolve(
  process.env.OUT_DIR ??
    "C:/Users/AI-Center-A01/.gemini/antigravity/brain/1dd7f15e-5c79-4f16-a166-383be3e832b9/scratch/ndlss2-dataset",
);
fs.mkdirSync(outDir, { recursive: true });

// 640x360 keeps 2.0x SSAA (1280x720 internal) super crisp, exact G-Buffer alignment, and fast capture
const W = Number(process.env.CAP_W ?? "640");
const H = Number(process.env.CAP_H ?? "360");

const DOMAINS = [
  { id: "01_dawn_wide", hour: 6.2, mode: "fleet", camKey: "1", yaw: 0, pitch: 0, zoom: 0 },
  { id: "02_noon_fleet", hour: 13.0, mode: "fleet", camKey: "1", yaw: 40, pitch: 10, zoom: 0 },
  { id: "03_golden_masts", hour: 17.35, mode: "fleet", camKey: "1", yaw: -45, pitch: 4, zoom: 8 },
  { id: "04_blue_hour", hour: 19.6, mode: "fleet", camKey: "1", yaw: 25, pitch: 6, zoom: 3 },
  { id: "05_midnight", hour: 1.5, mode: "fleet", camKey: "1", yaw: -20, pitch: 4, zoom: 4 },
  { id: "06_ship_vls_deck", hour: 15.2, mode: "fleet", camKey: "1", yaw: 110, pitch: 28, zoom: 10 },
  { id: "07_ship_super_close", hour: 10.5, mode: "fleet", camKey: "1", yaw: -110, pitch: 8, zoom: 11 },
  { id: "08_combat_smoke", hour: 16.4, mode: "fleet", camKey: "1", yaw: -35, pitch: 8, zoom: 2, waitCombat: 18 },
  { id: "09_twilight_horizon", hour: 18.4, mode: "fleet", camKey: "2", yaw: 15, pitch: -4, zoom: 0 },
  { id: "10_f14a_chase", hour: 17.4, mode: "air", camKey: "7", yaw: 0, pitch: 0, zoom: 4 },
  { id: "11_noon_air", hour: 12.2, mode: "air", camKey: "7", yaw: 30, pitch: 8, zoom: 5 },
  { id: "12_overcast_dawn", hour: 7.4, mode: "fleet", camKey: "1", yaw: 155, pitch: 12, zoom: 6 },
];

const waitFrames = async (page, n) => {
  await page.evaluate(
    (count) =>
      new Promise((r) => {
        let left = count;
        const step = () => (--left <= 0 ? r() : requestAnimationFrame(step));
        requestAnimationFrame(step);
      }),
    n,
  );
};

const setupScene = async (page, domain) => {
  await waitFrames(page, 6);
  if (domain.mode === "air") {
    await page.locator("#sbStartPureAir").click();
    await page.waitForFunction(() => Number(document.querySelector("#scene")?.dataset.aircraftTotal ?? 0) >= 2, null, { timeout: 20_000 });
  } else {
    await page.locator("#sbStart").click();
  }
  await waitFrames(page, 4);
  if (domain.camKey) {
    await page.keyboard.press(domain.camKey);
    await waitFrames(page, 2);
  }
  if (domain.yaw || domain.pitch) {
    await page.mouse.move(W / 2, H / 2);
    await page.mouse.down({ button: "left" });
    await page.mouse.move(W / 2 + domain.yaw, H / 2 + domain.pitch, { steps: 6 });
    await page.mouse.up({ button: "left" });
  }
  for (let i = 0; i < (domain.zoom ?? 0); i++) {
    await page.mouse.wheel(0, -160);
    await waitFrames(page, 1);
  }
  await page.evaluate(() => {
    const hud = document.querySelector("#hudRoot");
    if (hud) hud.style.visibility = "hidden";
    const tod = document.querySelector("#todBar");
    if (tod) tod.style.visibility = "hidden";
  });
  await waitFrames(page, domain.waitCombat ? domain.waitCombat : 8);
  // Pause simulation time via Space so GT and LR/High capture identical world geometry & lighting
  await page.keyboard.press("Space");
  await waitFrames(page, 4);
};

const saveB64 = (filePath, b64) => {
  if (!b64) return false;
  fs.writeFileSync(filePath, Buffer.from(b64, "base64"));
  return true;
};

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
  args: ["--enable-unsafe-webgpu", "--disable-gpu-sandbox", "--renderer-process-limit=1"],
});

const consoleErrors = [];
const pageErrors = [];
const manifest = { width: W, height: H, domains: [] };

try {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  for (let idx = 0; idx < DOMAINS.length; idx++) {
    const d = DOMAINS[idx];
    const dir = path.join(outDir, d.id);
    fs.mkdirSync(dir, { recursive: true });
    console.log(`[${idx + 1}/${DOMAINS.length}] Capturing ${d.id} (hour=${d.hour}, mode=${d.mode})...`);

    // 1. EPIC: capture 0.62x input+GBuffer (+ srOut on domain 0) AND 2.0x SSAA GT
    await page.goto(
      `${origin}/?tier=webgpu-epic&epicForce=1&upscaler=cdi-ndlss&scale=0.62&ndlssFg=off&timeOfDayHour=${d.hour}&timeFlowRate=0`,
      { waitUntil: "domcontentloaded", timeout: 30_000 },
    );
    await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active", null, { timeout: 60_000 });
    await setupScene(page, d);

    // Let TAAU settle briefly for clean 0.62x skeleton
    await waitFrames(page, 6);
    const epicLr = await page.evaluate(() => window.__captureCdiNdlss2Frame?.());
    if (!epicLr) throw new Error(`Failed EPIC LR capture on ${d.id}`);

    // Now switch to EPIC 2.0x SSAA (same paused world & camera) and settle temporal history
    await page.evaluate(() => {
      window.__setCdiNdlssTrainMode?.({ mode: "taau", scale: 2.0, noRcas: false });
    });
    await waitFrames(page, 12);
    const epicGt = await page.evaluate(() => window.__captureCdiNdlss2Frame?.());
    if (!epicGt) throw new Error(`Failed EPIC GT capture on ${d.id}`);

    // Also capture TAAU+RCAS 0.62x reference baseline (for apples-to-apples validation)
    await page.evaluate(() => {
      window.__setCdiNdlssTrainMode?.({ mode: "taau", scale: 0.62, noRcas: false });
    });
    await waitFrames(page, 10);
    const epicRcas = await page.evaluate(() => window.__captureCdiNdlss2Frame?.());

    // 2. High-WebGPU: exact same hour, mode & camera pose
    await page.goto(
      `${origin}/?tier=high-quality&upscaler=cdi-ndlss&scale=0.62&ndlssFg=off&timeOfDayHour=${d.hour}&timeFlowRate=0`,
      { waitUntil: "domcontentloaded", timeout: 30_000 },
    );
    await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuHighBase === "active", null, { timeout: 60_000 });
    await setupScene(page, d);
    await waitFrames(page, 8);
    const highLr = await page.evaluate(() => window.__captureCdiNdlss2Frame?.());
    if (!highLr) throw new Error(`Failed High-WebGPU capture on ${d.id}`);

    saveB64(path.join(dir, "epic_gt_rgb.bin"), epicGt.rgbB64);
    saveB64(path.join(dir, "epic_lr_rgb.bin"), epicLr.rgbB64);
    saveB64(path.join(dir, "epic_lr_depth.bin"), epicLr.depthB64);
    saveB64(path.join(dir, "epic_lr_normal.bin"), epicLr.normalB64);
    saveB64(path.join(dir, "epic_lr_mr.bin"), epicLr.mrB64);
    saveB64(path.join(dir, "epic_lr_rev.bin"), epicLr.revB64);
    if (epicRcas) saveB64(path.join(dir, "epic_rcas_rgb.bin"), epicRcas.rgbB64);
    if (idx === 0 && epicLr.srOutB64) {
      saveB64(path.join(dir, "epic_lr_wgsl_out.bin"), epicLr.srOutB64);
    }

    saveB64(path.join(dir, "high_rgb.bin"), highLr.rgbB64);
    saveB64(path.join(dir, "high_depth.bin"), highLr.depthB64);
    saveB64(path.join(dir, "high_normal.bin"), highLr.normalB64);
    saveB64(path.join(dir, "high_mr.bin"), highLr.mrB64);

    manifest.domains.push({
      id: d.id,
      hour: d.hour,
      mode: d.mode,
      width: epicGt.width,
      height: epicGt.height,
      near: epicLr.near,
      far: epicLr.far,
      hasRev: Boolean(epicLr.revB64),
      hasWgslOut: Boolean(idx === 0 && epicLr.srOutB64),
      hasRcas: Boolean(epicRcas?.rgbB64),
    });
  }

  fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify({ captured: manifest.domains.length, outDir, consoleErrors, pageErrors }, null, 2));
  if (consoleErrors.length || pageErrors.length) process.exitCode = 1;
} finally {
  await browser.close();
}
