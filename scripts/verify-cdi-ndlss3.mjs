/**
 * E2E WebGPU visual verification, parity check & benchmark for CDI-nDLSS 3.0-SR (NDS3 v1).
 * Runs on Colab real NVIDIA Vulkan WebGPU Chromium (zero local PC load).
 *
 * Outputs into OUT_DIR:
 *   - cdi-ndlss3-lowtier-lift.png   (High-WebGPU Native vs 2.2 vs 3.0-SR Gen vs EPIC 2.0x SSAA)
 *   - cdi-ndlss3-ultra-and-hyper.png (Ultra Native vs Ultra 3.0-SR, EPIC 0.25x TAAU vs 2.2 vs 3.0-SR Gen)
 *   - cdi-ndlss3-style-ab.png       (3.0-SR Faithful vs 3.0-SR Generative vs 2.2 + 2x mast zoom)
 *   - cdi-ndlss3-report.json        (telemetry, PSNR, gpuNdlssSrMs, fps, errors)
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const base = process.env.APP_URL ?? "http://127.0.0.1:4173/";
const origin = new URL(base).origin;
const outDir = path.resolve(process.env.OUT_DIR ?? "/content/ndlss3-verify");
fs.mkdirSync(outDir, { recursive: true });

const W = 1280;
const H = 720;

const waitFrames = async (page, n) => {
  await page.evaluate(
    (count) =>
      new Promise((resolve) => {
        let left = count;
        const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step));
        requestAnimationFrame(step);
      }),
    n,
  );
};

const setupScene = async (page, { hour = 17.35, key = "1", dragX = -45, dragY = 4, zoom = 8 } = {}) => {
  await waitFrames(page, 8);
  const sb = page.locator("#sbStart");
  if (await sb.count()) await sb.click().catch(() => {});
  await waitFrames(page, 4);
  await page.keyboard.press(key);
  await waitFrames(page, 2);
  if (dragX || dragY) {
    await page.mouse.move(W / 2, H / 2);
    await page.mouse.down({ button: "left" });
    await page.mouse.move(W / 2 + dragX, H / 2 + dragY, { steps: 6 });
    await page.mouse.up({ button: "left" });
  }
  for (let i = 0; i < zoom; i++) {
    await page.mouse.wheel(0, -180);
    await waitFrames(page, 1);
  }
  await page.evaluate(() => {
    const hud = document.querySelector("#hudRoot");
    if (hud) hud.style.visibility = "hidden";
    const tod = document.querySelector("#todBar");
    if (tod) tod.style.visibility = "hidden";
    const profTitle = document.querySelector("#gpuProfTitle");
    if (profTitle) {
      let el = profTitle;
      while (el && el.parentElement && el.parentElement !== document.body) el = el.parentElement;
      if (el) el.style.visibility = "hidden";
    }
  });
  await page.locator("#flowPause").click().catch(() => {});
  await waitFrames(page, 6);
};

const readTel = (page) =>
  page.evaluate(() => {
    const ds = document.querySelector("#scene")?.dataset ?? {};
    return {
      tier: ds.graphicsTier ?? "",
      adapter: ds.webGpuUltraAdapter ?? "",
      upscaler: ds.webGpuUpscaler ?? "",
      scale: ds.webGpuUltraInternalScale ?? "",
      ver: ds.webGpuCdiNdlssVer ?? "",
      gen: ds.webGpuCdiNdlssGen ?? "",
      params: Number(ds.webGpuCdiNdlssParams ?? "0"),
      weights: ds.webGpuCdiNdlssWeights ?? "",
      style: ds.webGpuCdiNdlssStyle ?? "",
      rr: ds.webGpuCdiNdlssRr ?? "",
      taau: ds.webGpuCdiNdlssTaau ?? "",
      f16: ds.webGpuF16 ?? "",
      gpuSrMs: Number(ds.gpuNdlssSrMs ?? "0"),
      gpuFrameMs: Number(ds.gpuFrameMs ?? "0"),
      gpuFps: Number(ds.gpuFps ?? "0"),
    };
  });

const shotB64 = async (page) => (await page.locator("#scene").screenshot({ type: "png" })).toString("base64");

const compose2x2 = async (page, panels, title, refIdx = -1) =>
  page.evaluate(
    async ({ panels, title, refIdx }) => {
      const load = (b64) =>
        new Promise((res, rej) => {
          const im = new Image();
          im.onload = () => res(im);
          im.onerror = rej;
          im.src = `data:image/png;base64,${b64}`;
        });
      const imgs = await Promise.all(panels.map((p) => load(p.b64)));
      const pw = 640, ph = 360, head = 44;
      const c = document.createElement("canvas");
      c.width = pw * 2;
      c.height = ph * 2 + head;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#0b1220";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.fillStyle = "#e2edf8";
      ctx.font = "bold 18px system-ui, sans-serif";
      ctx.fillText(title, 18, 28);

      const getArr = (img) => {
        const t = document.createElement("canvas");
        t.width = pw; t.height = ph;
        const tx = t.getContext("2d");
        tx.drawImage(img, 0, 0, pw, ph);
        return tx.getImageData(0, 0, pw, ph).data;
      };
      const psnr = (a, b) => {
        let mse = 0;
        for (let i = 0; i < a.length; i += 4) {
          const dr = (a[i] - b[i]) / 255;
          const dg = (a[i + 1] - b[i + 1]) / 255;
          const db = (a[i + 2] - b[i + 2]) / 255;
          mse += dr * dr + dg * dg + db * db;
        }
        mse /= (a.length / 4) * 3;
        return mse < 1e-10 ? 99 : -10 * Math.log10(mse);
      };
      const refArr = refIdx >= 0 ? getArr(imgs[refIdx]) : null;
      const metrics = {};

      imgs.forEach((im, idx) => {
        const x = (idx % 2) * pw;
        const y = head + Math.floor(idx / 2) * ph;
        ctx.drawImage(im, x, y, pw, ph);
        let label = panels[idx].label;
        if (refArr && idx !== refIdx) {
          const p = psnr(getArr(im), refArr);
          metrics[panels[idx].id] = Number(p.toFixed(2));
          label += `  |  PSNR ${p.toFixed(2)} dB vs GT`;
        }
        ctx.fillStyle = "rgba(8,14,24,0.82)";
        ctx.fillRect(x + 10, y + 10, Math.min(pw - 20, label.length * 7.8 + 20), 26);
        ctx.fillStyle = panels[idx].color ?? "#f8fafc";
        ctx.font = "bold 13px monospace";
        ctx.fillText(label, x + 20, y + 27);
      });
      return { pngB64: c.toDataURL("image/png").split(",")[1], metrics };
    },
    { panels, title, refIdx },
  );

const useVulkan = process.env.WEBGPU_ANGLE !== "swiftshader";
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || undefined,
  args: useVulkan
    ? [
        "--headless=new", "--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage",
        "--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--use-gl=angle", "--use-angle=vulkan",
        "--enable-features=Vulkan", "--disable-vulkan-surface", "--enable-gpu-rasterization",
      ]
    : [
        "--headless=new", "--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage",
        "--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--use-gl=angle",
        "--use-angle=swiftshader-webgl", "--enable-unsafe-swiftshader",
      ],
});

const consoleErrors = [];
const pageErrors = [];
const report = { telemetry: {}, metrics: {}, consoleErrors: [], pageErrors: [] };

try {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  // --- 1. EPIC 2.0x SSAA GT ---
  await page.goto(`${origin}/?tier=webgpu-epic&epicForce=1&rrBypass=1&upscaler=taau&scale=2.0&ndlssFg=off&timeOfDayHour=17.35&timeFlowRate=0&gpuStats=on`, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active", null, { timeout: 90_000 });
  await setupScene(page);
  await waitFrames(page, 10);
  const epicGtB64 = await shotB64(page);
  report.telemetry.epicGt = await readTel(page);

  // --- 2. EPIC 0.25x Hyper-Extreme (TAAU vs 2.2 vs 3.0-SR Gen) & 3.0-SR Style A/B ---
  await page.goto(`${origin}/?tier=webgpu-epic&epicForce=1&upscaler=cdi-ndlss&ndlssGen=3&ndlssStyle=generative&scale=0.25&ndlssFg=off&timeOfDayHour=17.35&timeFlowRate=0&gpuStats=on`, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active", null, { timeout: 90_000 });
  await setupScene(page);
  await waitFrames(page, 14);
  const epicHyper3GenB64 = await shotB64(page);
  report.telemetry.epicHyper3Gen = await readTel(page);

  await page.evaluate(() => window.__setCdiNdlssStyle?.("faithful"));
  await waitFrames(page, 10);
  const epicHyper3FaithB64 = await shotB64(page);
  report.telemetry.epicHyper3Faith = await readTel(page);

  await page.evaluate(() => window.__setCdiNdlssGen?.("2"));
  await waitFrames(page, 10);
  const epicHyper2B64 = await shotB64(page);
  report.telemetry.epicHyper2 = await readTel(page);

  await page.evaluate(() => window.__setCdiNdlssTrainMode?.({ mode: "taau", scale: 0.25 }));
  await waitFrames(page, 10);
  const epicHyperTaauB64 = await shotB64(page);

  // EPIC 0.62x 3.0-SR Style A/B
  await page.evaluate(() => {
    window.__setCdiNdlssGen?.("3");
    window.__setCdiNdlssStyle?.("generative");
    window.__setCdiNdlssTrainMode?.({ mode: "cdi-ndlss", scale: 0.62 });
  });
  await waitFrames(page, 12);
  const epic062GenB64 = await shotB64(page);
  report.telemetry.epic062Gen = await readTel(page);

  await page.evaluate(() => window.__setCdiNdlssStyle?.("faithful"));
  await waitFrames(page, 10);
  const epic062FaithB64 = await shotB64(page);

  await page.evaluate(() => window.__setCdiNdlssGen?.("2"));
  await waitFrames(page, 10);
  const epic062V2B64 = await shotB64(page);

  // --- 3. High-WebGPU Lift (Native vs 2.2 vs 3.0-SR Gen) ---
  await page.goto(`${origin}/?tier=high-quality&upscaler=traa&ndlssFg=off&timeOfDayHour=17.35&timeFlowRate=0&gpuStats=on`, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuHighBase === "active", null, { timeout: 90_000 });
  await setupScene(page);
  await waitFrames(page, 8);
  const highNatB64 = await shotB64(page);
  report.telemetry.highNative = await readTel(page);

  await page.evaluate(() => {
    window.__setCdiNdlssGen?.("2");
    window.__setCdiNdlssTrainMode?.({ mode: "cdi-ndlss", scale: 0.62 });
  });
  await waitFrames(page, 12);
  const highV2B64 = await shotB64(page);
  report.telemetry.highV2 = await readTel(page);

  await page.evaluate(() => {
    window.__setCdiNdlssGen?.("3");
    window.__setCdiNdlssStyle?.("generative");
    window.__setCdiNdlssTrainMode?.({ mode: "cdi-ndlss", scale: 0.62 });
  });
  await waitFrames(page, 12);
  const highV3GenB64 = await shotB64(page);
  report.telemetry.highV3Gen = await readTel(page);

  // --- 4. Ultra Lift (Native vs 3.0-SR Gen) ---
  await page.goto(`${origin}/?tier=webgpu-ultra&upscaler=traa&ndlssFg=off&timeOfDayHour=17.35&timeFlowRate=0&gpuStats=on`, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active", null, { timeout: 90_000 });
  await setupScene(page);
  await waitFrames(page, 8);
  const ultraNatB64 = await shotB64(page);

  await page.evaluate(() => {
    window.__setCdiNdlssGen?.("3");
    window.__setCdiNdlssStyle?.("generative");
    window.__setCdiNdlssTrainMode?.({ mode: "cdi-ndlss", scale: 0.62 });
  });
  await waitFrames(page, 12);
  const ultraV3GenB64 = await shotB64(page);
  report.telemetry.ultraV3Gen = await readTel(page);

  // Compose 3 comparison sheets
  const sheet1 = await compose2x2(page, [
    { id: "high_nat", label: "High-WebGPU Native (1.0x)", b64: highNatB64, color: "#cbd5e1" },
    { id: "high_v2", label: "High + CDI-nDLSS 2.2 (0.62x)", b64: highV2B64, color: "#fde68a" },
    { id: "high_v3", label: "High + CDI-nDLSS 3.0-SR Gen (0.62x)", b64: highV3GenB64, color: "#67e8f9" },
    { id: "epic_gt", label: "GT: EPIC 2.0x SSAA", b64: epicGtB64, color: "#86efac" },
  ], "CDI-nDLSS 3.0-SR Low-Tier Lift: High-WebGPU -> EPIC 2.0x SSAA", 3);
  fs.writeFileSync(path.join(outDir, "cdi-ndlss3-lowtier-lift.png"), Buffer.from(sheet1.pngB64, "base64"));
  report.metrics.lowTierLift = sheet1.metrics;

  const sheet2 = await compose2x2(page, [
    { id: "ultra_nat", label: "Ultra Native (1.0x)", b64: ultraNatB64, color: "#cbd5e1" },
    { id: "ultra_v3", label: "Ultra + 3.0-SR Gen (0.62x)", b64: ultraV3GenB64, color: "#67e8f9" },
    { id: "hyper_taau", label: "EPIC 0.25x TAAU Fallback", b64: epicHyperTaauB64, color: "#fca5a5" },
    { id: "hyper_v3", label: "EPIC 0.25x 3.0-SR Gen (94% AI)", b64: epicHyper3GenB64, color: "#86efac" },
  ], "CDI-nDLSS 3.0-SR Ultra Lift & Hyper-Extreme 0.25x Reconstruction", -1);
  fs.writeFileSync(path.join(outDir, "cdi-ndlss3-ultra-and-hyper.png"), Buffer.from(sheet2.pngB64, "base64"));

  const sheet3 = await compose2x2(page, [
    { id: "v2_062", label: "EPIC 0.62x CDI-nDLSS 2.2 (CNN)", b64: epic062V2B64, color: "#fde68a" },
    { id: "v3_faith", label: "EPIC 0.62x 3.0-SR Faithful", b64: epic062FaithB64, color: "#93c5fd" },
    { id: "v3_gen", label: "EPIC 0.62x 3.0-SR Generative", b64: epic062GenB64, color: "#67e8f9" },
    { id: "epic_gt", label: "GT: EPIC 2.0x SSAA", b64: epicGtB64, color: "#86efac" },
  ], "CDI-nDLSS 3.0-SR Style & Generation A/B (2.2 vs Faithful vs Generative)", 3);
  fs.writeFileSync(path.join(outDir, "cdi-ndlss3-style-ab.png"), Buffer.from(sheet3.pngB64, "base64"));
  report.metrics.styleAb = sheet3.metrics;

  // 4th sheet: 2.5x Zoom Crop of CGN-9 Radar Mast & Ocean Wave Micro-Detail
  const zoomPng = await page.evaluate(async ({ highNat, highV3, v2, v3g }) => {
    const load = (b64) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = `data:image/png;base64,${b64}`; });
    const imgs = await Promise.all([load(highNat), load(highV3), load(v2), load(v3g)]);
    const labels = ["High Native (2.5x Zoom)", "High + 3.0-SR Gen (2.5x Zoom)", "EPIC 0.62x 2.2 (2.5x Zoom)", "EPIC 0.62x 3.0-SR Gen (2.5x Zoom)"];
    const cols = ["#cbd5e1", "#67e8f9", "#fde68a", "#86efac"];
    const cw = 360, ch = 220, sx = 340, sy = 190, pw = 640, ph = 360, head = 42;
    const c = document.createElement("canvas");
    c.width = pw * 2; c.height = ph * 2 + head;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#0b1220"; ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = "#e2edf8"; ctx.font = "bold 18px system-ui, sans-serif";
    ctx.fillText("CDI-nDLSS 3.0-SR 2.5x Close-Up: Mast Lattice & Ocean Micro-Detail", 18, 27);
    ctx.imageSmoothingEnabled = false;
    imgs.forEach((im, idx) => {
      const dx = (idx % 2) * pw, dy = head + Math.floor(idx / 2) * ph;
      ctx.drawImage(im, sx, sy, cw, ch, dx, dy, pw, ph);
      ctx.fillStyle = "rgba(8,14,24,0.82)"; ctx.fillRect(dx + 10, dy + 10, 320, 26);
      ctx.fillStyle = cols[idx]; ctx.font = "bold 13px monospace";
      ctx.fillText(labels[idx], dx + 18, dy + 27);
    });
    return c.toDataURL("image/png").split(",")[1];
  }, { highNat: highNatB64, highV3: highV3GenB64, v2: epic062V2B64, v3g: epic062GenB64 });
  fs.writeFileSync(path.join(outDir, "cdi-ndlss3-zoom-detail.png"), Buffer.from(zoomPng, "base64"));

  report.consoleErrors = consoleErrors;
  report.pageErrors = pageErrors;
  fs.writeFileSync(path.join(outDir, "cdi-ndlss3-report.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ok: consoleErrors.length === 0 && pageErrors.length === 0, metrics: report.metrics, telemetry: {
    highV3: report.telemetry.highV3Gen,
    epicHyper3: report.telemetry.epicHyper3Gen,
    epic062Gen: report.telemetry.epic062Gen,
  }, consoleErrors: consoleErrors.length, pageErrors: pageErrors.length }, null, 2));
  if (consoleErrors.length || pageErrors.length) process.exitCode = 1;
} finally {
  await browser.close();
}
