import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

const appUrl = process.env.APP_URL ?? "http://127.0.0.1:5173/";
const outDir = resolve(process.env.SCREENSHOT_DIR ?? "wiki/assets/acommander");
mkdirSync(outDir, { recursive: true });

const defaultChromePath = process.platform === "win32"
  ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
  : process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    : "/usr/bin/google-chrome";

const launchOpts = {
  headless: true,
  args: [
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
    "--no-sandbox",
    "--disable-dev-shm-usage",
  ],
};
if (process.env.CHROME_PATH) launchOpts.executablePath = process.env.CHROME_PATH;
else if (process.platform === "win32") launchOpts.executablePath = defaultChromePath;

const report = { modes: {}, editor: null, errors: [] };

// 1. Test index.html under off / tactical / ruthless (fresh browser per mode to release SwiftShader memory)
for (const mode of ["off", "tactical", "ruthless"]) {
  const browser = await chromium.launch(launchOpts);
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const errs = [];
    page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
    page.on("pageerror", (e) => errs.push(e.message));

    const query = mode === "off" ? `?acommander=${mode}` : `?acommander=${mode}&validationTimeScale=6`;
    await page.goto(`${appUrl}${query}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.locator("#scene").waitFor({ state: "visible", timeout: 30_000 });
    await page.locator("#sbStart").click();
    await page.waitForFunction(
      (minElapsed) => Number(document.querySelector("#scene")?.dataset.simulationElapsed ?? 0) > minElapsed,
      mode === "off" ? 0.1 : 1.0,
      { timeout: 30_000 },
    );

    const ds = await page.locator("#scene").evaluate((el) => ({
      elapsed: Number(el.dataset.simulationElapsed ?? 0),
      acommanderMode: el.dataset.acommanderMode ?? "missing",
      acommanderWeightsLoaded: el.dataset.acommanderWeightsLoaded ?? "missing",
      acommanderDecisions: Number(el.dataset.acommanderDecisions ?? 0),
      acommanderDegraded: el.dataset.acommanderDegraded ?? "missing",
      acommanderFocusTarget: el.dataset.acommanderFocusTarget ?? "",
      acommanderActiveOrders: Number(el.dataset.acommanderActiveOrders ?? 0),
    }));
    assert.ok(ds.elapsed > 0.1, `Simulation did not advance in ${mode}`);
    assert.equal(ds.acommanderMode, mode, `Expected mode ${mode}, got ${ds.acommanderMode}`);
    if (mode !== "off") {
      await page.waitForFunction(
        () => {
          const el = document.querySelector("#scene");
          return el?.dataset.acommanderWeightsLoaded === "true" && Number(el?.dataset.acommanderDecisions ?? 0) > 0;
        },
        null,
        { timeout: 25_000 },
      ).catch(() => {});
      const ds2 = await page.locator("#scene").evaluate((el) => ({
        weightsLoaded: el.dataset.acommanderWeightsLoaded,
        decisions: Number(el.dataset.acommanderDecisions ?? 0),
        focus: el.dataset.acommanderFocusTarget ?? "",
      }));
      ds.acommanderWeightsLoaded = ds2.weightsLoaded;
      ds.acommanderDecisions = ds2.decisions;
      ds.acommanderFocusTarget = ds2.focus;
      assert.equal(ds.acommanderWeightsLoaded, "true", `Weights not loaded in ${mode}`);
      assert.ok(ds.acommanderDecisions > 0, `Expected Acommander decisions > 0 in ${mode}, got ${ds.acommanderDecisions}`);
    }

    if (mode === "ruthless") {
      await page.keyboard.press("n");
      await page.waitForTimeout(400);
      const sovBtn = page.locator('[data-network-mode="soviet"]');
      if (await sovBtn.count()) await sovBtn.click();
      await page.waitForTimeout(900);
      await page.screenshot({ path: resolve(outDir, "acommander-tactical-network.png"), fullPage: false });
    }

    report.modes[mode] = { ...ds, errors: errs };
    report.errors.push(...errs.map((e) => `[${mode}] ${e}`));
    console.log(`[MODE ${mode}] OK`, JSON.stringify(ds));
  } finally {
    await browser.close();
  }
}

// 2. Test Scenario Editor Quick Sim + AI Control
const edBrowser = await chromium.launch(launchOpts);
try {
  const edPage = await edBrowser.newPage({ viewport: { width: 1280, height: 720 } });
  const edErrs = [];
  edPage.on("console", (m) => { if (m.type() === "error") edErrs.push(m.text()); });
  edPage.on("pageerror", (e) => edErrs.push(e.message));

  await edPage.goto(`${appUrl}scenario-editor.html`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await edPage.locator("#edQuickSimBtn").waitFor({ state: "visible", timeout: 20_000 });
  await edPage.locator("#edQuickSimBtn").click();
  await edPage.locator("#edQuickSimTable").waitFor({ state: "visible", timeout: 45_000 });
  await edPage.waitForTimeout(500);
  const rows = await edPage.locator("#edQuickSimTable tbody tr").count();
  assert.equal(rows, 3, `Expected 3 comparison rows in Quick Sim table, got ${rows}`);
  const tableText = await edPage.locator("#edQuickSimTable").innerText();
  assert.match(tableText, /Classic C2/i);
  assert.match(tableText, /Acommander Tactical/i);
  assert.match(tableText, /Acommander Ruthless/i);
  // V06: Fail on missing/placeholder scores and verify real numeric scores + backend badge.
  assert.ok(!/NO SCORE|NaN|undefined/i.test(tableText), `Invalid placeholder score in Quick Sim table: ${tableText}`);
  const scoreCells = await edPage.locator("#edQuickSimTable tbody tr td:nth-child(10)").allInnerTexts();
  assert.equal(scoreCells.length, 3, "Expected 3 score cells");
  for (const sc of scoreCells) {
    assert.ok(Number.isFinite(Number(sc.trim())), `Non-numeric score cell: "${sc}"`);
  }
  const backendBadge = await edPage.locator("#edQuickSimBackend").innerText();
  assert.ok(backendBadge.length > 0, "Missing Quick Sim backend status badge");

  // V06: Actually select the red ship (red-slava-1) and verify AI Control exists & toggles to scripted.
  const redOrbatBtn = edPage.getByText("red-slava-1").first();
  if (await redOrbatBtn.count()) {
    await redOrbatBtn.click();
    const aiControlSel = edPage.locator("label, .ed-field").filter({ hasText: /AI Control|AI 控制/i }).locator("select").first();
    assert.ok((await aiControlSel.count()) > 0, "Missing AI Control selector for red ship");
    await aiControlSel.selectOption("scripted");
    const chosen = await aiControlSel.inputValue();
    assert.equal(chosen, "scripted", "AI Control did not switch to scripted");
    // E01: Editing AI Control should mark existing Quick Sim result as stale.
    const staleVisible = await edPage.locator("#edQuickSimStale").count();
    assert.ok(staleVisible > 0, "Expected STALE badge after changing AI Control");
  }
  await edPage.screenshot({ path: resolve(outDir, "acommander-editor-quicksim.png"), fullPage: false });
  report.editor = { quickSimRows: rows, scoreCells, backendBadge, errors: edErrs };
  report.errors.push(...edErrs.map((e) => `[editor] ${e}`));
  console.log("[EDITOR QUICKSIM] OK", JSON.stringify(report.editor));
} finally {
  await edBrowser.close();
}

console.log(JSON.stringify(report, null, 2));
if (report.errors.length > 0) process.exitCode = 1;
