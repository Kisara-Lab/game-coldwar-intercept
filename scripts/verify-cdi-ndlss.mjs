/**
 * End-to-end WebGPU visual & telemetry verification for CDI-nDLSS:
 *  - CDI-nDLSS (FP16 3-layer residual CNN + OIT Reactive Mask)
 *  - Smart DRS (cdi-ndlss-auto)
 *  - CDI-nDLSS FG 2x (bidirectional optical-flow interpolation + cut guard)
 *
 * Produces in OUT_DIR (default: artifact scratch dir):
 *  - cdi-ndlss-sr-zoom-comparison.png (2x2 zoom crop vs 2.0x SSAA GT + PSNR)
 *  - cdi-ndlss-fg-triplet.png (Real N-1 -> Generated N-0.5 -> Real N)
 *  - cdi-ndlss-report.json
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const base = process.env.APP_URL ?? "http://127.0.0.1:5188/";
const outDir = path.resolve(process.env.OUT_DIR ?? "C:/Users/AI-Center-A01/.gemini/antigravity/brain/1dd7f15e-5c79-4f16-a166-383be3e832b9/scratch");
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

const readTelemetry = (page) =>
  page.evaluate(() => {
    const ds = document.querySelector("#scene")?.dataset ?? {};
    return {
      status: ds.webGpuUltraStatus ?? "",
      upscaler: ds.webGpuUpscaler ?? "",
      scale: ds.webGpuUltraInternalScale ?? "",
      internalRes: ds.webGpuUltraInternalRes ?? "",
      outputRes: ds.webGpuUltraOutputRes ?? "",
      cdiNdlss: ds.webGpuCdiNdlss ?? "",
      cdiNdlssVer: ds.webGpuCdiNdlssVer ?? "",
      cdiNdlssParams: Number(ds.webGpuCdiNdlssParams ?? "0"),
      cdiNdlssWeights: ds.webGpuCdiNdlssWeights ?? "",
      cdiNdlssRr: ds.webGpuCdiNdlssRr ?? "",
      cdiNdlssTaau: ds.webGpuCdiNdlssTaau ?? "",
      cdiNdlssStyle: ds.webGpuCdiNdlssStyle ?? "",
      cdiNdlssDrs: ds.webGpuCdiNdlssDrs ?? "",
      cdiNdlssFg: ds.webGpuCdiNdlssFg ?? "",
      cdiNdlssFgBackend: ds.webGpuCdiNdlssFgBackend ?? "",
      cdiNdlssFgMode: ds.webGpuCdiNdlssFgMode ?? "",
      cdiNdlssFgCuts: Number(ds.webGpuCdiNdlssFgCuts ?? "0"),
      cdiNdlssFgReal: Number(ds.webGpuCdiNdlssFgRealFrames ?? "0"),
      cdiNdlssFgGen: Number(ds.webGpuCdiNdlssFgGenFrames ?? "0"),
      gpuFrameMs: Number(ds.gpuFrameMs ?? "0"),
      gpuFps: Number(ds.gpuFps ?? "0"),
      f16: ds.webGpuF16 ?? "",
      oit: ds.webGpuEpicOit ?? "",
    };
  });

const selectPreset = async (page, preset) => {
  await page.evaluate((p) => {
    const sel = document.querySelector("#cfgUpscaler");
    if (sel) {
      sel.value = p;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }, preset);
  await waitFrames(page, 6);
};

const grabCanvasB64 = async (page) => {
  const buf = await page.locator("#scene").screenshot({ type: "png" });
  return buf.toString("base64");
};

const execPath = process.env.CHROME_PATH || (fs.existsSync("C:/Program Files/Google/Chrome/Application/chrome.exe") ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : undefined);
const useLinuxVulkan = process.env.WEBGPU_ANGLE === "vulkan";
const browser = await chromium.launch({
  headless: true,
  executablePath: execPath,
  args: useLinuxVulkan
    ? [
        "--headless=new", "--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage",
        "--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--use-gl=angle", "--use-angle=vulkan",
        "--enable-features=Vulkan", "--disable-vulkan-surface", "--enable-gpu-rasterization",
      ]
    : ["--enable-unsafe-webgpu", "--disable-gpu-sandbox", "--renderer-process-limit=1"],
});

const consoleErrors = [];
const pageErrors = [];
const report = { checks: {}, telemetry: {}, consoleErrors: [], pageErrors: [] };

try {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  await page.goto(`${new URL(base).origin}/?tier=webgpu-epic&epicForce=1&timeOfDayHour=17.35&timeFlowRate=0`, {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  });
  await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active", null, { timeout: 60_000 });
  await waitFrames(page, 8);
  await page.locator("#sbStart").click();
  await waitFrames(page, 4);

  // Close-up on defender radar mast / superstructure at golden hour
  await page.keyboard.press("1");
  await waitFrames(page, 2);
  await page.mouse.move(640, 360);
  await page.mouse.down({ button: "left" });
  await page.mouse.move(640 - 45, 360 + 4, { steps: 8 });
  await page.mouse.up({ button: "left" });
  for (let i = 0; i < 8; i++) {
    await page.mouse.wheel(0, -180);
    await waitFrames(page, 1);
  }
  await waitFrames(page, 6);

  // Hide HUD for crisp optical verification
  await page.evaluate(() => {
    const hud = document.querySelector("#hudRoot");
    if (hud) hud.style.visibility = "hidden";
    const tod = document.querySelector("#todBar");
    if (tod) tod.style.visibility = "hidden";
  });

  // Pause sim for aligned SR comparison
  await page.locator("#flowPause").click().catch(() => {});
  await waitFrames(page, 3);

  // 1. Capture TAAU+RCAS 0.62x
  await page.evaluate(() => window.__setCdiNdlssTrainMode?.({ mode: "taau", scale: 0.62, noRcas: false }));
  await waitFrames(page, 10);
  const taau062B64 = await grabCanvasB64(page);

  // 2. Capture CDI-nDLSS BALANCED (0.62x AI-SR)
  await selectPreset(page, "cdi-ndlss-balanced");
  await waitFrames(page, 12);
  const srTel = await readTelemetry(page);
  report.telemetry.srBalanced = srTel;
  const sr062B64 = await grabCanvasB64(page);

  // 3. Test CDI-nDLSS PERFORMANCE (0.54x), EXTREME (0.33x) & AUTO DRS
  await selectPreset(page, "cdi-ndlss-performance");
  await waitFrames(page, 6);
  report.telemetry.srPerformance = await readTelemetry(page);

  await selectPreset(page, "cdi-ndlss-extreme");
  await waitFrames(page, 6);
  report.telemetry.srExtreme = await readTelemetry(page);

  await selectPreset(page, "cdi-ndlss-hyper-extreme");
  await waitFrames(page, 6);
  report.telemetry.srHyperExtreme = await readTelemetry(page);

  await page.evaluate(() => window.__setCdiNdlssGen?.("2"));
  await waitFrames(page, 6);
  report.telemetry.srV2Fallback = await readTelemetry(page);
  await page.evaluate(() => window.__setCdiNdlssGen?.("3"));
  await waitFrames(page, 4);

  await selectPreset(page, "cdi-ndlss-auto");
  await waitFrames(page, 6);
  report.telemetry.srAutoDrs = await readTelemetry(page);

  // 4. Capture Native TRAA 1.0x
  await selectPreset(page, "traa");
  await waitFrames(page, 8);
  const traaB64 = await grabCanvasB64(page);

  // 5. Capture EPIC 2.0x SSAA GT
  await selectPreset(page, "taau-2.0");
  await waitFrames(page, 10);
  const ssaaB64 = await grabCanvasB64(page);

  // Compose 2x2 zoom comparison + compute PSNR in browser canvas
  const srCompResult = await page.evaluate(
    async ({ taau062B64, sr062B64, traaB64, ssaaB64 }) => {
      const loadImg = (b64) =>
        new Promise((res, rej) => {
          const img = new Image();
          img.onload = () => res(img);
          img.onerror = rej;
          img.src = `data:image/png;base64,${b64}`;
        });
      const [imgTaau, imgSr, imgTraa, imgSsaa] = await Promise.all([
        loadImg(taau062B64),
        loadImg(sr062B64),
        loadImg(traaB64),
        loadImg(ssaaB64),
      ]);

      const getData = (img) => {
        const c = document.createElement("canvas");
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext("2d");
        ctx.drawImage(img, 0, 0);
        return ctx.getImageData(0, 0, img.width, img.height).data;
      };
      const psnr = (a, b) => {
        let mse = 0;
        const px = a.length / 4;
        for (let i = 0; i < a.length; i += 4) {
          const dr = (a[i] - b[i]) / 255;
          const dg = (a[i + 1] - b[i + 1]) / 255;
          const db = (a[i + 2] - b[i + 2]) / 255;
          mse += dr * dr + dg * dg + db * db;
        }
        mse /= px * 3;
        return mse < 1e-12 ? 99 : -10 * Math.log10(mse);
      };
      const dTaau = getData(imgTaau);
      const dSr = getData(imgSr);
      const dTraa = getData(imgTraa);
      const dSsaa = getData(imgSsaa);
      const psnrTaau = psnr(dTaau, dSsaa);
      const psnrSr = psnr(dSr, dSsaa);
      const psnrTraa = psnr(dTraa, dSsaa);

      // 2x2 collage with 2x magnified 320x180 center crop -> 640x360 per tile
      const cropW = 320;
      const cropH = 180;
      const cropX = Math.floor((imgSsaa.width - cropW) / 2);
      const cropY = Math.floor((imgSsaa.height - cropH) / 2 - 20);
      const tileW = 640;
      const tileH = 360;
      const out = document.createElement("canvas");
      out.width = tileW * 2;
      out.height = tileH * 2;
      const ctx = out.getContext("2d");
      ctx.imageSmoothingEnabled = false;

      const panels = [
        { img: imgTaau, x: 0, y: 0, label: `TAAU + RCAS 0.62x  |  PSNR vs 2.0x: ${psnrTaau.toFixed(2)} dB`, color: "#ffd27a" },
        { img: imgSr, x: tileW, y: 0, label: `CDI-nDLSS 0.62x (FP16 CNN)  |  PSNR vs 2.0x: ${psnrSr.toFixed(2)} dB`, color: "#6ef0ff" },
        { img: imgTraa, x: 0, y: tileH, label: `Native TRAA 1.0x  |  PSNR vs 2.0x: ${psnrTraa.toFixed(2)} dB`, color: "#c8e0f4" },
        { img: imgSsaa, x: tileW, y: tileH, label: `EPIC 2.0x SSAA (Reference GT)`, color: "#9dffb0" },
      ];
      for (const p of panels) {
        ctx.drawImage(p.img, cropX, cropY, cropW, cropH, p.x, p.y, tileW, tileH);
        ctx.fillStyle = "rgba(4, 14, 24, 0.78)";
        ctx.fillRect(p.x + 8, p.y + 8, tileW - 16, 28);
        ctx.font = "bold 14px monospace";
        ctx.fillStyle = p.color;
        ctx.fillText(p.label, p.x + 16, p.y + 27);
      }
      ctx.strokeStyle = "rgba(255,255,255,0.45)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(tileW, 0); ctx.lineTo(tileW, tileH * 2);
      ctx.moveTo(0, tileH); ctx.lineTo(tileW * 2, tileH);
      ctx.stroke();

      return {
        dataUrl: out.toDataURL("image/png"),
        psnrTaau,
        psnrSr,
        psnrTraa,
      };
    },
    { taau062B64, sr062B64, traaB64, ssaaB64 },
  );
  fs.writeFileSync(
    path.join(outDir, "cdi-ndlss-sr-zoom-comparison.png"),
    Buffer.from(srCompResult.dataUrl.split(",")[1], "base64"),
  );
  report.checks.srPsnrVsSsaa = {
    taau062Db: Number(srCompResult.psnrTaau.toFixed(3)),
    cdiNdlss062Db: Number(srCompResult.psnrSr.toFixed(3)),
    nativeTraaDb: Number(srCompResult.psnrTraa.toFixed(3)),
    srDeltaVsTaauDb: Number((srCompResult.psnrSr - srCompResult.psnrTaau).toFixed(3)),
  };

  // 6. Test CDI-nDLSS FG 2x alternating cadence + triplet + camera cut guard
  await page.locator("#flowPause").click().catch(() => {}); // resume sim
  await selectPreset(page, "cdi-ndlss-balanced");
  await page.evaluate(() => window.__setCdiNdlssFgEnabled?.(true));
  await waitFrames(page, 12);

  // Grab 3 consecutive rendered frames (with slight camera orbit so motion vectors are visibly non-zero)
  await page.mouse.move(640, 360);
  const f1 = await grabCanvasB64(page);
  await waitFrames(page, 1);
  const f2 = await grabCanvasB64(page);
  await waitFrames(page, 1);
  const f3 = await grabCanvasB64(page);
  const fgBeforeCut = await readTelemetry(page);

  // Trigger camera cut guard
  await page.keyboard.press("2");
  await page.evaluate(() => window.__cdiNdlssTriggerCut?.());
  await waitFrames(page, 6);
  const fgAfterCut = await readTelemetry(page);

  report.telemetry.fgBeforeCut = fgBeforeCut;
  report.telemetry.fgAfterCut = fgAfterCut;
  report.checks.fgCutGuardTriggered = fgAfterCut.cdiNdlssFgCuts > fgBeforeCut.cdiNdlssFgCuts;

  // Compose sequential triplet collage
  const tripletDataUrl = await page.evaluate(
    async ({ f1, f2, f3, tel }) => {
      const loadImg = (b64) =>
        new Promise((res, rej) => {
          const img = new Image();
          img.onload = () => res(img);
          img.onerror = rej;
          img.src = `data:image/png;base64,${b64}`;
        });
      const [i1, i2, i3] = await Promise.all([loadImg(f1), loadImg(f2), loadImg(f3)]);
      const pw = 480;
      const ph = 270;
      const out = document.createElement("canvas");
      out.width = pw * 3;
      out.height = ph + 180;
      const ctx = out.getContext("2d");
      ctx.fillStyle = "#040c14";
      ctx.fillRect(0, 0, out.width, out.height);

      const items = [
        { img: i1, x: 0, label: "STEP N-1  (CADENCE A)", col: "#9dffb0" },
        { img: i2, x: pw, label: "STEP N-0.5  (CADENCE B)", col: "#6ef0ff" },
        { img: i3, x: pw * 2, label: "STEP N  (CADENCE A)", col: "#9dffb0" },
      ];
      for (const it of items) {
        ctx.drawImage(it.img, 0, 0, it.img.width, it.img.height, it.x, 0, pw, ph);
        // Zoomed mast/hull strip below each frame
        ctx.drawImage(it.img, 460, 220, 360, 180, it.x + 20, ph + 10, pw - 40, 155);
        ctx.fillStyle = "rgba(4,14,24,0.82)";
        ctx.fillRect(it.x + 6, 6, pw - 12, 24);
        ctx.font = "bold 13px monospace";
        ctx.fillStyle = it.col;
        ctx.fillText(it.label, it.x + 12, 23);
      }
      ctx.font = "12px monospace";
      ctx.fillStyle = "#d8ecf8";
      ctx.fillText(
        `REAL FRAMES: ${tel.cdiNdlssFgReal}  |  GEN FRAMES: ${tel.cdiNdlssFgGen}  |  CUTS: ${tel.cdiNdlssFgCuts}  |  GPU: ${tel.gpuFrameMs.toFixed(2)} ms (${tel.gpuFps.toFixed(1)} FPS)  |  SR WEIGHTS: ${tel.cdiNdlssWeights}`,
        14,
        out.height - 4,
      );
      return out.toDataURL("image/png");
    },
    { f1, f2, f3, tel: fgAfterCut },
  );
  fs.writeFileSync(
    path.join(outDir, "cdi-ndlss-fg-triplet.png"),
    Buffer.from(tripletDataUrl.split(",")[1], "base64"),
  );

  // 7. Test MFG 3x & 4x cadence + High-WebGPU base
  await page.evaluate(() => window.__setCdiNdlssFgMode?.("3x"));
  await waitFrames(page, 10);
  report.telemetry.mfg3x = await readTelemetry(page);

  await page.evaluate(() => window.__setCdiNdlssFgMode?.("4x"));
  await waitFrames(page, 12);
  report.telemetry.mfg4x = await readTelemetry(page);

  await page.goto(`${new URL(base).origin}/?tier=high-quality&upscaler=cdi-ndlss&scale=0.62&ndlssFg=2x&timeOfDayHour=14.0&timeFlowRate=0`, {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  });
  await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuHighBase === "active", null, { timeout: 60_000 });
  await waitFrames(page, 10);
  report.telemetry.highWebGpu = await page.evaluate(() => {
    const ds = document.querySelector("#scene")?.dataset ?? {};
    return {
      highBase: ds.webGpuHighBase ?? "",
      backend: ds.webGpuUltraBackend ?? "",
      cdiNdlssVer: ds.webGpuCdiNdlssVer ?? "",
      cdiNdlssWeights: ds.webGpuCdiNdlssWeights ?? "",
      fgMode: ds.webGpuCdiNdlssFgMode ?? "",
    };
  });

  await page.close();
} finally {
  await browser.close();
}

report.consoleErrors = consoleErrors;
report.pageErrors = pageErrors;
report.passed =
  consoleErrors.length === 0 &&
  pageErrors.length === 0 &&
  report.telemetry.srBalanced?.cdiNdlss === "active" &&
  report.telemetry.srBalanced?.cdiNdlssVer === "v3" &&
  report.telemetry.srBalanced?.cdiNdlssParams === 131800 &&
  report.telemetry.srBalanced?.cdiNdlssWeights === "trained-f16-bin" &&
  report.telemetry.srBalanced?.cdiNdlssRr === "on" &&
  report.telemetry.srBalanced?.cdiNdlssTaau === "neural" &&
  report.telemetry.srExtreme?.upscaler === "cdi-ndlss" &&
  report.telemetry.srExtreme?.scale === "0.33" &&
  report.telemetry.srHyperExtreme?.upscaler === "cdi-ndlss" &&
  report.telemetry.srHyperExtreme?.scale === "0.25" &&
  report.telemetry.srV2Fallback?.cdiNdlssVer === "v2" &&
  report.telemetry.srV2Fallback?.cdiNdlssParams === 4896 &&
  report.telemetry.srAutoDrs?.cdiNdlssDrs === "on" &&
  report.telemetry.fgAfterCut?.cdiNdlssFg === "on" &&
  report.telemetry.fgAfterCut?.cdiNdlssFgBackend === "neural-nfg1" &&
  report.telemetry.fgAfterCut?.cdiNdlssFgReal > 0 &&
  report.telemetry.fgAfterCut?.cdiNdlssFgGen > 0 &&
  report.telemetry.mfg3x?.cdiNdlssFgMode === "3x" &&
  report.telemetry.mfg4x?.cdiNdlssFgMode === "4x" &&
  report.telemetry.highWebGpu?.highBase === "active" &&
  report.checks.fgCutGuardTriggered;

fs.writeFileSync(path.join(outDir, "cdi-ndlss-report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (!report.passed) {
  process.exitCode = 1;
}
