#!/usr/bin/env python3
"""
Acommander v1 Two-Stage Trainer (PyTorch CUDA)
- Stage 1: Behavior Cloning (BC) on top Monte-Carlo procedural editor trajectories
- Stage 2: Online Advantage-Weighted RL Fine-Tuning (AWR/PPO loop) against live Headless Sim rollouts
- Exports bit-exact ACMD v1 FP16 binary + JSON metadata with parityTest vector.
"""

import argparse
import json
import math
import os
import struct
import subprocess
import sys
import time
from pathlib import Path
from typing import List, Dict, Any

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

D_RED = 16
D_BLUE = 12
D_GLOBAL = 10
D_EDGE = 8
D_MODEL = 64
N_HEADS = 4
D_FF = 128
N_LAYERS = 2
N_TACTICS = 8
MAGIC = 0x444D4341  # "ACMD" little-endian
FORMAT_VERSION = 1


def gelu_tanh(x: torch.Tensor) -> torch.Tensor:
    return 0.5 * x * (1.0 + torch.tanh(math.sqrt(2.0 / math.pi) * (x + 0.044715 * x * x * x)))


class AcommanderLayer(nn.Module):
    def __init__(self, d_model: int = D_MODEL, n_heads: int = N_HEADS, d_ff: int = D_FF):
        super().__init__()
        self.d_model = d_model
        self.n_heads = n_heads
        self.d_head = d_model // n_heads

        self.sa_ln = nn.LayerNorm(d_model, eps=1e-5)
        self.sa_qkv = nn.Linear(d_model, d_model * 3)
        self.sa_out = nn.Linear(d_model, d_model)

        self.ca_ln_q = nn.LayerNorm(d_model, eps=1e-5)
        self.ca_ln_kv = nn.LayerNorm(d_model, eps=1e-5)
        self.edge_bias = nn.Linear(D_EDGE, n_heads)
        self.ca_q = nn.Linear(d_model, d_model)
        self.ca_kv = nn.Linear(d_model, d_model * 2)
        self.ca_out = nn.Linear(d_model, d_model)

        self.ffn_ln = nn.LayerNorm(d_model, eps=1e-5)
        self.ffn_1 = nn.Linear(d_model, d_ff)
        self.ffn_2 = nn.Linear(d_ff, d_model)

        self.blue_ff = nn.Linear(d_model, d_model)

    def forward(
        self,
        h_red: torch.Tensor,      # [B, Nr, D]
        h_blue: torch.Tensor,     # [B, Nb, D]
        edges: torch.Tensor,      # [B, Nr, Nb, D_EDGE]
        red_mask: torch.Tensor,   # [B, Nr] bool (True = valid)
        blue_mask: torch.Tensor,  # [B, Nb] bool (True = valid)
    ):
        B, Nr, D = h_red.shape
        Nb = h_blue.shape[1]
        H, Dh = self.n_heads, self.d_head
        scale = 1.0 / math.sqrt(Dh)

        # 1. Red Self-Attention
        rn1 = self.sa_ln(h_red)
        qkv = self.sa_qkv(rn1).view(B, Nr, 3, H, Dh)
        q = qkv[:, :, 0].permute(0, 2, 1, 3)  # [B, H, Nr, Dh]
        k = qkv[:, :, 1].permute(0, 2, 1, 3)
        v = qkv[:, :, 2].permute(0, 2, 1, 3)
        att = torch.matmul(q, k.transpose(-2, -1)) * scale
        att = att.masked_fill(~red_mask[:, None, None, :], -1e9)
        w = torch.softmax(att, dim=-1)
        ctx = torch.matmul(w, v).permute(0, 2, 1, 3).contiguous().view(B, Nr, D)
        h_red = h_red + self.sa_out(ctx)

        # 2. Edge-Biased Red -> Blue Cross-Attention
        rn2 = self.ca_ln_q(h_red)
        bn = self.ca_ln_kv(h_blue)
        if Nb > 0:
            cq = self.ca_q(rn2).view(B, Nr, H, Dh).permute(0, 2, 1, 3)
            ckv = self.ca_kv(bn).view(B, Nb, 2, H, Dh)
            ck = ckv[:, :, 0].permute(0, 2, 1, 3)
            cv = ckv[:, :, 1].permute(0, 2, 1, 3)
            eb = self.edge_bias(edges).permute(0, 3, 1, 2)  # [B, H, Nr, Nb]
            catt = torch.matmul(cq, ck.transpose(-2, -1)) * scale + eb
            catt = catt.masked_fill(~blue_mask[:, None, None, :], -1e9)
            cw = torch.softmax(catt, dim=-1)
            cctx = torch.matmul(cw, cv).permute(0, 2, 1, 3).contiguous().view(B, Nr, D)
            h_red = h_red + self.ca_out(cctx)

        # 3. Red FFN
        rn3 = self.ffn_ln(h_red)
        h_red = h_red + self.ffn_2(gelu_tanh(self.ffn_1(rn3)))

        # 4. Light Blue update
        if Nb > 0:
            h_blue = h_blue + gelu_tanh(self.blue_ff(bn))

        return h_red, h_blue


class AcommanderNet(nn.Module):
    def __init__(self):
        super().__init__()
        self.red_enc = nn.Linear(D_RED, D_MODEL)
        self.blue_enc = nn.Linear(D_BLUE, D_MODEL)
        self.global_enc = nn.Linear(D_GLOBAL, D_MODEL)
        self.global_film = nn.Linear(D_MODEL, D_MODEL * 2)

        self.layers = nn.ModuleList([AcommanderLayer() for _ in range(N_LAYERS)])
        self.out_ln = nn.LayerNorm(D_MODEL, eps=1e-5)

        self.ptr_q = nn.Linear(D_MODEL, D_MODEL)
        self.ptr_k = nn.Linear(D_MODEL, D_MODEL)
        self.ptr_edge = nn.Linear(D_EDGE, 1)
        self.ptr_null = nn.Linear(D_MODEL, 1)

        self.tactic_head = nn.Linear(D_MODEL, N_TACTICS)
        self.coord_head = nn.Linear(D_MODEL, 3)

    def forward(
        self,
        red: torch.Tensor,        # [B, Nr, D_RED]
        blue: torch.Tensor,       # [B, Nb, D_BLUE]
        glob: torch.Tensor,       # [B, D_GLOBAL]
        edges: torch.Tensor,      # [B, Nr, Nb, D_EDGE]
        red_mask: torch.Tensor,   # [B, Nr]
        blue_mask: torch.Tensor,  # [B, Nb]
    ):
        h_red = gelu_tanh(self.red_enc(red))
        h_blue = gelu_tanh(self.blue_enc(blue))
        h_glob = gelu_tanh(self.global_enc(glob))
        film = self.global_film(h_glob)
        gamma, beta = film[:, :D_MODEL].unsqueeze(1), film[:, D_MODEL:].unsqueeze(1)
        h_red = h_red * (1.0 + gamma) + beta

        for layer in self.layers:
            h_red, h_blue = layer(h_red, h_blue, edges, red_mask, blue_mask)

        r_final = self.out_ln(h_red)
        pq = self.ptr_q(r_final)
        pk = self.ptr_k(h_blue)
        pe = self.ptr_edge(edges).squeeze(-1)  # [B, Nr, Nb]
        p_null = self.ptr_null(r_final)        # [B, Nr, 1]
        ptr_scores = torch.matmul(pq, pk.transpose(-2, -1)) / math.sqrt(D_MODEL) + pe
        ptr_logits = torch.cat([ptr_scores, p_null], dim=-1)  # [B, Nr, Nb+1]

        tactic_logits = self.tactic_head(r_final)
        coord_out = self.coord_head(r_final)
        return ptr_logits, tactic_logits, coord_out


def export_acmd_fp16(model: AcommanderNet, out_bin: Path, meta: Dict[str, Any]) -> int:
    model.eval()
    manifest_tensors = []
    f16_chunks = []
    offset_elems = 0
    param_count = 0

    for name, tensor in model.state_dict().items():
        arr = tensor.detach().cpu().float().numpy().astype(np.float16)
        flat = arr.reshape(-1)
        manifest_tensors.append({
            "name": name,
            "shape": list(arr.shape),
            "offset": offset_elems,
            "length": int(flat.size),
        })
        f16_chunks.append(flat.tobytes())
        offset_elems += int(flat.size)
        param_count += int(flat.size)

    meta_out = dict(meta)
    meta_out["paramCount"] = param_count
    manifest_bytes = json.dumps({"meta": meta_out, "tensors": manifest_tensors}, separators=(",", ":")).encode("utf-8")
    pad_len = (4 - (len(manifest_bytes) % 4)) % 4

    out_bin.parent.mkdir(parents=True, exist_ok=True)
    with open(out_bin, "wb") as f:
        f.write(struct.pack("<IIII", MAGIC, FORMAT_VERSION, len(manifest_tensors), len(manifest_bytes)))
        f.write(manifest_bytes)
        if pad_len:
            f.write(b"\x00" * pad_len)
        for chunk in f16_chunks:
            f.write(chunk)

    return os.path.getsize(out_bin)


def load_jsonl(path: Path) -> List[Dict[str, Any]]:
    rows = []
    with open(path, "r", encoding="utf-8") as f:
        for raw_line in f:
            line = raw_line.strip()
            if not line:
                continue
            rows.append(json.loads(line))
    return rows


def collate_batch(rows: List[Dict[str, Any]], device: torch.device):
    B = len(rows)
    max_r = max(r["nRed"] for r in rows)
    max_b = max(r["nBlue"] for r in rows)

    red = np.zeros((B, max_r, D_RED), dtype=np.float32)
    blue = np.zeros((B, max_b, D_BLUE), dtype=np.float32)
    glob = np.zeros((B, D_GLOBAL), dtype=np.float32)
    edges = np.zeros((B, max_r, max_b, D_EDGE), dtype=np.float32)
    red_mask = np.zeros((B, max_r), dtype=bool)
    blue_mask = np.zeros((B, max_b), dtype=bool)
    unit_mask = np.zeros((B, max_r), dtype=np.float32)
    target_t = np.full((B, max_r), max_b, dtype=np.int64)
    tactic_t = np.zeros((B, max_r), dtype=np.int64)
    coord_t = np.zeros((B, max_r, 3), dtype=np.float32)
    adv = np.zeros((B,), dtype=np.float32)

    for b, r in enumerate(rows):
        nr, nb = r["nRed"], r["nBlue"]
        red[b, :nr] = np.array(r["red"], dtype=np.float32).reshape(nr, D_RED)
        blue[b, :nb] = np.array(r["blue"], dtype=np.float32).reshape(nb, D_BLUE)
        glob[b] = np.array(r["global"], dtype=np.float32)
        edges[b, :nr, :nb] = np.array(r["edges"], dtype=np.float32).reshape(nr, nb, D_EDGE)
        red_mask[b, :nr] = True
        blue_mask[b, :nb] = True
        unit_mask[b, :nr] = np.array(r["unitMask"], dtype=np.float32)
        raw_targets = r["targetTargets"]
        for i in range(nr):
            target_t[b, i] = raw_targets[i] if raw_targets[i] < nb else max_b
        tactic_t[b, :nr] = np.array(r["tacticTargets"], dtype=np.int64)
        coord_t[b, :nr] = np.array(r["coordTargets"], dtype=np.float32).reshape(nr, 3)
        adv[b] = float(r.get("advantage", 1.0))

    return (
        torch.from_numpy(red).to(device),
        torch.from_numpy(blue).to(device),
        torch.from_numpy(glob).to(device),
        torch.from_numpy(edges).to(device),
        torch.from_numpy(red_mask).to(device),
        torch.from_numpy(blue_mask).to(device),
        torch.from_numpy(unit_mask).to(device),
        torch.from_numpy(target_t).to(device),
        torch.from_numpy(tactic_t).to(device),
        torch.from_numpy(coord_t).to(device),
        torch.from_numpy(adv).to(device),
    )


def compute_loss(model: AcommanderNet, batch, weighted_by_adv: bool = False):
    red, blue, glob, edges, r_mask, b_mask, u_mask, t_idx, tac_idx, c_tgt, adv = batch
    # Randomize mode conditioning across tactical (0.5) and ruthless (1.0) so backbone serves both modes cleanly
    if model.training:
        mode_vals = torch.where(torch.rand((glob.shape[0],), device=glob.device) < 0.5, 0.5, 1.0)
        glob = glob.clone()
        glob[:, 7] = mode_vals
    ptr_logits, tac_logits, c_out = model(red, blue, glob, edges, r_mask, b_mask)
    # Mask padded blue columns before softmax (NO label_smoothing on masked cross-entropy!)
    Nb = blue.shape[1]
    null_col = torch.ones((red.shape[0], 1), dtype=torch.bool, device=red.device)
    ptr_mask = torch.cat([b_mask, null_col], dim=1)
    ptr_logits_masked = ptr_logits.masked_fill(~ptr_mask[:, None, :], -1e9)

    # Per-unit losses
    B, Nr, _ = ptr_logits_masked.shape
    ptr_ce = F.cross_entropy(ptr_logits_masked.view(B * Nr, Nb + 1), t_idx.view(B * Nr), reduction="none", label_smoothing=0.0).view(B, Nr)
    tac_ce = F.cross_entropy(tac_logits.view(B * Nr, N_TACTICS), tac_idx.view(B * Nr), reduction="none", label_smoothing=0.02).view(B, Nr)
    c_pred = torch.stack([torch.tanh(c_out[:, :, 0]), torch.tanh(c_out[:, :, 1]), torch.sigmoid(c_out[:, :, 2])], dim=-1)
    c_mse = ((c_pred - c_tgt) ** 2).mean(dim=-1)

    unit_loss = ptr_ce * 1.35 + tac_ce * 1.0 + c_mse * 1.8
    if weighted_by_adv:
        w = torch.exp(torch.clamp(adv, -2.0, 3.0) * 0.65).unsqueeze(1)
        unit_loss = unit_loss * w

    denom = torch.clamp(u_mask.sum(), min=1.0)
    unit_count = float(u_mask.sum().item())
    total_sum = (unit_loss * u_mask).sum()
    total = total_sum / denom
    ptr_correct = ((ptr_logits_masked.argmax(dim=-1) == t_idx).float() * u_mask).sum().item()
    tac_correct = ((tac_logits.argmax(dim=-1) == tac_idx).float() * u_mask).sum().item()
    ptr_acc = ptr_correct / max(1.0, unit_count)
    tac_acc = tac_correct / max(1.0, unit_count)
    return total, ptr_acc, tac_acc, float(total_sum.item()), ptr_correct, tac_correct, unit_count


def run_heldout_eval(bundle_path: Path, bin_path: Path, count: int = 100, base_seed: int = 900000) -> Dict[str, Any]:
    # T11: Always encode bundle_path as file:// URI so '#' or spaces in --work-dir never break Node ESM import.
    bundle_uri = bundle_path.resolve().as_uri()
    eval_script = f"""
import {{ readFileSync }} from 'node:fs';
import {{ generateHeldOutEvalSuite, runHeadlessBattle, parseAcommanderWeightsBin }} from {json.dumps(bundle_uri)};
const buf = readFileSync({json.dumps(str(bin_path))});
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const weights = parseAcommanderWeightsBin(ab);
const suite = generateHeldOutEvalSuite({count}, {base_seed});
const out = {{}};
for (const mode of ['off', 'tactical', 'ruthless']) {{
  const runs = suite.map((doc, i) => runHeadlessBattle(doc, {{ seed: {base_seed + 10000} + i * 13, acommanderMode: mode, acommanderWeights: weights }}));
  const avg = (fn) => runs.reduce((s, r) => s + fn(r), 0) / runs.length;
  out[mode] = {{
    runs: runs.length,
    blueSurvivalPct: Number(avg(r => r.metrics.blueShipsInitial > 0 ? r.metrics.blueShipsAlive / r.metrics.blueShipsInitial * 100 : 0).toFixed(2)),
    blueHullPct: Number(avg(r => r.metrics.blueHullRemainingPct).toFixed(2)),
    redWinPct: Number(avg(r => r.metrics.redWin ? 100 : 0).toFixed(2)),
    avgAntiShipHits: Number(avg(r => r.metrics.antiShipHits).toFixed(2)),
    avgSeadHits: Number(avg(r => r.metrics.seadHits).toFixed(2)),
    avgPeakIncoming: Number(avg(r => r.metrics.peakSimultaneousIncoming).toFixed(2)),
    avgPeakBurst3s: Number(avg(r => r.metrics.peakArrivalBurst3s).toFixed(2)),
    avgSaturationSeconds: Number(avg(r => r.metrics.fireControlSaturationSeconds).toFixed(2)),
    avgRedLosses: Number(avg(r => r.metrics.redLosses).toFixed(2)),
    avgCompositeRedScore: Number(avg(r => r.metrics.compositeRedScore).toFixed(2)),
    avgSimTimeMs: Number(avg(r => r.simTimeMs).toFixed(2)),
    totalFogViolations: runs.reduce((s, r) => s + r.metrics.commanderFogViolations, 0),
    totalConstraintViolations: runs.reduce((s, r) => s + r.metrics.commanderConstraintViolations, 0),
  }};
}}
console.log(JSON.stringify(out));
"""
    proc = subprocess.run(["node", "--input-type=module", "-e", eval_script], capture_output=True, text=True, check=True)
    return json.loads(proc.stdout.strip().splitlines()[-1])


def rollout_rl_batch(bundle_path: Path, bin_path: Path, round_idx: int, num_battles: int = 160, out_jsonl: Path = None) -> Dict[str, Any]:
    n_workers = max(1, min(4, os.cpu_count() or 2))
    per_w = math.ceil(num_battles / n_workers)
    procs = []
    part_paths = []
    bundle_uri = bundle_path.resolve().as_uri()
    for w in range(n_workers):
        start_i = w * per_w
        end_i = min(num_battles, start_i + per_w)
        if start_i >= end_i:
            continue
        part = out_jsonl.with_name(f"{out_jsonl.stem}.p{w}.jsonl")
        part_paths.append(part)
        # T01: Fixed {round_idx} (removed stray '$' which threw ReferenceError: $1 is not defined).
        # T04: Encode real TOT lead offset instead of hardcoding coordTargets[0] = 0.
        script = f"""
import {{ readFileSync, writeFileSync }} from 'node:fs';
import {{ generateProceduralScenario, runHeadlessBattle, parseAcommanderWeightsBin, extractAcommanderFeatures, encodeTotLead, ACOMMANDER_TACTICS }} from {json.dumps(bundle_uri)};
const buf = readFileSync({json.dumps(str(bin_path))});
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const weights = parseAcommanderWeightsBin(ab);
const profiles = ['standard', 'conservative', 'aggressive', 'cec-enabled', 'radar-cautious'];
const samples = [];
let classicSum = 0, nnSum = 0, cnt = 0;
const tacticIdx = (t) => Math.max(0, ACOMMANDER_TACTICS.indexOf(t));
for (let i = {start_i}; i < {end_i}; i++) {{
  const seed = 500000 + {round_idx} * 10000 + i * 29;
  const doc = generateProceduralScenario(seed, 'balanced');
  const prof = profiles[({round_idx} + i) % profiles.length];
  const classic = runHeadlessBattle(doc, {{ seed, acommanderMode: 'off', blueDefenseProfile: prof }});
  const nn = runHeadlessBattle(doc, {{ seed, acommanderMode: 'ruthless', acommanderWeights: weights, blueDefenseProfile: prof, recordTrajectory: true }});
  classicSum += classic.metrics.compositeRedScore;
  nnSum += nn.metrics.compositeRedScore;
  cnt++;
  const adv = Math.max(-2, Math.min(3.5, (nn.metrics.compositeRedScore - classic.metrics.compositeRedScore) / 55));
  if (adv <= -0.15) continue;
  const traj = nn.trajectory;
  const stride = Math.max(1, Math.floor(traj.length / 4));
  for (let s = 0; s < traj.length; s += stride) {{
    const st = traj[s];
    if (st.state.context.commsReliability < 0.15 || !st.state.context.commandNodeAlive) continue;
    const f = extractAcommanderFeatures(st.state);
    if (f.nRed < 1 || f.nBlue < 1 || f.nRed > 24 || f.nBlue > 24) continue;
    const ordMap = new Map(st.directive.orders.map(o => [o.unitId, o]));
    const trkMap = new Map(st.state.blueTracks.map((t, j) => [t.trackId, j]));
    const unitMask = [], targetTargets = [], tacticTargets = [], coordTargets = [];
    for (let u = 0; u < st.state.redUnits.length; u++) {{
      const unit = st.state.redUnits[u];
      const o = ordMap.get(unit.id);
      if (!o || unit.aiControl === 'scripted' || unit.lockedRole !== 'none') {{
        unitMask.push(0); targetTargets.push(f.nBlue); tacticTargets.push(0); coordTargets.push([0,0,0.5]); continue;
      }}
      unitMask.push(1);
      targetTargets.push(o.targetTrackId && trkMap.has(o.targetTrackId) ? trkMap.get(o.targetTrackId) : f.nBlue);
      tacticTargets.push(tacticIdx(o.tactic));
      let totNorm = 0;
      if (o.jointTotAt !== null && st.directive.jointArrivalAt !== null) {{
        const leadOrOffset = o.tactic === 'sead-lead'
          ? (st.directive.jointArrivalAt - o.jointTotAt)
          : (o.jointTotAt - st.directive.jointArrivalAt);
        totNorm = encodeTotLead(leadOrOffset, o.tactic, true);
      }}
      coordTargets.push([totNorm, Math.max(-1, Math.min(1, o.flankAngleDeg / 60)), o.priority]);
    }}
    if (!unitMask.some(m => m > 0)) continue;
    samples.push({{
      nRed: f.nRed, nBlue: f.nBlue,
      red: Array.from(f.red, x => Number(x.toFixed(4))),
      blue: Array.from(f.blue, x => Number(x.toFixed(4))),
      global: Array.from(f.global, x => Number(x.toFixed(4))),
      edges: Array.from(f.edges, x => Number(x.toFixed(4))),
      unitMask, targetTargets, tacticTargets, coordTargets,
      advantage: Number(adv.toFixed(4)),
    }});
  }}
}}
writeFileSync({json.dumps(str(part))}, samples.map(x => JSON.stringify(x)).join('\\n'));
console.log(JSON.stringify({{ battles: cnt, samples: samples.length, classicSum, nnSum }}));
"""
        procs.append(subprocess.Popen(["node", "--input-type=module", "-e", script], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True))

    total_b, total_s, c_sum, n_sum = 0, 0, 0.0, 0.0
    for proc in procs:
        out, err = proc.communicate()
        if proc.returncode != 0:
            raise RuntimeError(f"RL rollout worker failed: {err}")
        d = json.loads(out.strip().splitlines()[-1])
        total_b += d["battles"]
        total_s += d["samples"]
        c_sum += d["classicSum"]
        n_sum += d["nnSum"]
    with open(out_jsonl, "w", encoding="utf-8") as fout:
        for part in part_paths:
            txt = part.read_text(encoding="utf-8").strip()
            if txt:
                fout.write(txt + "\n")
            part.unlink(missing_ok=True)
    return {"battles": total_b, "samples": total_s, "classicAvg": c_sum / max(1, total_b), "nnAvg": n_sum / max(1, total_b)}


def make_parity_test(model: AcommanderNet, device: torch.device) -> Dict[str, Any]:
    f16_model = AcommanderNet().to(device)
    f16_state = {k: v.detach().half().float() for k, v in model.state_dict().items()}
    f16_model.load_state_dict(f16_state)
    f16_model.eval()
    rng = np.random.default_rng(20261231)
    red = rng.uniform(-0.8, 0.8, (1, 3, D_RED)).astype(np.float32)
    blue = rng.uniform(-0.8, 0.8, (1, 2, D_BLUE)).astype(np.float32)
    glob = rng.uniform(0.0, 1.0, (1, D_GLOBAL)).astype(np.float32)
    edges = rng.uniform(-0.5, 0.8, (1, 3, 2, D_EDGE)).astype(np.float32)
    rm = torch.ones((1, 3), dtype=torch.bool, device=device)
    bm = torch.ones((1, 2), dtype=torch.bool, device=device)
    with torch.no_grad():
        pl, tl, co = f16_model(
            torch.from_numpy(red).to(device),
            torch.from_numpy(blue).to(device),
            torch.from_numpy(glob).to(device),
            torch.from_numpy(edges).to(device),
            rm, bm,
        )
    return {
        "red": np.round(red[0], 5).tolist(),
        "blue": np.round(blue[0], 5).tolist(),
        "global": np.round(glob[0], 5).tolist(),
        "edges": np.round(edges[0], 5).tolist(),
        "pointerLogits": np.round(pl[0].cpu().numpy(), 5).tolist(),
        "tacticLogits": np.round(tl[0].cpu().numpy(), 5).tolist(),
        "coordOut": np.round(co[0].cpu().numpy(), 5).tolist(),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--device", default="cuda")
    ap.add_argument("--dataset", required=True)
    ap.add_argument("--out-dir", default="public/models")
    ap.add_argument("--work-dir", default="work")
    ap.add_argument("--bc-epochs", type=int, default=28)
    ap.add_argument("--resume-bc", default="")
    ap.add_argument("--rl-rounds", type=int, default=8)
    ap.add_argument("--rl-battles", type=int, default=160)
    ap.add_argument("--batch-size", type=int, default=128)
    args = ap.parse_args()

    device = torch.device(args.device if torch.cuda.is_available() or args.device == "cpu" else "cpu")
    gpu_name = torch.cuda.get_device_name(0) if device.type == "cuda" else "CPU"
    print(f"[Acommander Trainer] device={device} ({gpu_name})", flush=True)

    work_dir = Path(args.work_dir).resolve()
    out_dir = Path(args.out_dir).resolve()
    bundle_path = work_dir / "headless-bundle.mjs"
    out_dir.mkdir(parents=True, exist_ok=True)
    work_dir.mkdir(parents=True, exist_ok=True)

    # Load Stage 1 dataset and split by battle/scenario group to prevent snapshot leakage
    rows = load_jsonl(Path(args.dataset))
    # T10: Validate non-empty dataset & groups cleanly before epoch loop (avoid ZeroDivisionError).
    if not rows:
        print("[ERROR] Dataset is empty — aborting training without modifying output weights.", flush=True)
        sys.exit(2)
    rng = np.random.default_rng(42)
    groups: Dict[Any, List[Dict[str, Any]]] = {}
    for idx, row in enumerate(rows):
        key = row.get("scenarioSeed", idx)
        groups.setdefault(key, []).append(row)
    group_keys = list(groups.keys())
    rng.shuffle(group_keys)
    split = max(1, int(len(group_keys) * 0.9))
    train_rows = [r for k in group_keys[:split] for r in groups[k]]
    val_rows = [r for k in group_keys[split:] for r in groups[k]]
    rng.shuffle(train_rows)
    if not train_rows:
        print("[ERROR] Training split is empty — aborting training.", flush=True)
        sys.exit(2)
    print(f"[Stage 1 BC] total={len(rows)} groups={len(group_keys)} train={len(train_rows)} val={len(val_rows)}", flush=True)

    torch.manual_seed(2026)
    model = AcommanderNet().to(device)
    param_count = sum(p.numel() for p in model.parameters())
    print(f"[Model] paramCount={param_count:,}", flush=True)

    t0 = time.time()
    if args.resume_bc and Path(args.resume_bc).exists():
        print(f"[Stage 1 BC] Resuming from checkpoint {args.resume_bc}", flush=True)
        model.load_state_dict(torch.load(args.resume_bc, map_location=device, weights_only=True))
    else:
        opt = torch.optim.AdamW(model.parameters(), lr=2.5e-3, weight_decay=1e-4)
        sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=args.bc_epochs)

        best_bc_loss = float("inf")
        best_bc_state = None
        for epoch in range(1, args.bc_epochs + 1):
            model.train()
            rng.shuffle(train_rows)
            loss_num, units_sum = 0.0, 0.0
            for i in range(0, len(train_rows), args.batch_size):
                batch = collate_batch(train_rows[i:i + args.batch_size], device)
                opt.zero_grad()
                loss, _, _, l_num, _, _, u_cnt = compute_loss(model, batch, weighted_by_adv=False)
                loss.backward()
                torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
                opt.step()
                loss_num += l_num
                units_sum += u_cnt
            sched.step()
            train_loss_avg = loss_num / max(1.0, units_sum)

            # T13: Weight validation loss & accuracy by valid unit count so batch order never changes best epoch.
            model.eval()
            val_loss_num, val_ptr_num, val_tac_num, val_units = 0.0, 0.0, 0.0, 0.0
            with torch.no_grad():
                eval_source = val_rows if val_rows else train_rows
                for i in range(0, len(eval_source), args.batch_size):
                    batch = collate_batch(eval_source[i:i + args.batch_size], device)
                    _, _, _, vl_num, vp_num, vt_num, vu_cnt = compute_loss(model, batch, weighted_by_adv=False)
                    val_loss_num += vl_num
                    val_ptr_num += vp_num
                    val_tac_num += vt_num
                    val_units += vu_cnt
            vl_avg = val_loss_num / max(1.0, val_units)
            vp_avg = val_ptr_num / max(1.0, val_units)
            vt_avg = val_tac_num / max(1.0, val_units)
            if vl_avg < best_bc_loss:
                best_bc_loss = vl_avg
                best_bc_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
            if epoch == 1 or epoch % 5 == 0 or epoch == args.bc_epochs:
                print(f"  BC Epoch {epoch:02d}/{args.bc_epochs} | train_loss={train_loss_avg:.4f} val_loss={vl_avg:.4f} ptr_acc={vp_avg:.3f} tac_acc={vt_avg:.3f}", flush=True)

        if best_bc_state:
            model.load_state_dict(best_bc_state)
        torch.save(model.state_dict(), work_dir / "stage1_bc.pt")
    base_meta = {
        "model": "Acommander-v1",
        "version": "1.0.0",
        "format": "ACMD-v1-fp16",
        "dRed": D_RED, "dBlue": D_BLUE, "dGlobal": D_GLOBAL, "dEdge": D_EDGE,
        "dModel": D_MODEL, "nHeads": N_HEADS, "dFf": D_FF, "nLayers": N_LAYERS, "nTactics": N_TACTICS,
        "trainedOn": gpu_name,
        "datasetSamples": len(rows),
        "stage1Epochs": args.bc_epochs,
        "stage2Rounds": args.rl_rounds,
    }
    tmp_bin = work_dir / "candidate.bin"
    export_acmd_fp16(model, tmp_bin, base_meta)
    # T08: Select checkpoints using dedicated validation suite (seeds 800000+), NOT the final held-out test suite (900000+).
    bc_val = run_heldout_eval(bundle_path, tmp_bin, 100, base_seed=800000)
    print(f"[Stage 1 Val 100] off={bc_val['off']['avgCompositeRedScore']} tac={bc_val['tactical']['avgCompositeRedScore']} ruth={bc_val['ruthless']['avgCompositeRedScore']}", flush=True)

    bc_passes = (
        bc_val["tactical"]["avgCompositeRedScore"] > bc_val["off"]["avgCompositeRedScore"]
        and bc_val["ruthless"]["avgCompositeRedScore"] >= bc_val["tactical"]["avgCompositeRedScore"]
    )
    has_passing_candidate = bc_passes
    best_rl_score = bc_val["ruthless"]["avgCompositeRedScore"] if bc_passes else -1e9
    best_val = bc_val
    best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}

    # Stage 2: Online Advantage-Weighted RL fine-tuning loop
    rl_opt = torch.optim.AdamW(model.parameters(), lr=6e-4, weight_decay=1e-4)
    rl_history = []
    last_updated_round = 0
    last_validated_round = 0
    last_roll_stats = None
    last_rl_loss = 0.0
    for rnd in range(1, args.rl_rounds + 1):
        rt0 = time.time()
        export_acmd_fp16(model, tmp_bin, base_meta)
        rl_jsonl = work_dir / f"rl_round_{rnd}.jsonl"
        roll_stats = rollout_rl_batch(bundle_path, tmp_bin, rnd, args.rl_battles, rl_jsonl)
        rl_rows = load_jsonl(rl_jsonl)
        if not rl_rows:
            print(f"  RL Round {rnd:02d}/{args.rl_rounds} | no positive-advantage rows", flush=True)
            continue
        # Mix 35% BC replay to prevent forgetting
        replay = [train_rows[idx] for idx in rng.choice(len(train_rows), size=min(len(train_rows), max(64, len(rl_rows) // 2)), replace=False)]
        mix = rl_rows + replay
        rng.shuffle(mix)

        model.train()
        rl_loss_sum, rl_steps = 0.0, 0
        for _ in range(3):
            for i in range(0, len(mix), args.batch_size):
                batch = collate_batch(mix[i:i + args.batch_size], device)
                rl_opt.zero_grad()
                loss, _, _, _, _, _, _ = compute_loss(model, batch, weighted_by_adv=True)
                loss.backward()
                torch.nn.utils.clip_grad_norm_(model.parameters(), 0.8)
                rl_opt.step()
                rl_loss_sum += loss.item()
                rl_steps += 1

        if rl_steps > 0:
            last_updated_round = rnd
            last_roll_stats = roll_stats
            last_rl_loss = rl_loss_sum / max(1, rl_steps)
        torch.save(model.state_dict(), work_dir / f"rl_round_{rnd:02d}.pt")
        if rnd % 3 == 0 or rnd == args.rl_rounds:
            export_acmd_fp16(model, tmp_bin, base_meta)
            ev = run_heldout_eval(bundle_path, tmp_bin, 100, base_seed=800000)
            last_validated_round = rnd
            r_score = ev["ruthless"]["avgCompositeRedScore"]
            t_score = ev["tactical"]["avgCompositeRedScore"]
            o_score = ev["off"]["avgCompositeRedScore"]
            print(f"  RL Round {rnd:02d}/{args.rl_rounds} ({time.time()-rt0:.1f}s) | rollout={roll_stats['nnAvg']:.1f} vs {roll_stats['classicAvg']:.1f} | loss={rl_loss_sum/max(1,rl_steps):.4f} | val off={o_score:.1f} tac={t_score:.1f} ruth={r_score:.1f}", flush=True)
            rl_history.append({"round": rnd, "rollout": roll_stats, "validation": ev})
            if t_score > o_score and r_score >= t_score and r_score >= best_rl_score:
                has_passing_candidate = True
                best_rl_score = r_score
                best_val = ev
                best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
        else:
            print(f"  RL Round {rnd:02d}/{args.rl_rounds} ({time.time()-rt0:.1f}s) | rollout={roll_stats['nnAvg']:.1f} vs {roll_stats['classicAvg']:.1f} | loss={rl_loss_sum/max(1,rl_steps):.4f} | samples={len(rl_rows)}", flush=True)

    # Validate the latest updated RL checkpoint if a later empty round skipped the periodic eval.
    if last_updated_round > last_validated_round:
        export_acmd_fp16(model, tmp_bin, base_meta)
        ev = run_heldout_eval(bundle_path, tmp_bin, 100, base_seed=800000)
        r_score = ev["ruthless"]["avgCompositeRedScore"]
        t_score = ev["tactical"]["avgCompositeRedScore"]
        o_score = ev["off"]["avgCompositeRedScore"]
        print(f"  RL Round {last_updated_round:02d}/{args.rl_rounds} (final-catchup) | loss={last_rl_loss:.4f} | val off={o_score:.1f} tac={t_score:.1f} ruth={r_score:.1f}", flush=True)
        rl_history.append({"round": last_updated_round, "rollout": last_roll_stats, "validation": ev})
        if t_score > o_score and r_score >= t_score and r_score >= best_rl_score:
            has_passing_candidate = True
            best_rl_score = r_score
            best_val = ev
            best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}

    # T09: NEVER overwrite existing model weights when no candidate passes validation gates!
    model.load_state_dict(best_state)
    if not has_passing_candidate:
        rej_bin = work_dir / "rejected-candidate-f16.bin"
        rej_bytes = export_acmd_fp16(model, rej_bin, base_meta)
        print(f"[REJECTED] No candidate satisfied (tactical > off and ruthless >= tactical). Saved candidate to {rej_bin} ({rej_bytes:,} B); existing weights in {out_dir} preserved.", flush=True)
        print(json.dumps({"status": "rejected", "bestVal": best_val}, indent=2))
        sys.exit(3)

    # Run independent held-out test suite (seeds 900000+) ONCE on the winning checkpoint (T08).
    export_acmd_fp16(model, tmp_bin, base_meta)
    held_out_eval = run_heldout_eval(bundle_path, tmp_bin, 100, base_seed=900000)
    print(f"[Independent Held-Out 100] off={held_out_eval['off']['avgCompositeRedScore']} tac={held_out_eval['tactical']['avgCompositeRedScore']} ruth={held_out_eval['ruthless']['avgCompositeRedScore']}", flush=True)

    # Export final best model
    out_bin = out_dir / "acommander-v1-f16.bin"
    out_meta = out_dir / "acommander-v1-meta.json"
    byte_size = export_acmd_fp16(model, out_bin, base_meta)

    # Re-create float16-quantized model in memory to generate exact JS parity reference
    parity_test = make_parity_test(model, device)
    final_meta = dict(base_meta)
    final_meta["paramCount"] = param_count
    final_meta["byteSize"] = byte_size
    final_meta["elapsedSeconds"] = round(time.time() - t0, 2)
    final_meta["validationMetrics"] = best_val
    final_meta["heldOutMetrics"] = held_out_eval
    final_meta["parityTest"] = parity_test
    with open(out_meta, "w", encoding="utf-8") as f:
        json.dump(final_meta, f, indent=2)

    with open(work_dir / "eval-summary.json", "w", encoding="utf-8") as f:
        json.dump({
            "gpu": gpu_name,
            "paramCount": param_count,
            "byteSize": byte_size,
            "datasetSamples": len(rows),
            "stage1BcVal": bc_val,
            "bestValidationEval": best_val,
            "independentHeldOutEval": held_out_eval,
            "rlHistory": rl_history,
        }, f, indent=2)

    print(f"[DONE] Exported {out_bin} ({byte_size:,} bytes, {param_count:,} FP16 params)")
    print(json.dumps(held_out_eval, indent=2))


if __name__ == "__main__":
    main()
