"""
Two-Stage Generative Transformer Trainer for CDI-nDLSS 3.0-SR (NDS3 v1, 131,800 FP16 params).
Exact mathematical twin of `src/visual/webgpu-cdi-ndlss3.ts`:
  - Pass 0: FP16 Neural TAAU (Catmull-Rom + 3x3 YCoCg variance clamp + 12->16->2 gate)
  - Pass 1: 1/2-res Encoder (28->32) + 3x3 DW-Sep residual block (32)
  - Pass 2: 1/4-res Downsample (32->48) + 3x3 DW-Sep residual block (48)
  - Pass 3: 2x 1/4-res Shifted-Window Multi-Head Transformer (D=48, H=4, dh=12, FF=96, shifts 0 & 4)
  - Pass 4: 1/8-res Downsample (48->64) + 2x Shifted-Window Transformer (D=64, H=4, dh=16, FF=128, shifts 0 & 4)
  - Pass 5: Bilinear U-Net Skip Decoder (1/8->1/4->1/2) + DW-Sep residual blocks + 4x rgba16float & latent heads
  - Pass 6: Full-res G-Buffer SPADE/FiLM Generative Material Synthesis head (no narrow edge-only clamp!)

Stage 1: Reconstruction & Temporal Stability (BF16 AMP, 4-frame BPTT)
  Loss = Charbonnier L1 + 0.25 MS-SSIM + 0.35 Sobel + 0.20 Temporal Optical-Flow Warp Consistency
Stage 2: Generative Material Synthesis Fine-Tuning
  - styleCond = 1.0 (Generative, 65% steps): G-Buffer Physical Micro-Detail Teacher + VGG19 Perceptual +
    Multi-Scale Spectral-Norm PatchGAN (Hinge) + 4-Frame Temporal Consistency
  - styleCond = 0.0 (Faithful, 35% steps): Raw EPIC 2.0x SSAA anchor

Exports:
  - public/models/cdi-ndlss3-f16.bin  (NDS3 v1, 32-byte header + 131,800 FP16 params = 263,632 B)
  - public/models/cdi-ndlss3-meta.json (per-tier/scale metrics, teacher/GAN report, parity vector)
"""
from __future__ import annotations

import argparse
import json
import math
import os
import struct
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.nn.utils import spectral_norm

try:
    import torchvision.models as tvm
    HAS_TV = True
except Exception:
    HAS_TV = False

CIN, CH, CQ, CE, COUT = 28, 32, 48, 64, 3


def build_layout():
    off = 0
    def alloc(n: int) -> int:
        nonlocal off
        if n % 8 != 0:
            raise ValueError(f"Size {n} not 8-element aligned")
        cur = off
        off += n
        return cur
    def swin(d: int, ff: int):
        return {
            "GAMMA1": alloc(d),
            "W_QKV": alloc(d * 3 * d),
            "B_QKV": alloc(3 * d),
            "W_PROJ": alloc(d * d),
            "B_PROJ": alloc(d),
            "GAMMA2": alloc(d),
            "W_FF1": alloc(ff * d),
            "B_FF1": alloc(ff),
            "W_FF2": alloc(d * ff),
            "B_FF2": alloc(d),
            "W_FILM": alloc(4 * d),
        }
    t = {
        "W_TAAU1": alloc(16 * 12), "B_TAAU1": alloc(16),
        "W_TAAU2": alloc(2 * 16), "B_TAAU2": alloc(8),
        "W_ENC": alloc(32 * 28), "B_ENC": alloc(32),
        "W_H1_DW": alloc(9 * 32), "B_H1_DW": alloc(32),
        "W_H1_PW": alloc(32 * 32), "B_H1_PW": alloc(32),
        "W_DNQ_DW": alloc(9 * 32), "B_DNQ_DW": alloc(32),
        "W_DNQ_PW": alloc(48 * 32), "B_DNQ_PW": alloc(48),
        "W_QRES_DW": alloc(9 * 48), "B_QRES_DW": alloc(48),
        "W_QRES_PW": alloc(48 * 48), "B_QRES_PW": alloc(48),
        "Q_A": swin(48, 96),
        "Q_B": swin(48, 96),
        "W_DNE_DW": alloc(9 * 48), "B_DNE_DW": alloc(48),
        "W_DNE_PW": alloc(64 * 48), "B_DNE_PW": alloc(64),
        "E_A": swin(64, 128),
        "E_B": swin(64, 128),
        "W_UPQ_PW": alloc(48 * 112), "B_UPQ_PW": alloc(48),
        "W_UPQ_DW": alloc(9 * 48), "B_UPQ_DW": alloc(48),
        "W_UPQ_PW2": alloc(48 * 48), "B_UPQ_PW2": alloc(48),
        "W_UPH_PW": alloc(32 * 80), "B_UPH_PW": alloc(32),
        "W_UPH_DW": alloc(9 * 32), "B_UPH_DW": alloc(32),
        "W_UPH_PW2": alloc(32 * 32), "B_UPH_PW2": alloc(32),
        "W_HEAD_TEX": alloc(16 * 32), "B_HEAD_TEX": alloc(16),
        "W_HEAD_LAT": alloc(4 * 32), "B_HEAD_LAT": alloc(8),
        "W_SYN1": alloc(32 * 24), "B_SYN1": alloc(32),
        "W_SYN2": alloc(32 * 32), "B_SYN2": alloc(32),
        "W_SPADE": alloc(64 * 8), "B_SPADE": alloc(64),
        "W_SYN3": alloc(8 * 32), "B_SYN3": alloc(8),
    }
    return t, off


OFF, PARAM_COUNT = build_layout()


def silu_c(x: torch.Tensor) -> torch.Tensor:
    return F.silu(x.clamp(-10.0, 10.0))


def linearize_depth(raw: torch.Tensor, near: float, far: float) -> torch.Tensor:
    ndc = raw * 2.0 - 1.0
    z = (2.0 * near * far) / (far + near - ndc * (far - near)).clamp(min=1e-4)
    return (torch.log(z.clamp(min=0.1)) / math.log(max(far, 2.0))).clamp(0.0, 1.0)


def clamp_karis_ssr(ssr: torch.Tensor) -> torch.Tensor:
    s0 = ssr.clamp(0.0, 12.0)
    s1 = F.pad(s0, (0, 1, 0, 0), mode="replicate")[..., :, 1:]
    s2 = F.pad(s0, (1, 0, 0, 0), mode="replicate")[..., :, :-1]
    s3 = F.pad(s0, (0, 0, 0, 1), mode="replicate")[..., 1:, :]
    s4 = F.pad(s0, (0, 0, 1, 0), mode="replicate")[..., :-1, :]
    avg_n = (s1 + s2 + s3 + s4) * 0.25
    l0 = 0.2126 * s0[:, 0:1] + 0.7152 * s0[:, 1:2] + 0.0722 * s0[:, 2:3]
    ln = 0.2126 * avg_n[:, 0:1] + 0.7152 * avg_n[:, 1:2] + 0.0722 * avg_n[:, 2:3]
    max_l = (ln * 2.25 + 0.15).clamp(min=0.25)
    scale = torch.where(l0 > max_l, max_l / l0.clamp(min=1e-4), torch.ones_like(l0))
    return s0 * scale


def rgb_to_ycocg(c: torch.Tensor) -> torch.Tensor:
    r, g, b = c[:, 0:1], c[:, 1:2], c[:, 2:3]
    return torch.cat([0.25 * r + 0.5 * g + 0.25 * b, 0.5 * r - 0.5 * b, -0.25 * r + 0.5 * g - 0.25 * b], dim=1)


def ycocg_to_rgb(y: torch.Tensor) -> torch.Tensor:
    tmp = y[:, 0:1] - y[:, 2:3]
    return torch.cat([tmp + y[:, 1:2], y[:, 0:1] + y[:, 2:3], tmp - y[:, 1:2]], dim=1).clamp(min=0.0)


class DwSepBlock(nn.Module):
    def __init__(self, c_in: int, c_out: int, stride: int = 1, residual: bool = False):
        super().__init__()
        self.stride = stride
        self.residual = residual
        self.dw = nn.Conv2d(c_in, c_in, 3, stride=stride, padding=1, groups=c_in)
        self.pw = nn.Conv2d(c_in, c_out, 1)
        nn.init.kaiming_normal_(self.dw.weight, nonlinearity="relu")
        nn.init.zeros_(self.dw.bias)
        nn.init.kaiming_normal_(self.pw.weight, nonlinearity="relu")
        nn.init.zeros_(self.pw.bias)
        if residual:
            with torch.no_grad():
                self.pw.weight.mul_(0.25)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        h = silu_c(self.dw(x))
        y = self.pw(h)
        return (x + y) if self.residual else silu_c(y)


class SwinWindowBlock(nn.Module):
    """Exact twin of WGSL var<workgroup> 8x8 Shifted-Window Multi-Head Transformer block."""
    def __init__(self, d: int, ff: int, shift: int = 0, n_heads: int = 4):
        super().__init__()
        self.d = d
        self.ff = ff
        self.shift = shift
        self.n_heads = n_heads
        self.dh = d // n_heads
        self.gamma1 = nn.Parameter(torch.ones(d))
        self.w_qkv = nn.Parameter(torch.randn(3 * d, d) * (0.04 / math.sqrt(d / 48.0)))
        self.b_qkv = nn.Parameter(torch.zeros(3 * d))
        self.w_proj = nn.Parameter(torch.randn(d, d) * 0.03)
        self.b_proj = nn.Parameter(torch.zeros(d))
        self.gamma2 = nn.Parameter(torch.ones(d))
        self.w_ff1 = nn.Parameter(torch.randn(ff, d) * (0.08 / math.sqrt(d / 48.0)))
        self.b_ff1 = nn.Parameter(torch.zeros(ff))
        self.w_ff2 = nn.Parameter(torch.randn(d, ff) * 0.03)
        self.b_ff2 = nn.Parameter(torch.zeros(d))
        # [W_FT(d), W_FS(d), W_BT(d), W_BS(d)]
        self.w_film = nn.Parameter(torch.zeros(4 * d))

    def _window_attn(self, x: torch.Tensor) -> torch.Tensor:
        # x: [B, D, H, W]
        B, D, H, W = x.shape
        # Pad with exact shift=0 or shift=4 clamping matching WGSL clamp(wid*8+lid-shift, 0, dim-1)
        pad_t = self.shift
        pad_l = self.shift
        pad_b = ((H + pad_t + 7) // 8) * 8 - (H + pad_t)
        pad_r = ((W + pad_l + 7) // 8) * 8 - (W + pad_l)
        xp = F.pad(x, (pad_l, pad_r, pad_t, pad_b), mode="replicate")
        _, _, Hp, Wp = xp.shape
        nH, nW = Hp // 8, Wp // 8
        # [B, nH, nW, 64, D] -> [B*nH*nW, 64, D]
        tok = xp.view(B, D, nH, 8, nW, 8).permute(0, 2, 4, 3, 5, 1).reshape(B * nH * nW, 64, D)
        rms1 = torch.rsqrt(tok.pow(2).mean(dim=-1, keepdim=True) + 1e-5)
        xn = tok * rms1 * self.gamma1
        qkv = F.linear(xn, self.w_qkv, self.b_qkv)
        q, k, v = qkv.chunk(3, dim=-1)
        k = k.clamp(-24.0, 24.0)
        v = v.clamp(-24.0, 24.0)
        q = q.view(-1, 64, self.n_heads, self.dh).transpose(1, 2)
        k = k.view(-1, 64, self.n_heads, self.dh).transpose(1, 2)
        v = v.view(-1, 64, self.n_heads, self.dh).transpose(1, 2)
        attn = F.scaled_dot_product_attention(q, k, v)
        attn = attn.transpose(1, 2).reshape(-1, 64, D)
        out = tok + F.linear(attn, self.w_proj, self.b_proj)
        # Reconstruct [B, D, H, W]
        out = out.view(B, nH, nW, 8, 8, D).permute(0, 5, 1, 3, 2, 4).reshape(B, D, Hp, Wp)
        return out[:, :, pad_t:pad_t + H, pad_l:pad_l + W]

    def forward(self, x: torch.Tensor, tier_c: torch.Tensor, style_c: torch.Tensor) -> torch.Tensor:
        y = self._window_attn(x)
        # Pre-RMSNorm 2 + FFN + FiLM
        rms2 = torch.rsqrt(y.pow(2).mean(dim=1, keepdim=True) + 1e-5)
        yn = y * rms2 * self.gamma2.view(1, self.d, 1, 1)
        h = silu_c(F.conv2d(yn, self.w_ff1.view(self.ff, self.d, 1, 1), self.b_ff1))
        ff = F.conv2d(h, self.w_ff2.view(self.d, self.ff, 1, 1), self.b_ff2)
        w_ft, w_fs, w_bt, w_bs = self.w_film.chunk(4)
        t = tier_c.view(-1, 1, 1, 1)
        s = style_c.view(-1, 1, 1, 1)
        gamma = 1.0 + 0.5 * torch.tanh(w_ft.view(1, self.d, 1, 1) * t + w_fs.view(1, self.d, 1, 1) * s)
        beta = 0.5 * torch.tanh(w_bt.view(1, self.d, 1, 1) * t + w_bs.view(1, self.d, 1, 1) * s)
        return (y + ff * gamma + beta).clamp(-24.0, 24.0)


class CdiNdlss3Net(nn.Module):
    def __init__(self):
        super().__init__()
        # Pass 0: TAAU gate
        self.w_taau1 = nn.Parameter(torch.randn(16, 12) * 0.1)
        self.b_taau1 = nn.Parameter(torch.zeros(16))
        self.w_taau2 = nn.Parameter(torch.randn(2, 16) * 0.06)
        self.b_taau2 = nn.Parameter(torch.tensor([-0.8, -0.3]))
        # Pass 1: Enc + HRes
        self.enc = nn.Conv2d(28, 32, 1)
        self.h1 = DwSepBlock(32, 32, 1, residual=True)
        # Pass 2: DownQ + QRes
        self.dnq = DwSepBlock(32, 48, 2, residual=False)
        self.qres = DwSepBlock(48, 48, 1, residual=True)
        # Pass 3: Swin Q4 A & B
        self.q_a = SwinWindowBlock(48, 96, shift=0, n_heads=4)
        self.q_b = SwinWindowBlock(48, 96, shift=4, n_heads=4)
        # Pass 4: DownE + Swin E8 A & B
        self.dne = DwSepBlock(48, 64, 2, residual=False)
        self.e_a = SwinWindowBlock(64, 128, shift=0, n_heads=4)
        self.e_b = SwinWindowBlock(64, 128, shift=4, n_heads=4)
        # Pass 5: Decoder
        self.upq_pw = nn.Conv2d(112, 48, 1)
        self.upq_res = DwSepBlock(48, 48, 1, residual=True)
        self.uph_pw = nn.Conv2d(80, 32, 1)
        self.uph_res = DwSepBlock(32, 32, 1, residual=True)
        self.head_tex = nn.Conv2d(32, 16, 1)
        self.head_lat = nn.Conv2d(32, 4, 1)
        # Pass 6: SPADE/FiLM synthesis head
        self.syn1 = nn.Conv2d(24, 32, 1)
        self.syn2 = nn.Conv2d(32, 32, 1)
        self.spade = nn.Conv2d(8, 64, 1)
        self.syn3 = nn.Conv2d(32, 8, 1)
        nn.init.zeros_(self.syn3.weight)
        with torch.no_grad():
            self.syn3.bias.zero_()
            self.syn3.bias[3] = -0.8  # GI blend
            self.syn3.bias[4] = -1.2  # SSR blend
            self.syn3.bias[5] = -1.0  # sharpen gate
            nn.init.zeros_(self.spade.weight)
            nn.init.zeros_(self.spade.bias)

    def neural_taau_step(
        self,
        lr_lin: torch.Tensor,
        prev_acc: torch.Tensor | None,
        vel_f: torch.Tensor,
        depth_f: torch.Tensor,
        mr_f: torch.Tensor,
        jx: float,
        jy: float,
        scale: float,
    ) -> torch.Tensor:
        B, _, IH, IW = lr_lin.shape
        _, _, H, W = depth_f.shape
        gy, gx = torch.meshgrid(
            torch.linspace(0.5 / H, 1.0 - 0.5 / H, H, device=lr_lin.device),
            torch.linspace(0.5 / W, 1.0 - 0.5 / W, W, device=lr_lin.device),
            indexing="ij",
        )
        base_uv = torch.stack([gx, gy], dim=0).unsqueeze(0).expand(B, -1, -1, -1)
        uv_u = (base_uv + torch.tensor([jx / max(1, IW), jy / max(1, IH)], device=lr_lin.device).view(1, 2, 1, 1)).clamp(0.0, 1.0)
        grid_c = (uv_u * 2.0 - 1.0).permute(0, 2, 3, 1)
        c_cur = F.grid_sample(lr_lin.clamp(0.0, 16.0), grid_c, mode="bicubic", padding_mode="border", align_corners=False).clamp(0.0, 16.0)
        if prev_acc is None:
            return c_cur
        lr_y = rgb_to_ycocg(lr_lin.clamp(0.0, 16.0))
        lr_p = F.pad(lr_y, (1, 1, 1, 1), mode="replicate")
        m1 = F.grid_sample(F.avg_pool2d(lr_p, 3, 1), grid_c, mode="bilinear", padding_mode="border", align_corners=False)
        m2 = F.grid_sample(F.avg_pool2d(lr_p * lr_p, 3, 1), grid_c, mode="bilinear", padding_mode="border", align_corners=False)
        sigma = torch.sqrt((m2 - m1 * m1).clamp(min=0.0))
        flow_uv = torch.stack([vel_f[:, 0] * 0.5, -vel_f[:, 1] * 0.5], dim=1)
        uv_p = base_uv - flow_uv
        in_b = ((uv_p[:, 0:1] >= 0) & (uv_p[:, 0:1] <= 1) & (uv_p[:, 1:2] >= 0) & (uv_p[:, 1:2] <= 1)).float()
        grid_p = (uv_p.clamp(0.0, 1.0) * 2.0 - 1.0).permute(0, 2, 3, 1)
        c_prev = F.grid_sample(prev_acc, grid_p, mode="bicubic", padding_mode="border", align_corners=False).clamp(0.0, 16.0)
        c_prev = c_prev * in_b + c_cur * (1.0 - in_b)
        y_cur = rgb_to_ycocg(c_cur)
        y_prev = rgb_to_ycocg(c_prev)
        is_hull = 1.0 - ((depth_f - 0.9985) / (0.9998 - 0.9985)).clamp(0.0, 1.0)
        flow_len = (flow_uv.pow(2).sum(dim=1, keepdim=True).sqrt() * 32.0).clamp(0.0, 4.0)
        sc_t = torch.full_like(is_hull, scale)
        g_in = torch.cat([
            (y_cur - y_prev).abs().clamp(0.0, 4.0),
            sigma.clamp(0.0, 4.0),
            flow_len, in_b, is_hull, mr_f[:, 0:1].clamp(0.0, 1.0), sc_t, (depth_f - 0.5).abs().clamp(0.0, 1.0),
        ], dim=1)
        h = silu_c(F.conv2d(g_in, self.w_taau1[:, :, None, None], self.b_taau1))
        g = torch.sigmoid(F.conv2d(h, self.w_taau2[:, :, None, None], self.b_taau2).clamp(-14.0, 14.0))
        alpha = (0.06 + 0.52 * g[:, 0:1] + (1.0 - is_hull) * 0.14).clamp(0.06, 1.0) * in_b + (1.0 - in_b)
        gamma = 0.75 + 1.50 * g[:, 1:2]
        y_clip = torch.max(torch.min(y_prev, m1 + sigma * gamma), m1 - sigma * gamma)
        return ycocg_to_rgb(y_clip * (1.0 - alpha) + y_cur * alpha).clamp(0.0, 16.0)

    def forward_frame(
        self,
        rgb_f: torch.Tensor,
        gi_h: torch.Tensor,
        ao_h: torch.Tensor,
        ssr_h: torch.Tensor,
        alb_f: torch.Tensor,
        norm_f: torch.Tensor,
        mr_f: torch.Tensor,
        depth_f: torch.Tensor,
        vel_f: torch.Tensor,
        rev_f: torch.Tensor,
        prev_lat: torch.Tensor | None,
        tier_c: torch.Tensor,
        style_c: torch.Tensor,
        near: float = 0.5,
        far: float = 1200.0,
        reactive: float = 1.0,
    ):
        B, _, H, W = rgb_f.shape
        HH, HW = max(8, (H + 1) // 2), max(8, (W + 1) // 2)
        QH, QW = max(8, (HH + 1) // 2), max(8, (HW + 1) // 2)
        EH, EW = max(8, (QH + 1) // 2), max(8, (QW + 1) // 2)

        def ds_h(t): return F.interpolate(t, size=(HH, HW), mode="bilinear", align_corners=False)

        rgb_h = ds_h(rgb_f.clamp(0.0, 12.0))
        rgb_hc = rgb_h / (1.0 + rgb_h)
        alb_h = ds_h(alb_f.clamp(0.0, 1.0))
        gi_demod = (gi_h.clamp(0.0, 8.0) / (alb_h + 0.08)).clamp(0.0, 6.0)
        ssr_k = clamp_karis_ssr(ssr_h)
        ssr_hc = ssr_k / (1.0 + ssr_k)
        norm_h = ds_h(norm_f.clamp(-1.0, 1.0))
        mr_h = ds_h(mr_f.clamp(0.0, 1.0))
        d_lin_f = linearize_depth(depth_f, near, far)
        d_lin_h = ds_h(d_lin_f)
        vel_h = ds_h(vel_f.clamp(-4.0, 4.0))
        rev_h = ds_h(rev_f.clamp(0.0, 1.0)) * reactive

        if prev_lat is None:
            lat_in = torch.zeros(B, 4, HH, HW, device=rgb_f.device, dtype=rgb_f.dtype)
        else:
            gy, gx = torch.meshgrid(
                torch.linspace(0.5 / HH, 1.0 - 0.5 / HH, HH, device=rgb_f.device),
                torch.linspace(0.5 / HW, 1.0 - 0.5 / HW, HW, device=rgb_f.device),
                indexing="ij",
            )
            uv = torch.stack([gx, gy], dim=0).unsqueeze(0).expand(B, -1, -1, -1)
            uv_p = (uv - torch.stack([vel_h[:, 0] * 0.5, -vel_h[:, 1] * 0.5], dim=1)).clamp(0.0, 1.0)
            lat_in = F.grid_sample(prev_lat, (uv_p * 2.0 - 1.0).permute(0, 2, 3, 1), mode="bilinear", padding_mode="border", align_corners=False).clamp(-6.0, 6.0)

        tc_h = tier_c.view(B, 1, 1, 1).expand(B, 1, HH, HW)
        sc_h = style_c.view(B, 1, 1, 1).expand(B, 1, HH, HW)
        enc_in = torch.cat([
            rgb_hc, gi_demod, ao_h.clamp(0.0, 1.0), ssr_hc, alb_h, norm_h, mr_h, d_lin_h,
            (vel_h * 8.0).clamp(-4.0, 4.0), rev_h, lat_in, tc_h, sc_h,
        ], dim=1)
        h0 = silu_c(self.enc(enc_in))
        h1 = self.h1(h0)
        q0 = self.dnq(h1)
        q1 = self.qres(q0)
        q2 = self.q_a(q1, tier_c, style_c)
        q3 = self.q_b(q2, tier_c, style_c)
        e0 = self.dne(q3)
        e1 = self.e_a(e0, tier_c, style_c)
        e2 = self.e_b(e1, tier_c, style_c)
        qu = silu_c(self.upq_pw(torch.cat([F.interpolate(e2, size=(QH, QW), mode="bilinear", align_corners=False), q3], dim=1)))
        qur = self.upq_res(qu)
        hu = silu_c(self.uph_pw(torch.cat([F.interpolate(qur, size=(HH, HW), mode="bilinear", align_corners=False), h1], dim=1)))
        hur = self.uph_res(hu)
        tex = self.head_tex(hur)
        rr_gi_rgb = tex[:, 0:3].clamp(min=0.0)
        rr_ao = torch.sigmoid(tex[:, 3:4].clamp(-14.0, 14.0))
        rr_ssr_rgb = tex[:, 4:7].clamp(min=0.0)
        rr_ssr_a = torch.sigmoid(tex[:, 7:8].clamp(-14.0, 14.0))
        guide_a = tex[:, 8:12].clamp(-8.0, 8.0)
        guide_b = tex[:, 12:16].clamp(-8.0, 8.0)
        next_lat = self.head_lat(hur).clamp(-6.0, 6.0)

        # Full-res SPADE/FiLM synthesis head
        def us_f(t): return F.interpolate(t, size=(H, W), mode="bilinear", align_corners=False)
        rgb_cl = rgb_f.clamp(0.0, 16.0)
        rgb_c = rgb_cl / (1.0 + rgb_cl)
        c_n = F.pad(rgb_cl, (0, 0, 0, 1), mode="replicate")[..., 1:, :]
        c_s = F.pad(rgb_cl, (0, 0, 1, 0), mode="replicate")[..., :-1, :]
        c_e = F.pad(rgb_cl, (0, 1, 0, 0), mode="replicate")[..., :, 1:]
        c_w = F.pad(rgb_cl, (1, 0, 0, 0), mode="replicate")[..., :, :-1]
        avg4 = (c_n + c_s + c_e + c_w) * 0.25
        hf_lum = ((rgb_cl - avg4) * torch.tensor([0.2126, 0.7152, 0.0722], device=rgb_f.device).view(1, 3, 1, 1)).sum(dim=1, keepdim=True).clamp(-2.0, 2.0)

        g_a_f = us_f(guide_a)
        g_b_f = us_f(guide_b)
        tc_f = tier_c.view(B, 1, 1, 1).expand(B, 1, H, W)
        sc_f = style_c.view(B, 1, 1, 1).expand(B, 1, H, W)
        rev_cl = rev_f.clamp(0.0, 1.0) * reactive
        mr_cl = mr_f.clamp(0.0, 1.0)

        s_in = torch.cat([rgb_c, alb_f.clamp(0.0, 1.0), norm_f.clamp(-1.0, 1.0), mr_cl, d_lin_f, g_a_f, g_b_f, rev_cl, hf_lum, tc_f, sc_f], dim=1)
        sh1 = silu_c(self.syn1(s_in))
        sp_in = torch.cat([g_b_f, mr_cl, tc_f, sc_f], dim=1)
        sp_out = self.spade(sp_in)
        gam = 1.0 + 0.5 * torch.tanh(sp_out[:, :32])
        bet = 0.5 * torch.tanh(sp_out[:, 32:])
        sh2 = silu_c(self.syn2(sh1) * gam + bet)
        out = self.syn3(sh2)

        smoke_guard = 1.0 - rev_cl * 0.75
        gi_gain = torch.sigmoid(out[:, 3:4].clamp(-14.0, 14.0)) * 1.4
        ssr_gain = torch.sigmoid(out[:, 4:5].clamp(-14.0, 14.0)) * 1.2
        sharp_gain = torch.sigmoid(out[:, 5:6].clamp(-14.0, 14.0)) * 0.65
        is_hull = 1.0 - ((depth_f - 0.9985) / (0.9998 - 0.9985)).clamp(0.0, 1.0)
        ao_term = 1.0 + (0.72 + 0.28 * us_f(rr_ao) - 1.0) * is_hull
        gi_term = alb_f.clamp(0.0, 1.0) * us_f(rr_gi_rgb) * gi_gain * is_hull
        smooth = 1.0 - mr_cl[:, 0:1]
        spec_resp = 0.08 + (0.62 - 0.08) * (mr_cl[:, 1:2] * 0.78 + smooth * smooth * 0.52).clamp(0.0, 1.0)
        ssr_mix = (us_f(rr_ssr_a) * ssr_gain * spec_resp * is_hull).clamp(0.0, 0.78)
        lit_base = (rgb_cl * ao_term + gi_term) * (1.0 - ssr_mix) + us_f(rr_ssr_rgb) * ssr_mix
        sharp_delta = (rgb_cl - avg4) * (sharp_gain * 1.35) * smoke_guard
        style_amp = 0.28 + 0.72 * sc_f
        raw_gen = torch.tanh(out[:, 0:3]) * 0.52 * style_amp * smoke_guard
        lum_w = torch.tensor([0.2126, 0.7152, 0.0722], device=rgb_f.device, dtype=raw_gen.dtype).view(1, 3, 1, 1)
        d_lum = (raw_gen * lum_w).sum(dim=1, keepdim=True)
        base_lum = (lit_base * lum_w).sum(dim=1, keepdim=True).clamp(min=0.0)
        lifted = lit_base * (1.0 + d_lum * 1.45).clamp(0.40, 2.35) + torch.maximum(d_lum, -base_lum * 0.55) * 0.50
        lifted_lum = (lifted * lum_w).sum(dim=1, keepdim=True).clamp(min=0.0)
        max_chroma = (lifted_lum * 0.12).clamp(max=0.032)
        d_chroma = (raw_gen - d_lum).clamp(-max_chroma, max_chroma) * style_amp
        final_rgb = (lifted + sharp_delta + d_chroma).clamp(0.0, 16.0)
        return final_rgb, next_lat

    def pack_flat(self) -> np.ndarray:
        flat = np.zeros(PARAM_COUNT, dtype=np.float32)
        def put(offset: int, t: torch.Tensor):
            arr = t.detach().float().cpu().numpy().ravel()
            flat[offset:offset + len(arr)] = arr
        def put_dw(o_dw, o_bdw, o_pw, o_bpw, blk: DwSepBlock):
            # spatial-major (9, C) matching WGSL tap loop!
            w_dw = blk.dw.weight.detach().float().cpu().numpy().reshape(blk.dw.in_channels, 9).transpose(1, 0) # (9, C)
            put(o_dw, torch.from_numpy(w_dw))
            put(o_bdw, blk.dw.bias)
            put(o_pw, blk.pw.weight.squeeze(-1).squeeze(-1))
            put(o_bpw, blk.pw.bias)
        def put_swin(o: dict, blk: SwinWindowBlock):
            put(o["GAMMA1"], blk.gamma1)
            put(o["W_QKV"], blk.w_qkv)
            put(o["B_QKV"], blk.b_qkv)
            put(o["W_PROJ"], blk.w_proj)
            put(o["B_PROJ"], blk.b_proj)
            put(o["GAMMA2"], blk.gamma2)
            put(o["W_FF1"], blk.w_ff1)
            put(o["B_FF1"], blk.b_ff1)
            put(o["W_FF2"], blk.w_ff2)
            put(o["B_FF2"], blk.b_ff2)
            put(o["W_FILM"], blk.w_film)

        put(OFF["W_TAAU1"], self.w_taau1); put(OFF["B_TAAU1"], self.b_taau1)
        put(OFF["W_TAAU2"], self.w_taau2); put(OFF["B_TAAU2"], self.b_taau2)
        put(OFF["W_ENC"], self.enc.weight.squeeze(-1).squeeze(-1)); put(OFF["B_ENC"], self.enc.bias)
        put_dw(OFF["W_H1_DW"], OFF["B_H1_DW"], OFF["W_H1_PW"], OFF["B_H1_PW"], self.h1)
        put_dw(OFF["W_DNQ_DW"], OFF["B_DNQ_DW"], OFF["W_DNQ_PW"], OFF["B_DNQ_PW"], self.dnq)
        put_dw(OFF["W_QRES_DW"], OFF["B_QRES_DW"], OFF["W_QRES_PW"], OFF["B_QRES_PW"], self.qres)
        put_swin(OFF["Q_A"], self.q_a); put_swin(OFF["Q_B"], self.q_b)
        put_dw(OFF["W_DNE_DW"], OFF["B_DNE_DW"], OFF["W_DNE_PW"], OFF["B_DNE_PW"], self.dne)
        put_swin(OFF["E_A"], self.e_a); put_swin(OFF["E_B"], self.e_b)
        put(OFF["W_UPQ_PW"], self.upq_pw.weight.squeeze(-1).squeeze(-1)); put(OFF["B_UPQ_PW"], self.upq_pw.bias)
        put_dw(OFF["W_UPQ_DW"], OFF["B_UPQ_DW"], OFF["W_UPQ_PW2"], OFF["B_UPQ_PW2"], self.upq_res)
        put(OFF["W_UPH_PW"], self.uph_pw.weight.squeeze(-1).squeeze(-1)); put(OFF["B_UPH_PW"], self.uph_pw.bias)
        put_dw(OFF["W_UPH_DW"], OFF["B_UPH_DW"], OFF["W_UPH_PW2"], OFF["B_UPH_PW2"], self.uph_res)
        put(OFF["W_HEAD_TEX"], self.head_tex.weight.squeeze(-1).squeeze(-1)); put(OFF["B_HEAD_TEX"], self.head_tex.bias)
        put(OFF["W_HEAD_LAT"], self.head_lat.weight.squeeze(-1).squeeze(-1)); put(OFF["B_HEAD_LAT"], self.head_lat.bias)
        put(OFF["W_SYN1"], self.syn1.weight.squeeze(-1).squeeze(-1)); put(OFF["B_SYN1"], self.syn1.bias)
        put(OFF["W_SYN2"], self.syn2.weight.squeeze(-1).squeeze(-1)); put(OFF["B_SYN2"], self.syn2.bias)
        put(OFF["W_SPADE"], self.spade.weight.squeeze(-1).squeeze(-1)); put(OFF["B_SPADE"], self.spade.bias)
        put(OFF["W_SYN3"], self.syn3.weight.squeeze(-1).squeeze(-1)); put(OFF["B_SYN3"], self.syn3.bias)
        return flat


def save_nds3_bin(path: Path, model: CdiNdlss3Net) -> int:
    flat = model.pack_flat()
    header = struct.pack("<4sHHHHHHI12s", b"NDS3", 1, CIN, CH, CQ, CE, COUT, PARAM_COUNT, b"\x00" * 12)
    payload = np.clip(flat, -65504.0, 65504.0).astype(np.float16).tobytes()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(header + payload)
    return len(header) + len(payload)


# ---- Losses & Physical Micro-Detail Teacher ----

def charbonnier(a: torch.Tensor, b: torch.Tensor, eps: float = 1e-3) -> torch.Tensor:
    return torch.sqrt((a - b).pow(2) + eps * eps).mean()


def sobel_loss(pred: torch.Tensor, target: torch.Tensor) -> torch.Tensor:
    kx = torch.tensor([[-1, 0, 1], [-2, 0, 2], [-1, 0, 1]], device=pred.device, dtype=pred.dtype).view(1, 1, 3, 3) / 4.0
    ky = kx.transpose(2, 3)
    def grads(x):
        l = 0.2126 * x[:, 0:1] + 0.7152 * x[:, 1:2] + 0.0722 * x[:, 2:3]
        return F.conv2d(l, kx, padding=1), F.conv2d(l, ky, padding=1)
    px, py = grads(pred); tx, ty = grads(target)
    return F.l1_loss(px, tx) + F.l1_loss(py, ty)


def ssim_loss(x: torch.Tensor, y: torch.Tensor) -> torch.Tensor:
    mu_x = F.avg_pool2d(x, 5, 1, 2); mu_y = F.avg_pool2d(y, 5, 1, 2)
    sig_x = (F.avg_pool2d(x * x, 5, 1, 2) - mu_x * mu_x).clamp(min=0)
    sig_y = (F.avg_pool2d(y * y, 5, 1, 2) - mu_y * mu_y).clamp(min=0)
    sig_xy = F.avg_pool2d(x * y, 5, 1, 2) - mu_x * mu_y
    c1, c2 = 0.0001, 0.0009
    ssim = ((2 * mu_x * mu_y + c1) * (2 * sig_xy + c2)) / ((mu_x * mu_x + mu_y * mu_y + c1) * (sig_x + sig_y + c2))
    return (1.0 - ssim.clamp(-1, 1)).mean()


def chroma_loss(pred: torch.Tensor, target: torch.Tensor) -> torch.Tensor:
    py = rgb_to_ycocg(pred.clamp(0.0, 4.0))
    ty = rgb_to_ycocg(target.clamp(0.0, 4.0))
    return F.l1_loss(py[:, 1:3], ty[:, 1:3])


def delta_seam_tv_loss(pred: torch.Tensor, base_rgb: torch.Tensor) -> torch.Tensor:
    """Penalizes low-frequency Swin 8x8/16x16/32x32 window boundary seams without blurring edges."""
    d = pred - base_rgb.clamp(0.0, 12.0)
    # Mild smoothness on chroma delta prevents pink/magenta blotches across waves
    dy = rgb_to_ycocg(pred.clamp(0.0, 4.0)) - rgb_to_ycocg(base_rgb.clamp(0.0, 4.0))
    c_tv = (dy[:, 1:3, :, 1:] - dy[:, 1:3, :, :-1]).abs().mean() + (dy[:, 1:3, 1:, :] - dy[:, 1:3, :-1, :]).abs().mean()
    # Explicit Swin window boundary jump penalty at 16px & 32px strides (1/4 & 1/8 res 8x8 windows!)
    seam = 0.0
    for stride in (16, 32):
        if d.shape[3] > stride + 2:
            cols = list(range(stride, d.shape[3] - 1, stride))
            seam = seam + (d[:, :, :, cols] - d[:, :, :, [c - 1 for c in cols]]).abs().mean()
        if d.shape[2] > stride + 2:
            rows = list(range(stride, d.shape[2] - 1, stride))
            seam = seam + (d[:, :, rows, :] - d[:, :, [r - 1 for r in rows], :]).abs().mean()
    return 0.65 * c_tv + 0.35 * seam


def physical_micro_detail_teacher(gt: torch.Tensor, mr: torch.Tensor, depth: torch.Tensor) -> torch.Tensor:
    """
    Physical G-Buffer Micro-Detail Teacher (applied ONLY to Generative target, never to Faithful!):
    Enhances hull panel crispness, wet-deck specular pop, and ocean micro-ripple clarity while keeping
    white balance strictly anchored to EPIC 2.0x SSAA.
    """
    gt_c = gt.clamp(0.0, 12.0)
    blur1 = F.avg_pool2d(F.pad(gt_c, (1, 1, 1, 1), mode="replicate"), 3, 1)
    blur2 = F.avg_pool2d(F.pad(gt_c, (2, 2, 2, 2), mode="replicate"), 5, 1)
    fine = gt_c - blur1
    mid = blur1 - blur2
    is_hull = 1.0 - ((depth - 0.9985) / (0.9998 - 0.9985)).clamp(0.0, 1.0)
    smooth = 1.0 - mr[:, 0:1].clamp(0.0, 1.0)
    metal = mr[:, 1:2].clamp(0.0, 1.0)
    hull_amp = 0.42 + 0.36 * smooth + 0.28 * metal
    sea_amp = 0.28
    amp = is_hull * hull_amp + (1.0 - is_hull) * sea_amp
    lum = 0.2126 * gt_c[:, 0:1] + 0.7152 * gt_c[:, 1:2] + 0.0722 * gt_c[:, 2:3]
    spec_boost = (is_hull * (smooth * 0.16 + metal * 0.12) * (lum - 0.30).clamp(0.0, 1.5))
    return (gt_c + (fine * 1.0 + mid * 0.40) * amp + spec_boost * gt_c / (lum + 0.25)).clamp(0.0, 12.0)


class MultiScalePatchDiscriminator(nn.Module):
    def __init__(self):
        super().__init__()
        def make_d():
            return nn.Sequential(
                spectral_norm(nn.Conv2d(3, 32, 4, 2, 1)), nn.LeakyReLU(0.2, True),
                spectral_norm(nn.Conv2d(32, 64, 4, 2, 1)), nn.LeakyReLU(0.2, True),
                spectral_norm(nn.Conv2d(64, 128, 4, 2, 1)), nn.LeakyReLU(0.2, True),
                spectral_norm(nn.Conv2d(128, 1, 3, 1, 1)),
            )
        self.d1 = make_d()
        self.d2 = make_d()

    def forward(self, x: torch.Tensor):
        xt = x / (1.0 + x)
        return [self.d1(xt), self.d2(F.avg_pool2d(xt, 2, 2))]


class VggPerceptual(nn.Module):
    def __init__(self, device):
        super().__init__()
        self.enabled = False
        if HAS_TV:
            try:
                vgg = tvm.vgg19(weights=tvm.VGG19_Weights.DEFAULT).features[:16].eval().to(device)
                for p in vgg.parameters(): p.requires_grad = False
                self.vgg = vgg
                self.register_buffer("mean", torch.tensor([0.485, 0.456, 0.406], device=device).view(1, 3, 1, 1))
                self.register_buffer("std", torch.tensor([0.229, 0.224, 0.225], device=device).view(1, 3, 1, 1))
                self.enabled = True
            except Exception as e:
                print("VGG perceptual unavailable, using gradient pyramid:", e)

    def forward(self, pred: torch.Tensor, target: torch.Tensor) -> torch.Tensor:
        p = (pred.clamp(0.0, 4.0) / (1.0 + pred.clamp(0.0, 4.0))).clamp(0.0, 1.0)
        t = (target.clamp(0.0, 4.0) / (1.0 + target.clamp(0.0, 4.0))).clamp(0.0, 1.0)
        if not self.enabled:
            return sobel_loss(F.avg_pool2d(p, 2, 2), F.avg_pool2d(t, 2, 2))
        pn = (p - self.mean) / self.std
        tn = (t - self.mean) / self.std
        return F.l1_loss(self.vgg[:4](pn), self.vgg[:4](tn)) + 0.5 * F.l1_loss(self.vgg(pn), self.vgg(tn))


# ---- Dataset Loader ----

def read_rgba_f16(path: Path, h: int, w: int, ch: int = 4) -> np.ndarray:
    raw = path.read_bytes()
    expected_f16 = h * w * ch * 2
    expected_f32 = h * w * ch * 4
    if len(raw) >= expected_f32:
        arr = np.frombuffer(raw[:expected_f32], dtype=np.float32).reshape(h, w, ch)
    elif len(raw) >= expected_f16:
        arr = np.frombuffer(raw[:expected_f16], dtype=np.float16).astype(np.float32).reshape(h, w, ch)
    else:
        return np.zeros((h, w, ch), dtype=np.float32)
    return np.nan_to_num(arr, nan=0.0, posinf=12.0, neginf=0.0)


def read_f32_1ch(path: Path, h: int, w: int) -> np.ndarray:
    raw = path.read_bytes()
    expected = h * w * 4
    if len(raw) < expected:
        return np.ones((h, w, 1), dtype=np.float32)
    return np.nan_to_num(np.frombuffer(raw[:expected], dtype=np.float32).reshape(h, w, 1), nan=1.0)


def decode_rg11b10ufloat(raw: bytes, h: int, w: int) -> np.ndarray:
    expected = h * w * 4
    if len(raw) < expected:
        return np.zeros((h, w, 3), dtype=np.float32)
    u = np.frombuffer(raw[:expected], dtype=np.uint32).reshape(h, w)
    def f11(bits):
        e = (bits >> 6) & 0x1F
        m = bits & 0x3F
        out = np.zeros_like(bits, dtype=np.float32)
        norm = e > 0
        sub = (e == 0) & (m > 0)
        out[norm] = np.ldexp(1.0 + m[norm].astype(np.float32) / 64.0, e[norm].astype(np.int32) - 15)
        out[sub] = (m[sub].astype(np.float32) / 64.0) * (2.0 ** -14)
        return out
    def f10(bits):
        e = (bits >> 5) & 0x1F
        m = bits & 0x1F
        out = np.zeros_like(bits, dtype=np.float32)
        norm = e > 0
        sub = (e == 0) & (m > 0)
        out[norm] = np.ldexp(1.0 + m[norm].astype(np.float32) / 32.0, e[norm].astype(np.int32) - 15)
        out[sub] = (m[sub].astype(np.float32) / 32.0) * (2.0 ** -14)
        return out
    r = f11(u & 0x7FF)
    g = f11((u >> 11) & 0x7FF)
    b = f10((u >> 22) & 0x3FF)
    return np.nan_to_num(np.stack([r, g, b], axis=-1), nan=0.0, posinf=8.0, neginf=0.0).clip(0.0, 8.0)


def read_dynamic_rgb(path: Path, full_h: int, full_w: int, meta: dict) -> np.ndarray:
    raw = path.read_bytes()
    sz = len(raw)
    cands = []
    if meta.get("rgbW") and meta.get("rgbH"):
        cands.append((int(meta["rgbH"]), int(meta["rgbW"])))
    cands.extend([(full_h, full_w), (round(full_h * 0.62), round(full_w * 0.62))])
    for h, w in cands:
        if sz == h * w * 8:
            arr = np.frombuffer(raw, dtype=np.float16).astype(np.float32).reshape(h, w, 4)[..., :3].transpose(2, 0, 1)
            arr = np.nan_to_num(arr, nan=0.0, posinf=12.0, neginf=0.0)
            if h != full_h or w != full_w:
                arr = F.interpolate(torch.from_numpy(arr).unsqueeze(0), size=(full_h, full_w), mode="bicubic", align_corners=False).squeeze(0).numpy().clip(0.0, 12.0)
            return arr
        if sz == h * w * 16:
            arr = np.frombuffer(raw, dtype=np.float32).reshape(h, w, 4)[..., :3].transpose(2, 0, 1)
            arr = np.nan_to_num(arr, nan=0.0, posinf=12.0, neginf=0.0)
            if h != full_h or w != full_w:
                arr = F.interpolate(torch.from_numpy(arr).unsqueeze(0), size=(full_h, full_w), mode="bicubic", align_corners=False).squeeze(0).numpy().clip(0.0, 12.0)
            return arr
    return np.zeros((3, full_h, full_w), dtype=np.float32)


def load_domain_seq(dom_dir: Path, entry: dict, tier: str, full_w: int, full_h: int):
    frames = []
    for fr in entry["frames"]:
        t = fr["t"]
        meta = fr.get(tier)
        if not meta:
            return None
        gt = read_rgba_f16(dom_dir / f"gt_rgb_t{t}.bin", fr["gtH"], fr["gtW"], 4)[..., :3]
        if gt.shape[0] != full_h or gt.shape[1] != full_w:
            gt_t = F.interpolate(torch.from_numpy(gt).permute(2, 0, 1).unsqueeze(0), size=(full_h, full_w), mode="area").squeeze(0).numpy()
        else:
            gt_t = gt.transpose(2, 0, 1)
        pref = f"{tier}_t{t}"
        rgb = read_dynamic_rgb(dom_dir / f"{pref}_rgb.bin", full_h, full_w, meta)
        depth = read_f32_1ch(dom_dir / f"{pref}_depth.bin", full_h, full_w).transpose(2, 0, 1)
        norm = read_rgba_f16(dom_dir / f"{pref}_normal.bin", full_h, full_w, 4)[..., :3].transpose(2, 0, 1)
        mr = read_rgba_f16(dom_dir / f"{pref}_mr.bin", full_h, full_w, 4)[..., :2].transpose(2, 0, 1)
        alb = read_rgba_f16(dom_dir / f"{pref}_alb.bin", full_h, full_w, 4)[..., :3].transpose(2, 0, 1)
        vel = read_rgba_f16(dom_dir / f"{pref}_vel.bin", meta["velH"], meta["velW"], 4)[..., :2].transpose(2, 0, 1)
        vel = F.interpolate(torch.from_numpy(vel).unsqueeze(0), size=(full_h, full_w), mode="bilinear", align_corners=False).squeeze(0).numpy()
        gi_fmt = meta.get("giFmt", "rgba16float")
        hh, hw = max(8, (full_h + 1) // 2), max(8, (full_w + 1) // 2)
        gi_path = dom_dir / f"{pref}_gi.bin"
        if gi_fmt == "rg11b10ufloat" and gi_path.exists():
            gi_raw = decode_rg11b10ufloat(gi_path.read_bytes(), meta["giH"], meta["giW"])
        elif gi_path.exists():
            gi_ch = 4 if "rgba" in gi_fmt else 2
            gi_raw = read_rgba_f16(gi_path, meta["giH"], meta["giW"], gi_ch)[..., :3]
            if gi_raw.shape[2] < 3:
                gi_raw = np.pad(gi_raw, ((0, 0), (0, 0), (0, 3 - gi_raw.shape[2])))
        else:
            gi_raw = np.zeros((hh, hw, 3), dtype=np.float32)
        gi = F.interpolate(torch.from_numpy(gi_raw.transpose(2, 0, 1)).unsqueeze(0), size=(hh, hw), mode="bilinear", align_corners=False).squeeze(0).numpy()
        ao_path = dom_dir / f"{pref}_ao.bin"
        if ao_path.exists() and meta.get("aoH") and meta.get("aoW"):
            raw_ao = ao_path.read_bytes()
            ao_h, ao_w = int(meta["aoH"]), int(meta["aoW"])
            npx = ao_h * ao_w
            bpp = len(raw_ao) // max(1, npx)
            if bpp >= 8:
                ao_c = np.frombuffer(raw_ao[:npx * 8], dtype=np.float16).astype(np.float32).reshape(ao_h, ao_w, 4)[..., 0:1].transpose(2, 0, 1)
            elif bpp == 4:
                arr_f = np.frombuffer(raw_ao[:npx * 4], dtype=np.float32)
                if np.all(np.isfinite(arr_f)) and arr_f.min() >= -0.5 and arr_f.max() <= 4.0:
                    ao_c = arr_f.reshape(1, ao_h, ao_w)
                else:
                    ao_c = (np.frombuffer(raw_ao[:npx * 4], dtype=np.uint8).astype(np.float32) / 255.0).reshape(ao_h, ao_w, 4)[..., 0:1].transpose(2, 0, 1)
            elif bpp == 2:
                ao_c = np.frombuffer(raw_ao[:npx * 2], dtype=np.float16).astype(np.float32).reshape(1, ao_h, ao_w)
            elif bpp == 1:
                ao_c = (np.frombuffer(raw_ao[:npx], dtype=np.uint8).astype(np.float32) / 255.0).reshape(1, ao_h, ao_w)
            else:
                ao_c = np.ones((1, ao_h, ao_w), dtype=np.float32)
            ao_c = np.nan_to_num(ao_c, nan=1.0, posinf=1.0, neginf=0.0).clip(0.0, 1.0)
            ao = F.interpolate(torch.from_numpy(ao_c).unsqueeze(0), size=(hh, hw), mode="bilinear", align_corners=False).squeeze(0).numpy()
        else:
            ao = np.ones((1, hh, hw), dtype=np.float32)
        ssr_path = dom_dir / f"{pref}_ssr.bin"
        if ssr_path.exists() and meta.get("ssrH"):
            ssr_raw = read_rgba_f16(ssr_path, meta["ssrH"], meta["ssrW"], 4)[..., :3].transpose(2, 0, 1)
            ssr = F.interpolate(torch.from_numpy(ssr_raw).unsqueeze(0), size=(hh, hw), mode="bilinear", align_corners=False).squeeze(0).numpy()
        else:
            ssr = np.zeros((3, hh, hw), dtype=np.float32)
        rev_path = dom_dir / f"{pref}_rev.bin"
        if meta.get("hasRev") and rev_path.exists():
            raw_r = rev_path.read_bytes()
            # Handle both r8unorm (1 B/px at velH x velW) and rgba16float (8 B/px at full_h x full_w)
            if len(raw_r) == meta["velH"] * meta["velW"]:
                r_arr = (np.frombuffer(raw_r, dtype=np.uint8).astype(np.float32) / 255.0).reshape(1, meta["velH"], meta["velW"])
                rev_raw = F.interpolate(torch.from_numpy(r_arr).unsqueeze(0), size=(full_h, full_w), mode="bilinear", align_corners=False).squeeze(0).numpy()
            elif len(raw_r) >= full_h * full_w * 8:
                rev_raw = read_rgba_f16(rev_path, full_h, full_w, 4)[..., 0:1].transpose(2, 0, 1)
            else:
                rev_raw = np.zeros((1, full_h, full_w), dtype=np.float32)
        else:
            rev_raw = np.zeros((1, full_h, full_w), dtype=np.float32)
        frames.append({
            "gt": gt_t, "rgb": rgb, "depth": depth, "norm": norm, "mr": mr,
            "alb": alb, "vel": vel, "gi": gi, "ao": ao, "ssr": ssr, "rev": rev_raw,
            "near": fr.get("near", 0.5), "far": fr.get("far", 1200.0),
        })
    return frames


def halton(idx: int, base: int) -> float:
    f, r, i = 1.0, 0.0, idx
    while i > 0:
        f /= base; r += f * (i % base); i //= base
    return r


def downsample_jittered(rgb: torch.Tensor, scale: float, jx: float, jy: float) -> torch.Tensor:
    B, _, H, W = rgb.shape
    IH, IW = max(8, int(round(H * scale))), max(8, int(round(W * scale)))
    gy, gx = torch.meshgrid(
        torch.linspace(0.5 / IH, 1.0 - 0.5 / IH, IH, device=rgb.device),
        torch.linspace(0.5 / IW, 1.0 - 0.5 / IW, IW, device=rgb.device),
        indexing="ij",
    )
    uv = (torch.stack([gx - jx / IW, gy - jy / IH], dim=0).unsqueeze(0).expand(B, -1, -1, -1)).clamp(0.0, 1.0)
    return F.grid_sample(rgb, (uv * 2.0 - 1.0).permute(0, 2, 3, 1), mode="bilinear", padding_mode="border", align_corners=False)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--out-bin", required=True)
    ap.add_argument("--out-meta", required=True)
    ap.add_argument("--stage1-steps", type=int, default=1400)
    ap.add_argument("--stage2-steps", type=int, default=1200)
    ap.add_argument("--crop", type=int, default=256)
    ap.add_argument("--lr", type=float, default=1.5e-3)
    ap.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    ap.add_argument("--smoke", action="store_true")
    ap.add_argument("--parity-dump", default="")
    args = ap.parse_args()

    device = torch.device(args.device)
    data_dir = Path(args.data)
    manifest = json.loads((data_dir / "manifest.json").read_text())
    W, H = manifest["width"], manifest["height"]
    tier_map = {"high": 0.0, "ultra": 0.5, "epic": 1.0}

    # Load all complete domains
    items = []
    for d in manifest["domains"]:
        if not d.get("complete"):
            continue
        dd = data_dir / d["id"]
        for tier in ("high", "ultra", "epic"):
            seq = load_domain_seq(dd, d, tier, W, H)
            if seq is not None:
                items.append({"id": d["id"], "tier": tier, "tier_c": tier_map[tier], "seq": seq})

    dom_ids = sorted({x["id"] for x in items})
    val_ids = set(dom_ids[max(1, int(len(dom_ids) * 0.85)):])
    train_items = [x for x in items if x["id"] not in val_ids]
    val_items = [x for x in items if x["id"] in val_ids] or train_items[:2]
    print(f"Loaded {len(items)} tier-sequences ({len(dom_ids)} domains): train={len(train_items)}, val={len(val_items)}, params={PARAM_COUNT}", flush=True)

    # Stratified sampling weights favoring low-tier lift
    tier_weights = np.array([1.8 if x["tier"] == "high" else 1.2 if x["tier"] == "ultra" else 1.0 for x in train_items], dtype=np.float64)
    tier_probs = tier_weights / tier_weights.sum()

    model = CdiNdlss3Net().to(device)
    disc = MultiScalePatchDiscriminator().to(device)
    perc = VggPerceptual(device).to(device)
    rng = np.random.default_rng(42)

    def make_batch(pool, probs, scale, style_c_val, crop):
        idx = int(rng.choice(len(pool), p=probs)) if probs is not None else int(rng.integers(0, len(pool)))
        it = pool[idx]
        seq = it["seq"]
        y0 = int(rng.integers(0, max(1, H - crop + 1)))
        x0 = int(rng.integers(0, max(1, W - crop + 1)))
        ch, cw = min(crop, H), min(crop, W)
        hy0, hx0 = y0 // 2, x0 // 2
        hch, hcw = max(8, (ch + 1) // 2), max(8, (cw + 1) // 2)
        bf = []
        for fr in seq:
            def cf(a): return torch.from_numpy(a[:, y0:y0+ch, x0:x0+cw]).unsqueeze(0).to(device)
            def chf(a): return torch.from_numpy(a[:, hy0:hy0+hch, hx0:hx0+hcw]).unsqueeze(0).to(device)
            bf.append({
                "gt": cf(fr["gt"]), "rgb": cf(fr["rgb"]), "depth": cf(fr["depth"]),
                "norm": cf(fr["norm"]), "mr": cf(fr["mr"]), "alb": cf(fr["alb"]),
                "vel": cf(fr["vel"]), "gi": chf(fr["gi"]), "ao": chf(fr["ao"]),
                "ssr": chf(fr["ssr"]), "rev": cf(fr["rev"]),
                "near": fr["near"], "far": fr["far"],
            })
        return bf, torch.tensor([it["tier_c"]], device=device), torch.tensor([style_c_val], device=device), it["tier"]

    @torch.no_grad()
    def eval_val():
        model.eval()
        scores = {}
        for tier in ("high", "ultra", "epic"):
            sub = [x for x in val_items if x["tier"] == tier]
            if not sub: continue
            for sc in (0.25, 0.33, 0.62):
                psnrs, raw_psnrs = [], []
                for it in sub[:4]:
                    prev_acc, prev_lat = None, None
                    for t_idx, fr in enumerate(it["seq"]):
                        gt = torch.from_numpy(fr["gt"]).unsqueeze(0).to(device)
                        rgb = torch.from_numpy(fr["rgb"]).unsqueeze(0).to(device)
                        depth = torch.from_numpy(fr["depth"]).unsqueeze(0).to(device)
                        norm = torch.from_numpy(fr["norm"]).unsqueeze(0).to(device)
                        mr = torch.from_numpy(fr["mr"]).unsqueeze(0).to(device)
                        alb = torch.from_numpy(fr["alb"]).unsqueeze(0).to(device)
                        vel = torch.from_numpy(fr["vel"]).unsqueeze(0).to(device)
                        gi = torch.from_numpy(fr["gi"]).unsqueeze(0).to(device)
                        ao = torch.from_numpy(fr["ao"]).unsqueeze(0).to(device)
                        ssr = torch.from_numpy(fr["ssr"]).unsqueeze(0).to(device)
                        rev = torch.from_numpy(fr["rev"]).unsqueeze(0).to(device)
                        jx, jy = (halton(t_idx + 1, 2) - 0.5) * 0.75, (halton(t_idx + 1, 3) - 0.5) * 0.75
                        lr = downsample_jittered(rgb, sc, jx, jy)
                        cur_acc = model.neural_taau_step(lr, prev_acc, vel, depth, mr, jx, jy, sc)
                        out, prev_lat = model.forward_frame(
                            cur_acc, gi, ao, ssr, alb, norm, mr, depth, vel, rev, prev_lat,
                            torch.tensor([it["tier_c"]], device=device),
                            torch.tensor([0.0], device=device),
                            fr["near"], fr["far"], 1.0 if tier == "epic" else 0.0,
                        )
                        prev_acc = cur_acc
                        if t_idx == len(it["seq"]) - 1:
                            def to_srgb(x): return (x.clamp(0, 1) ** (1/2.2))
                            mse = F.mse_loss(to_srgb(out), to_srgb(gt)).item()
                            mse_r = F.mse_loss(to_srgb(cur_acc), to_srgb(gt)).item()
                            psnrs.append(-10 * math.log10(max(mse, 1e-8)))
                            raw_psnrs.append(-10 * math.log10(max(mse_r, 1e-8)))
                scores[f"{tier}_{sc:.2f}_psnr"] = round(float(np.mean(psnrs)), 3)
                scores[f"{tier}_{sc:.2f}_raw"] = round(float(np.mean(raw_psnrs)), 3)
        model.train()
        return scores

    use_amp = device.type == "cuda" and torch.cuda.get_device_capability(0)[0] >= 8 and torch.cuda.is_bf16_supported()
    amp_dtype = torch.bfloat16
    scales = [0.25, 0.33, 0.45, 0.62]

    # Stage 1: Reconstruction & Temporal Stability
    opt_g = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    sched_g = torch.optim.lr_scheduler.CosineAnnealingLR(opt_g, T_max=max(1, args.stage1_steps))
    t0 = time.time()
    s1_steps = 4 if args.smoke else args.stage1_steps
    print(f"=== Stage 1: Reconstruction ({s1_steps} steps, amp_bf16={use_amp}) ===", flush=True)
    for step in range(1, s1_steps + 1):
        sc = float(rng.choice(scales))
        style_v = 0.0 if rng.random() < 0.5 else 1.0
        bf, tier_c, style_c, tier_name = make_batch(train_items, tier_probs, sc, style_v, args.crop)
        opt_g.zero_grad(set_to_none=True)
        with torch.amp.autocast(device_type=device.type, dtype=amp_dtype, enabled=use_amp):
            prev_acc, prev_lat, prev_out = None, None, None
            loss = 0.0
            for t_idx, fr in enumerate(bf):
                jx, jy = (halton(t_idx + 1, 2) - 0.5) * 0.75, (halton(t_idx + 1, 3) - 0.5) * 0.75
                lr = downsample_jittered(fr["rgb"], sc, jx, jy)
                cur_acc = model.neural_taau_step(lr, prev_acc, fr["vel"], fr["depth"], fr["mr"], jx, jy, sc)
                out, next_lat = model.forward_frame(
                    cur_acc, fr["gi"], fr["ao"], fr["ssr"], fr["alb"], fr["norm"], fr["mr"],
                    fr["depth"], fr["vel"], fr["rev"], prev_lat, tier_c, style_c,
                    fr["near"], fr["far"], 1.0 if tier_name == "epic" else 0.0,
                )
                l_rec = (
                    charbonnier(out, fr["gt"])
                    + 0.25 * ssim_loss(out, fr["gt"])
                    + 0.38 * sobel_loss(out, fr["gt"])
                    + 0.55 * chroma_loss(out, fr["gt"])
                    + 0.16 * delta_seam_tv_loss(out, cur_acc)
                )
                if prev_out is not None:
                    B, _, HH, WW = out.shape
                    gy, gx = torch.meshgrid(torch.linspace(0.5/HH, 1-0.5/HH, HH, device=device), torch.linspace(0.5/WW, 1-0.5/WW, WW, device=device), indexing="ij")
                    uv_p = (torch.stack([gx, gy], dim=0).unsqueeze(0) - torch.stack([fr["vel"][:,0]*0.5, -fr["vel"][:,1]*0.5], dim=1)).clamp(0, 1)
                    pw = F.grid_sample(prev_out.detach(), (uv_p * 2 - 1).permute(0, 2, 3, 1), mode="bilinear", padding_mode="border", align_corners=False)
                    l_rec = l_rec + 0.20 * F.l1_loss(out, pw)
                loss = loss + l_rec / len(bf)
                prev_acc, prev_lat, prev_out = cur_acc.detach(), next_lat, out
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt_g.step(); sched_g.step()
        if step % max(1, s1_steps // 10) == 0 or step == 1:
            print(f"[S1 {step:4d}/{s1_steps}] loss={loss.item():.4f} sc={sc:.2f} tier={tier_name} t={time.time()-t0:.1f}s", flush=True)

    s1_metrics = eval_val()
    print("Stage 1 Val:", json.dumps(s1_metrics), flush=True)

    # Stage 2: Generative Material Synthesis (Teacher + VGG19 Perceptual + Multi-Scale PatchGAN + Faithful Anchor)
    opt_g2 = torch.optim.AdamW(model.parameters(), lr=args.lr * 0.3, weight_decay=1e-4)
    opt_d = torch.optim.AdamW(disc.parameters(), lr=args.lr * 0.25, betas=(0.5, 0.999))
    s2_steps = 4 if args.smoke else args.stage2_steps
    print(f"=== Stage 2: Generative Fine-Tuning ({s2_steps} steps, vgg={perc.enabled}) ===", flush=True)
    for step in range(1, s2_steps + 1):
        sc = float(rng.choice(scales))
        is_gen = rng.random() < 0.65
        style_v = 1.0 if is_gen else 0.0
        bf, tier_c, style_c, tier_name = make_batch(train_items, tier_probs, sc, style_v, args.crop)

        # Forward G over 4-frame sequence
        with torch.amp.autocast(device_type=device.type, dtype=amp_dtype, enabled=use_amp):
            prev_acc, prev_lat, prev_out = None, None, None
            outs, targets, accs = [], [], []
            l_temp = 0.0
            for t_idx, fr in enumerate(bf):
                jx, jy = (halton(t_idx + 1, 2) - 0.5) * 0.75, (halton(t_idx + 1, 3) - 0.5) * 0.75
                lr = downsample_jittered(fr["rgb"], sc, jx, jy)
                cur_acc = model.neural_taau_step(lr, prev_acc, fr["vel"], fr["depth"], fr["mr"], jx, jy, sc)
                out, next_lat = model.forward_frame(
                    cur_acc, fr["gi"], fr["ao"], fr["ssr"], fr["alb"], fr["norm"], fr["mr"],
                    fr["depth"], fr["vel"], fr["rev"], prev_lat, tier_c, style_c,
                    fr["near"], fr["far"], 1.0 if tier_name == "epic" else 0.0,
                )
                tgt = physical_micro_detail_teacher(fr["gt"], fr["mr"], fr["depth"]) if is_gen else fr["gt"]
                outs.append(out); targets.append(tgt); accs.append(cur_acc.detach())
                if prev_out is not None:
                    B, _, HH, WW = out.shape
                    gy, gx = torch.meshgrid(torch.linspace(0.5/HH, 1-0.5/HH, HH, device=device), torch.linspace(0.5/WW, 1-0.5/WW, WW, device=device), indexing="ij")
                    uv_p = (torch.stack([gx, gy], dim=0).unsqueeze(0) - torch.stack([fr["vel"][:,0]*0.5, -fr["vel"][:,1]*0.5], dim=1)).clamp(0, 1)
                    pw = F.grid_sample(prev_out.detach(), (uv_p * 2 - 1).permute(0, 2, 3, 1), mode="bilinear", padding_mode="border", align_corners=False)
                    l_temp = l_temp + F.l1_loss(out, pw) / (len(bf) - 1)
                prev_acc, prev_lat, prev_out = cur_acc.detach(), next_lat, out

        # Update D on last frame for Generative steps
        d_loss_val = 0.0
        if is_gen:
            opt_d.zero_grad(set_to_none=True)
            with torch.amp.autocast(device_type=device.type, dtype=amp_dtype, enabled=use_amp):
                r_preds = disc(targets[-1].detach())
                f_preds = disc(outs[-1].detach())
                ld = sum(F.relu(1.0 - r).mean() + F.relu(1.0 + f).mean() for r, f in zip(r_preds, f_preds, strict=True)) * 0.5
            ld.backward(); opt_d.step()
            d_loss_val = ld.item()

        # Update G
        opt_g2.zero_grad(set_to_none=True)
        with torch.amp.autocast(device_type=device.type, dtype=amp_dtype, enabled=use_amp):
            l_rec = sum(
                (0.55 * charbonnier(o, t) + 0.25 * ssim_loss(o, t) + 0.28 * sobel_loss(o, t) + 0.55 * chroma_loss(o, t) + 0.18 * delta_seam_tv_loss(o, c_acc))
                if is_gen else
                (charbonnier(o, t) + 0.25 * ssim_loss(o, t) + 0.38 * sobel_loss(o, t) + 0.55 * chroma_loss(o, t) + 0.18 * delta_seam_tv_loss(o, c_acc))
                for o, t, c_acc in zip(outs, targets, accs, strict=True)
            ) / len(outs)
            lg = l_rec + 0.25 * l_temp
            if is_gen:
                lp = perc(outs[-1].float(), targets[-1].float())
                adv = -sum(p.mean() for p in disc(outs[-1])) * 0.5
                lg = lg + 0.18 * lp + 0.015 * adv
        lg.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt_g2.step()
        if step % max(1, s2_steps // 10) == 0 or step == 1:
            print(f"[S2 {step:4d}/{s2_steps}] g={lg.item():.4f} d={d_loss_val:.4f} gen={int(is_gen)} sc={sc:.2f} t={time.time()-t0:.1f}s", flush=True)

    s2_metrics = eval_val()
    print("Stage 2 Val:", json.dumps(s2_metrics), flush=True)

    # Export binary + metadata
    n_bytes = save_nds3_bin(Path(args.out_bin), model)
    meta = {
        "magic": "NDS3",
        "version": 1,
        "arch": "4-Layer Shifted-Window Multi-Head Transformer (D=48/64, H=4) + G-Buffer SPADE/FiLM + Neural TAAU",
        "paramCount": PARAM_COUNT,
        "bytes": n_bytes,
        "trainedOn": torch.cuda.get_device_name(0) if device.type == "cuda" else "CPU",
        "trainDomains": len(dom_ids) - len(val_ids),
        "valDomains": len(val_ids),
        "stage1Steps": s1_steps,
        "stage2Steps": s2_steps,
        "vggPerceptual": perc.enabled,
        "metrics": {
            "stage1": s1_metrics,
            "stage2": s2_metrics,
        },
    }
    Path(args.out_meta).write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(f"EXPORTED: {args.out_bin} ({n_bytes} B, {PARAM_COUNT} params)", flush=True)

    if args.parity_dump and val_items:
        model.eval()
        it = val_items[0]
        fr = it["seq"][0]
        with torch.no_grad():
            rgb = torch.from_numpy(fr["rgb"]).unsqueeze(0).to(device)
            gi = torch.from_numpy(fr["gi"]).unsqueeze(0).to(device)
            ao = torch.from_numpy(fr["ao"]).unsqueeze(0).to(device)
            ssr = torch.from_numpy(fr["ssr"]).unsqueeze(0).to(device)
            alb = torch.from_numpy(fr["alb"]).unsqueeze(0).to(device)
            norm = torch.from_numpy(fr["norm"]).unsqueeze(0).to(device)
            mr = torch.from_numpy(fr["mr"]).unsqueeze(0).to(device)
            depth = torch.from_numpy(fr["depth"]).unsqueeze(0).to(device)
            vel = torch.from_numpy(fr["vel"]).unsqueeze(0).to(device)
            rev = torch.from_numpy(fr["rev"]).unsqueeze(0).to(device)
            out_gen, _ = model.forward_frame(
                rgb, gi, ao, ssr, alb, norm, mr, depth, vel, rev, None,
                torch.tensor([it["tier_c"]], device=device),
                torch.tensor([1.0], device=device),
                fr["near"], fr["far"], 1.0 if it["tier"] == "epic" else 0.0,
            )
        p_out = out_gen.squeeze(0).permute(1, 2, 0).cpu().numpy().astype(np.float32)
        np.save(args.parity_dump, p_out)
        print(f"PARITY_DUMP: {args.parity_dump} shape={p_out.shape} tier={it['tier']} id={it['id']} mean={p_out.mean():.4f}", flush=True)


if __name__ == "__main__":
    main()
