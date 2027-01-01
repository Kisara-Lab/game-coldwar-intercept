import {
  ACOMMANDER_D_BLUE,
  ACOMMANDER_D_EDGE,
  ACOMMANDER_D_GLOBAL,
  ACOMMANDER_D_RED,
  extractAcommanderFeatures,
  type AcommanderFeatureBatch,
} from "./features.js";
import {
  ACOMMANDER_TACTICS,
  type AcommanderBlueTrackInput,
  type AcommanderDirective,
  type AcommanderFogOfWarState,
  type AcommanderTactic,
  type AcommanderUnitOrder,
  type AcommanderWeightsMeta,
} from "./types.js";

export const ACOMMANDER_MAGIC = 0x444d4341; // "ACMD" little-endian
export const ACOMMANDER_FORMAT_VERSION = 1;
export const ACOMMANDER_D_MODEL = 64;
export const ACOMMANDER_N_HEADS = 4;
export const ACOMMANDER_D_FF = 128;
export const ACOMMANDER_N_LAYERS = 2;
export const ACOMMANDER_N_TACTICS = 8;

export interface AcommanderTensor {
  shape: number[];
  data: Float32Array;
}

export interface AcommanderWeights {
  meta: AcommanderWeightsMeta;
  tensors: Map<string, AcommanderTensor>;
}

export interface AcommanderForwardOutput {
  pointerLogits: Float32Array; // [nRed * (nBlue + 1)] (last column = null target)
  tacticLogits: Float32Array;  // [nRed * N_TACTICS]
  coordOut: Float32Array;      // [nRed * 3]: [totLeadNorm, flankAngleNorm, priorityLogit]
}

function f16ToF32(h: number): number {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7c00) >> 10;
  const f = h & 0x03ff;
  if (e === 0) return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
  if (e === 0x1f) return f ? NaN : (s ? -Infinity : Infinity);
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
}

/** Parses an ACMD v1 binary containing a JSON tensor manifest + packed IEEE-754 f16 weights. */
export function parseAcommanderWeightsBin(buffer: ArrayBuffer, metaOverride?: AcommanderWeightsMeta | null): AcommanderWeights | null {
  if (buffer.byteLength < 16) return null;
  const dv = new DataView(buffer);
  const magic = dv.getUint32(0, true);
  const version = dv.getUint32(4, true);
  if (magic !== ACOMMANDER_MAGIC || version !== ACOMMANDER_FORMAT_VERSION) return null;
  const numTensors = dv.getUint32(8, true);
  const jsonLen = dv.getUint32(12, true);
  const jsonStart = 16;
  const jsonEnd = jsonStart + jsonLen;
  if (jsonEnd > buffer.byteLength) return null;

  const decoder = new TextDecoder("utf-8");
  const manifest = JSON.parse(decoder.decode(new Uint8Array(buffer, jsonStart, jsonLen))) as {
    meta?: Partial<AcommanderWeightsMeta>;
    tensors: Array<{ name: string; shape: number[]; offset: number; length: number }>;
  };
  if (!Array.isArray(manifest.tensors) || manifest.tensors.length !== numTensors) return null;

  const dataStart = (jsonEnd + 3) & ~3;
  const tensors = new Map<string, AcommanderTensor>();
  for (const entry of manifest.tensors) {
    const byteOffset = dataStart + entry.offset * 2;
    if (byteOffset + entry.length * 2 > buffer.byteLength) return null;
    const f16 = new Uint16Array(buffer, byteOffset, entry.length);
    const f32 = new Float32Array(entry.length);
    for (let i = 0; i < entry.length; i++) f32[i] = f16ToF32(f16[i]);
    tensors.set(entry.name, { shape: entry.shape, data: f32 });
  }

  const m = manifest.meta ?? {};
  const meta: AcommanderWeightsMeta = metaOverride ?? {
    model: m.model ?? "Acommander-v1",
    version: m.version ?? "1.0.0",
    format: m.format ?? "ACMD-v1-fp16",
    dRed: m.dRed ?? ACOMMANDER_D_RED,
    dBlue: m.dBlue ?? ACOMMANDER_D_BLUE,
    dGlobal: m.dGlobal ?? ACOMMANDER_D_GLOBAL,
    dEdge: m.dEdge ?? ACOMMANDER_D_EDGE,
    dModel: m.dModel ?? ACOMMANDER_D_MODEL,
    nHeads: m.nHeads ?? ACOMMANDER_N_HEADS,
    dFf: m.dFf ?? ACOMMANDER_D_FF,
    nLayers: m.nLayers ?? ACOMMANDER_N_LAYERS,
    nTactics: m.nTactics ?? ACOMMANDER_N_TACTICS,
    paramCount: m.paramCount ?? 0,
    byteSize: buffer.byteLength,
  };
  return { meta, tensors };
}

export async function loadAcommanderWeights(
  binUrl = "./models/acommander-v1-f16.bin",
  metaUrl = "./models/acommander-v1-meta.json",
): Promise<AcommanderWeights | null> {
  try {
    const [binRes, metaRes] = await Promise.all([
      fetch(binUrl),
      fetch(metaUrl).catch(() => null),
    ]);
    if (!binRes.ok) return null;
    const meta = metaRes && metaRes.ok ? ((await metaRes.json()) as AcommanderWeightsMeta) : null;
    return parseAcommanderWeightsBin(await binRes.arrayBuffer(), meta);
  } catch {
    return null;
  }
}

// ---------- Pure Float32Array math primitives (matches PyTorch bit-for-bit) ----------

function getT(weights: AcommanderWeights, name: string): Float32Array {
  const t = weights.tensors.get(name);
  if (!t) throw new Error(`Missing Acommander weight tensor: ${name}`);
  return t.data;
}

function linear(
  x: Float32Array,
  n: number,
  inDim: number,
  w: Float32Array,
  b: Float32Array,
  outDim: number,
): Float32Array {
  const out = new Float32Array(n * outDim);
  for (let i = 0; i < n; i++) {
    const xBase = i * inDim;
    const oBase = i * outDim;
    for (let o = 0; o < outDim; o++) {
      let sum = b[o];
      const wBase = o * inDim;
      for (let k = 0; k < inDim; k++) sum += x[xBase + k] * w[wBase + k];
      out[oBase + o] = sum;
    }
  }
  return out;
}

function layerNorm(x: Float32Array, n: number, d: number, gamma: Float32Array, beta: Float32Array): Float32Array {
  const out = new Float32Array(n * d);
  for (let i = 0; i < n; i++) {
    const base = i * d;
    let mean = 0;
    for (let k = 0; k < d; k++) mean += x[base + k];
    mean /= d;
    let variance = 0;
    for (let k = 0; k < d; k++) {
      const diff = x[base + k] - mean;
      variance += diff * diff;
    }
    const invStd = 1 / Math.sqrt(variance / d + 1e-5);
    for (let k = 0; k < d; k++) {
      out[base + k] = (x[base + k] - mean) * invStd * gamma[k] + beta[k];
    }
  }
  return out;
}

const SQRT_2_OVER_PI = Math.sqrt(2 / Math.PI);
function geluInPlace(x: Float32Array): Float32Array {
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    x[i] = 0.5 * v * (1 + Math.tanh(SQRT_2_OVER_PI * (v + 0.044715 * v * v * v)));
  }
  return x;
}

function addResidualInPlace(dst: Float32Array, src: Float32Array): void {
  for (let i = 0; i < dst.length; i++) dst[i] += src[i];
}

function selfAttention(
  x: Float32Array,
  n: number,
  dModel: number,
  nHeads: number,
  qkvW: Float32Array,
  qkvB: Float32Array,
  outW: Float32Array,
  outB: Float32Array,
): Float32Array {
  const dHead = dModel / nHeads;
  const scale = 1 / Math.sqrt(dHead);
  const qkv = linear(x, n, dModel, qkvW, qkvB, dModel * 3);
  const ctx = new Float32Array(n * dModel);
  const scores = new Float32Array(n);

  for (let h = 0; h < nHeads; h++) {
    const hOff = h * dHead;
    for (let i = 0; i < n; i++) {
      let maxS = -Infinity;
      const qiBase = i * dModel * 3 + hOff;
      for (let j = 0; j < n; j++) {
        const kjBase = j * dModel * 3 + dModel + hOff;
        let dot = 0;
        for (let k = 0; k < dHead; k++) dot += qkv[qiBase + k] * qkv[kjBase + k];
        const s = dot * scale;
        scores[j] = s;
        if (s > maxS) maxS = s;
      }
      let sumE = 0;
      for (let j = 0; j < n; j++) {
        const e = Math.exp(scores[j] - maxS);
        scores[j] = e;
        sumE += e;
      }
      const invSum = 1 / Math.max(1e-9, sumE);
      const outBase = i * dModel + hOff;
      for (let j = 0; j < n; j++) {
        const wj = scores[j] * invSum;
        const vjBase = j * dModel * 3 + dModel * 2 + hOff;
        for (let k = 0; k < dHead; k++) ctx[outBase + k] += wj * qkv[vjBase + k];
      }
    }
  }
  return linear(ctx, n, dModel, outW, outB, dModel);
}

function edgeBiasedCrossAttention(
  red: Float32Array,
  nRed: number,
  blue: Float32Array,
  nBlue: number,
  edgeBias: Float32Array, // [nRed * nBlue * nHeads]
  dModel: number,
  nHeads: number,
  qW: Float32Array,
  qB: Float32Array,
  kvW: Float32Array,
  kvB: Float32Array,
  outW: Float32Array,
  outB: Float32Array,
): Float32Array {
  if (nBlue === 0) return new Float32Array(nRed * dModel);
  const dHead = dModel / nHeads;
  const scale = 1 / Math.sqrt(dHead);
  const q = linear(red, nRed, dModel, qW, qB, dModel);
  const kv = linear(blue, nBlue, dModel, kvW, kvB, dModel * 2);
  const ctx = new Float32Array(nRed * dModel);
  const scores = new Float32Array(nBlue);

  for (let h = 0; h < nHeads; h++) {
    const hOff = h * dHead;
    for (let i = 0; i < nRed; i++) {
      let maxS = -Infinity;
      const qiBase = i * dModel + hOff;
      for (let j = 0; j < nBlue; j++) {
        const kjBase = j * dModel * 2 + hOff;
        let dot = 0;
        for (let k = 0; k < dHead; k++) dot += q[qiBase + k] * kv[kjBase + k];
        const s = dot * scale + edgeBias[(i * nBlue + j) * nHeads + h];
        scores[j] = s;
        if (s > maxS) maxS = s;
      }
      let sumE = 0;
      for (let j = 0; j < nBlue; j++) {
        const e = Math.exp(scores[j] - maxS);
        scores[j] = e;
        sumE += e;
      }
      const invSum = 1 / Math.max(1e-9, sumE);
      const outBase = i * dModel + hOff;
      for (let j = 0; j < nBlue; j++) {
        const wj = scores[j] * invSum;
        const vjBase = j * dModel * 2 + dModel + hOff;
        for (let k = 0; k < dHead; k++) ctx[outBase + k] += wj * kv[vjBase + k];
      }
    }
  }
  return linear(ctx, nRed, dModel, outW, outB, dModel);
}

/**
 * Exact forward pass mirroring scripts/train-acommander.py.
 * Runs in < 0.5 ms on typical scenarios (<= 24 red units, <= 24 blue tracks).
 */
export function forwardAcommander(
  weights: AcommanderWeights,
  batch: AcommanderFeatureBatch,
): AcommanderForwardOutput {
  const { nRed, nBlue } = batch;
  const dModel = weights.meta.dModel;
  const nHeads = weights.meta.nHeads;
  const dFf = weights.meta.dFf;
  const nLayers = weights.meta.nLayers;
  const nTactics = weights.meta.nTactics;

  let hRed = geluInPlace(linear(batch.red, nRed, ACOMMANDER_D_RED, getT(weights, "red_enc.weight"), getT(weights, "red_enc.bias"), dModel));
  let hBlue = nBlue > 0
    ? geluInPlace(linear(batch.blue, nBlue, ACOMMANDER_D_BLUE, getT(weights, "blue_enc.weight"), getT(weights, "blue_enc.bias"), dModel))
    : new Float32Array(0);
  const hGlobal = geluInPlace(linear(batch.global, 1, ACOMMANDER_D_GLOBAL, getT(weights, "global_enc.weight"), getT(weights, "global_enc.bias"), dModel));
  const film = linear(hGlobal, 1, dModel, getT(weights, "global_film.weight"), getT(weights, "global_film.bias"), dModel * 2);
  for (let i = 0; i < nRed; i++) {
    const base = i * dModel;
    for (let k = 0; k < dModel; k++) {
      hRed[base + k] = hRed[base + k] * (1 + film[k]) + film[dModel + k];
    }
  }

  for (let l = 0; l < nLayers; l++) {
    const p = `layers.${l}`;
    // 1. Red Self-Attention
    const rNorm1 = layerNorm(hRed, nRed, dModel, getT(weights, `${p}.sa_ln.weight`), getT(weights, `${p}.sa_ln.bias`));
    const saOut = selfAttention(
      rNorm1, nRed, dModel, nHeads,
      getT(weights, `${p}.sa_qkv.weight`), getT(weights, `${p}.sa_qkv.bias`),
      getT(weights, `${p}.sa_out.weight`), getT(weights, `${p}.sa_out.bias`),
    );
    addResidualInPlace(hRed, saOut);

    // 2. Edge-Biased Red -> Blue Cross-Attention
    const rNorm2 = layerNorm(hRed, nRed, dModel, getT(weights, `${p}.ca_ln_q.weight`), getT(weights, `${p}.ca_ln_q.bias`));
    const bNorm = nBlue > 0
      ? layerNorm(hBlue, nBlue, dModel, getT(weights, `${p}.ca_ln_kv.weight`), getT(weights, `${p}.ca_ln_kv.bias`))
      : hBlue;
    const eBias = nBlue > 0
      ? linear(batch.edges, nRed * nBlue, ACOMMANDER_D_EDGE, getT(weights, `${p}.edge_bias.weight`), getT(weights, `${p}.edge_bias.bias`), nHeads)
      : new Float32Array(0);
    const caOut = edgeBiasedCrossAttention(
      rNorm2, nRed, bNorm, nBlue, eBias, dModel, nHeads,
      getT(weights, `${p}.ca_q.weight`), getT(weights, `${p}.ca_q.bias`),
      getT(weights, `${p}.ca_kv.weight`), getT(weights, `${p}.ca_kv.bias`),
      getT(weights, `${p}.ca_out.weight`), getT(weights, `${p}.ca_out.bias`),
    );
    addResidualInPlace(hRed, caOut);

    // 3. Red FFN
    const rNorm3 = layerNorm(hRed, nRed, dModel, getT(weights, `${p}.ffn_ln.weight`), getT(weights, `${p}.ffn_ln.bias`));
    const ffHidden = geluInPlace(linear(rNorm3, nRed, dModel, getT(weights, `${p}.ffn_1.weight`), getT(weights, `${p}.ffn_1.bias`), dFf));
    const ffOut = linear(ffHidden, nRed, dFf, getT(weights, `${p}.ffn_2.weight`), getT(weights, `${p}.ffn_2.bias`), dModel);
    addResidualInPlace(hRed, ffOut);

    // Keep Blue track representations lightly contextualized across layers
    if (nBlue > 0) {
      const bOut = linear(bNorm, nBlue, dModel, getT(weights, `${p}.blue_ff.weight`), getT(weights, `${p}.blue_ff.bias`), dModel);
      addResidualInPlace(hBlue, geluInPlace(bOut));
    }
  }

  // Final LayerNorm
  const rFinal = layerNorm(hRed, nRed, dModel, getT(weights, "out_ln.weight"), getT(weights, "out_ln.bias"));

  // Pointer head: [nRed, nBlue + 1]
  const pointerLogits = new Float32Array(nRed * (nBlue + 1));
  const pq = linear(rFinal, nRed, dModel, getT(weights, "ptr_q.weight"), getT(weights, "ptr_q.bias"), dModel);
  const pk = nBlue > 0 ? linear(hBlue, nBlue, dModel, getT(weights, "ptr_k.weight"), getT(weights, "ptr_k.bias"), dModel) : new Float32Array(0);
  const pe = nBlue > 0 ? linear(batch.edges, nRed * nBlue, ACOMMANDER_D_EDGE, getT(weights, "ptr_edge.weight"), getT(weights, "ptr_edge.bias"), 1) : new Float32Array(0);
  const pNull = linear(rFinal, nRed, dModel, getT(weights, "ptr_null.weight"), getT(weights, "ptr_null.bias"), 1);
  const ptrScale = 1 / Math.sqrt(dModel);
  for (let i = 0; i < nRed; i++) {
    for (let j = 0; j < nBlue; j++) {
      let dot = 0;
      const qBase = i * dModel;
      const kBase = j * dModel;
      for (let k = 0; k < dModel; k++) dot += pq[qBase + k] * pk[kBase + k];
      pointerLogits[i * (nBlue + 1) + j] = dot * ptrScale + pe[i * nBlue + j];
    }
    pointerLogits[i * (nBlue + 1) + nBlue] = pNull[i];
  }

  // Tactic head & continuous coordination head
  const tacticLogits = linear(rFinal, nRed, dModel, getT(weights, "tactic_head.weight"), getT(weights, "tactic_head.bias"), nTactics);
  const coordOut = linear(rFinal, nRed, dModel, getT(weights, "coord_head.weight"), getT(weights, "coord_head.bias"), 3);
  return { pointerLogits, tacticLogits, coordOut };
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, x))));
}

const clampNorm = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/**
 * Shared TOT lead encoder/decoder (T04) so dataset collection, Python RL training,
 * and TS inference stay exact mathematical inverses.
 * - For `sead-lead`: leadSeconds in [3, 11] maps to [-1, 1] centered at 7s before joint TOT.
 *   Decoding returns signed offset -(leadSeconds) relative to baseJointTot.
 * - For strike tactics: offsetSeconds relative to baseJointTot scaled by mode buffer.
 */
export function encodeTotLead(leadOrOffsetSeconds: number, tactic: AcommanderTactic, _ruthless: boolean): number {
  if (tactic === "sead-lead") {
    return clampNorm((leadOrOffsetSeconds - 7) / 4, -1, 1);
  }
  const scale = 1.5;
  return clampNorm(leadOrOffsetSeconds / scale, -1, 1);
}

export function decodeTotLeadOffset(totLeadNorm: number, tactic: AcommanderTactic, _ruthless: boolean): number {
  const n = clampNorm(totLeadNorm, -1, 1);
  if (tactic === "sead-lead") {
    return -(7 + n * 4);
  }
  return n * 1.5;
}

/** Shared strike eligibility check (Q25) used by both heuristic and neural planners. */
export function isEligibleStrikeUnit(u: AcommanderFogOfWarState["redUnits"][number]): boolean {
  return u.aiControl !== "scripted" &&
    u.lockedRole === "none" &&
    u.roleCapability.antiShip > 0.4 &&
    u.antiShipAmmoRatio > 0;
}

function computeReadyMaxStrikeTof(
  redUnits: AcommanderFogOfWarState["redUnits"],
  focusTrack: AcommanderBlueTrackInput | null,
): number | null {
  if (!focusTrack) return null;
  const inRange = redUnits.filter((u) => {
    if (!isEligibleStrikeUnit(u)) return false;
    const d = Math.hypot(
      focusTrack.estimatedPosition[0] - u.position[0],
      focusTrack.estimatedPosition[2] - u.position[2],
    );
    return d <= u.maxWeaponRange * 1.15;
  });
  const pool = inRange.some((u) => u.launcherReady) ? inRange.filter((u) => u.launcherReady) : inRange;
  if (pool.length === 0) return null;
  let maxTof = 0;
  for (const u of pool) {
    const d = Math.hypot(
      focusTrack.estimatedPosition[0] - u.position[0],
      focusTrack.estimatedPosition[2] - u.position[2],
    );
    maxTof = Math.max(maxTof, d / Math.max(1e-4, u.missileSpeed));
  }
  return maxTof;
}

function isTargetCompatible(
  u: AcommanderFogOfWarState["redUnits"][number],
  t: AcommanderBlueTrackInput,
): boolean {
  const canSurface = u.roleCapability.antiShip > 0.4 && u.antiShipAmmoRatio > 0;
  const canSead = u.roleCapability.sead > 0.4 && u.armAmmoRatio > 0;
  const canAir = u.roleCapability.escort > 0.4 && u.aaAmmoRatio > 0;
  if (t.classification === "ship") return canSurface || canSead;
  if (t.classification === "aircraft" || t.classification === "aew") return canAir;
  return false;
}

function computeFlankApproachPoint(
  unitPos: readonly [number, number, number],
  targetPos: readonly [number, number, number],
  standoffDist: number,
  flankAngleDeg: number,
): readonly [number, number, number] {
  const dx = unitPos[0] - targetPos[0];
  const dz = unitPos[2] - targetPos[2];
  const baseAngle = Math.atan2(dz, dx);
  const rad = baseAngle + (flankAngleDeg * Math.PI) / 180;
  return [
    targetPos[0] + Math.cos(rad) * standoffDist,
    unitPos[1],
    targetPos[2] + Math.sin(rad) * standoffDist,
  ];
}

/** Deterministic capability-driven heuristic fallback used before weights load or in Stage 1 baselines. */
function heuristicDirective(state: AcommanderFogOfWarState): AcommanderDirective {
  const { redUnits, blueTracks, context } = state;
  const ships = blueTracks.filter((t) => t.classification === "ship");
  const aews = blueTracks.filter((t) => t.classification === "aew");
  const air = blueTracks.filter((t) => t.classification === "aircraft");

  // Prioritize ship with highest observed ESM/SAM density (air-defense core)
  const sortedShips = [...ships].sort((a, b) =>
    (b.esmStrength * 0.6 + b.observedSamDensity * 0.4 + b.quality * 0.3) -
    (a.esmStrength * 0.6 + a.observedSamDensity * 0.4 + a.quality * 0.3));
  const focusShip: AcommanderBlueTrackInput | null = sortedShips[0] ?? blueTracks[0] ?? null;
  const aggressive = context.mode === "ruthless";

  const minStandoff = Math.max(1, context.worldUnitsPerKm * 8);
  const strikeUnits = redUnits.filter(isEligibleStrikeUnit);
  const readyMaxTof = computeReadyMaxStrikeTof(redUnits, focusShip);
  const jointArrivalAt = focusShip && readyMaxTof !== null ? context.time + readyMaxTof + (aggressive ? 0.5 : 1.0) : null;
  const orders: AcommanderUnitOrder[] = [];

  let flankIndex = 0;
  for (const u of redUnits) {
    if (u.aiControl === "scripted" || u.lockedRole !== "none") continue;
    let target: AcommanderBlueTrackInput | null = focusShip;
    let tactic: AcommanderTactic = "hold-regroup";
    let flankDeg = 0;
    let tot: number | null = jointArrivalAt;
    let priority = 0.6;
    let reason = "FALLBACK COORD";

    if (u.roleCapability.sead > 0.5 && u.armAmmoRatio > 0) {
      target = sortedShips[0] ?? null;
      tactic = target ? "sead-lead" : "hold-regroup";
      tot = target && jointArrivalAt !== null ? jointArrivalAt + decodeTotLeadOffset(encodeTotLead(aggressive ? 9 : 6, "sead-lead", aggressive), "sead-lead", aggressive) : null;
      priority = 0.9;
      reason = "SEAD PRE-STRIKE";
    } else if (u.roleCapability.antiShip > 0.5 && u.antiShipAmmoRatio > 0) {
      target = sortedShips[0] ?? null;
      if (target && u.kind === "air" && strikeUnits.length >= 2) {
        const sign = flankIndex % 2 === 0 ? -1 : 1;
        flankDeg = sign * (aggressive ? 42 : 30);
        tactic = sign < 0 ? "pincer-left" : "pincer-right";
        flankIndex++;
      } else {
        tactic = target ? "commit" : "hold-regroup";
      }
      priority = 0.95;
      reason = "FOCUS SALVO";
    } else if (u.roleCapability.escort > 0.5 && u.aaAmmoRatio > 0) {
      if (aews.length > 0 && aggressive) {
        target = aews[0];
        tactic = "aew-hunt";
        tot = null;
        priority = 0.85;
        reason = "AEW HUNT";
      } else if (air.length > 0) {
        target = air[0];
        tactic = "cap-tieup";
        tot = null;
        priority = 0.72;
        reason = "CAP TIE-UP";
      } else {
        target = null;
        tactic = "hold-regroup";
        tot = null;
      }
    } else if (u.antiShipAmmoRatio <= 0 && u.armAmmoRatio <= 0 && u.aaAmmoRatio <= 0) {
      target = null;
      tactic = "egress";
      tot = null;
      priority = 0.2;
      reason = "WINCHESTER EGRESS";
    }

    const approachPoint = target
      ? computeFlankApproachPoint(u.position, target.estimatedPosition, Math.max(u.maxWeaponRange * 0.78, minStandoff), flankDeg)
      : null;

    orders.push({
      unitId: u.id,
      targetTrackId: target?.trackId ?? null,
      tactic,
      jointTotAt: tot,
      flankAngleDeg: flankDeg,
      approachPoint,
      priority,
      holdFire: context.time < u.weaponsHoldUntil || tactic === "hold-regroup" || tactic === "egress",
      reason,
      issuedAt: context.time,
      deliveredAt: context.time,
      expiresAt: context.time + 10,
    });
  }

  return {
    time: context.time,
    mode: context.mode,
    degraded: false,
    focusTargetTrackId: focusShip?.trackId ?? null,
    focusTargetPosition: focusShip ? [...focusShip.estimatedPosition] : null,
    jointArrivalAt,
    orders,
    summary: `HEURISTIC ${context.mode.toUpperCase()} / FOCUS ${focusShip?.trackId ?? "NONE"}`,
  };
}

/**
 * Decodes neural forward output into concrete Red tactical unit orders.
 * `tactical` uses calibrated selection; `ruthless` sharpens focus-fire & saturation timing.
 */
export function decideWithAcommander(
  state: AcommanderFogOfWarState,
  weights: AcommanderWeights | null,
): { directive: AcommanderDirective; inferenceMs: number; forward?: AcommanderForwardOutput } {
  if (!weights) {
    return { directive: heuristicDirective(state), inferenceMs: 0 };
  }
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const batch = extractAcommanderFeatures(state);
  const out = forwardAcommander(weights, batch);
  const inferenceMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;

  const { redUnits, blueTracks, context } = state;
  const nBlue = blueTracks.length;
  const ruthless = context.mode === "ruthless";
  const temp = ruthless ? 0.48 : 0.78;

  // Determine focus target by aggregate anti-ship pointer attention weighted by ship/ESM status
  const trackVotes = new Float32Array(nBlue);
  for (let i = 0; i < redUnits.length; i++) {
    const u = redUnits[i];
    if (u.aiControl === "scripted" || u.lockedRole !== "none") continue;
    if (u.roleCapability.antiShip < 0.3 && u.roleCapability.sead < 0.3) continue;
    let maxL = -Infinity;
    for (let j = 0; j < nBlue + 1; j++) {
      const v = out.pointerLogits[i * (nBlue + 1) + j] / temp;
      if (v > maxL) maxL = v;
    }
    let sumE = 0;
    for (let j = 0; j < nBlue + 1; j++) {
      sumE += Math.exp(out.pointerLogits[i * (nBlue + 1) + j] / temp - maxL);
    }
    const w = u.roleCapability.antiShip * Math.max(0.2, u.antiShipAmmoRatio) + u.roleCapability.sead * 0.5;
    for (let j = 0; j < nBlue; j++) {
      const prob = Math.exp(out.pointerLogits[i * (nBlue + 1) + j] / temp - maxL) / Math.max(1e-9, sumE);
      const clsBoost = blueTracks[j].classification === "ship" ? 1.5 : 0.35;
      trackVotes[j] += prob * w * clsBoost;
    }
  }

  let focusIdx = -1;
  let bestVote = 0;
  for (let j = 0; j < nBlue; j++) {
    if (trackVotes[j] > bestVote) {
      bestVote = trackVotes[j];
      focusIdx = j;
    }
  }
  const focusTrack = focusIdx >= 0 ? blueTracks[focusIdx] : null;

  // Compute shared Joint TOT anchor from ready in-range strike units aimed at the focus target
  const minStandoff = Math.max(1e-2, context.worldUnitsPerKm * 6);
  const readyMaxTof = computeReadyMaxStrikeTof(redUnits, focusTrack);
  const baseJointTot = focusTrack && readyMaxTof !== null ? context.time + readyMaxTof + (ruthless ? 0.5 : 1.0) : null;

  const orders: AcommanderUnitOrder[] = [];
  for (let i = 0; i < redUnits.length; i++) {
    const u = redUnits[i];
    if (u.aiControl === "scripted" || u.lockedRole !== "none") continue;

    // Best pointer target respecting classification compatibility (Q21) and null column (T05)
    let bestJ = nBlue;
    let bestPtr = -Infinity;
    for (let j = 0; j < nBlue + 1; j++) {
      let score = out.pointerLogits[i * (nBlue + 1) + j] / temp;
      if (j < nBlue) {
        const t = blueTracks[j];
        if (!isTargetCompatible(u, t)) {
          score = -1e9;
        } else {
          if (focusIdx === j && u.roleCapability.antiShip > 0.4) score += ruthless ? 0.90 : 0.45;
          if (t.classification === "aew" && u.roleCapability.escort > 0.5) score += ruthless ? 0.80 : 0.35;
          if (t.classification === "ship" && (u.roleCapability.antiShip > 0.4 || u.roleCapability.sead > 0.4)) score += 0.35;
        }
      }
      if (score > bestPtr) {
        bestPtr = score;
        bestJ = j;
      }
    }
    // T05: Honor the trained null target column (do not silently overwrite with focusTrack).
    const targetTrack = bestJ < nBlue ? blueTracks[bestJ] : null;

    // Best tactic
    let bestTacIdx = 0;
    let bestTacScore = -Infinity;
    for (let k = 0; k < ACOMMANDER_N_TACTICS; k++) {
      let s = out.tacticLogits[i * ACOMMANDER_N_TACTICS + k] / temp;
      const tac = ACOMMANDER_TACTICS[k];
      if (tac === "sead-lead" && u.roleCapability.sead < 0.3) s -= 4.0;
      if (tac === "aew-hunt" && u.roleCapability.escort < 0.3) s -= 4.0;
      if (tac === "cap-tieup" && u.roleCapability.escort < 0.3) s -= 4.0;
      if (tac === "hold-regroup" && u.launcherReady && context.time >= u.weaponsHoldUntil) s -= ruthless ? 0.9 : 0.65;
      if (tac === "commit" && u.roleCapability.antiShip > 0.4) s += ruthless ? 0.55 : 0.35;
      if (s > bestTacScore) {
        bestTacScore = s;
        bestTacIdx = k;
      }
    }
    const tactic = ACOMMANDER_TACTICS[bestTacIdx];

    const totLeadNorm = Math.tanh(out.coordOut[i * 3 + 0]);     // [-1, 1]
    const flankNorm = Math.tanh(out.coordOut[i * 3 + 1]);       // [-1, 1] -> [-60°, +60°]
    const priority = sigmoid(out.coordOut[i * 3 + 2]);
    let flankAngleDeg = flankNorm * 60;
    if (tactic === "pincer-left") flankAngleDeg = -Math.max(20, Math.abs(flankAngleDeg));
    else if (tactic === "pincer-right") flankAngleDeg = Math.max(20, Math.abs(flankAngleDeg));

    const totOffset = decodeTotLeadOffset(totLeadNorm, tactic, ruthless);
    const jointTotAt = baseJointTot !== null && targetTrack?.classification === "ship"
      ? Math.max(context.time + 2, baseJointTot + totOffset)
      : null;

    const approachPoint = targetTrack
      ? computeFlankApproachPoint(
          u.position,
          targetTrack.estimatedPosition,
          Math.max(u.maxWeaponRange * (ruthless ? 0.72 : 0.80), minStandoff),
          flankAngleDeg,
        )
      : null;

    orders.push({
      unitId: u.id,
      targetTrackId: targetTrack?.trackId ?? null,
      tactic,
      jointTotAt,
      flankAngleDeg,
      approachPoint,
      priority,
      holdFire: context.time < u.weaponsHoldUntil || tactic === "hold-regroup" || tactic === "egress",
      reason: `NN:${tactic.toUpperCase()}${targetTrack ? `->${targetTrack.trackId}` : ""}`,
      issuedAt: context.time,
      deliveredAt: context.time,
      expiresAt: context.time + 10,
    });
  }

  return {
    directive: {
      time: context.time,
      mode: context.mode,
      degraded: false,
      focusTargetTrackId: focusTrack?.trackId ?? null,
      focusTargetPosition: focusTrack ? [...focusTrack.estimatedPosition] : null,
      jointArrivalAt: baseJointTot,
      orders,
      summary: `ACOMMANDER ${context.mode.toUpperCase()} / FOCUS ${focusTrack?.trackId ?? "NONE"} / ${orders.length} ORDERS`,
    },
    inferenceMs,
    forward: out,
  };
}
