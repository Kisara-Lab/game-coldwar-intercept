"""
PyTorch 4-frame BPTT trainer for CDI-nDLSS 2.2 (NDS2 v4, 4,768 params, native FP16).
Exact bit-for-bit forward parity with src/visual/webgpu-cdi-ndlss2.ts:
  - 1/2 + 1/4 res Albedo-Demodulated Temporal RR U-Net with motion-reprojected 4ch latent history
  - Hybrid perceptual loss: Charbonnier L1 + 0.25 * (1 - MS-SSIM) + 0.35 * Sobel + 0.15 * Temporal Warping Loss
  - 2.5x hull weighting on opaque hulls so BOTH EPIC RR and High-WebGPU ("High -> small EPIC") converge strongly
  - Exports exact 8-aligned NDS2 v4 FP16 binary (9,568 B) + meta JSON.
"""
from __future__ import annotations

import json
import math
import struct
import sys
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

CIN = 24
CH = 16
CQ = 24
CSE = 8
COUT = 3
PARAM_COUNT = 4768

OFF = {
    "W_ENC": 0,         "B_ENC": 384,
    "W_R1A_DW": 400,    "B_R1A_DW": 544,
    "W_R1A_PW": 560,    "B_R1A_PW": 816,
    "W_DN_DW": 832,     "B_DN_DW": 976,
    "W_DN_PW": 992,     "B_DN_PW": 1376,
    "W_Q1A_DW": 1400,   "B_Q1A_DW": 1616,
    "W_Q1A_PW": 1640,   "B_Q1A_PW": 2216,
    "W_Q1B_DW": 2240,   "B_Q1B_DW": 2456,
    "W_Q1B_PW": 2480,   "B_Q1B_PW": 3056,
    "W_SE1": 3080,      "B_SE1": 3272,
    "W_SE2": 3280,      "B_SE2": 3472,
    "W_EG": 3496,
    "W_FUSE": 3512,     "B_FUSE": 4152,
    "W_HEAD": 4168,     "B_HEAD": 4424,
    "W_SYNTH1": 4440,   "B_SYNTH1": 4696,
    "W_SYNTH2": 4712,
    "B_TAIL": 4760,
}


def decode_rg11b10(raw_u32: np.ndarray) -> np.ndarray:
    """Decode WebGPU rg11b10ufloat (packed uint32) to float32 [..., 3]."""
    def f11(x: np.ndarray) -> np.ndarray:
        exp = ((x >> 6) & 0x1F).astype(np.int32)
        mant = (x & 0x3F).astype(np.float32)
        val = np.where(
            exp == 0,
            np.ldexp(mant, -20),
            np.where(exp == 31, 0.0, np.ldexp(1.0 + mant / 64.0, exp - 15)),
        )
        return val.astype(np.float32)

    def f10(x: np.ndarray) -> np.ndarray:
        exp = ((x >> 5) & 0x1F).astype(np.int32)
        mant = (x & 0x1F).astype(np.float32)
        val = np.where(
            exp == 0,
            np.ldexp(mant, -19),
            np.where(exp == 31, 0.0, np.ldexp(1.0 + mant / 32.0, exp - 15)),
        )
        return val.astype(np.float32)

    r = f11(raw_u32 & 0x7FF)
    g = f11((raw_u32 >> 11) & 0x7FF)
    b = f10((raw_u32 >> 22) & 0x3FF)
    return np.stack([r, g, b], axis=-1)


def resize_np(arr_hwc: np.ndarray, out_h: int, out_w: int) -> np.ndarray:
    t = torch.from_numpy(arr_hwc).permute(2, 0, 1).unsqueeze(0)
    out = F.interpolate(t, size=(out_h, out_w), mode="bilinear", align_corners=False)
    return out.squeeze(0).permute(1, 2, 0).numpy()


def silu_c(x: torch.Tensor) -> torch.Tensor:
    return F.silu(x.clamp(-10.0, 10.0))


def dw_conv(x: torch.Tensor, w_9c: torch.Tensor, b: torch.Tensor, stride: int = 1, dilation: int = 1) -> torch.Tensor:
    # Spatial-major w_9c [9, C] -> PyTorch depthwise weight [C, 1, 3, 3]
    c = w_9c.shape[1]
    w_pt = w_9c.transpose(0, 1).contiguous().view(c, 1, 3, 3)
    x_pad = F.pad(x, (dilation, dilation, dilation, dilation), mode="replicate")
    return F.conv2d(x_pad, w_pt, b, stride=stride, padding=0, dilation=dilation, groups=c)


class CdiNdlss22Net(nn.Module):
    def __init__(self) -> None:
        super().__init__()
        self.w_enc = nn.Parameter(torch.randn(CH, CIN) * (math.sqrt(2.0 / CIN) * 0.45))
        self.b_enc = nn.Parameter(torch.zeros(CH))

        self.w_r1a_dw = nn.Parameter(torch.randn(9, CH) * 0.05)
        self.b_r1a_dw = nn.Parameter(torch.zeros(CH))
        self.w_r1a_pw = nn.Parameter(torch.randn(CH, CH) * (math.sqrt(2.0 / CH) * 0.45))
        self.b_r1a_pw = nn.Parameter(torch.zeros(CH))

        self.w_dn_dw = nn.Parameter(torch.randn(9, CH) * 0.05)
        self.b_dn_dw = nn.Parameter(torch.zeros(CH))
        self.w_dn_pw = nn.Parameter(torch.randn(CQ, CH) * (math.sqrt(2.0 / CH) * 0.45))
        self.b_dn_pw = nn.Parameter(torch.zeros(CQ))

        self.w_q1a_dw = nn.Parameter(torch.randn(9, CQ) * 0.05)
        self.b_q1a_dw = nn.Parameter(torch.zeros(CQ))
        self.w_q1a_pw = nn.Parameter(torch.randn(CQ, CQ) * (math.sqrt(2.0 / CQ) * 0.45))
        self.b_q1a_pw = nn.Parameter(torch.zeros(CQ))

        self.w_q1b_dw = nn.Parameter(torch.randn(9, CQ) * 0.05)
        self.b_q1b_dw = nn.Parameter(torch.zeros(CQ))
        self.w_q1b_pw = nn.Parameter(torch.randn(CQ, CQ) * (math.sqrt(2.0 / CQ) * 0.18))
        self.b_q1b_pw = nn.Parameter(torch.zeros(CQ))

        self.w_se1 = nn.Parameter(torch.randn(CSE, CQ) * (math.sqrt(2.0 / CQ) * 0.4))
        self.b_se1 = nn.Parameter(torch.zeros(CSE))
        self.w_se2 = nn.Parameter(torch.randn(CQ, CSE) * (math.sqrt(2.0 / CSE) * 0.4))
        self.b_se2 = nn.Parameter(torch.full((CQ,), 0.5))

        self.w_eg = nn.Parameter(torch.zeros(1, CH))
        self.b_eg = nn.Parameter(torch.full((1,), 0.5))

        self.w_fuse = nn.Parameter(torch.randn(CH, CQ + CH) * (math.sqrt(2.0 / (CQ + CH)) * 0.45))
        self.b_fuse = nn.Parameter(torch.zeros(CH))
        self.w_head = nn.Parameter(torch.randn(16, CH) * 0.05)
        self.b_head = nn.Parameter(torch.zeros(16))

        self.w_synth1 = nn.Parameter(torch.randn(16, 16) * (math.sqrt(2.0 / 16) * 0.45))
        self.b_synth1 = nn.Parameter(torch.zeros(16))
        self.w_synth2 = nn.Parameter(torch.randn(COUT, 16) * 0.05)
        self.b_synth2 = nn.Parameter(torch.zeros(COUT))

        with torch.no_grad():
            for dw in (self.w_r1a_dw, self.w_dn_dw, self.w_q1a_dw, self.w_q1b_dw):
                dw[4, :] += 0.75

    def forward_step(
        self,
        direct_lin: torch.Tensor,   # [B, 3, H, W]
        raw_gi_h: torch.Tensor,     # [B, 3, HH, HW]
        raw_ao_h: torch.Tensor,     # [B, 1, HH, HW]
        raw_ssr_h: torch.Tensor,    # [B, 4, HH, HW]
        alb_full: torch.Tensor,     # [B, 3, H, W]
        depth_full: torch.Tensor,   # [B, 1, H, W] raw WebGPU depth [0,1]
        norm_h: torch.Tensor,       # [B, 3, HH, HW] safe unit normal
        mr_full: torch.Tensor,      # [B, 2, H, W]
        vel_h: torch.Tensor,        # [B, 2, HH, HW] NDC velocity
        rev_full: torch.Tensor,     # [B, 1, H, W]
        prev_lat: torch.Tensor | None,
        near_p: float,
        far_p: float,
        reactive: float,
        style_gain: float = 1.0,
    ):
        B, _, H, W = direct_lin.shape
        HH, HW = raw_gi_h.shape[2], raw_gi_h.shape[3]

        # Half-res direct gamma-2.0 box avg
        d_clean = torch.clamp(torch.nan_to_num(direct_lin, nan=0.0, posinf=1.0, neginf=0.0), 0.0, 1.0)
        d_enc = torch.sqrt(d_clean + 1e-10)
        rgb_h = F.avg_pool2d(d_enc, kernel_size=2, stride=2, ceil_mode=True)

        # Half-res depth, mr, albedo
        d_h = F.interpolate(depth_full, size=(HH, HW), mode="nearest")
        denom = torch.clamp(far_p - d_h * (far_p - near_p), min=1e-4)
        view_dist = torch.clamp((near_p * far_p) / denom, 0.0, far_p)
        norm_d_h = torch.where(d_h < 0.9999, torch.clamp(torch.log2(1.0 + view_dist) / 14.0, 0.0, 1.0), torch.ones_like(d_h))
        alb_h = F.interpolate(alb_full, size=(HH, HW), mode="bilinear", align_corners=False)
        mr_h = F.interpolate(mr_full, size=(HH, HW), mode="nearest")

        # Motion-reprojected 4ch temporal latent history
        if prev_lat is None:
            reproj_lat = torch.zeros((B, 4, HH, HW), device=direct_lin.device, dtype=direct_lin.dtype)
        else:
            gy, gx = torch.meshgrid(
                torch.linspace(0.5 / HH, 1.0 - 0.5 / HH, HH, device=direct_lin.device),
                torch.linspace(0.5 / HW, 1.0 - 0.5 / HW, HW, device=direct_lin.device),
                indexing="ij",
            )
            base_uv = torch.stack([gx, gy], dim=0).unsqueeze(0).expand(B, -1, -1, -1)
            flow_uv = torch.stack([vel_h[:, 0] * 0.5, -vel_h[:, 1] * 0.5], dim=1)
            uv_prev = base_uv - flow_uv
            in_bounds = ((uv_prev[:, 0:1] >= 0.0) & (uv_prev[:, 0:1] <= 1.0) & (uv_prev[:, 1:2] >= 0.0) & (uv_prev[:, 1:2] <= 1.0)).float()
            grid = uv_prev.permute(0, 2, 3, 1) * 2.0 - 1.0
            reproj_lat = F.grid_sample(prev_lat, grid, mode="bilinear", padding_mode="border", align_corners=False) * in_bounds

        enc_in = torch.cat([
            rgb_h,
            raw_gi_h.clamp(0.0, 3.0),
            raw_ao_h.clamp(0.0, 1.0),
            raw_ssr_h.clamp(0.0, 4.0),
            alb_h.clamp(0.0, 1.0),
            norm_d_h,
            norm_h,
            mr_h.clamp(0.0, 1.0),
            reproj_lat.clamp(-1.0, 1.0),
        ], dim=1)

        h0 = silu_c(F.conv2d(enc_in, self.w_enc[:, :, None, None], self.b_enc))
        r1a_dw = dw_conv(h0, self.w_r1a_dw, self.b_r1a_dw, 1, 1)
        h1 = silu_c(F.conv2d(r1a_dw, self.w_r1a_pw[:, :, None, None], self.b_r1a_pw))

        dn_dw = dw_conv(h1, self.w_dn_dw, self.b_dn_dw, 2, 1)
        q0 = silu_c(F.conv2d(dn_dw, self.w_dn_pw[:, :, None, None], self.b_dn_pw))

        q1a_dw = dw_conv(q0, self.w_q1a_dw, self.b_q1a_dw, 1, 1)
        q1a = silu_c(F.conv2d(q1a_dw, self.w_q1a_pw[:, :, None, None], self.b_q1a_pw))
        q1b_dw = dw_conv(q1a, self.w_q1b_dw, self.b_q1b_dw, 1, 2)
        q1 = q0 + F.conv2d(q1b_dw, self.w_q1b_pw[:, :, None, None], self.b_q1b_pw)

        gap = q1.mean(dim=(2, 3))
        se_h = F.silu((gap @ self.w_se1.t() + self.b_se1).clamp(-14.0, 14.0))
        se_s = torch.sigmoid((se_h @ self.w_se2.t() + self.b_se2).clamp(-14.0, 14.0))
        q_gated = q1 * se_s[:, :, None, None]

        q_up = F.interpolate(q_gated, size=(HH, HW), mode="bilinear", align_corners=False)
        fused = silu_c(F.conv2d(torch.cat([q_up, h1], dim=1), self.w_fuse[:, :, None, None], self.b_fuse))
        eg = torch.sigmoid((F.conv2d(fused, self.w_eg[:, :, None, None], self.b_eg)).clamp(-14.0, 14.0))
        fused = fused * eg

        head = F.conv2d(fused, self.w_head[:, :, None, None], self.b_head)
        # Mirror WGSL 5-tap Karis/neighborhood SSR firefly clamp in UP_FUSE
        sc = raw_ssr_h.clamp(0.0, 3.0)
        sp = F.pad(sc, (1, 1, 1, 1), mode="replicate")
        s_avg = (sc * 0.28 + (sp[:, :, 1:-1, :-2] + sp[:, :, 1:-1, 2:] + sp[:, :, :-2, 1:-1] + sp[:, :, 2:, 1:-1]) * 0.18)
        s_lum_c = sc[:, 0:1] * 0.2126 + sc[:, 1:2] * 0.7152 + sc[:, 2:3] * 0.0722
        s_lum_avg = s_avg[:, 0:1] * 0.2126 + s_avg[:, 1:2] * 0.7152 + s_avg[:, 2:3] * 0.0722
        ssr_sup = (1.0 - ((s_lum_c - (s_lum_avg + 0.18)) / 0.37).clamp(0.0, 1.0))
        ssr_filt = s_avg + (sc - s_avg) * (ssr_sup * 0.45)
        ssr_wt = ((ssr_filt[:, 3:4] - 0.18) / 0.47).clamp(0.0, 1.0) * (1.0 - ((sc[:, 3:4] - s_avg[:, 3:4]).abs() - 0.25).clamp(0.0, 0.50) / 0.50)
        ssr_clean_rgb = ssr_filt[:, 0:3]
        ssr_clean_a = ssr_filt[:, 3:4] * ssr_wt

        rr_gi = (raw_gi_h.clamp(0.0, 2.5) + torch.tanh(head[:, 0:3].clamp(-6.0, 6.0)) * 1.0).clamp(0.0, 2.5)
        rr_ao = (raw_ao_h.clamp(0.55, 1.0) + torch.tanh(head[:, 3:4].clamp(-6.0, 6.0)) * 0.45).clamp(0.55, 1.0)
        rr_ssr_rgb = (ssr_clean_rgb + torch.tanh(head[:, 4:7].clamp(-6.0, 6.0)) * 0.85).clamp(0.0, 4.0)
        rr_ssr_w = (ssr_clean_a * 0.36 * torch.sigmoid((head[:, 7:8] + 0.4).clamp(-14.0, 14.0))).clamp(0.0, 0.45)
        guide = torch.tanh(head[:, 8:12].clamp(-6.0, 6.0))
        next_lat = torch.tanh(head[:, 12:16].clamp(-6.0, 6.0))

        # Upsample compact RR textures to full-res
        rr_gi_f = F.interpolate(rr_gi, size=(H, W), mode="bilinear", align_corners=False)
        rr_ao_f = F.interpolate(rr_ao, size=(H, W), mode="bilinear", align_corners=False)
        rr_ssr_rgb_f = F.interpolate(rr_ssr_rgb, size=(H, W), mode="bilinear", align_corners=False)
        rr_ssr_w_f = F.interpolate(rr_ssr_w, size=(H, W), mode="bilinear", align_corners=False)
        guide_f = F.interpolate(guide, size=(H, W), mode="bilinear", align_corners=False)

        # Physical Albedo Remodulation on opaque hulls
        is_hull = 1.0 - torch.clamp((depth_full - 0.9985) / (0.9998 - 0.9985), 0.0, 1.0)
        ao_mix = 1.0 + (rr_ao_f - 1.0) * is_hull
        gi1 = alb_full.clamp(0.0, 1.0) * rr_gi_f.clamp(0.0, 2.5)
        gi_b = (gi1 + alb_full.clamp(0.0, 1.0) * gi1 * 0.45) * is_hull
        remod = torch.clamp(direct_lin, min=0.0) * ao_mix + gi_b
        remod = remod * (1.0 - rr_ssr_w_f * is_hull) + rr_ssr_rgb_f.clamp(0.0, 12.0) * (rr_ssr_w_f * is_hull)
        remod_enc = torch.sqrt(torch.clamp(remod, 0.0, 1.0) + 1e-10)

        # Detail & edges from clean direct input
        d_pad = F.pad(d_enc, (1, 1, 1, 1), mode="replicate")
        mean9 = F.avg_pool2d(d_pad, 3, stride=1)
        detail = d_enc - mean9
        luma = d_enc[:, 0:1] * 0.2126 + d_enc[:, 1:2] * 0.7152 + d_enc[:, 2:3] * 0.0722
        lp = F.pad(luma, (1, 1, 1, 1), mode="replicate")
        edge_x = (lp[:, :, 1:-1, 2:] - lp[:, :, 1:-1, :-2]) * 0.5
        edge_y = (lp[:, :, 2:, 1:-1] - lp[:, :, :-2, 1:-1]) * 0.5

        ssr_lum = (rr_ssr_rgb_f[:, 0:1] * 0.2126 + rr_ssr_rgb_f[:, 1:2] * 0.7152 + rr_ssr_rgb_f[:, 2:3] * 0.0722).clamp(0.0, 4.0) * 0.25
        rough_f = mr_full[:, 0:1].clamp(0.04, 1.0)

        syn_in = torch.cat([guide_f, is_hull, rr_ao_f, ssr_lum, rough_f, remod_enc, detail, edge_x, edge_y], dim=1)
        h_s1 = silu_c(F.conv2d(syn_in, self.w_synth1[:, :, None, None], self.b_synth1))
        acc = F.conv2d(h_s1, self.w_synth2[:, :, None, None], self.b_synth2)

        mask = 1.0 + (rev_full.clamp(0.25, 1.0) - 1.0) * reactive
        delta = torch.tanh(acc.clamp(-6.0, 6.0)) * (0.55 * style_gain * mask)
        out_enc = (remod_enc + delta).clamp(0.0, 1.0)
        return out_enc, next_lat, is_hull, remod_enc

    def pack_nds2_v4(self) -> np.ndarray:
        flat = np.zeros(PARAM_COUNT, dtype=np.float32)
        mapping = {
            "W_ENC": self.w_enc, "B_ENC": self.b_enc,
            "W_R1A_DW": self.w_r1a_dw, "B_R1A_DW": self.b_r1a_dw,
            "W_R1A_PW": self.w_r1a_pw, "B_R1A_PW": self.b_r1a_pw,
            "W_DN_DW": self.w_dn_dw, "B_DN_DW": self.b_dn_dw,
            "W_DN_PW": self.w_dn_pw, "B_DN_PW": self.b_dn_pw,
            "W_Q1A_DW": self.w_q1a_dw, "B_Q1A_DW": self.b_q1a_dw,
            "W_Q1A_PW": self.w_q1a_pw, "B_Q1A_PW": self.b_q1a_pw,
            "W_Q1B_DW": self.w_q1b_dw, "B_Q1B_DW": self.b_q1b_dw,
            "W_Q1B_PW": self.w_q1b_pw, "B_Q1B_PW": self.b_q1b_pw,
            "W_SE1": self.w_se1, "B_SE1": self.b_se1,
            "W_SE2": self.w_se2, "B_SE2": self.b_se2,
            "W_EG": self.w_eg,
            "W_FUSE": self.w_fuse, "B_FUSE": self.b_fuse,
            "W_HEAD": self.w_head, "B_HEAD": self.b_head,
            "W_SYNTH1": self.w_synth1, "B_SYNTH1": self.b_synth1,
            "W_SYNTH2": self.w_synth2,
        }
        for k, tensor in mapping.items():
            v = tensor.detach().cpu().numpy().ravel()
            off = OFF[k]
            flat[off:off + v.size] = v
        flat[OFF["B_TAIL"] + 0] = float(self.b_eg.detach().cpu().numpy()[0])
        b2 = self.b_synth2.detach().cpu().numpy()
        flat[OFF["B_TAIL"] + 1] = float(b2[0])
        flat[OFF["B_TAIL"] + 2] = float(b2[1])
        flat[OFF["B_TAIL"] + 3] = float(b2[2])
        return flat


def save_nds2_v4(path: Path, model: CdiNdlss22Net) -> int:
    flat = model.pack_nds2_v4()
    header = struct.pack("<4sHHHHHHI12s", b"NDS2", 4, CIN, CH, CQ, CSE, COUT, PARAM_COUNT, b"\x00" * 12)
    payload = np.clip(flat, -65504.0, 65504.0).astype(np.float16).tobytes()
    with open(path, "wb") as f:
        f.write(header)
        f.write(payload)
    return len(header) + len(payload)


def ssim_loss(x: torch.Tensor, y: torch.Tensor) -> torch.Tensor:
    c1, c2 = 0.01 ** 2, 0.03 ** 2
    mu_x = F.avg_pool2d(x, 3, 1, 1)
    mu_y = F.avg_pool2d(y, 3, 1, 1)
    sig_x = F.avg_pool2d(x * x, 3, 1, 1) - mu_x * mu_x
    sig_y = F.avg_pool2d(y * y, 3, 1, 1) - mu_y * mu_y
    sig_xy = F.avg_pool2d(x * y, 3, 1, 1) - mu_x * mu_y
    ssim = ((2 * mu_x * mu_y + c1) * (2 * sig_xy + c2)) / ((mu_x * mu_x + mu_y * mu_y + c1) * (sig_x + sig_y + c2) + 1e-8)
    return (1.0 - ssim).clamp(0.0, 2.0).mean()


def ms_ssim_surrogate(x: torch.Tensor, y: torch.Tensor) -> torch.Tensor:
    l0 = ssim_loss(x, y)
    x1, y1 = F.avg_pool2d(x, 2), F.avg_pool2d(y, 2)
    l1 = ssim_loss(x1, y1)
    x2, y2 = F.avg_pool2d(x1, 2), F.avg_pool2d(y1, 2)
    l2 = ssim_loss(x2, y2)
    return 0.5 * l0 + 0.3 * l1 + 0.2 * l2


def sobel_loss(pred: torch.Tensor, gt: torch.Tensor, w: torch.Tensor) -> torch.Tensor:
    lp = pred[:, 0:1] * 0.2126 + pred[:, 1:2] * 0.7152 + pred[:, 2:3] * 0.0722
    lg = gt[:, 0:1] * 0.2126 + gt[:, 1:2] * 0.7152 + gt[:, 2:3] * 0.0722
    pp = F.pad(lp, (1, 1, 1, 1), mode="replicate")
    pg = F.pad(lg, (1, 1, 1, 1), mode="replicate")
    px = (pp[:, :, 1:-1, 2:] - pp[:, :, 1:-1, :-2]) * 0.5
    py = (pp[:, :, 2:, 1:-1] - pp[:, :, :-2, 1:-1]) * 0.5
    gx = (pg[:, :, 1:-1, 2:] - pg[:, :, 1:-1, :-2]) * 0.5
    gy = (pg[:, :, 2:, 1:-1] - pg[:, :, :-2, 1:-1]) * 0.5
    return (((px - gx).abs() + (py - gy).abs()) * 0.5 * w).sum() / (w.sum() + 1e-8)


def load_seq_frame(dir_p: Path, prefix: str, t: int, H: int, W: int, meta_f: dict, is_epic: bool):
    HH, HW = (H + 1) // 2, (W + 1) // 2
    f16_hwc = lambda name, w=W, h=H: np.nan_to_num(
        np.fromfile(dir_p / name, dtype=np.float16).reshape(h, w, 4).astype(np.float32), nan=0.0, posinf=1.0, neginf=0.0
    )
    rgb = f16_hwc(f"{prefix}_rgb_t{t}.bin")[..., :3]
    depth = np.nan_to_num(np.fromfile(dir_p / f"{prefix}_depth_t{t}.bin", dtype=np.float32).reshape(H, W), nan=1.0)
    norm_raw = f16_hwc(f"{prefix}_normal_t{t}.bin")[..., :3]
    nlen = np.linalg.norm(norm_raw, axis=-1, keepdims=True)
    norm = np.where(nlen > 1e-4, norm_raw / np.maximum(nlen, 1e-4), 0.0)
    norm_h = resize_np(norm, HH, HW)
    mr = f16_hwc(f"{prefix}_mr_t{t}.bin")[..., :2]
    alb = np.clip(f16_hwc(f"{prefix}_alb_t{t}.bin")[..., :3], 0.0, 1.0)

    vw = meta_f.get("epicVelW" if is_epic else "highVelW", W)
    vh = meta_f.get("epicVelH" if is_epic else "highVelH", H)
    vel = f16_hwc(f"{prefix}_vel_t{t}.bin", vw, vh)[..., :2]
    vel_h = resize_np(vel, HH, HW) if (vw != HW or vh != HH) else vel

    gw = meta_f.get("epicGiW" if is_epic else "highGiW", HW)
    gh = meta_f.get("epicGiH" if is_epic else "highGiH", HH)
    gi_fmt = meta_f.get("epicGiFmt" if is_epic else "highGiFmt", "rg11b10ufloat")
    if gi_fmt == "rg11b10ufloat":
        gi = decode_rg11b10(np.fromfile(dir_p / f"{prefix}_gi_t{t}.bin", dtype=np.uint32).reshape(gh, gw))
    else:
        gi = f16_hwc(f"{prefix}_gi_t{t}.bin", gw, gh)[..., :3]
    gi_h = np.clip(resize_np(gi, HH, HW) if (gw != HW or gh != HH) else gi, 0.0, 3.0)

    aw = meta_f.get("epicAoW" if is_epic else "highAoW", HW)
    ah = meta_f.get("epicAoH" if is_epic else "highAoH", HH)
    ao = np.fromfile(dir_p / f"{prefix}_ao_t{t}.bin", dtype=np.uint8).reshape(ah, aw, 1).astype(np.float32) / 255.0
    ao_h = np.clip(resize_np(ao, HH, HW) if (aw != HW or ah != HH) else ao, 0.0, 1.0)

    sw = meta_f.get("epicSsrW" if is_epic else "highSsrW", HW)
    sh = meta_f.get("epicSsrH" if is_epic else "highSsrH", HH)
    ssr_raw = f16_hwc(f"{prefix}_ssr_t{t}.bin", sw, sh)
    ssr_h = np.clip(resize_np(ssr_raw, HH, HW) if (sw != HW or sh != HH) else ssr_raw, 0.0, 6.0)

    rev = np.ones((H, W, 1), dtype=np.float32)
    rev_path = dir_p / f"{prefix}_rev_t{t}.bin"
    if is_epic and meta_f.get("hasEpicRev") and rev_path.exists():
        rr = np.fromfile(rev_path, dtype=np.uint8)
        if rr.size == H * W * 4:
            rev = np.clip(rr.reshape(H, W, 4)[..., 0:1].astype(np.float32) / 255.0, 0.25, 1.0)
        elif rr.size == H * W:
            rev = np.clip(rr.reshape(H, W, 1).astype(np.float32) / 255.0, 0.25, 1.0)

    to_t = lambda a: torch.from_numpy(a.astype(np.float32)).permute(2, 0, 1)
    return {
        "rgb": to_t(rgb),
        "depth": torch.from_numpy(depth).unsqueeze(0),
        "norm_h": to_t(norm_h),
        "mr": to_t(mr),
        "alb": to_t(alb),
        "vel_h": to_t(vel_h),
        "gi_h": to_t(gi_h),
        "ao_h": to_t(ao_h),
        "ssr_h": to_t(ssr_h),
        "rev": to_t(rev),
        "near": float(meta_f["near"]),
        "far": float(meta_f["far"]),
    }


def psnr_t(pred: torch.Tensor, gt: torch.Tensor) -> float:
    mse = float(torch.mean((pred.clamp(0.0, 1.0) - gt.clamp(0.0, 1.0)) ** 2).item())
    return 99.0 if mse < 1e-10 else 10.0 * math.log10(1.0 / mse)


def eval_split(model: CdiNdlss22Net, items: list[dict], device: torch.device):
    model.eval()
    e_raw, e_rr, h_raw, h_rr, ssims, t_maes = [], [], [], [], [], []
    with torch.no_grad():
        for dom in items:
            lat_e, lat_h = None, None
            prev_out_e = None
            for t in range(len(dom["gt"])):
                gt = dom["gt"][t].unsqueeze(0).to(device)
                ef = {k: (v.unsqueeze(0).to(device) if isinstance(v, torch.Tensor) else v) for k, v in dom["epic"][t].items()}
                out_e, lat_e, _, rem_e = model.forward_step(
                    ef["rgb"], ef["gi_h"], ef["ao_h"], ef["ssr_h"], ef["alb"], ef["depth"],
                    ef["norm_h"], ef["mr"], ef["vel_h"], ef["rev"], lat_e, ef["near"], ef["far"], 1.0, 1.0,
                )
                d_e = torch.sqrt(ef["rgb"].clamp(0.0, 1.0) + 1e-10)
                e_raw.append(psnr_t(d_e, gt))
                e_rr.append(psnr_t(out_e, gt))
                ssims.append(1.0 - float(ms_ssim_surrogate(out_e, gt).item()))
                if prev_out_e is not None:
                    t_maes.append(float((out_e - prev_out_e).abs().mean().item()))
                prev_out_e = out_e

                hf = {k: (v.unsqueeze(0).to(device) if isinstance(v, torch.Tensor) else v) for k, v in dom["high"][t].items()}
                out_h, lat_h, _, _ = model.forward_step(
                    hf["rgb"], hf["gi_h"], hf["ao_h"], hf["ssr_h"], hf["alb"], hf["depth"],
                    hf["norm_h"], hf["mr"], hf["vel_h"], hf["rev"], lat_h, hf["near"], hf["far"], 0.0, 1.0,
                )
                d_h = torch.sqrt(hf["rgb"].clamp(0.0, 1.0) + 1e-10)
                h_raw.append(psnr_t(d_h, gt))
                h_rr.append(psnr_t(out_h, gt))
    model.train()
    return {
        "epicRawPsnr": float(np.mean(e_raw)),
        "epicRrPsnr": float(np.mean(e_rr)),
        "highRawPsnr": float(np.mean(h_raw)),
        "highRrPsnr": float(np.mean(h_rr)),
        "valMsSsim": float(np.mean(ssims)),
        "temporalMae": float(np.mean(t_maes)) if t_maes else 0.0,
    }


def main():
    dataset_dir = Path(sys.argv[1])
    out_dir = Path(sys.argv[2])
    out_dir.mkdir(parents=True, exist_ok=True)
    steps = int(sys.argv[3]) if len(sys.argv) > 3 else 480
    batch_size = int(sys.argv[4]) if len(sys.argv) > 4 else 8
    patch = int(sys.argv[5]) if len(sys.argv) > 5 else 96
    lr_max = float(sys.argv[6]) if len(sys.argv) > 6 else 2.5e-3
    seed = int(sys.argv[7]) if len(sys.argv) > 7 else 2026

    torch.manual_seed(seed)
    np.random.seed(seed)
    device = torch.device("cpu")
    manifest = json.loads((dataset_dir / "manifest.json").read_text())
    H, W = manifest["height"], manifest["width"]
    seq_len = manifest["seqFrames"]

    all_items = []
    for dom in manifest["domains"]:
        dd = dataset_dir / dom["id"]
        gt_seq = [
            torch.from_numpy(np.sqrt(np.clip(np.nan_to_num(
                np.fromfile(dd / f"gt_rgb_t{t}.bin", dtype=np.float16).reshape(H, W, 4)[..., :3].astype(np.float32),
                nan=0.0, posinf=1.0, neginf=0.0,
            ), 0.0, 1.0))).permute(2, 0, 1)
            for t in range(seq_len)
        ]
        epic_seq = [load_seq_frame(dd, "epic", t, H, W, dom["frames"][t], True) for t in range(seq_len)]
        high_seq = [load_seq_frame(dd, "high", t, H, W, dom["frames"][t], False) for t in range(seq_len)]
        all_items.append({"id": dom["id"], "gt": gt_seq, "epic": epic_seq, "high": high_seq})

    val_ids = {"03_golden_masts", "10_f14a_chase"}
    train_items = [x for x in all_items if x["id"] not in val_ids]
    val_items = [x for x in all_items if x["id"] in val_ids]

    model = CdiNdlss22Net().to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=lr_max, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=steps, eta_min=lr_max * 0.08)

    init_v = eval_split(model, val_items, device)
    print(f"CDI-nDLSS 2.2 RR NDS2 v4 ({PARAM_COUNT} params) INIT VAL:", json.dumps({k: round(v, 4) for k, v in init_v.items()}), flush=True)

    best_score, best_state, best_val = -1e9, None, init_v
    rng = np.random.default_rng(seed)
    t0 = time.time()
    hp = patch // 2

    for step in range(1, steps + 1):
        opt.zero_grad(set_to_none=True)
        chosen = [train_items[int(rng.integers(0, len(train_items)))] for _ in range(batch_size)]
        ys = [int(rng.integers(0, (H - patch) // 2 + 1)) * 2 for _ in range(batch_size)]
        xs = [int(rng.integers(0, (W - patch) // 2 + 1)) * 2 for _ in range(batch_size)]
        is_high_flags = [bi >= int(round(batch_size * 0.60)) for bi in range(batch_size)]

        lats = [None] * batch_size
        prev_preds = [None] * batch_size
        prev_gts = [None] * batch_size
        total_loss = torch.tensor(0.0, device=device)

        for t in range(seq_len):
            rgb_b, gi_b, ao_b, ssr_b, alb_b, d_b, n_b, mr_b, v_b, r_b, gt_b = [], [], [], [], [], [], [], [], [], [], []
            for bi in range(batch_size):
                dom = chosen[bi]
                y, x = ys[bi], xs[bi]
                hy, hx = y // 2, x // 2
                fr = dom["high"][t] if is_high_flags[bi] else dom["epic"][t]
                rgb_b.append(fr["rgb"][:, y:y + patch, x:x + patch])
                gi_b.append(fr["gi_h"][:, hy:hy + hp, hx:hx + hp])
                ao_b.append(fr["ao_h"][:, hy:hy + hp, hx:hx + hp])
                ssr_b.append(fr["ssr_h"][:, hy:hy + hp, hx:hx + hp])
                alb_b.append(fr["alb"][:, y:y + patch, x:x + patch])
                d_b.append(fr["depth"][:, y:y + patch, x:x + patch])
                n_b.append(fr["norm_h"][:, hy:hy + hp, hx:hx + hp])
                mr_b.append(fr["mr"][:, y:y + patch, x:x + patch])
                v_b.append(fr["vel_h"][:, hy:hy + hp, hx:hx + hp])
                r_b.append(fr["rev"][:, y:y + patch, x:x + patch])
                gt_b.append(dom["gt"][t][:, y:y + patch, x:x + patch])

            rgb_t = torch.stack(rgb_b); gi_t = torch.stack(gi_b); ao_t = torch.stack(ao_b); ssr_t = torch.stack(ssr_b)
            alb_t = torch.stack(alb_b); d_t = torch.stack(d_b); n_t = torch.stack(n_b); mr_t = torch.stack(mr_b)
            v_t = torch.stack(v_b); r_t = torch.stack(r_b); gt_t = torch.stack(gt_b)
            lat_in = None if t == 0 else torch.stack(lats)
            react = 0.0 if all(is_high_flags) else 0.7

            pred, next_lat, is_hull, _ = model.forward_step(
                rgb_t, gi_t, ao_t, ssr_t, alb_t, d_t, n_t, mr_t, v_t, r_t,
                lat_in, chosen[0]["epic"][t]["near"], chosen[0]["epic"][t]["far"], react, 1.0,
            )

            # Weight opaque hulls 2.5x higher so RR lighting & High->EPIC converge strongly while keeping ocean crisp
            w = 0.8 + 2.2 * is_hull
            # Target GT everywhere for EPIC; for High, target GT on hulls & keep crisp direct on sky/ocean
            hi_mask = torch.tensor([1.0 if f else 0.0 for f in is_high_flags]).view(batch_size, 1, 1, 1)
            dir_enc = torch.sqrt(rgb_t.clamp(0.0, 1.0) + 1e-10)
            target = (1.0 - hi_mask) * gt_t + hi_mask * (is_hull * gt_t + (1.0 - is_hull) * dir_enc)

            charb = (torch.sqrt((pred - target) ** 2 + 1e-6) * w).sum() / (w.sum() * 3.0 + 1e-8)
            ms = ms_ssim_surrogate(pred, target)
            sob = sobel_loss(pred, target, w)
            step_loss = charb + 0.25 * ms + 0.35 * sob

            if t > 0:
                prev_p = torch.stack(prev_preds)
                prev_g = torch.stack(prev_gts)
                # Temporal consistency penalizes flicker relative to GT frame delta
                t_diff = ((pred - prev_p) - (target - prev_g)).abs()
                step_loss = step_loss + 0.15 * t_diff.mean()

            total_loss = total_loss + step_loss / float(seq_len)
            lats = [next_lat[bi] for bi in range(batch_size)]
            prev_preds = [pred[bi] for bi in range(batch_size)]
            prev_gts = [target[bi] for bi in range(batch_size)]

        total_loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
        opt.step()
        sched.step()

        if step == 1 or step % 40 == 0 or step == steps:
            vm = eval_split(model, val_items, device)
            score = 0.60 * vm["epicRrPsnr"] + 0.40 * vm["highRrPsnr"] + 8.0 * vm["valMsSsim"] - 25.0 * vm["temporalMae"]
            if score > best_score:
                best_score = score
                best_val = vm
                best_state = {k: v.detach().clone() for k, v in model.state_dict().items()}
                save_nds2_v4(out_dir / "cdi-ndlss2-f16.bin", model)
            print(
                f"step {step:4d}/{steps} | loss={total_loss.item():.4f} | "
                f"valEpic={vm['epicRrPsnr']:.3f}dB (raw={vm['epicRawPsnr']:.3f}) | "
                f"valHigh={vm['highRrPsnr']:.3f}dB (raw={vm['highRawPsnr']:.3f}) | "
                f"msSsim={vm['valMsSsim']:.4f} tMae={vm['temporalMae']:.4f} | {time.time() - t0:.1f}s",
                flush=True,
            )

    if best_state is not None:
        model.load_state_dict(best_state)
    bbytes = save_nds2_v4(out_dir / "cdi-ndlss2-f16.bin", model)
    meta = {
        "version": 4,
        "magic": "NDS2",
        "arch": "half-quarter-albedo-temporal-rr-f16",
        "paramCount": PARAM_COUNT,
        "bytes": bbytes,
        "trainSteps": steps,
        "batchSize": batch_size,
        "patchSize": patch,
        "seqFrames": seq_len,
        "trainDomains": [x["id"] for x in train_items],
        "valDomains": [x["id"] for x in val_items],
        "metrics": {
            "valRawPsnrDb": round(best_val["epicRawPsnr"], 3),
            "valV2PsnrDb": round(best_val["epicRrPsnr"], 3),
            "gainVsRawDb": round(best_val["epicRrPsnr"] - best_val["epicRawPsnr"], 3),
            "valV2MsSsim": round(best_val["valMsSsim"], 4),
            "highRawPsnrDb": round(best_val["highRawPsnr"], 3),
            "highToEpicPsnrDb": round(best_val["highRrPsnr"], 3),
            "highGainDb": round(best_val["highRrPsnr"] - best_val["highRawPsnr"], 3),
            "temporalConsistencyMae": round(best_val["temporalMae"], 5),
        },
    }
    (out_dir / "cdi-ndlss2-meta.json").write_text(json.dumps(meta, indent=2))
    print("DONE BEST:", json.dumps(meta, indent=2), flush=True)


if __name__ == "__main__":
    main()
