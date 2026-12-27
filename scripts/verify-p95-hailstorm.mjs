import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const base = process.env.APP_URL ?? "http://127.0.0.1:5188/";
const outDir = process.env.AB_OUT_DIR ?? path.resolve("tmp-p95-hailstorm");
fs.mkdirSync(outDir, { recursive: true });

function url(query) {
  const origin = new URL(base).origin;
  return `${origin}/?${query}`;
}

async function launchBrowser() {
  return chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
    args: ["--enable-unsafe-webgpu", "--disable-gpu-sandbox", "--renderer-process-limit=1"],
  });
}

async function readTelemetry(page) {
  return page.locator("#scene").evaluate((el) => ({
    status: el.dataset.webGpuUltraStatus,
    clusterStage: el.dataset.clusterStage,
    activeSubs: Number(el.dataset.clusterActiveSubmunitions ?? 0),
    activeJets: Number(el.dataset.clusterActiveJets ?? 0),
    ciwsKills: Number(el.dataset.clusterCiwsKills ?? 0),
    totalImpacts: Number(el.dataset.clusterTotalImpacts ?? 0),
    subsystemsHit: Number(el.dataset.clusterSubsystemsHit ?? 0),
    breaches: Number(el.dataset.shipDamageBreaches ?? 0),
    shipStage: el.dataset.shipDamageStage,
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

async function captureStoryboard(browser) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
  page.on("pageerror", (err) => errors.push(err.message));

  const frames = [];
  const grab = async (label) => {
    const t = await readTelemetry(page);
    const buffer = await page.locator("#scene").screenshot();
    frames.push({ label, buffer, telemetry: t });
    return t;
  };

  try {
    await page.goto(url("tier=webgpu-ultra&ssgi=on&tileShadow=on&p95Demo=1"), { waitUntil: "domcontentloaded", timeout: 25_000 });
    await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active", null, { timeout: 35_000 });
    await page.locator("#sbStart").click();
    await hideHud(page);

    // Frame 1: Close-up missile chase of closed P-95 Hailstorm carrier in cruise
    await page.keyboard.press("3");
    await page.waitForTimeout(150);
    await page.mouse.move(640, 360);
    for (let i = 0; i < 6; i++) {
      await page.mouse.wheel(0, -180);
      await page.waitForTimeout(25);
    }
    await grab("1. CRUISE (CLOSED FAIRING)");

    // Frame 2: Terminal pop-up climb + RCS cold-gas attitude thrusters
    await page.waitForFunction(
      () => {
        const s = document.querySelector("#scene")?.dataset.clusterStage;
        return s === "approach-rcs" || s === "fairing-jettison" || s === "submunition-spread";
      },
      null,
      { timeout: 25_000, polling: 40 },
    );
    await grab("2. POP-UP & RCS ATTITUDE");

    // Frame 3: 4-petal explosive-bolt fairing jettison exposing 42-cell honeycomb bay
    await page.waitForFunction(
      () => {
        const s = document.querySelector("#scene")?.dataset.clusterStage;
        return s === "fairing-jettison" || s === "submunition-spread" || s === "jet-barrage";
      },
      null,
      { timeout: 25_000, polling: 40 },
    );
    for (let i = 0; i < 3; i++) {
      await page.mouse.wheel(0, 180);
      await page.waitForTimeout(15);
    }
    await grab("3. 4-PETAL JETTISON");

    // Frame 4: 3-wave 42-submunition spread + unfolding fins + CIWS flak
    await page.waitForFunction(
      () => {
        const el = document.querySelector("#scene");
        return Number(el?.dataset.clusterActiveSubmunitions ?? 0) >= 18 || el?.dataset.clusterStage === "jet-barrage";
      },
      null,
      { timeout: 20_000, polling: 40 },
    );
    await grab("4. 42 SUBMUNITIONS + CIWS");

    // Frame 5: Shaped-charge EFP metal jets & anti-radar EMP barrage slamming the ship!
    await page.waitForFunction(
      () => {
        const el = document.querySelector("#scene");
        return Number(el?.dataset.clusterActiveJets ?? 0) >= 1 || Number(el?.dataset.clusterTotalImpacts ?? 0) >= 2;
      },
      null,
      { timeout: 20_000, polling: 40 },
    );
    await page.keyboard.press("1");
    await page.mouse.move(640, 360);
    await page.mouse.down();
    await page.mouse.move(820, 390, { steps: 3 });
    await page.mouse.up();
    for (let i = 0; i < 3; i++) {
      await page.mouse.wheel(0, -180);
      await page.waitForTimeout(15);
    }
    const jetFrame = await grab("5. EFP METAL-JET BARRAGE");
    fs.writeFileSync(path.join(outDir, "p95-hailstorm-jet-barrage-closeup.png"), frames[frames.length - 1].buffer);

    // Frame 6: Post-strike Mission Kill (surface radars/masts/launchers stripped & burning)
    await page.waitForFunction(
      () => document.querySelector("#scene")?.dataset.clusterStage === "complete",
      null,
      { timeout: 25_000, polling: 100 },
    );
    await page.waitForTimeout(1200);
    const post = await grab("6. TOPSIDE MISSION KILL");

    const shipText = await page.locator("#shipState").textContent().catch(() => "");
    const damageSummary = await page.locator("#damageSummary").textContent().catch(() => "");

    // Stitch 3x2 storyboard grid
    const stitchPage = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    try {
      const png = await stitchPage.evaluate(async (shots) => {
        const load = (src) => new Promise((res, rej) => {
          const img = new Image();
          img.onload = () => res(img);
          img.onerror = rej;
          img.src = src;
        });
        const imgs = await Promise.all(shots.map((s) => load(s.dataUrl)));
        const w = 800;
        const h = 450;
        const c = document.createElement("canvas");
        c.width = w * 3;
        c.height = h * 2;
        const ctx = c.getContext("2d");
        imgs.forEach((img, i) => {
          const gx = (i % 3) * w;
          const gy = Math.floor(i / 3) * h;
          ctx.drawImage(img, gx, gy, w, h);
          ctx.fillStyle = "rgba(6,14,22,0.82)";
          ctx.fillRect(gx + 10, gy + 10, 520, 36);
          ctx.fillStyle = "#ffba5a";
          ctx.font = "bold 18px monospace";
          ctx.fillText(shots[i].title, gx + 18, gy + 34);
        });
        return c.toDataURL("image/png").split(",")[1];
      }, frames.map((f) => ({
        title: `${f.label} | sub:${f.telemetry.activeSubs} jet:${f.telemetry.activeJets} ciws:${f.telemetry.ciwsKills} hit:${f.telemetry.totalImpacts}`,
        dataUrl: `data:image/png;base64,${f.buffer.toString("base64")}`,
      })));
      fs.writeFileSync(path.join(outDir, "p95-hailstorm-6frame-storyboard.png"), Buffer.from(png, "base64"));
    } finally {
      await stitchPage.close();
    }

    return {
      frames: frames.map((f) => ({ label: f.label, telemetry: f.telemetry })),
      jetFrame,
      post,
      shipText,
      damageSummary,
      errors,
    };
  } finally {
    await page.close();
  }
}

const browser = await launchBrowser();
try {
  const result = await captureStoryboard(browser);
  console.log(JSON.stringify({ outDir, ...result }, null, 2));
  const ok =
    result.errors.length === 0 &&
    result.post.clusterStage === "complete" &&
    result.post.totalImpacts >= 12 &&
    result.post.subsystemsHit >= 12 &&
    result.post.breaches >= 3;
  if (!ok) process.exitCode = 1;
} finally {
  await browser.close();
}
