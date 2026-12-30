/**
 * Fast single-session 5-frame quintuplet collector for CDI-nDLSS 2.2-C Neural MFG (NFG1 v1).
 * Captures 10 dynamic combat/orbit sequences (F_0, F_0.25, F_0.5, F_0.75, F_1.0) + depth + velocity + revealage
 * inside ONE browser session (~2 min total).
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const base = process.env.APP_URL ?? "http://127.0.0.1:5188/";
const origin = new URL(base).origin;
const outDir = path.resolve(
  process.env.OUT_DIR ??
    "C:/Users/AI-Center-A01/.gemini/antigravity/brain/1dd7f15e-5c79-4f16-a166-383be3e832b9/scratch/nfg-dataset",
);
fs.mkdirSync(outDir, { recursive: true });

const W = 640, H = 360;
const SEQS = [
  { id: "01_mast_orbit_fast", key: "1", dx: 14, dy: -2, zoom: 7 },
  { id: "02_mast_orbit_rev", key: "1", dx: -16, dy: 3, zoom: 6 },
  { id: "03_cgn9_super_pan", key: "2", dx: 12, dy: 2, zoom: 6 },
  { id: "04_f14a_chase_fast", key: "3", dx: 18, dy: -4, zoom: 4 },
  { id: "05_f14a_roll_pan", key: "3", dx: -12, dy: 5, zoom: 5 },
  { id: "06_fleet_wide_pan", key: "0", dx: 15, dy: 0, zoom: 1 },
  { id: "07_fleet_waves", key: "0", dx: 8, dy: 6, zoom: 2 },
  { id: "08_vls_deck_orbit", key: "1", dx: 10, dy: 5, zoom: 8 },
  { id: "09_combat_live_a", key: "1", dx: 11, dy: -1, zoom: 3 },
  { id: "10_combat_live_b", key: "0", dx: -12, dy: 2, zoom: 2 },
];

const waitFrames = (p, n) => p.evaluate((c) => new Promise((r) => { let k = c; const s = () => (--k <= 0 ? r() : requestAnimationFrame(s)); requestAnimationFrame(s); }), n);
const save = (dir, name, b64) => { if (b64) fs.writeFileSync(path.join(dir, name), Buffer.from(b64, "base64")); };

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
  args: ["--enable-unsafe-webgpu", "--disable-gpu-sandbox", "--renderer-process-limit=1"],
});

const manifest = { width: W, height: H, seqs: [] };
const errs = [];
try {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  page.on("pageerror", (e) => errs.push(String(e)));

  await page.goto(`${origin}/?tier=webgpu-epic&epicForce=1&taauFallback=1&upscaler=traa&scale=1.0&ndlssFg=off&timeOfDayHour=15.5&timeFlowRate=0`, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active", null, { timeout: 60_000 });
  await waitFrames(page, 8);
  await page.locator("#sbStart").click();
  await waitFrames(page, 12);
  await page.evaluate(() => { const h = document.querySelector("#hudRoot"); if (h) h.style.visibility = "hidden"; const t = document.querySelector("#todBar"); if (t) t.style.visibility = "hidden"; });

  for (const seq of SEQS) {
    const dir = path.join(outDir, seq.id);
    fs.mkdirSync(dir, { recursive: true });
    await page.keyboard.press(seq.key);
    await waitFrames(page, 3);
    for (let i = 0; i < seq.zoom; i++) { await page.mouse.wheel(0, -180); await waitFrames(page, 1); }
    await waitFrames(page, 4);

    let meta = { id: seq.id, velW: W, velH: H };
    for (let t = 0; t < 5; t++) {
      if (t > 0) {
        await page.mouse.move(W / 2, H / 2);
        await page.mouse.down({ button: "left" });
        await page.mouse.move(W / 2 + seq.dx, H / 2 + seq.dy, { steps: 2 });
        await page.mouse.up({ button: "left" });
        await waitFrames(page, 1);
      }
      const f = await page.evaluate(() => window.__captureCdiNdlss2Frame?.());
      if (!f) throw new Error(`Missing FG frame ${seq.id} t=${t}`);
      save(dir, `rgb_t${t}.bin`, f.rgbB64);
      if (t === 0 || t === 4) {
        save(dir, `depth_t${t}.bin`, f.depthB64);
        save(dir, `vel_t${t}.bin`, f.velB64);
        save(dir, `rev_t${t}.bin`, f.revB64);
        meta.velW = f.velW ?? W; meta.velH = f.velH ?? H; meta.hasRev = Boolean(f.revB64);
      }
    }
    manifest.seqs.push(meta);
    console.log(`Captured FG quintuplet ${seq.id}`);
  }
  fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify({ ok: true, seqs: manifest.seqs.length, errs }));
  if (errs.length) process.exitCode = 1;
} finally {
  await browser.close();
}
