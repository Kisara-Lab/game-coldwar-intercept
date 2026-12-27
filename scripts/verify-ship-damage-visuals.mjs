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

async function captureGalleryShot(browser, platform, damage, view = "bow-quarter") {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
  page.on("pageerror", (err) => errors.push(err.message));

  try {
    await page.goto(
      url("/surface-gallery.html", `platform=${platform}&quality=ultra&view=${view}&damage=${damage}&headless=1`),
      { waitUntil: "domcontentloaded", timeout: 25_000 },
    );
    await page.waitForFunction(() => document.querySelector("canvas")?.dataset.galleryReady === "true", null, { timeout: 25_000 });
    await page.waitForTimeout(180);
    const meta = await page.evaluate(() => window.__surfaceGallery);
    const buffer = await page.locator("canvas").first().screenshot();
    return { platform, damage, view, meta, buffer, errors };
  } finally {
    await page.close();
  }
}

async function stitch2x2(browser, items, outFile, titlePrefix) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    const result = await page.evaluate(async ({ shots, prefix }) => {
      const load = (src) => new Promise((res, rej) => {
        const img = new Image();
        img.onload = () => res(img);
        img.onerror = rej;
        img.src = src;
      });
      const imgs = await Promise.all(shots.map((s) => load(s.dataUrl)));
      const w = imgs[0].width;
      const h = imgs[0].height;

      const pxOf = (img) => {
        const c = document.createElement("canvas");
        c.width = w; c.height = h;
        const ctx = c.getContext("2d");
        ctx.drawImage(img, 0, 0);
        return ctx.getImageData(0, 0, w, h).data;
      };
      const basePx = pxOf(imgs[0]);
      const diffs = imgs.map((img, i) => {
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

      const grid = document.createElement("canvas");
      grid.width = w * 2;
      grid.height = h * 2;
      const gctx = grid.getContext("2d");
      imgs.forEach((img, idx) => {
        const gx = (idx % 2) * w;
        const gy = Math.floor(idx / 2) * h;
        gctx.drawImage(img, gx, gy);
        gctx.fillStyle = "rgba(6,14,22,0.8)";
        gctx.fillRect(gx + 12, gy + 12, 480, 42);
        gctx.fillStyle = "#7ce9ff";
        gctx.font = "bold 20px monospace";
        gctx.fillText(`${prefix} // ${shots[idx].label}`, gx + 22, gy + 40);
      });

      return { png: grid.toDataURL("image/png").split(",")[1], diffs };
    }, {
      shots: items.map((it) => ({
        damage: it.damage,
        label: `${it.damage.toUpperCase()} (${it.meta.damageBreaches} breaches, ${it.meta.damageListDeg}°, ${it.meta.triangles} tri)`,
        dataUrl: `data:image/png;base64,${it.buffer.toString("base64")}`,
      })),
      prefix: titlePrefix,
    });
    fs.writeFileSync(path.join(outDir, outFile), Buffer.from(result.png, "base64"));
    return result.diffs;
  } finally {
    await page.close();
  }
}

async function stitchRow(browser, items, outFile) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    const png = await page.evaluate(async (shots) => {
      const load = (src) => new Promise((res, rej) => {
        const img = new Image();
        img.onload = () => res(img);
        img.onerror = rej;
        img.src = src;
      });
      const imgs = await Promise.all(shots.map((s) => load(s.dataUrl)));
      const w = imgs[0].width;
      const h = imgs[0].height;
      const c = document.createElement("canvas");
      c.width = w * imgs.length;
      c.height = h;
      const ctx = c.getContext("2d");
      imgs.forEach((img, idx) => {
        const gx = idx * w;
        ctx.drawImage(img, gx, 0);
        ctx.fillStyle = "rgba(6,14,22,0.8)";
        ctx.fillRect(gx + 12, 12, 540, 42);
        ctx.fillStyle = "#7ce9ff";
        ctx.font = "bold 20px monospace";
        ctx.fillText(shots[idx].label, gx + 22, 40);
      });
      return c.toDataURL("image/png").split(",")[1];
    }, items.map((it) => ({
      label: it.label,
      dataUrl: `data:image/png;base64,${it.buffer.toString("base64")}`,
    })));
    fs.writeFileSync(path.join(outDir, outFile), Buffer.from(png, "base64"));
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

    // Frame close on sunlit starboard 3/4 view of flagship.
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
  const intactShots = [];

  for (const [id, file, title] of [
    ["cgn-9", "gallery-cgn9-damage-4way.png", "CGN-9 LONG BEACH"],
    ["cg-57", "gallery-cg57-damage-4way.png", "CG-57 LAKE CHAMPLAIN"],
    ["project-1164", "gallery-moskva-damage-4way.png", "MOSKVA (P1164)"],
  ]) {
    const shots = [];
    for (const dmg of ["intact", "light", "heavy", "destroyed"]) {
      const s = await captureGalleryShot(browser, id, dmg, "bow-quarter");
      shots.push(s);
      allErrors.push(...s.errors.map((e) => `[${id}:${dmg}] ${e}`));
    }
    intactShots.push({ label: `${title} (${shots[0].meta.triangles} tri)`, buffer: shots[0].buffer });
    const diffs = await stitch2x2(browser, shots, file, title);
    gallerySummary[id] = {
      triangles: shots[0].meta.triangles,
      meshes: shots[0].meta.meshes,
      diffs,
    };
  }

  await stitchRow(browser, intactShots, "gallery-3ships-upgraded-intact.png");

  // Live WebGPU Ultra battlefield damage progression (SSGI + TileShadow active!)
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
  await stitchRow(
    browser,
    battle.map((b) => ({
      label: `${b.label} (${b.telemetry.breaches}br, ${b.telemetry.listDeg}°, ${b.telemetry.frameMs.toFixed(1)}ms)`,
      buffer: b.buffer,
    })),
    "webgpu-ultra-battle-damage.png",
  );

  console.log(JSON.stringify({
    outDir,
    gallerySummary,
    battle: battle.map((b) => ({ label: b.label, telemetry: b.telemetry })),
    errors: allErrors,
  }, null, 2));

  const ok =
    allErrors.length === 0 &&
    Object.values(gallerySummary).every((g) => g.diffs[2].pctChangedGe6 > 3.0 && g.diffs[3].pctChangedGe6 > 5.0) &&
    battle[1].telemetry.breaches >= 3 &&
    battle[2].telemetry.breaches >= 4 &&
    Math.abs(battle[2].telemetry.listDeg) >= 10;

  if (!ok) process.exitCode = 1;
} finally {
  await browser.close();
}
