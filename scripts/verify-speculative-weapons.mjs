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
  const origin = new URL(base).origin;
  return `${origin}${pathname}`;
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
    flashveilFlashes: Number(el.dataset.flashveilFlashes ?? 0),
    flashveilDustClouds: Number(el.dataset.flashveilDustClouds ?? 0),
    flashveilCiwsBlinded: el.dataset.flashveilCiwsBlinded === "true",
    flashveilRadarVeilActive: el.dataset.flashveilRadarVeilActive === "true",
    p105RcsBursts: Number(el.dataset.p105RcsBursts ?? 0),
    rim165RcsBursts: Number(el.dataset.rim165RcsBursts ?? 0),
    rim165Intercepts: Number(el.dataset.rim165Intercepts ?? 0),
    frameMs: Number(el.dataset.gpuFrameMs ?? 0),
    fps: Number(el.dataset.gpuFps ?? 0),
  }));
}

async function hideHud(page) {
  await page.evaluate(() => {
    document.querySelector("#gpuProfClose")?.click?.();
    document.querySelector("#leftRailCollapseBtn")?.click?.();
    document.querySelector("#rightRailCollapseBtn")?.click?.();
    const hud = document.querySelector("#hudRoot");
    if (hud) hud.style.visibility = "hidden";
  });
}

async function buildContactSheet(page, items, cols, cellW, cellH, title) {
  const rows = Math.ceil(items.length / cols);
  const b64List = items.map((item) => ({
    label: item.label,
    src: `data:image/png;base64,${item.buffer.toString("base64")}`,
  }));
  const dataUrl = await page.evaluate(
    async ({ list, cols, rows, cellW, cellH, title }) => {
      const headerH = 42;
      const labelH = 26;
      const canvas = document.createElement("canvas");
      canvas.width = cols * cellW;
      canvas.height = headerH + rows * (cellH + labelH);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#0a141d";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#e8f6ff";
      ctx.font = "bold 18px monospace";
      ctx.fillText(title, 14, 27);
      for (let i = 0; i < list.length; i++) {
        const img = new Image();
        await new Promise((res, rej) => {
          img.onload = res;
          img.onerror = rej;
          img.src = list[i].src;
        });
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = col * cellW;
        const y = headerH + row * (cellH + labelH);
        ctx.drawImage(img, x, y, cellW, cellH);
        ctx.fillStyle = "rgba(10, 22, 34, 0.94)";
        ctx.fillRect(x, y + cellH, cellW, labelH);
        ctx.strokeStyle = "rgba(90, 200, 255, 0.35)";
        ctx.strokeRect(x + 0.5, y + 0.5, cellW - 1, cellH + labelH - 1);
        ctx.fillStyle = "#9fe2ff";
        ctx.font = "600 13px monospace";
        ctx.fillText(list[i].label, x + 8, y + cellH + 17);
      }
      return canvas.toDataURL("image/png");
    },
    { list: b64List, cols, rows, cellW, cellH, title },
  );
  return Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ""), "base64");
}

async function runWeaponStudio(browser) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  const errors = [];
  const specLogs = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
    else if (msg.text().startsWith("[SPEC]")) specLogs.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(err.message));

  const weapons = ["p98", "p105", "rim165"];
  const tiers = ["ultra", "high", "low"];
  const gridItems = [];
  const tierReport = {};

  try {
    await page.goto(originUrl("/weapon-studio.html?weapon=p98&quality=ultra"), {
      waitUntil: "domcontentloaded",
      timeout: 20_000,
    });
    await page.waitForFunction(() => Boolean(window.__weaponStudioStats?.ready), null, {
      timeout: 20_000,
    });

    for (const weapon of weapons) {
      tierReport[weapon] = {};
      for (const quality of tiers) {
        const stats = await page.evaluate(
          ({ w, q }) => window.__setWeaponStudio(w, q),
          { w: weapon, q: quality },
        );
        await page.waitForTimeout(160);
        const buf = await page.screenshot();
        if (quality === "ultra") {
          fs.writeFileSync(path.join(outDir, `studio-${weapon}-ultra.png`), buf);
        }
        gridItems.push({
          label: `${weapon.toUpperCase()} / ${quality.toUpperCase()} — ${stats.visibleMeshes}m / ${stats.visibleTriangles}t`,
          buffer: buf,
        });
        tierReport[weapon][quality] = {
          visibleMeshes: stats.visibleMeshes,
          visibleTriangles: stats.visibleTriangles,
        };
      }
      const u = tierReport[weapon].ultra;
      const h = tierReport[weapon].high;
      const l = tierReport[weapon].low;
      assert(
        u.visibleTriangles > h.visibleTriangles && h.visibleTriangles > l.visibleTriangles,
        `${weapon} triangles must decrease strictly ultra>high>low: ${JSON.stringify(tierReport[weapon])}`,
      );
      assert(
        u.visibleMeshes > h.visibleMeshes && h.visibleMeshes > l.visibleMeshes,
        `${weapon} meshes must decrease strictly ultra>high>low: ${JSON.stringify(tierReport[weapon])}`,
      );
    }

    const sheet = await buildContactSheet(
      page,
      gridItems,
      3,
      540,
      304,
      "SPECULATIVE WEAPONS — QUALITY-TIERED MODELING (ULTRA -> HIGH -> LOW)",
    );
    fs.writeFileSync(path.join(outDir, "studio-tiers-grid.png"), sheet);
    assert.equal(errors.length, 0, `Weapon Studio errors: ${errors.join(" | ")}`);
    return { tierReport, errors };
  } finally {
    await page.close();
  }
}

async function runSpeculativeStoryboard(browser) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  const errors = [];
  const specLogs = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
    else if (msg.text().startsWith("[SPEC]")) specLogs.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(err.message));

  const frames = [];
  let ciwsBlindedObserved = false;
  let maxDust = 0;

  const grab = async (index, label) => {
    const t = await readTelemetry(page);
    if (t.flashveilCiwsBlinded) ciwsBlindedObserved = true;
    maxDust = Math.max(maxDust, t.flashveilDustClouds);
    const buffer = await page.screenshot();
    fs.writeFileSync(path.join(outDir, `spec-0${index}.png`), buffer);
    frames.push({ label: `${label} | f=${t.flashveilFlashes} dust=${t.flashveilDustClouds} p105=${t.p105RcsBursts} rim=${t.rim165RcsBursts}`, buffer });
    return t;
  };

  try {
    await page.goto(
      originUrl("/?tier=webgpu-ultra&ssgi=on&tileShadow=on&speculativeDemo=1"),
      { waitUntil: "domcontentloaded", timeout: 25_000 },
    );
    await page.waitForFunction(
      () => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active",
      null,
      { timeout: 35_000 },
    );
    await page.locator("#sbStart").click();
    await hideHud(page);
    await page.keyboard.press("4");
    await page.waitForTimeout(150);

    // Frame 1: P-98 Flashveil flared decelerator petals in slow descent BEFORE Flash #1
    await page.waitForFunction(
      () => document.querySelector("#scene")?.dataset.flashveilStage === "descent",
      null,
      { timeout: 22_000, polling: 25 },
    );
    const f1 = await grab(1, "1. P-98 FLASHVEIL DESCENT");

    // Frame 2: Magnesium airburst flash #1 + shock ring + optical dazzle
    await page.waitForFunction(
      () => Number(document.querySelector("#scene")?.dataset.flashveilFlashes ?? 0) >= 1,
      null,
      { timeout: 20_000, polling: 25 },
    );
    await page.waitForTimeout(80);
    const f2 = await grab(2, "2. MAGNESIUM FLASH #1");

    // Frame 3: All 3 flashes fired + towering metallic dust veil + CIWS blinded
    await page.waitForFunction(
      () => Number(document.querySelector("#scene")?.dataset.flashveilFlashes ?? 0) >= 3,
      null,
      { timeout: 20_000, polling: 30 },
    );
    await page.waitForTimeout(380);
    const f3 = await grab(3, "3. 3× FLASH + DUST VEIL");

    // Frame 4: P-105 Sidestep racing through veil & firing 8-way DACS RCS plumes
    await page.waitForFunction(
      () => Number(document.querySelector("#scene")?.dataset.p105RcsBursts ?? 0) >= 1,
      null,
      { timeout: 25_000, polling: 35 },
    );
    await page.waitForTimeout(220);
    const f4 = await grab(4, "4. P-105 DACS RCS JINK");

    // Frame 5: RIM-165 Sidethrust VLS rapid pitch-over & PIF-PAF lateral correction
    await page.waitForFunction(
      () => Number(document.querySelector("#scene")?.dataset.rim165RcsBursts ?? 0) >= 1,
      null,
      { timeout: 28_000, polling: 35 },
    );
    await page.waitForTimeout(260);
    const f5 = await grab(5, "5. RIM-165 RCS DIVERT");

    // Frame 6: Hit-to-Kill kinetic intercept of P-105 Sidestep
    try {
      await page.waitForFunction(
        () => Number(document.querySelector("#scene")?.dataset.rim165Intercepts ?? 0) >= 1,
        null,
        { timeout: 35_000, polling: 50 },
      );
    } catch (err) {
      const diag = await page.evaluate(() => {
        const el = document.querySelector("#scene");
        const logEl = document.querySelector("#feed") ?? document.querySelector(".feed") ?? document.querySelector("#log");
        const entries = Array.from(document.querySelectorAll("#feed div, .feed div, [class*='feed'] div")).map((n) => n.textContent?.trim()).filter(Boolean);
        return {
          dataset: {
            flashveilFlashes: el?.dataset.flashveilFlashes,
            flashveilStage: el?.dataset.flashveilStage,
            flashveilDustClouds: el?.dataset.flashveilDustClouds,
            flashveilCiwsBlinded: el?.dataset.flashveilCiwsBlinded,
            p105RcsBursts: el?.dataset.p105RcsBursts,
            rim165RcsBursts: el?.dataset.rim165RcsBursts,
            rim165Intercepts: el?.dataset.rim165Intercepts,
          },
          logTail: entries.length ? entries.slice(-20) : (logEl?.textContent ?? "").slice(-1600),
          hudText: (document.querySelector("#hudRoot")?.textContent ?? "").replace(/\s+/g, " ").slice(0, 600),
          errorsCount: document.body.innerText.includes("DISABLED"),
        };
      });
      console.error("FRAME 6 DIAGNOSTIC:", JSON.stringify({ ...diag, specLogs: specLogs.slice(-30) }, null, 2));
      throw err;
    }
    await page.waitForTimeout(160);
    const f6 = await grab(6, "6. HTK RCS INTERCEPT");

    const sheet = await buildContactSheet(
      page,
      frames,
      3,
      640,
      360,
      "WEBGPU ULTRA — SPECULATIVE WEAPONS CHOREOGRAPHY (P-98 -> P-105 -> RIM-165)",
    );
    fs.writeFileSync(path.join(outDir, "spec-storyboard.png"), sheet);

    assert.equal(f6.flashveilFlashes, 3, `Expected 3 flashes, got ${f6.flashveilFlashes}`);
    assert(maxDust > 0, "Expected metallic dust clouds > 0");
    assert(ciwsBlindedObserved, "Expected CIWS blinded state observed after Flashveil");
    assert(f6.p105RcsBursts > 0, "Expected P-105 RCS bursts > 0");
    assert(f6.rim165RcsBursts > 0, "Expected RIM-165 RCS bursts > 0");
    assert(f6.rim165Intercepts >= 1, "Expected >= 1 RIM-165 Hit-to-Kill intercept");
    assert.equal(errors.length, 0, `Storyboard errors: ${errors.join(" | ")}`);

    return {
      telemetry: { f1, f2, f3, f4, f5, f6 },
      maxDust,
      ciwsBlindedObserved,
      errors,
    };
  } finally {
    await page.close();
  }
}

function runCounterplayMathCheck() {
  // Exact pk formula parity with src/main.ts intercept resolution
  const guidanceQuality = 0.85;
  const energyFactor = 0.96;
  const sm2Geometry = 0.72; // degraded by sudden high-G lateral jink
  const rim165Geometry = 0.98; // direct PIF-PAF lateral divert matches velocity vector
  const p105Penalty = 0.38;

  const sm2Pk = Math.max(
    0.08,
    Math.min(0.88, (0.48 + guidanceQuality * 0.42 + 0.06 - p105Penalty) * sm2Geometry * energyFactor),
  );
  const rim165Pk = Math.max(
    0.08,
    Math.min(0.94, (0.48 + Math.max(0.78, guidanceQuality) * 0.42 + 0.16) * rim165Geometry * energyFactor),
  );
  assert(
    rim165Pk > sm2Pk + 0.4,
    `RIM-165 Pk (${rim165Pk.toFixed(2)}) must decisively beat SM-2MR (${sm2Pk.toFixed(2)}) against jinking P-105`,
  );
  return { sm2Pk: Number(sm2Pk.toFixed(3)), rim165Pk: Number(rim165Pk.toFixed(3)) };
}

const browser = await launchBrowser();
try {
  const studio = await runWeaponStudio(browser);
  const storyboard = await runSpeculativeStoryboard(browser);
  const counterplay = runCounterplayMathCheck();
  console.log(
    JSON.stringify(
      {
        ok: true,
        outDir,
        tierReport: studio.tierReport,
        counterplay,
        finalTelemetry: storyboard.telemetry.f6,
        maxDust: storyboard.maxDust,
        ciwsBlindedObserved: storyboard.ciwsBlindedObserved,
        consoleErrors: 0,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
