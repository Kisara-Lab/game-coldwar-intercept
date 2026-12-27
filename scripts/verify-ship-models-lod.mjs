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
  return `${new URL(base).origin}${pathname}`;
}

const ships = [
  { id: "cgn-9", label: "CGN-9 LONG BEACH" },
  { id: "cg-57", label: "CG-57 TICONDEROGA" },
  { id: "project-1164", label: "PROJECT 1164 MOSKVA (121)" },
];
const tiers = ["standard", "high", "ultra", "epic"];

async function buildContactSheet(page, cells, title, cols, rows, cellW = 480, cellH = 270) {
  const payload = cells.map((c) => ({
    label: c.label,
    src: `data:image/png;base64,${c.buffer.toString("base64")}`,
  }));
  const dataUrl = await page.evaluate(
    async ({ payload, cols, rows, cellW, cellH, title }) => {
      const headerH = 44;
      const labelH = 26;
      const canvas = document.createElement("canvas");
      canvas.width = cols * cellW;
      canvas.height = headerH + rows * (cellH + labelH);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#08121a";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#ffd88a";
      ctx.font = "bold 18px monospace";
      ctx.fillText(title, 14, 28);
      for (let i = 0; i < payload.length; i++) {
        const img = new Image();
        await new Promise((res, rej) => {
          img.onload = res;
          img.onerror = rej;
          img.src = payload[i].src;
        });
        const x = (i % cols) * cellW;
        const y = headerH + Math.floor(i / cols) * (cellH + labelH);
        ctx.drawImage(img, x, y, cellW, cellH);
        ctx.fillStyle = "rgba(8, 18, 28, 0.94)";
        ctx.fillRect(x, y + cellH, cellW, labelH);
        ctx.strokeStyle = "rgba(255, 216, 138, 0.35)";
        ctx.strokeRect(x + 0.5, y + cellH + 0.5, cellW - 1, labelH - 1);
        ctx.fillStyle = "#ffe8b8";
        ctx.font = "600 12px monospace";
        ctx.fillText(payload[i].label, x + 8, y + cellH + 17);
      }
      return canvas.toDataURL("image/png");
    },
    { payload, cols, rows, cellW, cellH, title },
  );
  return Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ""), "base64");
}

const errors = [];
const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROME_PATH ??
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--disable-gpu-sandbox"],
});

try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(e.message));

  const metrics = {};
  const lodCells = [];

  for (const ship of ships) {
    metrics[ship.id] = {};
    for (const tier of tiers) {
      await page.goto(
        originUrl(`/surface-gallery.html?platform=${ship.id}&quality=${tier}&view=bow-quarter&headless=1`),
        { waitUntil: "domcontentloaded", timeout: 35_000 },
      );
      await page.waitForFunction(
        () => document.querySelector("canvas")?.dataset.galleryReady === "true",
        null,
        { timeout: 35_000 },
      );
      await page.waitForTimeout(160);
      const info = await page.evaluate(() => window.__surfaceGallery);
      metrics[ship.id][tier] = {
        meshes: info.meshes,
        triangles: info.triangles,
        hullSubdiv: info.hullSubdiv,
        textureResolution: info.textureResolution,
      };
      const buf = await page.screenshot();
      if (tier === "epic") {
        fs.writeFileSync(path.join(outDir, `ship-epic-${ship.id}-bow.png`), buf);
      }
      lodCells.push({
        label: `${ship.label} | ${tier.toUpperCase()} | ${info.hullSubdiv} ${info.textureResolution}px | ${info.triangles} tri`,
        buffer: buf,
      });
    }

    const m = metrics[ship.id];
    assert(m.standard.triangles < m.high.triangles, `${ship.id}: standard < high`);
    assert(m.high.triangles < m.ultra.triangles, `${ship.id}: high < ultra`);
    assert(m.ultra.triangles < m.epic.triangles, `${ship.id}: ultra < epic`);

    // Dedicated 2x2 high-res hero close-up inspection sheet per ship at EPIC!
    const heroAngles = [
      { view: "bow-quarter", label: `${ship.label} | BOW 3/4 EPIC (${m.epic.triangles} tri)` },
      { view: "broadside", label: `${ship.label} | BROADSIDE EPIC` },
      { view: "bridge-closeup", label: `${ship.label} | BRIDGE & LATTICE MASTS CLOSE-UP` },
      { view: "weapons-closeup", label: `${ship.label} | WEAPONS & DECK CLOSE-UP` },
    ];
    const heroCells = [];
    for (const ang of heroAngles) {
      await page.goto(
        originUrl(`/surface-gallery.html?platform=${ship.id}&quality=epic&view=${ang.view}&headless=1`),
        { waitUntil: "domcontentloaded", timeout: 35_000 },
      );
      await page.waitForFunction(
        () => document.querySelector("canvas")?.dataset.galleryReady === "true",
        null,
        { timeout: 35_000 },
      );
      await page.waitForTimeout(160);
      heroCells.push({ label: ang.label, buffer: await page.screenshot() });
    }
    const heroSheet = await buildContactSheet(
      page,
      heroCells,
      `${ship.label} — INDEPENDENT CAD REBUILD (EPIC ${m.epic.triangles} TRI / 2048px 16xAF)`,
      2,
      2,
      640,
      360,
    );
    fs.writeFileSync(path.join(outDir, `ship-hero-${ship.id}.png`), heroSheet);
  }

  const lodSheet = await buildContactSheet(
    page,
    lodCells,
    "3 INDEPENDENT WARSHIP REBUILDS — STANDARD / HIGH / ULTRA / EPIC (256→2048px)",
    4,
    3,
    480,
    270,
  );
  fs.writeFileSync(path.join(outDir, "ship_models_lod_contact_sheet.png"), lodSheet);

  assert.equal(errors.length, 0, `Console/page errors: ${errors.join(" | ")}`);
  console.log(JSON.stringify({ ok: true, outDir, metrics, consoleErrors: 0 }, null, 2));
} finally {
  await browser.close();
}
