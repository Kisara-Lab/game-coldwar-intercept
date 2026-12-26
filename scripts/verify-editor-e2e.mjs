import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { chromium } from "playwright-core";

const distDir = path.resolve("dist");
const outDir = path.resolve(process.env.E2E_OUT_DIR || "dist-e2e-evidence");
fs.mkdirSync(outDir, { recursive: true });

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".wasm": "application/wasm",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".ico": "image/x-icon",
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];
  let filePath = path.join(distDir, urlPath === "/" ? "index.html" : urlPath);
  if (!filePath.startsWith(distDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

const candidates = [
  "/opt/ms-playwright/chromium-1255/chrome-linux64/chrome",
  "/usr/bin/google-chrome",
  "/opt/google/chrome/chrome",
];
const executablePath = candidates.find((p) => fs.existsSync(p));
if (!executablePath) throw new Error("No Chromium/Chrome binary found");

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: [
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
  ],
});

const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  page.on("pageerror", (err) => errors.push(`PAGEERROR: ${err.message}`));

  // 1. CREATE SCENARIO
  await page.goto(`${baseUrl}/scenario-editor.html`, { waitUntil: "networkidle" });
  await page.waitForSelector(".ed-topbar");
  await page.getByRole("button", { name: "New" }).click();
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(outDir, "01-editor-created.png") });
  const orbatAfterNew = await page.locator(".ed-toolbar").textContent();
  assert.ok(orbatAfterNew?.includes("tf-blue-1 (1)"), `Expected tf-blue-1 (1), got: ${orbatAfterNew}`);

  // 2. CONTINUOUS SHIP PLACEMENT INTO TASK GROUP + FORMATION PRESET
  await page.locator(".ed-orbat-group-head").filter({ hasText: "tf-blue-1" }).click();
  await page.waitForTimeout(150);
  await page.getByRole("button", { name: /Place Ship/ }).click();
  await page.waitForTimeout(150);
  assert.ok(await page.locator(".ed-preset-bar").isVisible(), "Preset bar should appear for continuous placement");
  const canvasBox = await page.locator(".ed-canvas-wrap canvas").boundingBox();
  assert.ok(canvasBox, "Canvas bounding box missing");
  // Place 2 escorts continuously without re-clicking tool
  await page.mouse.click(canvasBox.x + canvasBox.width * 0.36, canvasBox.y + canvasBox.height * 0.65);
  await page.waitForTimeout(150);
  await page.mouse.click(canvasBox.x + canvasBox.width * 0.64, canvasBox.y + canvasBox.height * 0.65);
  await page.waitForTimeout(200);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  const orbatAfterShips = await page.locator(".ed-toolbar").textContent();
  assert.ok(orbatAfterShips?.includes("tf-blue-1 (3)"), `Expected tf-blue-1 (3) after continuous placement, got: ${orbatAfterShips}`);

  // Apply Screen formation preset on tf-blue-1
  await page.locator(".ed-orbat-group-head").filter({ hasText: "tf-blue-1" }).click();
  await page.waitForTimeout(150);
  await page.getByRole("button", { name: "Apply Formation" }).click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(outDir, "02-editor-fleet-formation.png") });

  // 3. DRAW / BIND ROUTE ON FLAGSHIP + PLACE AIR FLIGHT + EDIT TRIGGER (t=2s)
  await page.locator(".ed-toolbar").getByRole("button", { name: /blue-cg57-1/ }).click();
  await page.waitForTimeout(150);
  await page.getByRole("button", { name: /Draw \/ Bind Route/ }).click();
  await page.waitForTimeout(150);
  await page.mouse.click(canvasBox.x + canvasBox.width * 0.56, canvasBox.y + canvasBox.height * 0.45);
  await page.waitForTimeout(150);
  await page.mouse.click(canvasBox.x + canvasBox.width * 0.64, canvasBox.y + canvasBox.height * 0.30);
  await page.waitForTimeout(150);
  await page.getByRole("button", { name: "Finish Route" }).click();
  await page.waitForTimeout(200);

  // Place air formation
  await page.getByRole("button", { name: /Place Air/ }).click();
  await page.waitForTimeout(100);
  await page.mouse.click(canvasBox.x + canvasBox.width * 0.72, canvasBox.y + canvasBox.height * 0.52);
  await page.waitForTimeout(150);
  await page.keyboard.press("Escape");

  // Edit trg-reinforce time from 18s -> 2s so it fires quickly in sim
  const timeInput = page.locator(".ed-drawer-body input[type='number']").first();
  await timeInput.fill("2");
  await timeInput.dispatchEvent("change");
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(outDir, "03-editor-route-and-trigger.png") });

  // Switch to Chinese & confirm VALID
  await page.getByRole("button", { name: "中文" }).click();
  await page.waitForTimeout(250);
  const badgeText = await page.locator(".ed-topbar .ed-badge").textContent();
  assert.ok(badgeText?.includes("校验通过"), `Expected VALID badge in zh-CN, got: ${badgeText}`);
  await page.screenshot({ path: path.join(outDir, "04-editor-zh.png") });

  // 4. PLAY IN SIM — MUST SKIP LEGACY SANDBOX SETUP AND SHOW CLEAN BRIEFING!
  await page.getByRole("button", { name: /在仿真中试玩/ }).click();
  await page.waitForURL(/index\.html\?scenarioDraft=/, { timeout: 15000 });
  const launchedUrl = page.url();
  await page.waitForSelector(".scenario-briefing:not(.closed)", { timeout: 25000 });
  await page.waitForTimeout(600);

  const legacyVisible = await page.locator(".sandbox-panel").isVisible().catch(() => false);
  const brandText = (await page.locator(".masthead .brand").textContent()) || "";
  const briefingText = (await page.locator(".scenario-briefing").textContent()) || "";
  await page.screenshot({ path: path.join(outDir, "05-sim-briefing.png") });

  const initialFeed = (await page.locator("#feed").textContent().catch(() => "")) || "";
  assert.equal(legacyVisible, false, "Legacy Sandbox Setup modal MUST be hidden when playing an editor draft!");
  assert.ok(briefingText.includes("EDIT SCENARIO"), "Briefing modal must include ← EDIT SCENARIO button");
  assert.ok(brandText.includes("UNTITLED SCENARIO"), `HUD brand should update to draft title, got: ${brandText}`);

  // 5. START EXERCISE & WAIT FOR TRIGGER TO FIRE + WAVE-REINFORCE + SM-2MR / COMBAT
  await page.locator(".scenario-briefing [data-begin]").click();
  await page.waitForTimeout(400);
  // Speed up sim time (cycle TIME button once if available to 2x/4x so SwiftShader reaches t>=2s fast)
  const speedBtn = page.getByRole("button", { name: /TIME: 1X/i });
  if (await speedBtn.isVisible().catch(() => false)) {
    await speedBtn.click();
    await page.waitForTimeout(100);
    await page.getByRole("button", { name: /TIME:/i }).click();
  }

  const startWait = Date.now();
  let feedText = "";
  let triggerFired = false;
  let samFired = false;
  while (Date.now() - startWait < 65000) {
    await page.waitForTimeout(1500);
    feedText = (await page.locator("#feed").textContent().catch(() => "")) || "";
    if (feedText.includes("TRIGGER [trg-reinforce]") || feedText.includes("wave-reinforce")) {
      triggerFired = true;
    }
    if (/SM-2MR|SM-2ER|RIM-67|LAUNCH|INTERCEPT/i.test(feedText)) {
      samFired = true;
    }
    if (triggerFired && samFired) {
      await page.waitForTimeout(1200);
      break;
    }
  }

  await page.screenshot({ path: path.join(outDir, "06-sim-combat.png") });
  const combinedFeed = `${initialFeed}\n${feedText}`;
  const hasDraftLoaded = combinedFeed.includes("EDITOR DRAFT LOADED");
  const hasDeferred = combinedFeed.includes("SCENARIO WAVE DEFERRED");
  const hasTrack = combinedFeed.includes("TRACK 1");
  const clockText = (await page.locator("#clock").textContent().catch(() => "")) || "";
  const hasEditButton = await page.locator("#flowEditScenario").isVisible().catch(() => false);

  const summary = {
    launchedUrl,
    legacySetupHidden: !legacyVisible,
    hasEditButtonInMasthead: hasEditButton,
    brandText: brandText.trim(),
    clockText: clockText.trim(),
    badgeText,
    hasDraftLoaded,
    hasDeferred,
    hasTrack,
    triggerFired,
    samFired,
    pageErrors: errors,
    feedExcerpt: feedText.slice(0, 1400),
    screenshots: fs.readdirSync(outDir).sort(),
  };
  fs.writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));

  assert.ok(hasDraftLoaded, "Expected EDITOR DRAFT LOADED in #feed");
  assert.ok(triggerFired, "Expected TRIGGER [trg-reinforce] to fire in #feed");
  assert.ok(hasEditButton, "Expected EDIT SCENARIO button in top masthead");
  assert.equal(errors.length, 0, `Unexpected page errors: ${errors.join("; ")}`);
} finally {
  await browser.close();
  server.close();
}
