/**
 * Multi-tier naval dataset collector for CDI-nDLSS 3.0-SR (NDS3 v1).
 * Designed to run on Google Colab NVIDIA Vulkan WebGPU Chromium (zero local PC load).
 *
 * Captures up to 60 diverse naval domains x 4 dynamic frames = 240 aligned multi-tier sequences:
 *   - GT: EPIC 2.0x SSAA (4x16 SSGI + 0.75x Stochastic SSR + dual RecurrentDenoise)
 *   - EPIC raw probes (tierCond = 1.0)
 *   - Ultra raw probes (tierCond = 0.5)
 *   - High-WebGPU raw probes (tierCond = 0.0)
 *
 * Usage:
 *   APP_URL=http://127.0.0.1:4173/ OUT_DIR=/content/ndlss3-dataset CHROME_PATH=/path/to/chrome \
 *     node scripts/capture-cdi-ndlss3-dataset.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const base = process.env.APP_URL ?? "http://127.0.0.1:4173/";
const origin = new URL(base).origin;
const outDir = path.resolve(process.env.OUT_DIR ?? "/content/ndlss3-dataset");
fs.mkdirSync(outDir, { recursive: true });

const W = Number(process.env.CAP_W ?? "768");
const H = Number(process.env.CAP_H ?? "432");
const SEQ_FRAMES = Number(process.env.SEQ_FRAMES ?? "4");
const MAX_DOMAINS = Number(process.env.MAX_DOMAINS ?? "60");
const START_IDX = Number(process.env.START_IDX ?? "0");
const TIER_FILTER = process.env.TIER_FILTER ?? "all"; // all | high | ultra | epic

// 60 curated domains covering ships, masts, VLS decks, aircraft, missiles, smoke, sea states & 24h lighting
const HOURS = [1.5, 5.75, 6.4, 8.8, 10.5, 13.0, 15.2, 17.35, 18.45, 19.6];
const CAM_PRESETS = [
  { tag: "wide_fleet", key: "0", dragX: 0, dragY: 0, zoom: 0, orbitDx: 7, orbitDy: 1 },
  { tag: "cgn9_mast", key: "1", dragX: -45, dragY: 6, zoom: 8, orbitDx: 6, orbitDy: 1 },
  { tag: "cgn9_deck", key: "1", dragX: 65, dragY: 16, zoom: 9, orbitDx: -6, orbitDy: 1 },
  { tag: "cg57_super", key: "2", dragX: -55, dragY: 10, zoom: 7, orbitDx: 6, orbitDy: -1 },
  { tag: "f14_chase", key: "3", dragX: -32, dragY: 8, zoom: 4, orbitDx: 5, orbitDy: 2 },
  { tag: "horizon_sea", key: "0", dragX: -90, dragY: -10, zoom: 3, orbitDx: 8, orbitDy: 0 },
];

const ALL_DOMAINS = [];
for (let c = 0; c < CAM_PRESETS.length; c++) {
  for (let h = 0; h < HOURS.length; h++) {
    const cam = CAM_PRESETS[c];
    const hour = HOURS[h];
    const idx = c * HOURS.length + h;
    ALL_DOMAINS.push({
      id: `${String(idx + 1).padStart(2, "0")}_${cam.tag}_h${String(hour).replace(".", "p")}`,
      hour,
      key: cam.key,
      dragX: cam.dragX + ((h % 3) - 1) * 18,
      dragY: cam.dragY + ((c % 2) ? 4 : -3),
      zoom: cam.zoom,
      orbitDx: cam.orbitDx,
      orbitDy: cam.orbitDy,
      isCombat: h % 3 === 2,
    });
  }
}

const DOMAINS = ALL_DOMAINS.slice(START_IDX, START_IDX + MAX_DOMAINS);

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
  const startBtn = page.locator("#sbStart");
  if (await startBtn.count()) {
    await startBtn.click().catch(() => {});
  }
  await waitFrames(page, dom.isCombat ? 14 : 4);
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

const orbitStep = async (page, dom, stepIdx) => {
  if (stepIdx === 0) return;
  await page.mouse.move(W / 2, H / 2);
  await page.mouse.down({ button: "left" });
  await page.mouse.move(W / 2 + dom.orbitDx, H / 2 + dom.orbitDy, { steps: 2 });
  await page.mouse.up({ button: "left" });
  await waitFrames(page, 2);
};

const saveTex = (dir, name, b64) => {
  if (!b64) return null;
  fs.writeFileSync(path.join(dir, name), Buffer.from(b64, "base64"));
  return name;
};

const useVulkan = process.env.WEBGPU_ANGLE !== "swiftshader";
const launchArgs = useVulkan
  ? [
      "--headless=new",
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--enable-unsafe-webgpu",
      "--ignore-gpu-blocklist",
      "--use-gl=angle",
      "--use-angle=vulkan",
      "--enable-features=Vulkan",
      "--disable-vulkan-surface",
      "--enable-gpu-rasterization",
    ]
  : [
      "--headless=new",
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--enable-unsafe-webgpu",
      "--ignore-gpu-blocklist",
      "--use-gl=angle",
      "--use-angle=swiftshader-webgl",
      "--enable-unsafe-swiftshader",
    ];

const execPath = process.env.CHROME_PATH || undefined;
const browser = await chromium.launch({
  headless: true,
  executablePath: execPath,
  args: launchArgs,
});

const consoleErrors = [];
const pageErrors = [];
const manifestPath = path.join(outDir, "manifest.json");
let manifest = fs.existsSync(manifestPath)
  ? JSON.parse(fs.readFileSync(manifestPath, "utf8"))
  : { width: W, height: H, seqFrames: SEQ_FRAMES, domains: [] };

const saveManifest = () => fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

const savePassBuffers = (domDir, prefix, f) => {
  saveTex(domDir, `${prefix}_rgb.bin`, f.rgbB64);
  saveTex(domDir, `${prefix}_depth.bin`, f.depthB64);
  saveTex(domDir, `${prefix}_normal.bin`, f.normalB64);
  saveTex(domDir, `${prefix}_mr.bin`, f.mrB64);
  saveTex(domDir, `${prefix}_alb.bin`, f.albedoB64);
  saveTex(domDir, `${prefix}_vel.bin`, f.velB64);
  saveTex(domDir, `${prefix}_gi.bin`, f.rawGiB64);
  saveTex(domDir, `${prefix}_ao.bin`, f.rawAoB64);
  saveTex(domDir, `${prefix}_ssr.bin`, f.rawSsrB64);
  saveTex(domDir, `${prefix}_rev.bin`, f.revB64);
  return {
    giFmt: f.rawGiFmt, giW: f.rawGiW, giH: f.rawGiH,
    aoW: f.rawAoW, aoH: f.rawAoH,
    ssrW: f.rawSsrW, ssrH: f.rawSsrH,
    velW: f.velW, velH: f.velH,
    hasRev: Boolean(f.revB64),
  };
};

try {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  const reqTiers = TIER_FILTER === "all" ? ["epic", "ultra", "high"] : [TIER_FILTER];
  for (const dom of DOMAINS) {
    const existing = manifest.domains.find((d) => d.id === dom.id);
    const hasAllRequested = Boolean(
      existing
      && Array.isArray(existing.frames)
      && existing.frames.length === SEQ_FRAMES
      && existing.frames.every((fr) => reqTiers.every((k) => Boolean(fr[k]))),
    );
    if (existing?.complete || hasAllRequested) {
      console.log(`Skip already captured ${dom.id} (tiers: ${reqTiers.join(",")})`);
      continue;
    }
    const domDir = path.join(outDir, dom.id);
    fs.mkdirSync(domDir, { recursive: true });
    const entry = existing && Array.isArray(existing.frames) && existing.frames.length === SEQ_FRAMES
      ? { ...existing, frames: existing.frames.map((fr) => ({ ...fr })), complete: false }
      : { id: dom.id, hour: dom.hour, isCombat: dom.isCombat, frames: [], complete: false };

    const t0 = Date.now();
    // Pass A: GT = EPIC 2.0x SSAA (with full 4x16 SSGI + 0.75x Stochastic SSR + dual RecurrentDenoise)
    if (entry.frames.length !== SEQ_FRAMES) {
      entry.frames = [];
      await page.goto(
        `${origin}/?tier=webgpu-epic&epicForce=1&rrBypass=1&upscaler=taau&scale=2.0&ndlssFg=off&timeOfDayHour=${dom.hour}&timeFlowRate=0`,
        { waitUntil: "domcontentloaded", timeout: 45_000 },
      );
      await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active", null, { timeout: 90_000 });
      await setupCamera(page, dom);
      await waitFrames(page, 6);
      for (let t = 0; t < SEQ_FRAMES; t++) {
        await orbitStep(page, dom, t);
        const f = await page.evaluate(() => window.__captureCdiNdlss2Frame?.());
        if (!f) throw new Error(`Missing GT frame ${dom.id} t=${t}`);
        saveTex(domDir, `gt_rgb_t${t}.bin`, f.rgbB64);
        entry.frames.push({ t, near: f.near, far: f.far, gtW: f.width, gtH: f.height });
      }
    }

    // Pass B: EPIC 0.62x raw probes (tierCond = 1.0)
    if (TIER_FILTER === "all" || TIER_FILTER === "epic") {
      await page.goto(
        `${origin}/?tier=webgpu-epic&epicForce=1&upscaler=cdi-ndlss&ndlssGen=3&scale=0.62&ndlssFg=off&timeOfDayHour=${dom.hour}&timeFlowRate=0`,
        { waitUntil: "domcontentloaded", timeout: 45_000 },
      );
      await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active", null, { timeout: 90_000 });
      await setupCamera(page, dom);
      for (let t = 0; t < SEQ_FRAMES; t++) {
        await orbitStep(page, dom, t);
        const f = await page.evaluate(() => window.__captureCdiNdlss2Frame?.());
        if (!f) throw new Error(`Missing EPIC frame ${dom.id} t=${t}`);
        entry.frames[t].epic = savePassBuffers(domDir, `epic_t${t}`, f);
      }
    }

    // Pass C: Ultra 0.62x raw probes (tierCond = 0.5)
    if (TIER_FILTER === "all" || TIER_FILTER === "ultra") {
      await page.goto(
        `${origin}/?tier=webgpu-ultra&upscaler=cdi-ndlss&ndlssGen=3&scale=0.62&ndlssFg=off&timeOfDayHour=${dom.hour}&timeFlowRate=0`,
        { waitUntil: "domcontentloaded", timeout: 45_000 },
      );
      await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active", null, { timeout: 90_000 });
      await setupCamera(page, dom);
      for (let t = 0; t < SEQ_FRAMES; t++) {
        await orbitStep(page, dom, t);
        const f = await page.evaluate(() => window.__captureCdiNdlss2Frame?.());
        if (!f) throw new Error(`Missing Ultra frame ${dom.id} t=${t}`);
        entry.frames[t].ultra = savePassBuffers(domDir, `ultra_t${t}`, f);
      }
    }

    // Pass D: High-WebGPU 0.62x raw probes (tierCond = 0.0)
    if (TIER_FILTER === "all" || TIER_FILTER === "high") {
      await page.goto(
        `${origin}/?tier=high-quality&upscaler=cdi-ndlss&ndlssGen=3&scale=0.62&ndlssFg=off&timeOfDayHour=${dom.hour}&timeFlowRate=0`,
        { waitUntil: "domcontentloaded", timeout: 45_000 },
      );
      await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuHighBase === "active", null, { timeout: 90_000 });
      await setupCamera(page, dom);
      for (let t = 0; t < SEQ_FRAMES; t++) {
        await orbitStep(page, dom, t);
        const f = await page.evaluate(() => window.__captureCdiNdlss2Frame?.());
        if (!f) throw new Error(`Missing High frame ${dom.id} t=${t}`);
        entry.frames[t].high = savePassBuffers(domDir, `high_t${t}`, f);
      }
    }

    entry.complete = entry.frames.length === SEQ_FRAMES
      && entry.frames.every((fr) => Boolean(fr.epic && fr.ultra && fr.high));
    manifest.domains = manifest.domains.filter((d) => d.id !== dom.id);
    manifest.domains.push(entry);
    saveManifest();
    console.log(`[${manifest.domains.length}/${ALL_DOMAINS.length}] Captured ${dom.id} (complete=${entry.complete}) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  }

  console.log(JSON.stringify({ ok: true, captured: manifest.domains.length, consoleErrors: consoleErrors.length, pageErrors: pageErrors.length }));
  if (consoleErrors.length) console.log("CONSOLE_ERRORS:", consoleErrors.slice(0, 5));
  if (pageErrors.length) console.log("PAGE_ERRORS:", pageErrors.slice(0, 5));
} finally {
  await browser.close();
}
