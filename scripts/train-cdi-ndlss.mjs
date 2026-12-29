/**
 * Self-bootstrapped CDI-nDLSS dataset capture & zero-dependency Adam CNN trainer.
 *
 * Architecture (exact match to src/visual/webgpu-cdi-ndlss-sr.ts WGSL compute shader):
 *   Input features (6 ch) per pixel from TAAU base RGB [0..1]:
 *     [R, G, B, edgeX, edgeY, localContrast]
 *     where luma = 0.2126*R + 0.7152*G + 0.0722*B
 *           edgeX = (luma(x+1,y) - luma(x-1,y)) * 2.0
 *           edgeY = (luma(x,y+1) - luma(x,y-1)) * 2.0
 *           localContrast = (luma(x,y) - avg3x3(luma)) * 4.0
 *   Layer 1: Conv 3x3 (6 -> 16)  + LeakyReLU(0.1)     [880 params]
 *   Layer 2: Conv 3x3 (16 -> 16) + LeakyReLU(0.1) + h1 [2320 params] (residual skip)
 *   Layer 3: Conv 3x3 (16 -> 3)  -> tanh * 0.18       [435 params]
 *   Output : clamp(inRGB + residual, 0.0, 1.0)
 *   Total  : 3,635 params -> IEEE-754 Float16 binary (~7.3 KB incl. 16-byte header)
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const base = process.env.APP_URL ?? "http://127.0.0.1:5188/";
const outModelPath = path.resolve("public/models/cdi-ndlss-sr-f16.bin");
const outMetaPath = path.resolve("public/models/cdi-ndlss-sr-meta.json");
fs.mkdirSync(path.dirname(outModelPath), { recursive: true });

const W = 1280;
const H = 720;
const C_IN = 6;
const C_HID = 16;
const C_OUT = 3;
const PATCH = 16;
const TRAIN_EPOCHS = 75;
const BATCH_SIZE = 12;

const scenes = [
  { id: "dawn", hour: 5.65, wheel: 5, dx: -110, dy: -16 },
  { id: "noon", hour: 12.5, wheel: 5, dx: 65, dy: -20 },
  { id: "golden", hour: 17.35, wheel: 5, dx: 85, dy: -14 },
  { id: "golden_closeup", hour: 17.35, wheel: 8, dx: -45, dy: 4 },
  { id: "midnight", hour: 0.5, wheel: 3, dx: 40, dy: -28 },
];

// ---- IEEE-754 Float16 encoder ----
const f32View = new Float32Array(1);
const u32View = new Uint32Array(f32View.buffer);
function f32ToF16(val) {
  f32View[0] = val;
  const x = u32View[0];
  const sign = (x >> 16) & 0x8000;
  let exp = ((x >> 23) & 0xff) - 127 + 15;
  let mant = x & 0x7fffff;
  if (exp <= 0) {
    if (exp < -10) return sign;
    mant = (mant | 0x800000) >> (1 - exp);
    return sign | ((mant + 0x1000) >> 13);
  }
  if (exp >= 31) return sign | 0x7c00;
  return sign | (exp << 10) | ((mant + 0x1000) >> 13);
}
function f16ToF32(h) {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7c00) >> 10;
  const m = h & 0x03ff;
  if (e === 0) return (s ? -1 : 1) * Math.pow(2, -14) * (m / 1024);
  if (e === 31) return m ? NaN : (s ? -Infinity : Infinity);
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + m / 1024);
}

// ---- Deterministic PRNG ----
let rngState = 19860427;
function rand() {
  rngState = (Math.imul(1664525, rngState) + 1013904223) >>> 0;
  return rngState / 4294967296;
}
function randn() {
  const u1 = Math.max(1e-7, rand());
  const u2 = rand();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

// ---- Image helpers ----
function lumaAt(rgb, w, h, x, y) {
  const cx = Math.max(0, Math.min(w - 1, x));
  const cy = Math.max(0, Math.min(h - 1, y));
  const i = (cy * w + cx) * 3;
  return 0.2126 * rgb[i] + 0.7152 * rgb[i + 1] + 0.0722 * rgb[i + 2];
}

function buildFeatures(rgb, w, h) {
  const feat = new Float32Array(w * h * C_IN);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const i3 = idx * 3;
      const i6 = idx * C_IN;
      feat[i6] = rgb[i3];
      feat[i6 + 1] = rgb[i3 + 1];
      feat[i6 + 2] = rgb[i3 + 2];
      const lC = lumaAt(rgb, w, h, x, y);
      const lL = lumaAt(rgb, w, h, x - 1, y);
      const lR = lumaAt(rgb, w, h, x + 1, y);
      const lU = lumaAt(rgb, w, h, x, y - 1);
      const lD = lumaAt(rgb, w, h, x, y + 1);
      const lUL = lumaAt(rgb, w, h, x - 1, y - 1);
      const lUR = lumaAt(rgb, w, h, x + 1, y - 1);
      const lDL = lumaAt(rgb, w, h, x - 1, y + 1);
      const lDR = lumaAt(rgb, w, h, x + 1, y + 1);
      const avg = (lC + lL + lR + lU + lD + lUL + lUR + lDL + lDR) / 9;
      feat[i6 + 3] = (lR - lL) * 2.0;
      feat[i6 + 4] = (lD - lU) * 2.0;
      feat[i6 + 5] = (lC - avg) * 4.0;
    }
  }
  return feat;
}

function computeMetrics(predRgb, gtRgb, w, h) {
  let mse = 0;
  let edgeErr = 0;
  const n = w * h;
  for (let i = 0; i < n * 3; i++) {
    const d = predRgb[i] - gtRgb[i];
    mse += d * d;
  }
  mse /= n * 3;
  const psnr = mse < 1e-12 ? 99 : -10 * Math.log10(mse);
  let en = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const px = lumaAt(predRgb, w, h, x + 1, y) - lumaAt(predRgb, w, h, x - 1, y);
      const py = lumaAt(predRgb, w, h, x, y + 1) - lumaAt(predRgb, w, h, x, y - 1);
      const gx = lumaAt(gtRgb, w, h, x + 1, y) - lumaAt(gtRgb, w, h, x - 1, y);
      const gy = lumaAt(gtRgb, w, h, x, y + 1) - lumaAt(gtRgb, w, h, x, y - 1);
      edgeErr += Math.abs(px - gx) + Math.abs(py - gy);
      en++;
    }
  }
  return { psnr, mse, edgeMae: edgeErr / Math.max(1, en) };
}

// ---- Stage A: Playwright paired dataset capture ----
async function captureDataset() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
    args: ["--enable-unsafe-webgpu", "--disable-gpu-sandbox", "--renderer-process-limit=1"],
  });

  const pairs = [];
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

  const grabRgb = async (page) => {
    const b64 = await page.locator("#scene").screenshot({ type: "png" });
    return page.evaluate(async (pngB64) => {
      const img = new Image();
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = rej;
        img.src = `data:image/png;base64,${pngB64}`;
      });
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, img.width, img.height).data;
      const rgb = new Uint8Array(img.width * img.height * 3);
      for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
        rgb[j] = data[i];
        rgb[j + 1] = data[i + 1];
        rgb[j + 2] = data[i + 2];
      }
      // Binary string chunked to avoid stack overflow
      let s = "";
      const chunk = 32768;
      for (let k = 0; k < rgb.length; k += chunk) {
        s += String.fromCharCode(...rgb.subarray(k, Math.min(k + chunk, rgb.length)));
      }
      return btoa(s);
    }, b64.toString("base64"));
  };

  const b64ToF32 = (b64) => {
    const buf = Buffer.from(b64, "base64");
    const out = new Float32Array(buf.length);
    for (let i = 0; i < buf.length; i++) out[i] = buf[i] / 255;
    return out;
  };

  try {
    // Single paused page + window.__setCdiNdlssTrainMode ensures exact 0.62x raw, 0.62x RCAS, and 2.0x SSAA alignment!
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    await page.goto(`${new URL(base).origin}/?tier=webgpu-epic&epicForce=1&noRcas=1&upscaler=taau&scale=0.62&timeOfDayHour=12.5&timeFlowRate=0`, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });
    await page.waitForFunction(() => document.querySelector("#scene")?.dataset.webGpuUltraStatus === "active", null, { timeout: 60_000 });
    await waitFrames(page, 6);
    await page.locator("#sbStart").click();
    await waitFrames(page, 3);
    // Freeze sim so 0.62x raw, 0.62x RCAS, and 2.0x SSAA frames align tightly
    await page.locator("#flowPause").click().catch(() => {});
    await page.evaluate(() => {
      const hud = document.querySelector("#hudRoot");
      if (hud) hud.style.visibility = "hidden";
      const tod = document.querySelector("#todBar");
      if (tod) tod.style.visibility = "hidden";
    });

    const moveCam = async (sc) => {
      await page.evaluate((h) => window.__setTimeOfDay?.(h, 0), sc.hour);
      await page.keyboard.press("1");
      await waitFrames(page, 2);
      await page.mouse.move(640, 360);
      await page.mouse.down({ button: "left" });
      await page.mouse.move(640 + sc.dx, 360 + sc.dy, { steps: 8 });
      await page.mouse.up({ button: "left" });
      for (let i = 0; i < sc.wheel; i++) {
        await page.mouse.wheel(0, -180);
        await waitFrames(page, 1);
      }
      await waitFrames(page, 5);
    };

    const setMode = async (mode, scale, noRcas, settleFrames) => {
      await page.evaluate((o) => window.__setCdiNdlssTrainMode?.(o), { mode, scale, noRcas });
      await waitFrames(page, settleFrames);
    };

    for (const sc of scenes) {
      await moveCam(sc);
      await setMode("taau", 0.62, true, 8);
      const lowRaw = b64ToF32(await grabRgb(page));

      await setMode("taau", 0.62, false, 6);
      const lowRcas = b64ToF32(await grabRgb(page));

      await setMode("taau", 2.0, false, 8);
      const gtSsaa = b64ToF32(await grabRgb(page));

      pairs.push({ id: sc.id, lowRaw, lowRcas, gtSsaa });
      const mRaw = computeMetrics(lowRaw, gtSsaa, W, H);
      const mRcas = computeMetrics(lowRcas, gtSsaa, W, H);
      console.log(`[CAPTURE] ${sc.id}: rawPSNR=${mRaw.psnr.toFixed(2)}dB edge=${mRaw.edgeMae.toFixed(4)} | rcasPSNR=${mRcas.psnr.toFixed(2)}dB edge=${mRcas.edgeMae.toFixed(4)}`);
    }

    await page.close();
  } finally {
    await browser.close();
  }
  return pairs;
}

// ---- Stage B: Patch extraction (biased toward high-edge maritime detail) ----
function extractPatches(pairs) {
  const train = [];
  const val = [];
  for (const pair of pairs) {
    const feat = buildFeatures(pair.lowRaw, W, H);
    const candidates = [];
    for (let y = 16; y <= H - PATCH - 16; y += 16) {
      for (let x = 16; x <= W - PATCH - 16; x += 16) {
        let energy = 0;
        for (let py = 0; py < PATCH; py += 2) {
          for (let px = 0; px < PATCH; px += 2) {
            const i6 = ((y + py) * W + (x + px)) * C_IN;
            energy += Math.abs(feat[i6 + 3]) + Math.abs(feat[i6 + 4]) + Math.abs(feat[i6 + 5]);
          }
        }
        candidates.push({ x, y, energy });
      }
    }
    candidates.sort((a, b) => b.energy - a.energy);
    // Keep top 44 high-detail patches + 16 mid/smooth patches per scene (60 patches/scene => 300 total)
    const chosen = [...candidates.slice(0, 44)];
    for (let k = 0; k < 16; k++) {
      const idx = 44 + Math.floor(rand() * Math.max(1, candidates.length - 44));
      chosen.push(candidates[idx]);
    }
    for (let ci = 0; ci < chosen.length; ci++) {
      const { x, y } = chosen[ci];
      const inp = new Float32Array(PATCH * PATCH * C_IN);
      const tgt = new Float32Array(PATCH * PATCH * C_OUT);
      const rcas = new Float32Array(PATCH * PATCH * C_OUT);
      for (let py = 0; py < PATCH; py++) {
        for (let px = 0; px < PATCH; px++) {
          const srcIdx = (y + py) * W + (x + px);
          const dstIdx = py * PATCH + px;
          for (let c = 0; c < C_IN; c++) inp[dstIdx * C_IN + c] = feat[srcIdx * C_IN + c];
          for (let c = 0; c < C_OUT; c++) {
            tgt[dstIdx * C_OUT + c] = pair.gtSsaa[srcIdx * 3 + c];
            rcas[dstIdx * C_OUT + c] = pair.lowRcas[srcIdx * 3 + c];
          }
        }
      }
      const item = { inp, tgt, rcas, scene: pair.id };
      if (ci % 5 === 4) val.push(item);
      else train.push(item);
    }
  }
  return { train, val };
}

// ---- Stage C: Zero-dependency 3-layer Residual CNN + Adam ----
function makeParam(size, initStd) {
  const w = new Float32Array(size);
  for (let i = 0; i < size; i++) w[i] = randn() * initStd;
  return { w, g: new Float32Array(size), m: new Float32Array(size), v: new Float32Array(size) };
}

function createModel() {
  // Exact layout expected by WGSL shader: [outC][inC][ky][kx]
  return {
    w1: makeParam(C_HID * C_IN * 9, Math.sqrt(2 / (C_IN * 9))),
    b1: makeParam(C_HID, 0),
    w2: makeParam(C_HID * C_HID * 9, Math.sqrt(2 / (C_HID * 9)) * 0.4),
    b2: makeParam(C_HID, 0),
    w3: makeParam(C_OUT * C_HID * 9, Math.sqrt(1 / (C_HID * 9)) * 0.15),
    b3: makeParam(C_OUT, 0),
  };
}

function conv3x3Fwd(inp, inC, outC, w, b, out) {
  const N = PATCH * PATCH;
  for (let y = 0; y < PATCH; y++) {
    for (let x = 0; x < PATCH; x++) {
      const pIdx = y * PATCH + x;
      for (let oc = 0; oc < outC; oc++) {
        let sum = b[oc];
        const wBase = oc * inC * 9;
        for (let ic = 0; ic < inC; ic++) {
          const icBase = wBase + ic * 9;
          for (let ky = -1; ky <= 1; ky++) {
            const sy = Math.max(0, Math.min(PATCH - 1, y + ky));
            for (let kx = -1; kx <= 1; kx++) {
              const sx = Math.max(0, Math.min(PATCH - 1, x + kx));
              sum += inp[(sy * PATCH + sx) * inC + ic] * w[icBase + (ky + 1) * 3 + (kx + 1)];
            }
          }
        }
        out[pIdx * outC + oc] = sum;
      }
    }
  }
  return N;
}

function conv3x3Bwd(inp, inC, outC, dOut, w, dW, dB, dInp) {
  if (dInp) dInp.fill(0);
  for (let y = 0; y < PATCH; y++) {
    for (let x = 0; x < PATCH; x++) {
      const pIdx = y * PATCH + x;
      for (let oc = 0; oc < outC; oc++) {
        const g = dOut[pIdx * outC + oc];
        dB[oc] += g;
        const wBase = oc * inC * 9;
        for (let ic = 0; ic < inC; ic++) {
          const icBase = wBase + ic * 9;
          for (let ky = -1; ky <= 1; ky++) {
            const sy = Math.max(0, Math.min(PATCH - 1, y + ky));
            for (let kx = -1; kx <= 1; kx++) {
              const sx = Math.max(0, Math.min(PATCH - 1, x + kx));
              const sIdx = (sy * PATCH + sx) * inC + ic;
              const wi = icBase + (ky + 1) * 3 + (kx + 1);
              dW[wi] += g * inp[sIdx];
              if (dInp) dInp[sIdx] += g * w[wi];
            }
          }
        }
      }
    }
  }
}

const z1 = new Float32Array(PATCH * PATCH * C_HID);
const h1 = new Float32Array(PATCH * PATCH * C_HID);
const z2 = new Float32Array(PATCH * PATCH * C_HID);
const h2 = new Float32Array(PATCH * PATCH * C_HID);
const z3 = new Float32Array(PATCH * PATCH * C_OUT);
const outBuf = new Float32Array(PATCH * PATCH * C_OUT);
const dz3 = new Float32Array(PATCH * PATCH * C_OUT);
const dh2 = new Float32Array(PATCH * PATCH * C_HID);
const dz2 = new Float32Array(PATCH * PATCH * C_HID);
const dh1 = new Float32Array(PATCH * PATCH * C_HID);
const dz1 = new Float32Array(PATCH * PATCH * C_HID);

function forwardPatch(model, inp) {
  conv3x3Fwd(inp, C_IN, C_HID, model.w1.w, model.b1.w, z1);
  for (let i = 0; i < z1.length; i++) h1[i] = z1[i] >= 0 ? z1[i] : 0.1 * z1[i];
  conv3x3Fwd(h1, C_HID, C_HID, model.w2.w, model.b2.w, z2);
  for (let i = 0; i < z2.length; i++) {
    const a = z2[i] >= 0 ? z2[i] : 0.1 * z2[i];
    h2[i] = h1[i] + a;
  }
  conv3x3Fwd(h2, C_HID, C_OUT, model.w3.w, model.b3.w, z3);
  for (let p = 0; p < PATCH * PATCH; p++) {
    for (let c = 0; c < 3; c++) {
      const r = Math.tanh(Math.max(-8, Math.min(8, z3[p * 3 + c]))) * 0.18;
      const v = inp[p * C_IN + c] + r;
      outBuf[p * 3 + c] = v < 0 ? 0 : v > 1 ? 1 : v;
    }
  }
  return outBuf;
}

function trainStepPatch(model, sample, invBatch) {
  forwardPatch(model, sample.inp);
  const N = PATCH * PATCH;
  const invN = invBatch / (N * 3);
  let loss = 0;
  dz3.fill(0);

  // L1 pixel loss
  for (let p = 0; p < N; p++) {
    for (let c = 0; c < 3; c++) {
      const i = p * 3 + c;
      const diff = outBuf[i] - sample.tgt[i];
      loss += Math.abs(diff) / (N * 3);
      const t = Math.tanh(Math.max(-8, Math.min(8, z3[i])));
      const dOut = diff >= 0 ? invN : -invN;
      dz3[i] += dOut * (1 - t * t) * 0.18;
    }
  }

  // Sobel-like edge gradient loss (weight 0.35) on luma for crisp radar masts & rigging
  const edgeW = 0.35 * invBatch / Math.max(1, (PATCH - 2) * (PATCH - 2));
  const wRgb = [0.2126, 0.7152, 0.0722];
  for (let y = 1; y < PATCH - 1; y++) {
    for (let x = 1; x < PATCH - 1; x++) {
      const iR = (y * PATCH + (x + 1)) * 3;
      const iL = (y * PATCH + (x - 1)) * 3;
      const iD = ((y + 1) * PATCH + x) * 3;
      const iU = ((y - 1) * PATCH + x) * 3;
      const px = (outBuf[iR] - outBuf[iL]) * 0.2126 + (outBuf[iR + 1] - outBuf[iL + 1]) * 0.7152 + (outBuf[iR + 2] - outBuf[iL + 2]) * 0.0722;
      const py = (outBuf[iD] - outBuf[iU]) * 0.2126 + (outBuf[iD + 1] - outBuf[iU + 1]) * 0.7152 + (outBuf[iD + 2] - outBuf[iU + 2]) * 0.0722;
      const gx = (sample.tgt[iR] - sample.tgt[iL]) * 0.2126 + (sample.tgt[iR + 1] - sample.tgt[iL + 1]) * 0.7152 + (sample.tgt[iR + 2] - sample.tgt[iL + 2]) * 0.0722;
      const gy = (sample.tgt[iD] - sample.tgt[iU]) * 0.2126 + (sample.tgt[iD + 1] - sample.tgt[iU + 1]) * 0.7152 + (sample.tgt[iD + 2] - sample.tgt[iU + 2]) * 0.0722;
      const ex = px - gx;
      const ey = py - gy;
      loss += (0.35 * (Math.abs(ex) + Math.abs(ey))) / Math.max(1, (PATCH - 2) * (PATCH - 2));
      const sx = ex >= 0 ? edgeW : -edgeW;
      const sy = ey >= 0 ? edgeW : -edgeW;
      for (let c = 0; c < 3; c++) {
        const tR = Math.tanh(Math.max(-8, Math.min(8, z3[iR + c])));
        const tL = Math.tanh(Math.max(-8, Math.min(8, z3[iL + c])));
        const tD = Math.tanh(Math.max(-8, Math.min(8, z3[iD + c])));
        const tU = Math.tanh(Math.max(-8, Math.min(8, z3[iU + c])));
        dz3[iR + c] += sx * wRgb[c] * (1 - tR * tR) * 0.18;
        dz3[iL + c] -= sx * wRgb[c] * (1 - tL * tL) * 0.18;
        dz3[iD + c] += sy * wRgb[c] * (1 - tD * tD) * 0.18;
        dz3[iU + c] -= sy * wRgb[c] * (1 - tU * tU) * 0.18;
      }
    }
  }

  conv3x3Bwd(h2, C_HID, C_OUT, dz3, model.w3.w, model.w3.g, model.b3.g, dh2);
  for (let i = 0; i < z2.length; i++) dz2[i] = dh2[i] * (z2[i] >= 0 ? 1 : 0.1);
  conv3x3Bwd(h1, C_HID, C_HID, dz2, model.w2.w, model.w2.g, model.b2.g, dh1);
  for (let i = 0; i < dh1.length; i++) dh1[i] += dh2[i]; // residual skip
  for (let i = 0; i < z1.length; i++) dz1[i] = dh1[i] * (z1[i] >= 0 ? 1 : 0.1);
  conv3x3Bwd(sample.inp, C_IN, C_HID, dz1, model.w1.w, model.w1.g, model.b1.g, null);
  return loss;
}

function adamStep(model, stepNum, lr) {
  const b1 = 0.9;
  const b2 = 0.999;
  const eps = 1e-8;
  const bc1 = 1 - Math.pow(b1, stepNum);
  const bc2 = 1 - Math.pow(b2, stepNum);
  for (const p of Object.values(model)) {
    for (let i = 0; i < p.w.length; i++) {
      const g = Math.max(-5, Math.min(5, p.g[i]));
      p.m[i] = b1 * p.m[i] + (1 - b1) * g;
      p.v[i] = b2 * p.v[i] + (1 - b2) * g * g;
      const mHat = p.m[i] / bc1;
      const vHat = p.v[i] / bc2;
      p.w[i] -= (lr * mHat) / (Math.sqrt(vHat) + eps);
      p.g[i] = 0;
    }
  }
}

function evalDataset(model, dataset) {
  let mseRaw = 0, mseRcas = 0, mseSr = 0;
  let edgeRaw = 0, edgeRcas = 0, edgeSr = 0;
  for (const s of dataset) {
    const rawRgb = new Float32Array(PATCH * PATCH * 3);
    for (let p = 0; p < PATCH * PATCH; p++) {
      rawRgb[p * 3] = s.inp[p * C_IN];
      rawRgb[p * 3 + 1] = s.inp[p * C_IN + 1];
      rawRgb[p * 3 + 2] = s.inp[p * C_IN + 2];
    }
    const pred = forwardPatch(model, s.inp);
    const mRaw = computeMetrics(rawRgb, s.tgt, PATCH, PATCH);
    const mRcas = computeMetrics(s.rcas, s.tgt, PATCH, PATCH);
    const mSr = computeMetrics(pred, s.tgt, PATCH, PATCH);
    mseRaw += mRaw.mse; mseRcas += mRcas.mse; mseSr += mSr.mse;
    edgeRaw += mRaw.edgeMae; edgeRcas += mRcas.edgeMae; edgeSr += mSr.edgeMae;
  }
  const n = Math.max(1, dataset.length);
  const toPsnr = (m) => (m < 1e-12 ? 99 : -10 * Math.log10(m / n));
  return {
    rawPsnr: toPsnr(mseRaw),
    rcasPsnr: toPsnr(mseRcas),
    srPsnr: toPsnr(mseSr),
    rawEdgeMae: edgeRaw / n,
    rcasEdgeMae: edgeRcas / n,
    srEdgeMae: edgeSr / n,
  };
}

function packWeightsF16(model) {
  const arrays = [model.w1.w, model.b1.w, model.w2.w, model.b2.w, model.w3.w, model.b3.w];
  const paramCount = arrays.reduce((s, a) => s + a.length, 0);
  const buf = new ArrayBuffer(16 + paramCount * 2);
  const dv = new DataView(buf);
  dv.setUint8(0, 0x4e); // N
  dv.setUint8(1, 0x56); // V
  dv.setUint8(2, 0x53); // S
  dv.setUint8(3, 0x52); // R
  dv.setUint16(4, 1, true); // version
  dv.setUint16(6, C_IN, true);
  dv.setUint16(8, C_HID, true);
  dv.setUint16(10, C_OUT, true);
  dv.setUint32(12, paramCount, true);
  let off = 16;
  for (const arr of arrays) {
    for (let i = 0; i < arr.length; i++) {
      dv.setUint16(off, f32ToF16(arr[i]), true);
      off += 2;
    }
  }
  return { buffer: Buffer.from(buf), paramCount };
}

function loadBackIntoModel(model, buffer) {
  const dv = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const arrays = [model.w1.w, model.b1.w, model.w2.w, model.b2.w, model.w3.w, model.b3.w];
  let off = 16;
  for (const arr of arrays) {
    for (let i = 0; i < arr.length; i++) {
      arr[i] = f16ToF32(dv.getUint16(off, true));
      off += 2;
    }
  }
}

console.log("=== Stage A: Capturing real EPIC paired dataset (5 maritime domains) ===");
const pairs = await captureDataset();
const { train, val } = extractPatches(pairs);
console.log(`Extracted ${train.length} train patches & ${val.length} held-out val patches (${PATCH}x${PATCH}).`);

console.log("=== Stage B: Training 3-layer Residual CNN (6->16->16->3) with Adam ===");
const model = createModel();
let bestValPsnr = -Infinity;
let bestSnapshot = null;
let stepNum = 0;
const baseLr = 4e-3;

for (let epoch = 1; epoch <= TRAIN_EPOCHS; epoch++) {
  // Shuffle train patches
  for (let i = train.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [train[i], train[j]] = [train[j], train[i]];
  }
  const lr = baseLr * (0.1 + 0.9 * 0.5 * (1 + Math.cos((Math.PI * (epoch - 1)) / TRAIN_EPOCHS)));
  let epochLoss = 0;
  for (let b = 0; b < train.length; b += BATCH_SIZE) {
    const end = Math.min(train.length, b + BATCH_SIZE);
    const invBatch = 1 / Math.max(1, end - b);
    for (let k = b; k < end; k++) epochLoss += trainStepPatch(model, train[k], invBatch);
    stepNum++;
    adamStep(model, stepNum, lr);
  }
  if (epoch === 1 || epoch % 5 === 0 || epoch === TRAIN_EPOCHS) {
    const ev = evalDataset(model, val);
    if (ev.srPsnr >= bestValPsnr) {
      bestValPsnr = ev.srPsnr;
      bestSnapshot = packWeightsF16(model).buffer;
    }
    console.log(
      `Ep ${String(epoch).padStart(2, "0")}/${TRAIN_EPOCHS} lr=${lr.toFixed(4)} loss=${(epochLoss / train.length).toFixed(4)} | val raw=${ev.rawPsnr.toFixed(2)} rcas=${ev.rcasPsnr.toFixed(2)} SR=${ev.srPsnr.toFixed(2)} dB | edge raw=${ev.rawEdgeMae.toFixed(4)} rcas=${ev.rcasEdgeMae.toFixed(4)} SR=${ev.srEdgeMae.toFixed(4)}`,
    );
  }
}

if (bestSnapshot) loadBackIntoModel(model, bestSnapshot);
const packed = packWeightsF16(model);
const finalEval = evalDataset(model, val);

fs.writeFileSync(outModelPath, packed.buffer);
const meta = {
  version: 1,
  architecture: { cIn: C_IN, cHid: C_HID, cOut: C_OUT, kernel: 3, layers: 3, residualScale: 0.18 },
  paramCount: packed.paramCount,
  bytes: packed.buffer.length,
  scenes: scenes.map((s) => s.id),
  trainPatches: train.length,
  valPatches: val.length,
  metrics: {
    valRawPsnrDb: Number(finalEval.rawPsnr.toFixed(3)),
    valRcasPsnrDb: Number(finalEval.rcasPsnr.toFixed(3)),
    valCdiNdlssPsnrDb: Number(finalEval.srPsnr.toFixed(3)),
    gainVsRawDb: Number((finalEval.srPsnr - finalEval.rawPsnr).toFixed(3)),
    gainVsRcasDb: Number((finalEval.srPsnr - finalEval.rcasPsnr).toFixed(3)),
    valRawEdgeMae: Number(finalEval.rawEdgeMae.toFixed(5)),
    valRcasEdgeMae: Number(finalEval.rcasEdgeMae.toFixed(5)),
    valCdiNdlssEdgeMae: Number(finalEval.srEdgeMae.toFixed(5)),
  },
  trainedAt: new Date().toISOString(),
};
fs.writeFileSync(outMetaPath, JSON.stringify(meta, null, 2));
console.log("=== SAVED MODEL ===", JSON.stringify(meta, null, 2));
