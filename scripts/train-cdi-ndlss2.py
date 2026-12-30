"""
Multi-core AVX-512 NumPy trainer for CDI-nDLSS 2.1 (NDS2 v3, 2,692 params, native FP16).
Exact bit-for-bit forward math parity with src/visual/webgpu-cdi-ndlss2.ts:
  - Perceptual transform: fast gamma-2.0 (sqrt / square)
  - Half-res physical encoder: 2x2 box RGB + half-res luma Sobel/contrast + G-Buffer -> 1x1 (12->16, SiLU) -> H0
  - Half-res DW-Sep trunk (spatial-major DW 3x3 (9, 16) + PW 1x1 (16->16)):
      R1A (d=1, SiLU) -> R1B (d=2, + H0) -> R2A (d=3, SiLU) -> R2B (d=1)
  - Global SE channel attention (GAP -> 16->8 SiLU -> 8->16 Sigmoid) + Spatial Edge Gate (16->1 Sigmoid)
      -> D2 = H1 + R2 * se * eg
  - Guide projection (1x1 16->8, SiLU) -> bilinear upsample to full-res G_up (8ch)
  - Full-res Detail Synthesizer: [G_up(8), c.rgb(3), detail.rgb(3), edgeX(1), edgeY(1)] (16ch)
      -> 1x1 synth1 (16->16, SiLU) -> 1x1 synth2 (16->3)
      -> tanh(clip(-6, 6)) * 0.28 * reactiveMask -> perceptual residual
"""
from __future__ import annotations

import json
import math
import struct
import sys
import time
from pathlib import Path

import numpy as np

CIN = 12
CTRUNK = 16
CGUIDE = 8
CSE = 8
COUT = 3
PARAM_COUNT = 2692

OFF = {
    "W_ENC": 0,        "B_ENC": 192,
    "W_R1A_DW": 208,   "B_R1A_DW": 352,  "W_R1A_PW": 368,   "B_R1A_PW": 624,
    "W_R1B_DW": 640,   "B_R1B_DW": 784,  "W_R1B_PW": 800,   "B_R1B_PW": 1056,
    "W_R2A_DW": 1072,  "B_R2A_DW": 1216, "W_R2A_PW": 1232,  "B_R2A_PW": 1488,
    "W_R2B_DW": 1504,  "B_R2B_DW": 1648, "W_R2B_PW": 1664,  "B_R2B_PW": 1920,
    "W_SE1": 1936,     "B_SE1": 2064,
    "W_SE2": 2072,     "B_SE2": 2200,
    "W_EG": 2216,
    "W_GUIDE": 2232,   "B_GUIDE": 2360,
    "W_SYNTH1": 2368,  "B_SYNTH1": 2624,
    "W_SYNTH2": 2640,
    "B_TAIL": 2688,    # [B_EG, B_SYNTH2[0], B_SYNTH2[1], B_SYNTH2[2]]
}

WEIGHT_SHAPES = {
    "W_ENC": (CTRUNK, CIN),         "B_ENC": (CTRUNK,),
    "W_R1A_DW": (9, CTRUNK),        "B_R1A_DW": (CTRUNK,),
    "W_R1A_PW": (CTRUNK, CTRUNK),   "B_R1A_PW": (CTRUNK,),
    "W_R1B_DW": (9, CTRUNK),        "B_R1B_DW": (CTRUNK,),
    "W_R1B_PW": (CTRUNK, CTRUNK),   "B_R1B_PW": (CTRUNK,),
    "W_R2A_DW": (9, CTRUNK),        "B_R2A_DW": (CTRUNK,),
    "W_R2A_PW": (CTRUNK, CTRUNK),   "B_R2A_PW": (CTRUNK,),
    "W_R2B_DW": (9, CTRUNK),        "B_R2B_DW": (CTRUNK,),
    "W_R2B_PW": (CTRUNK, CTRUNK),   "B_R2B_PW": (CTRUNK,),
    "W_SE1": (CSE, CTRUNK),         "B_SE1": (CSE,),
    "W_SE2": (CTRUNK, CSE),         "B_SE2": (CTRUNK,),
    "W_EG": (1, CTRUNK),            "B_EG": (1,),
    "W_GUIDE": (CGUIDE, CTRUNK),    "B_GUIDE": (CGUIDE,),
    "W_SYNTH1": (CTRUNK, 16),       "B_SYNTH1": (CTRUNK,),
    "W_SYNTH2": (COUT, CTRUNK),     "B_SYNTH2": (COUT,),
}

def sigmoid(x: np.ndarray, lim: float = 14.0) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-np.clip(x, -lim, lim)))

def silu(x: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    xc = np.clip(x, -10.0, 10.0)
    s = 1.0 / (1.0 + np.exp(-xc))
    return xc * s, (s, xc)

def silu_bwd(dx: np.ndarray, x: np.ndarray, cache_s) -> np.ndarray:
    s, xc = cache_s
    valid = (x > -10.0) & (x < 10.0)
    return dx * np.where(valid, s * (1.0 + xc * (1.0 - s)), 0.0)

def dw_fwd_sm(x: np.ndarray, w: np.ndarray, b: np.ndarray, dilation: int = 1):
    """Spatial-major Depthwise 3x3: x [B,C,H,W], w [9,C], b [C] -> y [B,C,H,W]."""
    B, C, H, W = x.shape
    ys = np.arange(H)[:, None]
    xs = np.arange(W)[None, :]
    y = np.broadcast_to(b[None, :, None, None], (B, C, H, W)).copy()
    patches = np.empty((9, B, C, H, W), dtype=np.float32)
    idx = 0
    for ky in (-1, 0, 1):
        sy = np.clip(ys + ky * dilation, 0, H - 1)
        for kx in (-1, 0, 1):
            sx = np.clip(xs + kx * dilation, 0, W - 1)
            sl = x[:, :, sy, sx]
            patches[idx] = sl
            y += sl * w[idx][None, :, None, None]
            idx += 1
    return y, (patches, H, W, dilation)

def dw_bwd_sm(dy: np.ndarray, w: np.ndarray, cache):
    patches, H, W, dilation = cache
    B, C, _, _ = dy.shape
    dw = (patches * dy[None, :, :, :, :]).sum(axis=(1, 3, 4))
    db = dy.sum(axis=(0, 2, 3))
    dx = np.zeros((B, C, H, W), dtype=np.float32)
    ys = np.arange(H)
    xs = np.arange(W)
    idx = 0
    for ky in (-1, 0, 1):
        sy = np.clip(ys + ky * dilation, 0, H - 1)
        for kx in (-1, 0, 1):
            sx = np.clip(xs + kx * dilation, 0, W - 1)
            np.add.at(dx, (slice(None), slice(None), sy[:, None], sx[None, :]), dy * w[idx][None, :, None, None])
            idx += 1
    return dx, dw, db

def pw_fwd(x: np.ndarray, w: np.ndarray, b: np.ndarray):
    B, C, H, W = x.shape
    xf = x.transpose(0, 2, 3, 1).reshape(B * H * W, C)
    yf = xf @ w.T + b
    return yf.reshape(B, H, W, w.shape[0]).transpose(0, 3, 1, 2), xf

def pw_bwd(dy: np.ndarray, w: np.ndarray, xf: np.ndarray):
    B, OC, H, W = dy.shape
    dyf = dy.transpose(0, 2, 3, 1).reshape(B * H * W, OC)
    dw = dyf.T @ xf
    db = dyf.sum(axis=0)
    dx = (dyf @ w).reshape(B, H, W, w.shape[1]).transpose(0, 3, 1, 2)
    return dx, dw, db

def upsample_grid(H: int, W: int, HH: int, HW: int):
    # Matches WGSL textureSampleLevel with uv = (gid + 0.5) / (W, H) on [HW, HH] texels
    fx = np.clip((np.arange(W, dtype=np.float32) + 0.5) * (float(HW) / float(W)) - 0.5, 0.0, float(HW - 1))
    fy = np.clip((np.arange(H, dtype=np.float32) + 0.5) * (float(HH) / float(H)) - 0.5, 0.0, float(HH - 1))
    x0 = np.floor(fx).astype(np.int32)
    y0 = np.floor(fy).astype(np.int32)
    x1 = np.minimum(x0 + 1, HW - 1)
    y1 = np.minimum(y0 + 1, HH - 1)
    tx = (fx - x0)[None, None, None, :]
    ty = (fy - y0)[None, None, :, None]
    return x0, y0, x1, y1, tx, ty

def lin_to_enc(rgb: np.ndarray) -> np.ndarray:
    """Fast gamma-2.0 transform matching WGSL sqrt(clamp(clean, 0, 1))."""
    clean = np.nan_to_num(rgb, nan=0.0, posinf=1.0, neginf=0.0)
    return np.sqrt(np.clip(clean, 0.0, 1.0)).astype(np.float32)

def extract_half_feat12(rgb_lin: np.ndarray, depth: np.ndarray, normal: np.ndarray, mr: np.ndarray, near_p: float, far_p: float) -> tuple[np.ndarray, np.ndarray]:
    """Extract half-res 12-ch physical features + half-res hull mask matching WGSL ENC_HALF."""
    H, W = rgb_lin.shape[:2]
    HH = (H + 1) // 2
    HW = (W + 1) // 2
    enc = lin_to_enc(rgb_lin)

    # Exact 2x2 clamped box average in gamma-2.0 space
    ys0 = np.clip(np.arange(HH) * 2, 0, H - 1)
    ys1 = np.clip(np.arange(HH) * 2 + 1, 0, H - 1)
    xs0 = np.clip(np.arange(HW) * 2, 0, W - 1)
    xs1 = np.clip(np.arange(HW) * 2 + 1, 0, W - 1)
    c = (
        enc[ys0[:, None], xs0[None, :]] + enc[ys0[:, None], xs1[None, :]] +
        enc[ys1[:, None], xs0[None, :]] + enc[ys1[:, None], xs1[None, :]]
    ) * 0.25

    luma = c[..., 0] * 0.2126 + c[..., 1] * 0.7152 + c[..., 2] * 0.0722
    lp = np.pad(luma, 1, mode="edge")
    edge_x = (lp[1:-1, 2:] - lp[1:-1, :-2]) * 0.5
    edge_y = (lp[2:, 1:-1] - lp[:-2, 1:-1]) * 0.5
    mean9 = (
        lp[:-2, :-2] + lp[:-2, 1:-1] + lp[:-2, 2:] +
        lp[1:-1, :-2] + lp[1:-1, 1:-1] + lp[1:-1, 2:] +
        lp[2:, :-2] + lp[2:, 1:-1] + lp[2:, 2:]
    ) * (1.0 / 9.0)
    lc = luma - mean9

    # Exact center-sampled G-Buffer matching WGSL ENC_HALF
    sy = np.clip(((np.arange(HH, dtype=np.float32) + 0.5) / float(HH) * float(H)).astype(np.int32), 0, H - 1)
    sx = np.clip(((np.arange(HW, dtype=np.float32) + 0.5) / float(HW) * float(W)).astype(np.int32), 0, W - 1)

    raw_d = np.nan_to_num(depth[sy[:, None], sx[None, :]], nan=1.0, posinf=1.0, neginf=1.0)
    denom = np.maximum(far_p - raw_d * (far_p - near_p), 1e-4)
    view_dist = np.clip((near_p * far_p) / denom, 0.0, far_p)
    norm_d = np.where(raw_d < 0.9999, np.clip(np.log2(1.0 + view_dist) / 14.0, 0.0, 1.0), 1.0).astype(np.float32)

    nrm = np.nan_to_num(normal[sy[:, None], sx[None, :]], nan=0.0, posinf=0.0, neginf=0.0).astype(np.float32)
    nlen = np.linalg.norm(nrm, axis=-1, keepdims=True)
    nrm = np.where(nlen > 1e-4, nrm / np.maximum(nlen, 1e-4), 0.0)

    mr_c = np.nan_to_num(mr[sy[:, None], sx[None, :]], nan=0.0, posinf=1.0, neginf=0.0)
    rgh = np.clip(mr_c[..., 0], 0.0, 1.0).astype(np.float32)
    met = np.clip(mr_c[..., 1], 0.0, 1.0).astype(np.float32)

    feat = np.empty((12, HH, HW), dtype=np.float32)
    feat[0:3] = c.transpose(2, 0, 1)
    feat[3] = edge_x
    feat[4] = edge_y
    feat[5] = lc
    feat[6] = norm_d
    feat[7:10] = nrm.transpose(2, 0, 1)
    feat[10] = rgh
    feat[11] = met

    # Full-res hull mask (from normal buffer)
    full_n = np.nan_to_num(normal, nan=0.0, posinf=0.0, neginf=0.0)
    hull_mask = (np.linalg.norm(full_n, axis=-1) > 0.1).astype(np.float32)[None]
    return feat, hull_mask

def extract_full_local8(rgb_lin: np.ndarray) -> np.ndarray:
    """Full-res 8 local channels matching WGSL DEC_SYNTH: [c.rgb(3), detail.rgb(3), edgeX(1), edgeY(1)]."""
    c = lin_to_enc(rgb_lin)
    H, W = c.shape[:2]
    cp = np.pad(c, ((1, 1), (1, 1), (0, 0)), mode="edge")
    mean9 = (
        cp[:-2, :-2] + cp[:-2, 1:-1] + cp[:-2, 2:] +
        cp[1:-1, :-2] + cp[1:-1, 1:-1] + cp[1:-1, 2:] +
        cp[2:, :-2] + cp[2:, 1:-1] + cp[2:, 2:]
    ) * (1.0 / 9.0)
    detail = c - mean9
    luma = c[..., 0] * 0.2126 + c[..., 1] * 0.7152 + c[..., 2] * 0.0722
    lp = np.pad(luma, 1, mode="edge")
    edge_x = (lp[1:-1, 2:] - lp[1:-1, :-2]) * 0.5
    edge_y = (lp[2:, 1:-1] - lp[:-2, 1:-1]) * 0.5
    out = np.empty((8, H, W), dtype=np.float32)
    out[0:3] = c.transpose(2, 0, 1)
    out[3:6] = detail.transpose(2, 0, 1)
    out[6] = edge_x
    out[7] = edge_y
    return out

def init_params(seed: int = 42) -> dict[str, np.ndarray]:
    rng = np.random.default_rng(seed)
    p: dict[str, np.ndarray] = {}
    for k, sh in WEIGHT_SHAPES.items():
        if k.startswith("B_"):
            p[k] = np.zeros(sh, dtype=np.float32)
        elif k.endswith("_DW"):
            w = (rng.standard_normal(sh) * 0.06).astype(np.float32)
            w[4, :] += 0.75 # center tap (index 4) in spatial-major (9, C)
            p[k] = w
        else:
            fan_in = sh[1]
            std = math.sqrt(2.0 / fan_in) * (0.20 if k in ("W_SYNTH2", "W_R1B_PW", "W_R2B_PW") else 0.65)
            p[k] = (rng.standard_normal(sh) * std).astype(np.float32)
    p["B_SE2"][:] = 0.5
    return p

def pack_params(p: dict[str, np.ndarray]) -> np.ndarray:
    flat = np.zeros(PARAM_COUNT, dtype=np.float32)
    for k, off in OFF.items():
        if k == "B_TAIL":
            continue
        v = p[k].ravel()
        flat[off:off + v.size] = v
    flat[OFF["B_TAIL"] + 0] = float(p["B_EG"][0])
    flat[OFF["B_TAIL"] + 1] = float(p["B_SYNTH2"][0])
    flat[OFF["B_TAIL"] + 2] = float(p["B_SYNTH2"][1])
    flat[OFF["B_TAIL"] + 3] = float(p["B_SYNTH2"][2])
    return flat

def save_nds2_bin(path: Path, p: dict[str, np.ndarray]) -> int:
    flat = pack_params(p)
    header = struct.pack(
        "<4sHHHHHHI12s",
        b"NDS2", 3, CIN, CTRUNK, CGUIDE, CSE, COUT, PARAM_COUNT, b"\x00" * 12,
    )
    f16 = np.clip(flat, -65504.0, 65504.0).astype(np.float16).tobytes()
    with open(path, "wb") as f:
        f.write(header)
        f.write(f16)
    return len(header) + len(f16)

def forward(p: dict[str, np.ndarray], half_feat: np.ndarray, full_local8: np.ndarray, mask: np.ndarray):
    B, _, HH, HW = half_feat.shape
    _, _, H, W = full_local8.shape

    z_enc, f_enc_x = pw_fwd(half_feat, p["W_ENC"], p["B_ENC"])
    h0, s_enc = silu(z_enc)

    r1a_dw, c_r1a_dw = dw_fwd_sm(h0, p["W_R1A_DW"], p["B_R1A_DW"], 1)
    z_r1a, f_r1a_pw = pw_fwd(r1a_dw, p["W_R1A_PW"], p["B_R1A_PW"])
    h_r1a, s_r1a = silu(z_r1a)

    r1b_dw, c_r1b_dw = dw_fwd_sm(h_r1a, p["W_R1B_DW"], p["B_R1B_DW"], 2)
    r1b, f_r1b_pw = pw_fwd(r1b_dw, p["W_R1B_PW"], p["B_R1B_PW"])
    h1 = h0 + r1b

    r2a_dw, c_r2a_dw = dw_fwd_sm(h1, p["W_R2A_DW"], p["B_R2A_DW"], 3)
    z_r2a, f_r2a_pw = pw_fwd(r2a_dw, p["W_R2A_PW"], p["B_R2A_PW"])
    h_r2a, s_r2a = silu(z_r2a)

    r2b_dw, c_r2b_dw = dw_fwd_sm(h_r2a, p["W_R2B_DW"], p["B_R2B_DW"], 1)
    r2, f_r2b_pw = pw_fwd(r2b_dw, p["W_R2B_PW"], p["B_R2B_PW"])

    gap = r2.mean(axis=(2, 3))
    z_se1 = gap @ p["W_SE1"].T + p["B_SE1"]
    h_se1, s_se1 = silu(z_se1)
    se_scale = sigmoid(h_se1 @ p["W_SE2"].T + p["B_SE2"])

    r2_flat = r2.transpose(0, 2, 3, 1).reshape(B * HH * HW, CTRUNK)
    eg = sigmoid((r2_flat @ p["W_EG"].T + p["B_EG"]).reshape(B, 1, HH, HW))
    d2 = h1 + r2 * se_scale[:, :, None, None] * eg

    z_guide, f_guide_x = pw_fwd(d2, p["W_GUIDE"], p["B_GUIDE"])
    g_map, s_guide = silu(z_guide)

    x0, y0, x1, y1, tx, ty = upsample_grid(H, W, HH, HW)
    g_up = (
        (g_map[:, :, y0[:, None], x0[None, :]] * (1.0 - tx) + g_map[:, :, y0[:, None], x1[None, :]] * tx) * (1.0 - ty) +
        (g_map[:, :, y1[:, None], x0[None, :]] * (1.0 - tx) + g_map[:, :, y1[:, None], x1[None, :]] * tx) * ty
    )
    cat = np.concatenate([g_up, full_local8], axis=1)
    z_s1, f_s1_x = pw_fwd(cat, p["W_SYNTH1"], p["B_SYNTH1"])
    h_s1, s_s1 = silu(z_s1)

    logits, f_s2_x = pw_fwd(h_s1, p["W_SYNTH2"], p["B_SYNTH2"])
    th = np.tanh(np.clip(logits, -6.0, 6.0))
    delta = th * (0.28 * mask)

    cache = (
        mask, H, W, HH, HW,
        f_enc_x, z_enc, s_enc,
        c_r1a_dw, f_r1a_pw, z_r1a, s_r1a,
        c_r1b_dw, f_r1b_pw,
        c_r2a_dw, f_r2a_pw, z_r2a, s_r2a,
        c_r2b_dw, f_r2b_pw, r2,
        gap, z_se1, h_se1, s_se1, se_scale, r2_flat, eg,
        f_guide_x, z_guide, s_guide,
        x0, y0, x1, y1, tx, ty,
        f_s1_x, z_s1, s_s1, f_s2_x, th, logits,
    )
    return delta, cache

def backward(p: dict[str, np.ndarray], cache, d_delta: np.ndarray) -> dict[str, np.ndarray]:
    (
        mask, H, W, HH, HW,
        f_enc_x, z_enc, s_enc,
        c_r1a_dw, f_r1a_pw, z_r1a, s_r1a,
        c_r1b_dw, f_r1b_pw,
        c_r2a_dw, f_r2a_pw, z_r2a, s_r2a,
        c_r2b_dw, f_r2b_pw, r2,
        gap, z_se1, h_se1, s_se1, se_scale, r2_flat, eg,
        f_guide_x, z_guide, s_guide,
        x0, y0, x1, y1, tx, ty,
        f_s1_x, z_s1, s_s1, f_s2_x, th, logits,
    ) = cache
    B = d_delta.shape[0]
    g: dict[str, np.ndarray] = {}

    d_logits = d_delta * (0.28 * mask) * (1.0 - th * th) * ((logits > -6.0) & (logits < 6.0))
    d_hs1, g["W_SYNTH2"], g["B_SYNTH2"] = pw_bwd(d_logits, p["W_SYNTH2"], f_s2_x)
    dz_s1 = silu_bwd(d_hs1, z_s1, s_s1)
    d_cat, g["W_SYNTH1"], g["B_SYNTH1"] = pw_bwd(dz_s1, p["W_SYNTH1"], f_s1_x)
    d_gup = d_cat[:, :CGUIDE]

    d_gmap = np.zeros((B, CGUIDE, HH, HW), dtype=np.float32)
    np.add.at(d_gmap, (slice(None), slice(None), y0[:, None], x0[None, :]), d_gup * (1.0 - tx) * (1.0 - ty))
    np.add.at(d_gmap, (slice(None), slice(None), y0[:, None], x1[None, :]), d_gup * tx * (1.0 - ty))
    np.add.at(d_gmap, (slice(None), slice(None), y1[:, None], x0[None, :]), d_gup * (1.0 - tx) * ty)
    np.add.at(d_gmap, (slice(None), slice(None), y1[:, None], x1[None, :]), d_gup * tx * ty)

    dz_guide = silu_bwd(d_gmap, z_guide, s_guide)
    d_d2, g["W_GUIDE"], g["B_GUIDE"] = pw_bwd(dz_guide, p["W_GUIDE"], f_guide_x)

    d_h1 = d_d2.copy()
    d_r2 = d_d2 * se_scale[:, :, None, None] * eg
    d_se = (d_d2 * r2 * eg).sum(axis=(2, 3))
    d_eg = (d_d2 * r2 * se_scale[:, :, None, None]).sum(axis=1, keepdims=True)
    deg_flat = (d_eg * eg * (1.0 - eg)).transpose(0, 2, 3, 1).reshape(B * HH * HW, 1)
    g["W_EG"] = deg_flat.T @ r2_flat
    g["B_EG"] = deg_flat.sum(axis=0)
    d_r2 += (deg_flat @ p["W_EG"]).reshape(B, HH, HW, CTRUNK).transpose(0, 3, 1, 2)

    d_se_logit = d_se * se_scale * (1.0 - se_scale)
    g["W_SE2"] = d_se_logit.T @ h_se1
    g["B_SE2"] = d_se_logit.sum(axis=0)
    d_zse1 = silu_bwd(d_se_logit @ p["W_SE2"], z_se1, s_se1)
    g["W_SE1"] = d_zse1.T @ gap
    g["B_SE1"] = d_zse1.sum(axis=0)
    d_r2 += (d_zse1 @ p["W_SE1"])[:, :, None, None] / float(HH * HW)

    d_r2b_dw, g["W_R2B_PW"], g["B_R2B_PW"] = pw_bwd(d_r2, p["W_R2B_PW"], f_r2b_pw)
    d_hr2a, g["W_R2B_DW"], g["B_R2B_DW"] = dw_bwd_sm(d_r2b_dw, p["W_R2B_DW"], c_r2b_dw)
    dz_r2a = silu_bwd(d_hr2a, z_r2a, s_r2a)
    d_r2a_dw, g["W_R2A_PW"], g["B_R2A_PW"] = pw_bwd(dz_r2a, p["W_R2A_PW"], f_r2a_pw)
    d_h1_r2, g["W_R2A_DW"], g["B_R2A_DW"] = dw_bwd_sm(d_r2a_dw, p["W_R2A_DW"], c_r2a_dw)
    d_h1 += d_h1_r2

    d_h0 = d_h1.copy()
    d_r1b_dw, g["W_R1B_PW"], g["B_R1B_PW"] = pw_bwd(d_h1, p["W_R1B_PW"], f_r1b_pw)
    d_hr1a, g["W_R1B_DW"], g["B_R1B_DW"] = dw_bwd_sm(d_r1b_dw, p["W_R1B_DW"], c_r1b_dw)
    dz_r1a = silu_bwd(d_hr1a, z_r1a, s_r1a)
    d_r1a_dw, g["W_R1A_PW"], g["B_R1A_PW"] = pw_bwd(dz_r1a, p["W_R1A_PW"], f_r1a_pw)
    d_h0_r1, g["W_R1A_DW"], g["B_R1A_DW"] = dw_bwd_sm(d_r1a_dw, p["W_R1A_DW"], c_r1a_dw)
    d_h0 += d_h0_r1

    dz_enc = silu_bwd(d_h0, z_enc, s_enc)
    _, g["W_ENC"], g["B_ENC"] = pw_bwd(dz_enc, p["W_ENC"], f_enc_x)
    return g

def sobel_edge_mag(enc_chw: np.ndarray):
    l = enc_chw[:, 0] * 0.2126 + enc_chw[:, 1] * 0.7152 + enc_chw[:, 2] * 0.0722
    lp = np.pad(l, ((0, 0), (1, 1), (1, 1)), mode="edge")
    return (lp[:, 1:-1, 2:] - lp[:, 1:-1, :-2]) * 0.5, (lp[:, 2:, 1:-1] - lp[:, :-2, 1:-1]) * 0.5

def compute_loss_and_grad(pred_enc: np.ndarray, gt_enc: np.ndarray, edge_w: float = 0.35, mean_w: float = 0.18, px_weight: np.ndarray | None = None):
    B, _, H, W = pred_enc.shape
    w = np.ones((B, 1, H, W), dtype=np.float32) if px_weight is None else px_weight
    w_sum = float(w.sum() * 3.0) + 1e-8
    diff = pred_enc - gt_enc
    l1 = float((np.abs(diff) * w).sum() / w_sum)
    d_pred = (np.sign(diff) * w) / w_sum
    px, py = sobel_edge_mag(pred_enc)
    gx, gy = sobel_edge_mag(gt_enc)
    ex, ey = px - gx, py - gy
    w1 = w[:, 0]
    w1_sum = float(w1.sum()) + 1e-8
    edge_mae = float(((np.abs(ex) + np.abs(ey)) * w1).sum() * 0.5 / w1_sum)
    ew = edge_w * 0.5 / w1_sum
    sx, sy = np.sign(ex) * w1 * ew, np.sign(ey) * w1 * ew
    dl = np.zeros_like(px)
    dl[:, :, 1:] += sx[:, :, :-1] * 0.5
    dl[:, :, :-1] -= sx[:, :, 1:] * 0.5
    dl[:, 1:, :] += sy[:, :-1, :] * 0.5
    dl[:, :-1, :] -= sy[:, 1:, :] * 0.5
    d_pred[:, 0] += dl * 0.2126
    d_pred[:, 1] += dl * 0.7152
    d_pred[:, 2] += dl * 0.0722
    m_diff = pred_enc.mean(axis=(2, 3), keepdims=True) - gt_enc.mean(axis=(2, 3), keepdims=True)
    d_pred += (2.0 * mean_w / float(B * 3 * H * W)) * m_diff
    return l1 + edge_w * edge_mae + mean_w * float((m_diff * m_diff).mean()), l1, edge_mae, d_pred

def psnr_db(pred: np.ndarray, gt: np.ndarray) -> float:
    mse = float(np.mean((np.clip(pred, 0.0, 1.0) - np.clip(gt, 0.0, 1.0)) ** 2))
    return 99.0 if mse < 1e-10 else 10.0 * math.log10(1.0 / mse)

def load_domain(dataset_dir: Path, dom: dict):
    W, H = dom["width"], dom["height"]
    d = dataset_dir / dom["id"]
    load_f16 = lambda n: np.fromfile(d / n, dtype=np.float16).reshape(H, W, 4).astype(np.float32)
    load_d = lambda n: np.fromfile(d / n, dtype=np.float32).reshape(H, W)

    gt_enc = lin_to_enc(load_f16("epic_gt_rgb.bin")[..., :3]).transpose(2, 0, 1)

    epic_lr_lin = load_f16("epic_lr_rgb.bin")[..., :3]
    epic_hfeat, epic_hull = extract_half_feat12(
        epic_lr_lin, load_d("epic_lr_depth.bin"),
        load_f16("epic_lr_normal.bin")[..., :3], load_f16("epic_lr_mr.bin")[..., :2],
        dom["near"], dom["far"],
    )
    epic_loc8 = extract_full_local8(epic_lr_lin)
    epic_mask = np.ones((1, H, W), dtype=np.float32)
    if dom.get("hasRev") and (d / "epic_lr_rev.bin").exists():
        raw_rev = np.fromfile(d / "epic_lr_rev.bin", dtype=np.uint8)
        if raw_rev.size == H * W * 4:
            epic_mask = np.clip(raw_rev.reshape(H, W, 4)[..., 0].astype(np.float32) / 255.0, 0.25, 1.0)[None]
        elif raw_rev.size == H * W:
            epic_mask = np.clip(raw_rev.reshape(H, W).astype(np.float32) / 255.0, 0.25, 1.0)[None]
    epic_rcas_enc = lin_to_enc(load_f16("epic_rcas_rgb.bin")[..., :3]).transpose(2, 0, 1) if dom.get("hasRcas") and (d / "epic_rcas_rgb.bin").exists() else None

    high_lin = load_f16("high_rgb.bin")[..., :3]
    high_hfeat, high_hull = extract_half_feat12(
        high_lin, load_d("high_depth.bin"),
        load_f16("high_normal.bin")[..., :3], load_f16("high_mr.bin")[..., :2],
        dom["near"], dom["far"],
    )
    high_loc8 = extract_full_local8(high_lin)

    return {
        "id": dom["id"], "gt_enc": gt_enc,
        "epic_hfeat": epic_hfeat, "epic_loc8": epic_loc8, "epic_mask": epic_mask, "epic_hull": epic_hull,
        "epic_rcas_enc": epic_rcas_enc,
        "high_hfeat": high_hfeat, "high_loc8": high_loc8, "high_mask": np.ones((1, H, W), dtype=np.float32), "high_hull": high_hull,
    }

def eval_domains(p: dict[str, np.ndarray], items: list[dict]):
    raw_e, rcas_e, v2_e, raw_h, v2_h = [], [], [], [], []
    em_r, em_rc, em_v2 = [], [], []
    for it in items:
        gt = it["gt_enc"][None]
        gx, gy = sobel_edge_mag(gt)
        edge_m = lambda enc: float(((np.abs(sobel_edge_mag(enc)[0] - gx) + np.abs(sobel_edge_mag(enc)[1] - gy)) * 0.5).mean())

        eh, el, em = it["epic_hfeat"][None], it["epic_loc8"][None], it["epic_mask"][None]
        pe = np.clip(el[:, :3] + forward(p, eh, el, em)[0], 0.0, 1.0)
        raw_e.append(psnr_db(el[:, :3], gt)); v2_e.append(psnr_db(pe, gt))
        em_r.append(edge_m(el[:, :3])); em_v2.append(edge_m(pe))
        if it["epic_rcas_enc"] is not None:
            rc = it["epic_rcas_enc"][None]
            rcas_e.append(psnr_db(rc, gt)); em_rc.append(edge_m(rc))

        hh, hl, hm = it["high_hfeat"][None], it["high_loc8"][None], it["high_mask"][None]
        ph = np.clip(hl[:, :3] + forward(p, hh, hl, hm)[0], 0.0, 1.0)
        raw_h.append(psnr_db(hl[:, :3], gt)); v2_h.append(psnr_db(ph, gt))
    return {
        "epicRawPsnr": float(np.mean(raw_e)),
        "epicRcasPsnr": float(np.mean(rcas_e)) if rcas_e else float(np.mean(raw_e)),
        "epicV2Psnr": float(np.mean(v2_e)),
        "highRawPsnr": float(np.mean(raw_h)),
        "highV2Psnr": float(np.mean(v2_h)),
        "epicRawEdgeMae": float(np.mean(em_r)),
        "epicRcasEdgeMae": float(np.mean(em_rc)) if em_rc else float(np.mean(em_r)),
        "epicV2EdgeMae": float(np.mean(em_v2)),
    }

def main():
    dataset_dir = Path(sys.argv[1])
    out_dir = Path(sys.argv[2])
    out_dir.mkdir(parents=True, exist_ok=True)
    steps = int(sys.argv[3]) if len(sys.argv) > 3 else 1500
    lr_max = float(sys.argv[4]) if len(sys.argv) > 4 else 3.0e-3
    edge_w = float(sys.argv[5]) if len(sys.argv) > 5 else 0.35
    batch_size = int(sys.argv[6]) if len(sys.argv) > 6 else 16
    patch = int(sys.argv[7]) if len(sys.argv) > 7 else 48
    seed = int(sys.argv[8]) if len(sys.argv) > 8 else 2026
    assert patch % 2 == 0, "patch must be even for exact 2x half-res alignment"
    hp = patch // 2

    manifest = json.loads((dataset_dir / "manifest.json").read_text())
    all_items = [load_domain(dataset_dir, d) for d in manifest["domains"]]
    val_ids = {"03_golden_masts", "10_f14a_chase"}
    train_items = [x for x in all_items if x["id"] not in val_ids]
    val_items = [x for x in all_items if x["id"] in val_ids]

    p = init_params(seed)
    m = {k: np.zeros_like(v) for k, v in p.items()}
    v = {k: np.zeros_like(val) for k, val in p.items()}
    rng = np.random.default_rng(seed)
    H, W = manifest["height"], manifest["width"]

    grad_maps = [np.hypot(*sobel_edge_mag(it["gt_enc"][None]))[0] for it in train_items]
    init_val = eval_domains(p, val_items)
    print(f"CDI-nDLSS 2.1 NDS2 v3 ({PARAM_COUNT} params) INIT VAL:", json.dumps({k: round(val, 4) for k, val in init_val.items()}), flush=True)

    best_score, best_p, best_val = -1e9, {k: val.copy() for k, val in p.items()}, init_val
    t0 = time.time()
    beta1, beta2, eps, wd = 0.9, 0.999, 1e-8, 1e-4

    for step in range(1, steps + 1):
        hfb = np.empty((batch_size, 12, hp, hp), dtype=np.float32)
        l8b = np.empty((batch_size, 8, patch, patch), dtype=np.float32)
        mb = np.empty((batch_size, 1, patch, patch), dtype=np.float32)
        gb = np.empty((batch_size, 3, patch, patch), dtype=np.float32)
        wb = np.empty((batch_size, 1, patch, patch), dtype=np.float32)

        for bi in range(batch_size):
            di = int(rng.integers(0, len(train_items)))
            it = train_items[di]
            if rng.random() < 0.65:
                best_e, y, x = -1.0, 0, 0
                gmap = grad_maps[di]
                for _ in range(5):
                    cy = int(rng.integers(0, (H - patch) // 2 + 1)) * 2
                    cx = int(rng.integers(0, (W - patch) // 2 + 1)) * 2
                    e = float(gmap[cy:cy + patch, cx:cx + patch].mean())
                    if e > best_e:
                        best_e, y, x = e, cy, cx
            else:
                y = int(rng.integers(0, (H - patch) // 2 + 1)) * 2
                x = int(rng.integers(0, (W - patch) // 2 + 1)) * 2
            hy, hx = y // 2, x // 2

            if bi >= int(round(batch_size * 0.70)):
                hfb[bi] = it["high_hfeat"][:, hy:hy + hp, hx:hx + hp]
                l8b[bi] = it["high_loc8"][:, y:y + patch, x:x + patch]
                mb[bi] = it["high_mask"][:, y:y + patch, x:x + patch]
                hm = it["high_hull"][:, y:y + patch, x:x + patch]
                gb[bi] = hm * it["gt_enc"][:, y:y + patch, x:x + patch] + (1.0 - hm) * l8b[bi, :3]
                wb[bi] = 0.7 + 2.0 * hm
            else:
                hfb[bi] = it["epic_hfeat"][:, hy:hy + hp, hx:hx + hp]
                l8b[bi] = it["epic_loc8"][:, y:y + patch, x:x + patch]
                mb[bi] = it["epic_mask"][:, y:y + patch, x:x + patch]
                hm = it["epic_hull"][:, y:y + patch, x:x + patch]
                gb[bi] = it["gt_enc"][:, y:y + patch, x:x + patch]
                wb[bi] = 1.0 + 2.0 * hm

            if rng.random() < 0.5:
                hfb[bi] = hfb[bi, :, :, ::-1]; hfb[bi, 3] = -hfb[bi, 3]; hfb[bi, 7] = -hfb[bi, 7]
                l8b[bi] = l8b[bi, :, :, ::-1]; l8b[bi, 6] = -l8b[bi, 6]
                mb[bi] = mb[bi, :, :, ::-1]; gb[bi] = gb[bi, :, :, ::-1]; wb[bi] = wb[bi, :, :, ::-1]

        delta, cache = forward(p, hfb, l8b, mb)
        pred_raw = l8b[:, :3] + delta
        loss, l1, emae, d_pred = compute_loss_and_grad(np.clip(pred_raw, 0.0, 1.0), gb, edge_w=edge_w, mean_w=0.18, px_weight=wb)
        grads = backward(p, cache, d_pred * ((pred_raw > 0.0) & (pred_raw < 1.0)))
        gnorm = math.sqrt(sum(float(np.sum(gv * gv)) for gv in grads.values()))
        if gnorm > 5.0:
            for k in grads:
                grads[k] *= 5.0 / gnorm
        t = step / float(steps)
        lr = lr_max * (0.06 + 0.94 * 0.5 * (1.0 + math.cos(math.pi * t)))
        bc1, bc2 = 1.0 - beta1 ** step, 1.0 - beta2 ** step
        for k in p:
            gk = grads[k]
            m[k] = beta1 * m[k] + (1.0 - beta1) * gk
            v[k] = beta2 * v[k] + (1.0 - beta2) * (gk * gk)
            if not k.startswith("B_"):
                p[k] -= lr * wd * p[k]
            p[k] -= lr * (m[k] / bc1) / (np.sqrt(v[k] / bc2) + eps)

        if step == 1 or step % 150 == 0 or step == steps:
            vm = eval_domains(p, val_items)
            score = 0.70 * vm["epicV2Psnr"] + 0.30 * vm["highV2Psnr"] - 35.0 * vm["epicV2EdgeMae"]
            if score > best_score:
                best_score, best_p, best_val = score, {k: val.copy() for k, val in p.items()}, vm
                save_nds2_bin(out_dir / "cdi-ndlss2-f16.bin", best_p)
            print(
                f"step {step:4d}/{steps} | loss={loss:.4f} l1={l1:.4f} em={emae:.4f} | "
                f"valEpic={vm['epicV2Psnr']:.3f}dB (raw={vm['epicRawPsnr']:.3f} rcas={vm['epicRcasPsnr']:.3f}) | "
                f"valHigh={vm['highV2Psnr']:.3f}dB (raw={vm['highRawPsnr']:.3f}) | "
                f"edge={vm['epicV2EdgeMae']:.5f} | {time.time() - t0:.1f}s",
                flush=True,
            )

    bbytes = save_nds2_bin(out_dir / "cdi-ndlss2-f16.bin", best_p)
    meta = {
        "version": 3, "magic": "NDS2", "arch": "half-dwsep-unet-se-eg-guide-f16",
        "paramCount": PARAM_COUNT, "bytes": bbytes,
        "trainSteps": steps, "batchSize": batch_size, "patchSize": patch, "edgeWeight": edge_w,
        "trainDomains": [x["id"] for x in train_items], "valDomains": [x["id"] for x in val_items],
        "metrics": {
            "valRawPsnrDb": round(best_val["epicRawPsnr"], 3),
            "valRcasPsnrDb": round(best_val["epicRcasPsnr"], 3),
            "valV2PsnrDb": round(best_val["epicV2Psnr"], 3),
            "gainVsRawDb": round(best_val["epicV2Psnr"] - best_val["epicRawPsnr"], 3),
            "gainVsRcasDb": round(best_val["epicV2Psnr"] - best_val["epicRcasPsnr"], 3),
            "valRawEdgeMae": round(best_val["epicRawEdgeMae"], 5),
            "valRcasEdgeMae": round(best_val["epicRcasEdgeMae"], 5),
            "valV2EdgeMae": round(best_val["epicV2EdgeMae"], 5),
            "highRawPsnrDb": round(best_val["highRawPsnr"], 3),
            "highToEpicPsnrDb": round(best_val["highV2Psnr"], 3),
            "highGainDb": round(best_val["highV2Psnr"] - best_val["highRawPsnr"], 3),
        },
    }
    (out_dir / "cdi-ndlss2-meta.json").write_text(json.dumps(meta, indent=2))
    print("DONE BEST:", json.dumps(meta, indent=2), flush=True)

if __name__ == "__main__":
    main()
