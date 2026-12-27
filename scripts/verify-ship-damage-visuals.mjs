import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const base = process.env.APP_URL ?? "http://127.0.0.1:5188/";
const outDir = process.env.AB_OUT_DIR ?? path.resolve("tmp-ship-damage-ab");
fs.mkdirSync(outDir, { recursive: true });

function url(pathname, query) {
  const origin = new URL(base).origin;
  return `${origin}${pathname}?${query}`;
}

async function launchBrowser() {
  return chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
    args: ["--enable-unsafe-webgpu", "--disable-gpu-sandbox", "--renderer-process-limit=1"],
  });
}

async function captureGalleryShot(browser, platform, damage, view = "bow-quarter", quality = "epic") {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
  page.on("pageerror", (err) => errors.push(err.message));

  try {
    await page.goto(
      url("/surface-gallery.html", `platform=${platform}&quality=${quality}&view=${view}&damage=${damage}&headless=1`),
      { waitUntil: "domcontentloaded", timeout: 25_000 },
    );
    await page.waitForFunction(() => document.querySelector("canvas")?.dataset.galleryReady === "true", null, { timeout: 25_000 });
    await page.waitForTimeout(180);
    const meta = await page.evaluate(() => window.__surfaceGallery);
    const buffer = await page.locator("canvas").first().screenshot();
    return { platform, damage, view, quality, meta, buffer, errors };
  } finally {
    await page.close();
  }
}

async function stitchGrid(browser, items, cols, rows, outFile, titleBanner, computeDiffs = false) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    const result = await page.evaluate(async ({ shots, cols, rows, banner, wantDiffs }) => {
      const load = (src) => new Promise((res, rej) => {
        const img = new Image();
        img.onload = () => res(img);
        img.onerror = rej;
        img.src = src;
      });
      const imgs = await Promise.all(shots.map((s) => load(s.dataUrl)));
      const w = 880;
      const h = 495;
      const headH = 54;
      const labelH = 38;
      const cellH = h + labelH;

      let diffs = [];
      if (wantDiffs && imgs.length > 0) {
        const pxOf = (img) => {
          const c = document.createElement("canvas");
          c.width = w; c.height = h;
          const ctx = c.getContext("2d");
          ctx.drawImage(img, 0, 0, w, h);
          return ctx.getImageData(0, 0, w, h).data;
        };
        const basePx = pxOf(imgs[0]);
        diffs = imgs.map((img, i) => {
          const data = pxOf(img);
          let changed = 0;
          let diffSum = 0;
          const n = w * h;
          for (let k = 0; k < data.length; k += 4) {
            const d = (Math.abs(data[k] - basePx[k]) + Math.abs(data[k + 1] - basePx[k + 1]) + Math.abs(data[k + 2] - basePx[k + 2])) / 3;
            diffSum += d;
            if (d >= 6) changed++;
          }
          return {
            damage: shots[i].damage,
            meanDiff: Number((diffSum / n).toFixed(2)),
            pctChangedGe6: Number(((changed / n) * 100).toFixed(2)),
          };
        });
      }

      const grid = document.createElement("canvas");
      grid.width = cols * w;
      grid.height = headH + rows * cellH;
      const gctx = grid.getContext("2d");
      gctx.fillStyle = "#0a1118";
      gctx.fillRect(0, 0, grid.width, grid.height);
      gctx.fillStyle = "#dce8f4";
      gctx.font = "bold 24px monospace";
      gctx.fillText(banner, 20, 36);

      imgs.forEach((img, idx) => {
        const gx = (idx % cols) * w;
        const gy = headH + Math.floor(idx / cols) * cellH;
        gctx.drawImage(img, gx, gy, w, h);
        gctx.fillStyle = "#101b26";
        gctx.fillRect(gx, gy + h, w, labelH);
        gctx.fillStyle = "#7ce9ff";
        gctx.font = "bold 17px monospace";
        gctx.fillText(shots[idx].label, gx + 14, gy + h + 25);
      });

      return { png: grid.toDataURL("image/png").split(",")[1], diffs };
    }, {
      shots: items.map((it) => ({
        damage: it.damage ?? "",
        label: it.label,
        dataUrl: `data:image/png;base64,${it.buffer.toString("base64")}`,
      })),
      cols,
      rows,
      banner: titleBanner,
      wantDiffs: computeDiffs,
    });
    fs.writeFileSync(path.join(outDir, outFile), Buffer.from(result.png, "base64"));
    return result.diffs;
  } finally {
    await page.close();
  }
}

async function captureBattleState(browser, damagePreview, label) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
  page.on("pageerror", (err) => errors.push(err.message));

  try {
    const query = `tier=webgpu-ultra&ssgi=on&tileShadow=on${damagePreview ? `&damagePreview=${damagePreview}` : ""}`;
    await page.goto(url("/", query), { waitUntil: "domcontentloaded", timeout: 25_000 });
    await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active", null, { timeout: 35_000 });
    await page.locator("#sbStart").click();

    const waitFrames = async (n) => {
      const s = await page.locator("#scene").evaluate((el) => Number(el.dataset.webGpuRenderedFrames ?? 0));
      await page.waitForFunction(
        (target) => Number(document.querySelector("#scene")?.dataset.webGpuRenderedFrames ?? 0) >= target,
        s + n,
        { timeout: 40_000 },
      );
    };
    await waitFrames(18);
    await page.keyboard.press("Space");
    await page.waitForTimeout(100);

    await page.keyboard.press("1");
    await page.waitForTimeout(200);
    await page.mouse.move(640, 360);
    await page.mouse.down();
    await page.mouse.move(860, 410, { steps: 8 });
    await page.mouse.up();
    for (let i = 0; i < 8; i++) {
      await page.mouse.wheel(0, -180);
      await page.waitForTimeout(45);
    }
    await page.evaluate(() => {
      document.querySelector("#gpuProfClose")?.click?.();
      document.querySelector("#leftRailCollapseBtn")?.click?.();
      document.querySelector("#rightRailCollapseBtn")?.click?.();
      const hud = document.querySelector("#hudRoot");
      if (hud) hud.style.visibility = "hidden";
    });
    await waitFrames(16);

    const telemetry = await page.locator("#scene").evaluate((el) => ({
      stage: el.dataset.shipDamageStage,
      breaches: Number(el.dataset.shipDamageBreaches ?? 0),
      listDeg: Number(el.dataset.shipListDeg ?? 0),
      ssgi: el.dataset.webGpuUltraSsgi,
      tileShadow: el.dataset.webGpuUltraTileShadow,
      frameMs: Number(el.dataset.gpuFrameMs ?? 0),
      fps: Number(el.dataset.gpuFps ?? 0),
    }));
    const buffer = await page.locator("#scene").screenshot();
    return { label, buffer, telemetry, errors };
  } finally {
    await page.close();
  }
}

const browser = await launchBrowser();
try {
  const allErrors = [];
  const gallerySummary = {};
  const closeups = [];

  for (const [id, file, title] of [
    ["cgn-9", "damage-epic-cgn9-4way.png", "CGN-9 LONG BEACH — EPIC DAMAGE PROGRESSION (2048px)"],
    ["cg-57", "damage-epic-cg57-4way.png", "CG-57 TICONDEROGA — EPIC DAMAGE PROGRESSION (2048px)"],
    ["project-1164", "damage-epic-moskva-4way.png", "PROJECT 1164 MOSKVA (121) — EPIC DAMAGE PROGRESSION (2048px)"],
  ]) {
    const shots = [];
    for (const dmg of ["intact", "light", "heavy", "destroyed"]) {
      const s = await captureGalleryShot(browser, id, dmg, "bow-quarter", "epic");
      shots.push({
        damage: dmg,
        label: `${id.toUpperCase()} | ${dmg.toUpperCase()} (${s.meta.damageBreaches} br, ${s.meta.damageListDeg}°, ${s.meta.triangles} tri)`,
        buffer: s.buffer,
        meta: s.meta,
      });
      allErrors.push(...s.errors.map((e) => `[${id}:epic:${dmg}] ${e}`));
    }
    const diffs = await stitchGrid(browser, shots, 2, 2, file, title, true);
    gallerySummary[id] = {
      epicTriangles: shots[0].meta.triangles,
      epicMeshes: shots[0].meta.meshes,
      diffs,
    };

    // Close-up precision equipment damage (heavy)
    const bridgeHeavy = await captureGalleryShot(browser, id, "heavy", "bridge-closeup", "epic");
    const weaponHeavy = await captureGalleryShot(browser, id, "heavy", "weapons-closeup", "epic");
    allErrors.push(...bridgeHeavy.errors.map((e) => `[${id}:bridge-closeup] ${e}`));
    allErrors.push(...weaponHeavy.errors.map((e) => `[${id}:weapons-closeup] ${e}`));
    closeups.push({
      label: `${id.toUpperCase()} | HEAVY BRIDGE & MAST CLOSE-UP (EPIC)`,
      buffer: bridgeHeavy.buffer,
    });
    closeups.push({
      label: `${id.toUpperCase()} | HEAVY WEAPONS & ARRAY CLOSE-UP (EPIC)`,
      buffer: weaponHeavy.buffer,
    });
  }

  await stitchGrid(
    browser,
    closeups,
    2,
    3,
    "damage-epic-closeups.png",
    "EPIC PRECISION EQUIPMENT DAMAGE CLOSE-UPS (FLUSH ARRAYS, SHARED MAST PIVOTS, UNIFIED BAZALT TUBES)",
  );

  // Standard vs EPIC damage LOD comparison (CG-57 + Moskva heavy)
  const lodCmp = [];
  for (const [id, labelPrefix] of [["cg-57", "CG-57"], ["project-1164", "MOSKVA"]]) {
    const std = await captureGalleryShot(browser, id, "heavy", "bow-quarter", "standard");
    const epi = await captureGalleryShot(browser, id, "heavy", "bow-quarter", "epic");
    allErrors.push(...std.errors.map((e) => `[${id}:standard:heavy] ${e}`));
    allErrors.push(...epi.errors.map((e) => `[${id}:epic:heavy] ${e}`));
    lodCmp.push({ label: `${labelPrefix} | STANDARD HEAVY (256px, ${std.meta.triangles} tri)`, buffer: std.buffer });
    lodCmp.push({ label: `${labelPrefix} | EPIC HEAVY (2048px, ${epi.meta.triangles} tri)`, buffer: epi.buffer });
  }
  await stitchGrid(
    browser,
    lodCmp,
    2,
    2,
    "damage-lod-standard-vs-epic.png",
    "DAMAGE MODEL LOD COMPARISON — STANDARD (256px) VS EPIC (2048px)",
  );

  // Live WebGPU Ultra battlefield damage progression
  const battle = [];
  for (const [preview, label] of [
    [null, "BATTLE INTACT"],
    ["heavy", "BATTLE HEAVY DAMAGE"],
    ["destroyed", "BATTLE CRITICAL / SINKING"],
  ]) {
    const b = await captureBattleState(browser, preview, label);
    battle.push(b);
    allErrors.push(...b.errors.map((e) => `[${label}] ${e}`));
  }
  await stitchGrid(
    browser,
    battle.map((b) => ({
      label: `${b.label} (${b.telemetry.breaches}br, ${b.telemetry.listDeg}°, ${b.telemetry.frameMs.toFixed(1)}ms)`,
      buffer: b.buffer,
    })),
    3,
    1,
    "webgpu-battle-damage.png",
    "LIVE WEBGPU ULTRA BATTLEFIELD DAMAGE PROGRESSION (SSGI + TILESHADOW)",
  );

  console.log(JSON.stringify({
    outDir,
    gallerySummary,
    battle: battle.map((b) => ({ label: b.label, telemetry: b.telemetry })),
    errors: allErrors,
  }, null, 2));

  const ok =
    allErrors.length === 0 &&
    Object.values(gallerySummary).every((g) => g.diffs[2].pctChangedGe6 > 2.0 && g.diffs[3].pctChangedGe6 > 4.0) &&
    battle[1].telemetry.breaches >= 3 &&
    battle[2].telemetry.breaches >= 4 &&
    Math.abs(battle[2].telemetry.listDeg) >= 10;

  if (!ok) process.exitCode = 1;
} finally {
  await browser.close();
}
