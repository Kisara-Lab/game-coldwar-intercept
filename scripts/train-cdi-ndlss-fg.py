"""
PyTorch differentiable bidirectional-warp trainer for CDI-nDLSS 2.2-C Neural MFG (NFG1 v1, 1,600 params, FP16).
Trains on exact 5-frame quintuplets (F_0, F_0.25, F_0.5, F_0.75, F_1.0) across ALL 3 phases t in {0.25, 0.50, 0.75}!
Loss: Charbonnier L1 + 0.25 * (1 - MS-SSIM) + 0.35 * Sobel.
Exports public/models/cdi-ndlss-fg-f16.bin (3,232 B) + meta JSON.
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

PARAM_COUNT = 1600
OFF = {
    "W_ENC": 0,     "B_ENC": 256,
    "W_D1_DW": 272, "B_D1_DW": 416, "W_D1_PW": 432, "B_D1_PW": 688,
    "W_D2_DW": 704, "B_D2_DW": 848, "W_D2_PW": 864, "B_D2_PW": 1120,
    "W_FLOW": 1136, "B_FLOW": 1264,
    "W_SYN1": 1272, "B_SYN1": 1528,
    "W_SYN2": 1544, "B_SYN2": 1592,
}


def silu_c(x: torch.Tensor) -> torch.Tensor:
    return F.silu(x.clamp(-10.0, 10.0))


def dw_conv(x: torch.Tensor, w_9c: torch.Tensor, b: torch.Tensor, dilation: int = 1) -> torch.Tensor:
    c = w_9c.shape[1]
    w_pt = w_9c.transpose(0, 1).contiguous().view(c, 1, 3, 3)
    return F.conv2d(F.pad(x, (dilation, dilation, dilation, dilation), mode="replicate"), w_pt, b, dilation=dilation, groups=c)


def ssim_loss(x: torch.Tensor, y: torch.Tensor) -> torch.Tensor:
    c1, c2 = 0.01 ** 2, 0.03 ** 2
    mx, my = F.avg_pool2d(x, 3, 1, 1), F.avg_pool2d(y, 3, 1, 1)
    sx = F.avg_pool2d(x * x, 3, 1, 1) - mx * mx
    sy = F.avg_pool2d(y * y, 3, 1, 1) - my * my
    sxy = F.avg_pool2d(x * y, 3, 1, 1) - mx * my
    s = ((2 * mx * my + c1) * (2 * sxy + c2)) / ((mx * mx + my * my + c1) * (sx + sy + c2) + 1e-8)
    return (1.0 - s).clamp(0.0, 2.0).mean()


def sobel_loss(pred: torch.Tensor, gt: torch.Tensor) -> torch.Tensor:
    lp = pred[:, 0:1] * 0.2126 + pred[:, 1:2] * 0.7152 + pred[:, 2:3] * 0.0722
    lg = gt[:, 0:1] * 0.2126 + gt[:, 1:2] * 0.7152 + gt[:, 2:3] * 0.0722
    pp, pg = F.pad(lp, (1, 1, 1, 1), mode="replicate"), F.pad(lg, (1, 1, 1, 1), mode="replicate")
    px, py = (pp[:, :, 1:-1, 2:] - pp[:, :, 1:-1, :-2]) * 0.5, (pp[:, :, 2:, 1:-1] - pp[:, :, :-2, 1:-1]) * 0.5
    gx, gy = (pg[:, :, 1:-1, 2:] - pg[:, :, 1:-1, :-2]) * 0.5, (pg[:, :, 2:, 1:-1] - pg[:, :, :-2, 1:-1]) * 0.5
    return ((px - gx).abs() + (py - gy).abs()).mean() * 0.5


class Nfg1Net(nn.Module):
    def __init__(self) -> None:
        super().__init__()
        self.w_enc = nn.Parameter(torch.randn(16, 16) * 0.25)
        self.b_enc = nn.Parameter(torch.zeros(16))
        self.w_d1_dw = nn.Parameter(torch.randn(9, 16) * 0.05)
        self.b_d1_dw = nn.Parameter(torch.zeros(16))
        self.w_d1_pw = nn.Parameter(torch.randn(16, 16) * 0.25)
        self.b_d1_pw = nn.Parameter(torch.zeros(16))
        self.w_d2_dw = nn.Parameter(torch.randn(9, 16) * 0.05)
        self.b_d2_dw = nn.Parameter(torch.zeros(16))
        self.w_d2_pw = nn.Parameter(torch.randn(16, 16) * 0.12)
        self.b_d2_pw = nn.Parameter(torch.zeros(16))
        self.w_flow = nn.Parameter(torch.randn(8, 16) * 0.05)
        self.b_flow = nn.Parameter(torch.zeros(8))
        self.w_syn1 = nn.Parameter(torch.randn(16, 16) * 0.25)
        self.b_syn1 = nn.Parameter(torch.zeros(16))
        self.w_syn2 = nn.Parameter(torch.randn(3, 16) * 0.05)
        self.b_syn2 = nn.Parameter(torch.zeros(3))
        with torch.no_grad():
            self.w_d1_dw[4, :] += 0.75
            self.w_d2_dw[4, :] += 0.75

    def predict_flow(self, p_lin: torch.Tensor, c_lin: torch.Tensor, vel_f: torch.Tensor, d0: torch.Tensor, d1: torch.Tensor):
        B, _, H, W = p_lin.shape
        HH, HW = max(1, (H + 1) // 2), max(1, (W + 1) // 2)
        pc = torch.sqrt(p_lin.clamp(0.0, 1.0) + 1e-10)
        cc = torch.sqrt(c_lin.clamp(0.0, 1.0) + 1e-10)
        pc_h = F.interpolate(pc, size=(HH, HW), mode="bilinear", align_corners=False)
        cc_h = F.interpolate(cc, size=(HH, HW), mode="bilinear", align_corners=False)
        vel_h = F.interpolate(vel_f, size=(HH, HW), mode="bilinear", align_corners=False)
        mv_uv = torch.stack([vel_h[:, 0] * 0.5, -vel_h[:, 1] * 0.5], dim=1).clamp(-0.08, 0.08)
        d0_h = F.interpolate(d0, size=(HH, HW), mode="nearest").clamp(0.0, 1.0)
        d1_h = F.interpolate(d1, size=(HH, HW), mode="nearest").clamp(0.0, 1.0)
        d_pad = F.pad(d1_h, (1, 1, 1, 1), mode="replicate")
        d_edge = ((d_pad[:, :, 1:-1, 2:] - d_pad[:, :, 1:-1, :-2]).abs() * 40.0).clamp(0.0, 1.0)

        x = torch.cat([pc_h, cc_h, cc_h - pc_h, mv_uv * 12.0, d0_h, d1_h, ((d1_h - d0_h) * 20.0).clamp(-1.0, 1.0), d_edge, torch.zeros_like(d_edge)], dim=1)
        h0 = silu_c(F.conv2d(x, self.w_enc[:, :, None, None], self.b_enc))
        h1 = silu_c(F.conv2d(dw_conv(h0, self.w_d1_dw, self.b_d1_dw, 1), self.w_d1_pw[:, :, None, None], self.b_d1_pw))
        h2 = h0 + F.conv2d(dw_conv(h1, self.w_d2_dw, self.b_d2_dw, 2), self.w_d2_pw[:, :, None, None], self.b_d2_pw)
        head = F.conv2d(h2, self.w_flow[:, :, None, None], self.b_flow)
        delta_fl = torch.tanh(head[:, 0:2].clamp(-6.0, 6.0)) * 0.012
        flow_h = (mv_uv + delta_fl).clamp(-0.08, 0.08)
        conf_h = torch.sigmoid((head[:, 2:3] + 1.2).clamp(-14.0, 14.0))
        disocc_h = torch.sigmoid((head[:, 3:4] - 1.5).clamp(-14.0, 14.0))
        guide_h = torch.tanh(head[:, 4:8].clamp(-6.0, 6.0))
        return flow_h, conf_h, disocc_h, guide_h

    def warp_phase(self, p_lin: torch.Tensor, c_lin: torch.Tensor, d0: torch.Tensor, d1: torch.Tensor, flow_h: torch.Tensor, conf_h: torch.Tensor, disocc_h: torch.Tensor, guide_h: torch.Tensor, rev: torch.Tensor, t: float):
        B, _, H, W = p_lin.shape
        fl = F.interpolate(flow_h, size=(H, W), mode="bilinear", align_corners=False)
        cf = F.interpolate(conf_h, size=(H, W), mode="bilinear", align_corners=False)
        do = F.interpolate(disocc_h, size=(H, W), mode="bilinear", align_corners=False)
        gd = F.interpolate(guide_h, size=(H, W), mode="bilinear", align_corners=False)

        gy, gx = torch.meshgrid(
            torch.linspace(0.5 / H, 1.0 - 0.5 / H, H, device=p_lin.device),
            torch.linspace(0.5 / W, 1.0 - 0.5 / W, W, device=p_lin.device),
            indexing="ij",
        )
        uv = torch.stack([gx, gy], dim=0).unsqueeze(0).expand(B, -1, -1, -1)
        gp = ((uv - fl * t).clamp(0.0, 1.0) * 2.0 - 1.0).permute(0, 2, 3, 1)
        gc = ((uv + fl * (1.0 - t)).clamp(0.0, 1.0) * 2.0 - 1.0).permute(0, 2, 3, 1)
        cp_lin = F.grid_sample(p_lin, gp, mode="bilinear", padding_mode="border", align_corners=False).clamp(min=0.0)
        cc_lin = F.grid_sample(c_lin, gc, mode="bilinear", padding_mode="border", align_corners=False).clamp(min=0.0)
        dp = F.grid_sample(d0, gp, mode="nearest", padding_mode="border", align_corners=False).clamp(0.0, 1.0)
        dc = F.grid_sample(d1, gc, mode="nearest", padding_mode="border", align_corners=False).clamp(0.0, 1.0)
        cp = torch.sqrt(cp_lin.clamp(0.0, 1.0) + 1e-10)
        cc = torch.sqrt(cc_lin.clamp(0.0, 1.0) + 1e-10)

        t_edge = ((dc - dp).abs() - 0.0020) / (0.015 - 0.0020)
        t_edge = t_edge.clamp(0.0, 1.0)
        depth_edge = t_edge * t_edge * (3.0 - 2.0 * t_edge)
        t_cf = ((0.75 - cf) / 0.50).clamp(0.0, 1.0)
        occ_guard = torch.maximum(depth_edge, do * 0.85 * (t_cf * t_cf * (3.0 - 2.0 * t_cf)))
        fg_cur = torch.where(dc <= dp, torch.full_like(dp, 0.94), torch.full_like(dp, 0.06))
        w_cur = (t * (1.0 - occ_guard) + fg_cur * occ_guard).clamp(0.0, 1.0)
        base_lin = cp_lin * (1.0 - w_cur) + cc_lin * w_cur
        base_enc = torch.sqrt(base_lin.clamp(0.0, 1.0) + 1e-10)

        react = (1.0 - rev.clamp(0.0, 1.0))
        t_ch = torch.full_like(cf, t)
        syn_in = torch.cat([cp, cc, (cp - cc).abs(), cf, occ_guard, t_ch, gd], dim=1)
        h = silu_c(F.conv2d(syn_in, self.w_syn1[:, :, None, None], self.b_syn1))
        acc = F.conv2d(h, self.w_syn2[:, :, None, None], self.b_syn2)
        raw_d = torch.tanh(acc.clamp(-6.0, 6.0))
        d_luma = raw_d[:, 0:1] * 0.2126 + raw_d[:, 1:2] * 0.7152 + raw_d[:, 2:3] * 0.0722
        safe_d = d_luma * 0.65 + raw_d * 0.35
        atten = 0.14 * (1.0 - torch.maximum(react * 0.85, occ_guard * 0.75).clamp(0.0, 0.92))
        lo = torch.minimum(cp, cc) - 0.02
        hi = torch.maximum(cp, cc) + 0.02
        return (base_enc + safe_d * atten).clamp(lo, hi).clamp(0.0, 1.0)

    def pack_nfg1(self) -> np.ndarray:
        flat = np.zeros(PARAM_COUNT, dtype=np.float32)
        m = {
            "W_ENC": self.w_enc, "B_ENC": self.b_enc,
            "W_D1_DW": self.w_d1_dw, "B_D1_DW": self.b_d1_dw, "W_D1_PW": self.w_d1_pw, "B_D1_PW": self.b_d1_pw,
            "W_D2_DW": self.w_d2_dw, "B_D2_DW": self.b_d2_dw, "W_D2_PW": self.w_d2_pw, "B_D2_PW": self.b_d2_pw,
            "W_FLOW": self.w_flow, "B_FLOW": self.b_flow,
            "W_SYN1": self.w_syn1, "B_SYN1": self.b_syn1,
            "W_SYN2": self.w_syn2, "B_SYN2": self.b_syn2,
        }
        for k, ten in m.items():
            v = ten.detach().cpu().numpy().ravel()
            flat[OFF[k]:OFF[k] + v.size] = v
        return flat


def save_nfg1(path: Path, model: Nfg1Net) -> int:
    flat = model.pack_nfg1()
    hdr = struct.pack("<4sHHHHHHI12s", b"NFG1", 1, 16, 16, 8, 16, 3, PARAM_COUNT, b"\x00" * 12)
    pay = np.clip(flat, -65504.0, 65504.0).astype(np.float16).tobytes()
    with open(path, "wb") as f:
        f.write(hdr); f.write(pay)
    return len(hdr) + len(pay)


def psnr(p: torch.Tensor, g: torch.Tensor) -> float:
    mse = float(torch.mean((p.clamp(0.0, 1.0) - g.clamp(0.0, 1.0)) ** 2).item())
    return 99.0 if mse < 1e-10 else 10.0 * math.log10(1.0 / mse)


def classic_vel_warp(p_lin: torch.Tensor, c_lin: torch.Tensor, vel_f: torch.Tensor, t: float) -> torch.Tensor:
    B, _, H, W = p_lin.shape
    fl = torch.stack([vel_f[:, 0] * 0.5, -vel_f[:, 1] * 0.5], dim=1).clamp(-0.08, 0.08)
    gy, gx = torch.meshgrid(torch.linspace(0.5 / H, 1.0 - 0.5 / H, H), torch.linspace(0.5 / W, 1.0 - 0.5 / W, W), indexing="ij")
    uv = torch.stack([gx, gy], dim=0).unsqueeze(0).expand(B, -1, -1, -1)
    cp = F.grid_sample(p_lin, ((uv - fl * t).clamp(0.0, 1.0) * 2.0 - 1.0).permute(0, 2, 3, 1), padding_mode="border", align_corners=False)
    cc = F.grid_sample(c_lin, ((uv + fl * (1.0 - t)).clamp(0.0, 1.0) * 2.0 - 1.0).permute(0, 2, 3, 1), padding_mode="border", align_corners=False)
    return torch.sqrt((cp * (1.0 - t) + cc * t).clamp(0.0, 1.0) + 1e-10)


def main():
    ds_dir = Path(sys.argv[1])
    out_dir = Path(sys.argv[2])
    steps = int(sys.argv[3]) if len(sys.argv) > 3 else 420
    batch = int(sys.argv[4]) if len(sys.argv) > 4 else 8
    patch = int(sys.argv[5]) if len(sys.argv) > 5 else 96
    lr = float(sys.argv[6]) if len(sys.argv) > 6 else 2.5e-3

    torch.manual_seed(2028)
    np.random.seed(2028)
    manifest = json.loads((ds_dir / "manifest.json").read_text())
    W, H = manifest["width"], manifest["height"]

    items = []
    for sq in manifest["seqs"]:
        dd = ds_dir / sq["id"]
        f16 = lambda n, w=W, h=H: np.nan_to_num(np.fromfile(dd / n, dtype=np.float16).reshape(h, w, 4).astype(np.float32), nan=0.0, posinf=1.0, neginf=0.0)
        rgbs = [torch.from_numpy(f16(f"rgb_t{i}.bin")[..., :3]).permute(2, 0, 1) for i in range(5)]
        d0 = torch.from_numpy(np.nan_to_num(np.fromfile(dd / "depth_t0.bin", dtype=np.float32).reshape(H, W), nan=1.0)).unsqueeze(0)
        d1 = torch.from_numpy(np.nan_to_num(np.fromfile(dd / "depth_t4.bin", dtype=np.float32).reshape(H, W), nan=1.0)).unsqueeze(0)
        vel = torch.from_numpy(f16("vel_t4.bin", sq["velW"], sq["velH"])[..., :2]).permute(2, 0, 1)
        if vel.shape[1] != H or vel.shape[2] != W:
            vel = F.interpolate(vel.unsqueeze(0), size=(H, W), mode="bilinear", align_corners=False).squeeze(0)
        rev = torch.ones((1, H, W))
        if sq.get("hasRev") and (dd / "rev_t4.bin").exists():
            rr = np.fromfile(dd / "rev_t4.bin", dtype=np.uint8)
            if rr.size == H * W * 4: rev = torch.from_numpy(rr.reshape(H, W, 4)[..., 0:1].astype(np.float32) / 255.0).permute(2, 0, 1)
            elif rr.size == H * W: rev = torch.from_numpy(rr.reshape(H, W, 1).astype(np.float32) / 255.0).permute(2, 0, 1)
        items.append({"id": sq["id"], "rgbs": rgbs, "d0": d0, "d1": d1, "vel": vel, "rev": rev})

    val_ids = {"02_mast_orbit_rev", "09_combat_live_a"}
    tr_items = [x for x in items if x["id"] not in val_ids]
    va_items = [x for x in items if x["id"] in val_ids]

    model = Nfg1Net()
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=steps, eta_min=lr * 0.08)

    def eval_va():
        model.eval()
        c_p, n_p = {0.25: [], 0.5: [], 0.75: []}, {0.25: [], 0.5: [], 0.75: []}
        with torch.no_grad():
            for it in va_items:
                p0, p1 = it["rgbs"][0].unsqueeze(0), it["rgbs"][4].unsqueeze(0)
                fl, cf, do, gd = model.predict_flow(p0, p1, it["vel"].unsqueeze(0), it["d0"].unsqueeze(0), it["d1"].unsqueeze(0))
                for idx, ph in ((1, 0.25), (2, 0.5), (3, 0.75)):
                    gt = torch.sqrt(it["rgbs"][idx].unsqueeze(0).clamp(0.0, 1.0) + 1e-10)
                    c_p[ph].append(psnr(classic_vel_warp(p0, p1, it["vel"].unsqueeze(0), ph), gt))
                    n_p[ph].append(psnr(model.warp_phase(p0, p1, it["d0"].unsqueeze(0), it["d1"].unsqueeze(0), fl, cf, do, gd, it["rev"].unsqueeze(0), ph), gt))
        model.train()
        return {f"c_{k}": float(np.mean(v)) for k, v in c_p.items()}, {f"n_{k}": float(np.mean(v)) for k, v in n_p.items()}

    bc, bn = eval_va()
    print("NFG1 INIT VAL classic:", {k: round(v, 3) for k, v in bc.items()}, "neural:", {k: round(v, 3) for k, v in bn.items()}, flush=True)
    best_sc, best_st, best_n = -1e9, None, bn
    rng = np.random.default_rng(2028)
    t0 = time.time()

    for step in range(1, steps + 1):
        opt.zero_grad(set_to_none=True)
        p0b, p1b, vb, d0b, d1b, rb, gts = [], [], [], [], [], [], {0.25: [], 0.5: [], 0.75: []}
        for _ in range(batch):
            it = tr_items[int(rng.integers(0, len(tr_items)))]
            y = int(rng.integers(0, (H - patch) // 2 + 1)) * 2
            x = int(rng.integers(0, (W - patch) // 2 + 1)) * 2
            p0b.append(it["rgbs"][0][:, y:y + patch, x:x + patch])
            p1b.append(it["rgbs"][4][:, y:y + patch, x:x + patch])
            vb.append(it["vel"][:, y:y + patch, x:x + patch])
            d0b.append(it["d0"][:, y:y + patch, x:x + patch])
            d1b.append(it["d1"][:, y:y + patch, x:x + patch])
            rb.append(it["rev"][:, y:y + patch, x:x + patch])
            for idx, ph in ((1, 0.25), (2, 0.5), (3, 0.75)):
                gts[ph].append(torch.sqrt(it["rgbs"][idx][:, y:y + patch, x:x + patch].clamp(0.0, 1.0) + 1e-10))

        t_p0, t_p1, t_d0, t_d1, t_v, t_r = torch.stack(p0b), torch.stack(p1b), torch.stack(d0b), torch.stack(d1b), torch.stack(vb), torch.stack(rb)
        fl, cf, do, gd = model.predict_flow(t_p0, t_p1, t_v, t_d0, t_d1)
        loss = torch.tensor(0.0)
        for ph in (0.25, 0.5, 0.75):
            pred = model.warp_phase(t_p0, t_p1, t_d0, t_d1, fl, cf, do, gd, t_r, ph)
            gt = torch.stack(gts[ph])
            charb = torch.sqrt((pred - gt) ** 2 + 1e-6).mean()
            c_loss = ((pred[:, 0:1] - pred[:, 1:2]) - (gt[:, 0:1] - gt[:, 1:2])).abs().mean() + ((pred[:, 1:2] - pred[:, 2:3]) - (gt[:, 1:2] - gt[:, 2:3])).abs().mean()
            loss = loss + (charb + 0.25 * ssim_loss(pred, gt) + 0.35 * sobel_loss(pred, gt) + 0.20 * c_loss) / 3.0
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
        opt.step()
        sched.step()

        if step == 1 or step % 60 == 0 or step == steps:
            _, nm = eval_va()
            sc = (nm["n_0.25"] + nm["n_0.5"] + nm["n_0.75"]) / 3.0
            if sc > best_sc:
                best_sc, best_n = sc, nm
                best_st = {k: v.detach().clone() for k, v in model.state_dict().items()}
                save_nfg1(out_dir / "cdi-ndlss-fg-f16.bin", model)
            print(f"step {step:4d}/{steps} | loss={loss.item():.4f} | t0.25={nm['n_0.25']:.3f} t0.50={nm['n_0.5']:.3f} t0.75={nm['n_0.75']:.3f} | {time.time() - t0:.1f}s", flush=True)

    if best_st is not None:
        model.load_state_dict(best_st)
    bbytes = save_nfg1(out_dir / "cdi-ndlss-fg-f16.bin", model)
    meta = {
        "version": 1, "magic": "NFG1", "paramCount": PARAM_COUNT, "bytes": bbytes,
        "trainSteps": steps, "metrics": {
            "classic": {k: round(v, 3) for k, v in bc.items()},
            "neural": {k: round(v, 3) for k, v in best_n.items()},
            "avgGainDb": round(((best_n["n_0.25"]+best_n["n_0.5"]+best_n["n_0.75"]) - (bc["c_0.25"]+bc["c_0.5"]+bc["c_0.75"])) / 3.0, 3),
        },
    }
    (out_dir / "cdi-ndlss-fg-meta.json").write_text(json.dumps(meta, indent=2))
    print("DONE BEST NFG1:", json.dumps(meta, indent=2), flush=True)


if __name__ == "__main__":
    main()
