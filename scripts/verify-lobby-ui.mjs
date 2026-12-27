import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const defaultChromePath = process.platform === "win32"
  ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
  : process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    : "/usr/bin/google-chrome";

const appUrl = process.env.APP_URL ?? "http://127.0.0.1:5188/";
const outDir = process.env.OUT_DIR ? path.resolve(process.env.OUT_DIR) : process.cwd();
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH ?? defaultChromePath,
  args: [
    "--use-angle=swiftshader",
    "--renderer-process-limit=1",
    "--disable-background-networking",
    "--enable-unsafe-swiftshader",
  ],
});

const errors = [];
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(msg.text());
});
page.on("pageerror", (err) => errors.push(err.message));

try {
  await page.goto(appUrl, { waitUntil: "domcontentloaded", timeout: 25_000 });
  await page.locator("#scene").waitFor({ state: "visible", timeout: 15_000 });
  await page.locator("#sbStart").waitFor({ state: "visible", timeout: 15_000 });
  await page.waitForTimeout(900);

  // 1) Initial 1440x900 desktop lobby assertions
  const desktop = await page.evaluate(() => {
    const bodyLobby = document.body.classList.contains("lobby-active");
    const hudVis = getComputedStyle(document.querySelector("#hudRoot")).visibility;
    const todVis = getComputedStyle(document.querySelector("#todBar")).visibility;
    const card = document.querySelector(".lobby-primary-card");
    const cardBody = document.querySelector(".lobby-card-body");
    const startBtn = document.querySelector("#sbStart");
    const advDrawer = document.querySelector("#lobbyAdvancedDrawer");
    const cardRect = card.getBoundingClientRect();
    const startRect = startBtn.getBoundingClientRect();
    return {
      bodyLobby,
      hudVis,
      todVis,
      advHidden: advDrawer.hidden,
      cardWidthRatio: cardRect.width / window.innerWidth,
      cardRight: cardRect.right,
      bodyScrollOverflow: cardBody.scrollHeight - cardBody.clientHeight,
      startBottom: startRect.bottom,
      viewportHeight: window.innerHeight,
    };
  });
  assert.equal(desktop.bodyLobby, true, "body must have lobby-active on load");
  assert.equal(desktop.hudVis, "hidden", "#hudRoot must be hidden on opening lobby");
  assert.equal(desktop.todVis, "hidden", "#todBar must be hidden on opening lobby");
  assert.equal(desktop.advHidden, true, "Advanced drawer must start collapsed");
  assert.equal(await page.locator("#sbScenarioEditor").isVisible(), true, "Scenario Editor button must be directly visible on the opening lobby");
  assert.ok(desktop.cardWidthRatio < 0.34, `Primary lobby card too wide: ${desktop.cardWidthRatio.toFixed(3)}`);
  assert.ok(desktop.bodyScrollOverflow <= 2, `Primary lobby card should not scroll at 1440x900 (overflow=${desktop.bodyScrollOverflow})`);
  assert.ok(desktop.startBottom <= desktop.viewportHeight, `#sbStart clipped below viewport (${desktop.startBottom} > ${desktop.viewportHeight})`);

  await page.screenshot({ path: path.join(outDir, "lobby-desktop-1440.png") });

  // 2) Compact 1280x720 viewport check
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(250);
  const compact = await page.evaluate(() => {
    const startRect = document.querySelector("#sbStart").getBoundingClientRect();
    return {
      startBottom: startRect.bottom,
      viewportHeight: window.innerHeight,
      cardBodyOverflow: document.querySelector(".lobby-card-body").scrollHeight - document.querySelector(".lobby-card-body").clientHeight,
    };
  });
  assert.ok(compact.startBottom <= compact.viewportHeight, `#sbStart must stay visible at 1280x720 (${compact.startBottom} > ${compact.viewportHeight})`);
  assert.equal(await page.locator("#sbScenarioEditor").isVisible(), true, "Scenario Editor button must be visible at 1280x720");
  await page.screenshot({ path: path.join(outDir, "lobby-compact-1280.png") });

  // 3) Mode cards, Ship segmented selector, Scenic Peek
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(200);

  await page.locator('.lobby-mode-card[data-mode="blackout"]').click();
  assert.equal(await page.locator("#sbScenario").inputValue(), "full-spectrum-blackout", "Blackout mode card must select scenario");

  await page.locator('.lobby-mode-card[data-mode="fleet"]').click();
  assert.equal(await page.locator("#sbFleetMode").isChecked(), true, "Fleet mode card must enable fleet mode");

  await page.locator('.lobby-mode-card[data-mode="standard"]').click();
  assert.equal(await page.locator("#sbScenario").inputValue(), "sandbox-custom", "Standard mode card must restore sandbox-custom");

  const secondShipBtn = page.locator('.lobby-seg-btn[data-ship]:not([data-ship="long-beach"])').first();
  const secondShipId = await secondShipBtn.getAttribute("data-ship");
  await secondShipBtn.click();
  assert.equal(await page.locator("#sbShip").inputValue(), secondShipId, "Ship segmented control must update #sbShip");

  await page.locator("#lobbyScenicPeekBtn").click();
  assert.equal(await page.evaluate(() => document.body.classList.contains("lobby-scenic-peek")), true, "Scenic peek should hide lobby");
  await page.locator("#lobbyScenicPeekBtn").click();
  assert.equal(await page.evaluate(() => document.body.classList.contains("lobby-scenic-peek")), false, "Scenic peek toggle should restore lobby");

  // 4) Advanced 4-tab drawer
  await page.locator("#sbAdvancedToggle").click();
  assert.equal(await page.locator("#lobbyAdvancedDrawer").isVisible(), true, "Advanced drawer must open");
  assert.equal(await page.locator("#sbCount").isVisible(), true, "#sbCount visible in THREATS tab");

  await page.locator('[data-adv-tab="armament"]').click();
  assert.equal(await page.locator("#sbHarpoon").isVisible(), true, "#sbHarpoon visible in ARMAMENT tab");

  await page.locator('[data-adv-tab="c2"]').click();
  assert.equal(await page.locator("#sbDatalinkEra").isVisible(), true, "#sbDatalinkEra visible in C2 tab");

  await page.locator('[data-adv-tab="scenario"]').click();
  assert.equal(await page.locator("[data-editor]").isVisible(), true, "Scenario editor button visible in SCENARIO tab");

  await page.locator('[data-adv-tab="threats"]').click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(outDir, "lobby-advanced-open.png") });

  // 5) Chinese language switch
  await page.locator("#lobbyLangBtn").click();
  await page.waitForTimeout(150);
  const zhStartText = await page.locator("#sbStart").textContent();
  assert.ok(zhStartText?.includes("开始演习"), `Expected Chinese CTA text, got: ${zhStartText}`);
  const zhEditorText = await page.locator("#sbScenarioEditor").textContent();
  assert.ok(zhEditorText?.includes("场景编辑器"), `Expected Chinese Scenario Editor text, got: ${zhEditorText}`);
  await page.screenshot({ path: path.join(outDir, "lobby-zh-cn.png") });

  // Switch back to EN & close advanced drawer before starting
  await page.locator("#lobbyLangBtn").click();
  await page.locator("#sbAdvancedToggle").click();
  await page.waitForTimeout(150);

  // 6) Launch exercise -> verify HUD visible, #todBar clear below masthead, MORE dropdown
  await page.locator("#sbStart").click();
  await page.waitForFunction(() => !document.body.classList.contains("lobby-active") && getComputedStyle(document.querySelector("#hudRoot")).visibility === "visible", null, { timeout: 10_000 });
  await page.waitForTimeout(350);
  const ingame = await page.evaluate(() => {
    const mastheadRect = document.querySelector("#hudRoot .masthead").getBoundingClientRect();
    const todRect = document.querySelector("#todBar").getBoundingClientRect();
    const flowDirectButtons = document.querySelectorAll("#mastheadFlow > button, #mastheadFlow > .masthead-more-wrap > button").length;
    const launcherStatus = document.querySelector("#fcLauncherStatus")?.textContent ?? "";
    const ammoText = document.querySelector("#ammo")?.textContent ?? "";
    const shotBadge = document.querySelector("#fcShotBadge")?.textContent ?? "";
    return {
      bodyLobby: document.body.classList.contains("lobby-active"),
      hudVis: getComputedStyle(document.querySelector("#hudRoot")).visibility,
      mastheadBottom: mastheadRect.bottom,
      todTop: todRect.top,
      flowDirectButtons,
      launcherStatus,
      ammoText,
      shotBadge,
    };
  });
  assert.equal(ingame.bodyLobby, false, "lobby-active must clear after START");
  assert.equal(ingame.hudVis, "visible", "#hudRoot must become visible after START");
  assert.ok(ingame.todTop >= ingame.mastheadBottom - 1, `#todBar (${ingame.todTop}) must clear below masthead (${ingame.mastheadBottom})`);
  assert.ok(ingame.flowDirectButtons <= 6, `Expected streamlined masthead buttons (<=6), got ${ingame.flowDirectButtons}`);
  assert.match(ingame.launcherStatus, /VLS FWD 61\/61 · AFT 61\/61/, `Expected full Mk 41 VLS cells, got: ${ingame.launcherStatus}`);
  assert.ok(!ingame.ammoText.includes("MR 0 / ER 0 / RCS 0"), `Expected non-zero CG-57 VLS ammo, got: ${ingame.ammoText}`);
  assert.ok(!ingame.shotBadge.includes("MAG EMPTY"), `Expected magazine loaded, got: ${ingame.shotBadge}`);

  await page.locator("#flowMoreBtn").click();
  assert.equal(await page.locator("#flowScenarioSetup").isVisible(), true, "SCENARIO SETUP visible in MORE menu");
  assert.equal(await page.locator("#flowEndAar").isVisible(), true, "END EXERCISE / AAR visible in MORE menu");
  assert.equal(await page.locator("#flowPhotoStudio").isVisible(), true, "#flowPhotoStudio visible in MORE menu");
  assert.equal(await page.locator("#flowRestart").isVisible(), true, "#flowRestart visible in MORE menu");
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(outDir, "ingame-masthead-1440.png") });

  console.log(JSON.stringify({ ok: true, desktop, compact, ingame, errors }, null, 2));
  assert.equal(errors.length, 0, `Unexpected errors: ${errors.join("; ")}`);
} finally {
  await browser.close();
}
