import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const defaultChromePath = process.platform === "win32"
  ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
  : process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    : "/usr/bin/google-chrome";

const baseUrl = (process.env.APP_URL ?? "http://127.0.0.1:5188/").replace(/\/$/, "");
const outDir = process.env.OUT_DIR ? path.resolve(process.env.OUT_DIR) : process.cwd();
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH ?? defaultChromePath,
  args: ["--use-angle=swiftshader", "--renderer-process-limit=1", "--disable-background-networking"],
});

const errors = [];
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
page.on("pageerror", (err) => errors.push(err.message));

try {
  await page.goto(`${baseUrl}/scenario-editor.html`, { waitUntil: "domcontentloaded", timeout: 20_000 });
  await page.locator(".ed-shell").waitFor({ state: "visible", timeout: 15_000 });
  await page.waitForTimeout(300);

  // 1) Scenario Inspector: verify all 8 time-of-day presets, Start Hour, Time Flow, Coast Backdrop
  const scenarioChecks = await page.evaluate(() => {
    const selects = [...document.querySelectorAll("select")];
    const todSelect = selects.find((s) => [...s.options].some((o) => o.value === "polar-twilight"));
    const flowSelect = selects.find((s) => [...s.options].some((o) => o.value === "360"));
    const coastSelect = selects.find((s) => [...s.options].some((o) => o.value === "norwegian-barents-distant-coast"));
    return {
      todOptions: todSelect ? [...todSelect.options].map((o) => o.value) : [],
      flowOptions: flowSelect ? [...flowSelect.options].map((o) => o.value) : [],
      coastOptions: coastSelect ? [...coastSelect.options].map((o) => o.value) : [],
      badge: document.querySelector(".ed-badge")?.textContent ?? "",
    };
  });
  for (const preset of ["afternoon", "polar-twilight", "dawn", "noon", "golden", "dusk", "blue-hour", "midnight"]) {
    assert.ok(scenarioChecks.todOptions.includes(preset), `Missing timeOfDay preset: ${preset}`);
  }
  assert.deepEqual(scenarioChecks.flowOptions, ["0", "1", "60", "360"], "Time Flow select must expose 0/1/60/360");
  assert.ok(scenarioChecks.coastOptions.includes("norwegian-barents-distant-coast"), "Coast Backdrop select missing option");

  // Select midnight + 60x flow rate
  const todSelect = page.locator("select").filter({ has: page.locator('option[value="midnight"]') }).first();
  await todSelect.selectOption("midnight");

  // 2) Add a threat wave via the Place Threat tool & verify all 3 new concept weapons exist
  const placeThreatBtn = page.getByRole("button", { name: /Place Threat|连续放波次/ }).first();
  await placeThreatBtn.click();
  await page.waitForTimeout(150);
  const toolbarThreatSelect = page.locator(".ed-tool-options select, .ed-subtoolbar select").first();
  const canvas = page.locator(".ed-canvas-wrap canvas").first();
  const cbox = await canvas.boundingBox();
  assert.ok(cbox, "Editor canvas must exist");
  await page.mouse.click(cbox.x + cbox.width * 0.5, cbox.y + cbox.height * 0.3);
  await page.waitForTimeout(200);

  // Switch back to Select and open Threats tab to click the newly created wave
  await page.keyboard.press("Escape");
  const threatsTab = page.locator("button").filter({ hasText: /Threat Waves|威胁波次/ }).first();
  if (await threatsTab.count()) await threatsTab.click();
  await page.waitForTimeout(150);
  const waveItem = page.locator(".ed-item, button").filter({ hasText: /wave/i }).first();
  if (await waveItem.count()) await waveItem.click();
  await page.waitForTimeout(150);

  const threatSelect = page.locator("select").filter({ has: page.locator('option[value="P-105 Sidestep"]') }).first();
  const threatOpts = await threatSelect.locator("option").evaluateAll((os) => os.map((o) => o.value));
  for (const w of ["P-95 Hailstorm", "P-98 Flashveil", "P-105 Sidestep"]) {
    assert.ok(threatOpts.includes(w), `Missing new anti-ship weapon in editor: ${w}`);
  }
  await threatSelect.selectOption("P-105 Sidestep");
  await page.waitForTimeout(200);

  // Verify editor reports VALID (0 errors) with P-105 Sidestep + midnight
  const badgeAfterThreat = await page.locator(".ed-badge").first().textContent();
  assert.ok(/VALID|通过|0 ERR/i.test(badgeAfterThreat ?? ""), `Expected valid scenario with P-105 Sidestep, got badge: ${badgeAfterThreat}`);

  await page.screenshot({ path: path.join(outDir, "scenario-editor-1440.png") });

  // 3) Check ship loadout includes RIM-165 and set it to 24
  const forcesTab = page.locator("button").filter({ hasText: /Forces|兵力/ }).first();
  if (await forcesTab.count()) await forcesTab.click();
  await page.waitForTimeout(150);
  const blueShipBtn = page.locator(".ed-item, button").filter({ hasText: /ticonderoga|blue-/i }).first();
  await blueShipBtn.click();
  await page.waitForTimeout(200);
  const rim165Label = page.locator(".ed-subcard .ed-field").filter({ hasText: /RIM-165/ }).first();
  assert.equal(await rim165Label.isVisible(), true, "Ship loadout editor must expose RIM-165");
  await rim165Label.locator("input").fill("24");
  await rim165Label.locator("input").dispatchEvent("change");
  await page.waitForTimeout(200);

  // 4) Click Play/Launch -> verify main simulator receives RIM-165=24 and midnight timeOfDay!
  const playBtn = page.locator(".ed-topbar .ed-btn.primary").first();
  await playBtn.click();
  await page.waitForURL(/scenarioDraft=/, { timeout: 15_000 });
  await page.locator("#scene").waitFor({ state: "visible", timeout: 15_000 });
  await page.waitForTimeout(1500);

  const simState = await page.evaluate(() => ({
    ammo: document.querySelector("#ammo")?.textContent ?? "",
    todPhase: document.querySelector("#scene")?.dataset.timeOfDayPhase ?? "",
    todHour: document.querySelector("#scene")?.dataset.timeOfDayHour ?? "",
    feed: (document.querySelector("#feed")?.textContent ?? "").slice(0, 300),
  }));
  assert.ok(simState.ammo.includes("RCS 24"), `Expected RIM-165=24 propagated from editor to simulator, got: ${simState.ammo}`);
  assert.equal(simState.todPhase, "MIDNIGHT", `Expected midnight timeOfDay propagated from editor, got: ${simState.todPhase} (${simState.todHour})`);

  console.log(JSON.stringify({ ok: true, scenarioChecks, badgeAfterThreat, threatOptsCount: threatOpts.length, simState, errors }, null, 2));
  assert.equal(errors.length, 0, `Unexpected errors: ${errors.join("; ")}`);
} finally {
  await browser.close();
}
