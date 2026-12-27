import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const base = process.env.APP_URL ?? "http://127.0.0.1:5188/";
const outDir =
  process.env.LAUNCH_OUT_DIR ??
  "C:/Users/AI-Center-A01/.gemini/antigravity/brain/1dd7f15e-5c79-4f16-a166-383be3e832b9/scratch/launch-verify";
fs.mkdirSync(outDir, { recursive: true });

function url(query) {
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}${query}`;
}

async function launchBrowser() {
  return chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
    args: ["--enable-unsafe-webgpu", "--disable-gpu-sandbox", "--renderer-process-limit=1"],
  });
}

async function frameClose(page, camKey = "1", dragDx = 210, dragDy = 45, wheelSteps = 7) {
  await page.keyboard.press(camKey);
  await page.waitForTimeout(220);
  await page.mouse.move(640, 360);
  await page.mouse.down();
  await page.mouse.move(640 + dragDx, 360 + dragDy, { steps: 8 });
  await page.mouse.up();
  for (let i = 0; i < wheelSteps; i++) {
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
}

async function setNoon(page) {
  await page.evaluate(() => {
    const btns = [...document.querySelectorAll("button")];
    const noon = btns.find((b) => b.textContent?.trim() === "12:00");
    noon?.click();
  });
  await page.waitForTimeout(180);
}

async function captureScenario(browser, cfg) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
  page.on("pageerror", (err) => errors.push(err.message));

  try {
    await page.goto(url("tier=webgpu-ultra&ssgi=on&tileShadow=on"), { waitUntil: "domcontentloaded", timeout: 25_000 });
    await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active", null, { timeout: 35_000 });

    const ensureAdvancedTab = async (tab) => {
      const toggle = page.locator("#sbAdvancedToggle");
      if ((await toggle.count()) && (await toggle.getAttribute("aria-expanded")) !== "true") {
        await toggle.click();
      }
      const tabBtn = page.locator(`[data-adv-tab="${tab}"]`);
      if (await tabBtn.count()) await tabBtn.click();
    };
    if (cfg.shipId || cfg.platform || cfg.threat || cfg.count || cfg.interval || cfg.z || cfg.spread !== undefined) {
      await ensureAdvancedTab("threats");
    }
    if (cfg.shipId) {
      const selects = page.locator("select");
      for (let i = 0; i < (await selects.count()); i++) {
        const vals = await selects.nth(i).locator("option").evaluateAll((os) => os.map((o) => o.value));
        if (vals.includes(cfg.shipId)) {
          await selects.nth(i).selectOption(cfg.shipId);
          break;
        }
      }
    }
    if (cfg.platform) await page.locator("#sbPlatform").selectOption(cfg.platform);
    if (cfg.threat) await page.locator("#sbType").selectOption(cfg.threat);
    if (cfg.count) await page.locator("#sbCount").fill(String(cfg.count));
    if (cfg.interval) await page.locator("#sbInterval").fill(String(cfg.interval));
    if (cfg.z) await page.locator("#sbZ").fill(String(cfg.z));
    if (cfg.spread !== undefined) await page.locator("#sbSpread").fill(String(cfg.spread));
    if (cfg.harpoon !== undefined) {
      await ensureAdvancedTab("armament");
      await page.locator("#sbHarpoon").fill(String(cfg.harpoon));
    }

    await page.locator("#sbStart").click();
    await page.waitForTimeout(250);
    await setNoon(page);
    await frameClose(page, cfg.camKey ?? "1", cfg.dragDx ?? 210, cfg.dragDy ?? 40, cfg.wheelSteps ?? 6);

    const waitFrames = async (n) => {
      const s = await page.locator("#scene").evaluate((el) => Number(el.dataset.webGpuRenderedFrames ?? 0));
      await page.waitForFunction(
        (target) => Number(document.querySelector("#scene")?.dataset.webGpuRenderedFrames ?? 0) >= target,
        s + n,
        { timeout: 35_000 },
      );
    };

    if (cfg.triggerHarpoon) {
      await page.waitForTimeout(300);
      await page.keyboard.press("h");
    }

    await page.waitForFunction(cfg.waitExpr, null, { timeout: 35_000 });
    if (cfg.settleFrames) await waitFrames(cfg.settleFrames);

    const telemetry = await page.locator("#scene").evaluate((el) => ({
      launchEffectsSpawned: Number(el.dataset.launchEffectsSpawned ?? 0),
      surfaceStrikeActive: Number(el.dataset.surfaceStrikeActive ?? 0),
      enemyPlatformFired: Number(el.dataset.enemyPlatformFired ?? 0),
      enemyCoversVisible: Number(el.dataset.enemyPlatformCoversVisible ?? 0),
      renderedFrames: Number(el.dataset.webGpuRenderedFrames ?? 0),
      frameMs: Number(el.dataset.gpuFrameMs ?? 0),
    }));
    const buffer = await page.locator("#scene").screenshot();
    return { label: cfg.label, buffer, telemetry, errors };
  } finally {
    await page.close();
  }
}

async function stitch2x2(browser, items, outFile, banner) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    const png = await page.evaluate(async ({ shots, banner }) => {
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
      const grid = document.createElement("canvas");
      grid.width = w * 2;
      grid.height = headH + (h + labelH) * 2;
      const ctx = grid.getContext("2d");
      ctx.fillStyle = "#0a1118";
      ctx.fillRect(0, 0, grid.width, grid.height);
      ctx.fillStyle = "#dce8f4";
      ctx.font = "bold 24px monospace";
      ctx.fillText(banner, 20, 36);
      imgs.forEach((img, idx) => {
        const gx = (idx % 2) * w;
        const gy = headH + Math.floor(idx / 2) * (h + labelH);
        ctx.drawImage(img, gx, gy, w, h);
        ctx.fillStyle = "#101b26";
        ctx.fillRect(gx, gy + h, w, labelH);
        ctx.fillStyle = "#7ce9ff";
        ctx.font = "bold 17px monospace";
        ctx.fillText(shots[idx].label, gx + 14, gy + h + 25);
      });
      return grid.toDataURL("image/png").split(",")[1];
    }, {
      shots: items.map((it) => ({
        label: it.label,
        dataUrl: `data:image/png;base64,${it.buffer.toString("base64")}`,
      })),
      banner,
    });
    fs.writeFileSync(path.join(outDir, outFile), Buffer.from(png, "base64"));
  } finally {
    await page.close();
  }
}

const browser = await launchBrowser();
try {
  const results = [];
  const allErrors = [];

  // 1. CG-57 Mk 41 VLS Hot Launch (deck ring + vertical plume + soft funnel exhaust + pinned flag)
  results.push(
    await captureScenario(browser, {
      label: "CG-57 MK 41 VLS HOT LAUNCH (DECK RING + PLUME)",
      shipId: "ticonderoga",
      threat: "P-500",
      count: 6,
      interval: 0.6,
      z: -240,
      spread: 0,
      camKey: "1",
      dragDx: 230,
      dragDy: 35,
      wheelSteps: 6,
      waitExpr: () => Number(document.querySelector("#scene")?.dataset.launchEffectsSpawned ?? 0) >= 1,
      settleFrames: 4,
    }),
  );

  // 2. CG-57 Harpoon Mk 141 + SRBOC launch
  results.push(
    await captureScenario(browser, {
      label: "CG-57 HARPOON MK 141 CANISTER LAUNCH + EXHAUST",
      shipId: "ticonderoga",
      platform: "slava-moskva",
      threat: "P-500",
      count: 2,
      interval: 2.0,
      z: -320,
      harpoon: 8,
      camKey: "1",
      dragDx: -200,
      dragDy: 45,
      wheelSteps: 6,
      waitExpr: () => Number(document.querySelector("#scene")?.dataset.surfaceStrikeActive ?? 0) >= 1,
      settleFrames: 4,
    }),
  );

  // 3. CGN-9 Mk 10 Twin-Arm Rail Launch (forward 0 rad stow + tail jet + zero fake nuclear smoke)
  results.push(
    await captureScenario(browser, {
      label: "CGN-9 MK 10 RAIL LAUNCH (FWD STOW + NO FUNNEL SMOKE)",
      shipId: "long-beach",
      threat: "P-500",
      count: 4,
      interval: 0.8,
      z: -230,
      spread: 0,
      camKey: "1",
      dragDx: 220,
      dragDy: 45,
      wheelSteps: 7,
      waitExpr: () => Number(document.querySelector("#scene")?.dataset.launchEffectsSpawned ?? 0) >= 1,
      settleFrames: 3,
    }),
  );

  // 4. Project 1164 Moskva P-500 Bazalt double-ended tube blast + flying cap + spinning radars
  results.push(
    await captureScenario(browser, {
      label: "MOSKVA P-500 BAZALT (DOUBLE BLAST + FLYING CAP + RADARS)",
      shipId: "ticonderoga",
      platform: "slava-moskva",
      threat: "P-500",
      count: 4,
      interval: 1.2,
      z: -340,
      spread: 0,
      camKey: "2",
      dragDx: 220,
      dragDy: 40,
      wheelSteps: 7,
      waitExpr: () => Number(document.querySelector("#scene")?.dataset.enemyPlatformFired ?? 0) >= 1,
      settleFrames: 3,
    }),
  );

  for (const r of results) allErrors.push(...r.errors.map((e) => `[${r.label}] ${e}`));
  await stitch2x2(
    browser,
    results.map((r) => ({
      label: `${r.label} (fx:${r.telemetry.launchEffectsSpawned}, opfor:${r.telemetry.enemyPlatformFired}, ${r.telemetry.frameMs.toFixed(1)}ms)`,
      buffer: r.buffer,
    })),
    "launch-effects-4way.png",
    "LAUNCH EFFECTS & SHIP ANIMATIONS VERIFICATION (WEBGPU ULTRA, 12:00 NOON)",
  );

  console.log(
    JSON.stringify(
      {
        ok: allErrors.length === 0 && results.every((r) => r.telemetry.launchEffectsSpawned >= 1 || r.telemetry.enemyPlatformFired >= 1),
        outDir,
        scenarios: results.map((r) => ({ label: r.label, telemetry: r.telemetry })),
        errors: allErrors,
      },
      null,
      2,
    ),
  );
  if (allErrors.length > 0) process.exitCode = 1;
} finally {
  await browser.close();
}
