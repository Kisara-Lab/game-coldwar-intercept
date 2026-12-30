"""
End-to-end PyTorch 4-frame BPTT trainer for CDI-nDLSS 2.2-B (NDS2 v5, 4,896 params, native FP16).
Warm-starts all 4,768 RR weights from the trained NDS2 v4 checkpoint, adds the 128-param learned
Neural TAAU temporal gate (12 -> 8 -> 2), and jointly fine-tunes across multi-scale
Halton(2, 3) jittered inputs: scale in {0.33 (Extreme 89% AI), 0.45 (UltraPerf), 0.62 (Balanced)}.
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

from pathlib import Path as _P
import importlib.util

_spec = importlib.util.spec_from_file_location("rr22", str(_P(__file__).parent / "train-cdi-ndlss22.py"))
rr22 = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(rr22)

PARAM_COUNT_V5 = 4896
OFF_V5 = dict(rr22.OFF)
OFF_V5.update({
    "W_TAAU1": 4768, "B_TAAU1": 4864,
    "W_TAAU2": 4872, "B_TAAU2": 4888,
})


def halton(idx: int, base: int) -> float:
    f, r, i = 1.0, 0.0, idx
    while i > 0:
        f /= base
        r += f * (i % base)
        i //= base
    return r


def rgb_to_ycocg(c: torch.Tensor) -> torch.Tensor:
    r, g, b = c[:, 0:1], c[:, 1:2], c[:, 2:3]
    return torch.cat([0.25 * r + 0.5 * g + 0.25 * b, 0.5 * r - 0.5 * b, -0.25 * r + 0.5 * g - 0.25 * b], dim=1)


def ycocg_to_rgb(y: torch.Tensor) -> torch.Tensor:
    tmp = y[:, 0:1] - y[:, 2:3]
    return torch.cat([tmp + y[:, 1:2], y[:, 0:1] + y[:, 2:3], tmp - y[:, 1:2]], dim=1).clamp(min=0.0)


class CdiNdlss22V5Net(rr22.CdiNdlss22Net):
    def __init__(self) -> None:
        super().__init__()
        self.w_taau1 = nn.Parameter(torch.randn(8, 12) * 0.12)
        self.b_taau1 = nn.Parameter(torch.zeros(8))
        self.w_taau2 = nn.Parameter(torch.randn(2, 8) * 0.08)
        self.b_taau2 = nn.Parameter(torch.tensor([-0.8, -0.3]))

    def load_v4_bin(self, path: Path) -> bool:
        if not path.exists():
            return False
        raw = path.read_bytes()
        if len(raw) < 32 + 4768 * 2:
            return False
        magic, ver = struct.unpack_from("<4sH", raw, 0)
        if magic != b"NDS2" or ver != 4:
            return False
        vals = np.frombuffer(raw[32:32 + 4768 * 2], dtype=np.float16).astype(np.float32)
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
        with torch.no_grad():
            for k, tensor in mapping.items():
                off = rr22.OFF[k]
                sl = vals[off:off + tensor.numel()].reshape(tensor.shape)
                tensor.copy_(torch.from_numpy(sl))
            self.b_eg.copy_(torch.tensor([vals[rr22.OFF["B_TAIL"]]]))
            self.b_synth2.copy_(torch.from_numpy(vals[rr22.OFF["B_TAIL"] + 1:rr22.OFF["B_TAIL"] + 4]))
        return True

    def neural_taau_step(
        self,
        lr_lin: torch.Tensor,          # [B, 3, IH, IW] jittered internal-res HDR linear
        prev_accum: torch.Tensor | None,
        vel_f: torch.Tensor,           # [B, 2, H, W] NDC velocity
        depth_f: torch.Tensor,         # [B, 1, H, W]
        mr_f: torch.Tensor,            # [B, 2, H, W]
        jx: float,
        jy: float,
        scale: float,
    ) -> torch.Tensor:
        B, _, IH, IW = lr_lin.shape
        _, _, H, W = depth_f.shape

        # Unjittered bilinear resample of internal-res frame to output (H, W)
        gy, gx = torch.meshgrid(
            torch.linspace(0.5 / H, 1.0 - 0.5 / H, H, device=lr_lin.device),
            torch.linspace(0.5 / W, 1.0 - 0.5 / W, W, device=lr_lin.device),
            indexing="ij",
        )
        base_uv = torch.stack([gx, gy], dim=0).unsqueeze(0).expand(B, -1, -1, -1)
        uv_unjit = base_uv + torch.tensor([jx / max(1, IW), jy / max(1, IH)], device=lr_lin.device).view(1, 2, 1, 1)
        grid_cur = (uv_unjit.clamp(0.0, 1.0) * 2.0 - 1.0).permute(0, 2, 3, 1)
        c_cur = F.grid_sample(lr_lin.clamp(0.0, 16.0), grid_cur, mode="bilinear", padding_mode="border", align_corners=False)

        if prev_accum is None:
            return c_cur

        # 3x3 YCoCg variance box on internal-res frame
        lr_ycc = rgb_to_ycocg(lr_lin.clamp(0.0, 16.0))
        lr_pad = F.pad(lr_ycc, (1, 1, 1, 1), mode="replicate")
        m1_lr = F.avg_pool2d(lr_pad, 3, stride=1)
        m2_lr = F.avg_pool2d(lr_pad * lr_pad, 3, stride=1)
        m1 = F.grid_sample(m1_lr, grid_cur, mode="bilinear", padding_mode="border", align_corners=False)
        m2 = F.grid_sample(m2_lr, grid_cur, mode="bilinear", padding_mode="border", align_corners=False)
        sigma = torch.sqrt((m2 - m1 * m1).clamp(min=0.0))

        flow_uv = torch.stack([vel_f[:, 0] * 0.5, -vel_f[:, 1] * 0.5], dim=1)
        uv_prev = base_uv - flow_uv
        in_b = ((uv_prev[:, 0:1] >= 0.0) & (uv_prev[:, 0:1] <= 1.0) & (uv_prev[:, 1:2] >= 0.0) & (uv_prev[:, 1:2] <= 1.0)).float()
        grid_prev = (uv_prev.clamp(0.0, 1.0) * 2.0 - 1.0).permute(0, 2, 3, 1)
        c_prev = F.grid_sample(prev_accum, grid_prev, mode="bicubic", padding_mode="border", align_corners=False).clamp(0.0, 16.0)
        c_prev = c_prev * in_b + c_cur * (1.0 - in_b)

        y_cur = rgb_to_ycocg(c_cur)
        y_prev = rgb_to_ycocg(c_prev)
        is_hull = 1.0 - ((depth_f - 0.9985) / (0.9998 - 0.9985)).clamp(0.0, 1.0)
        rough = mr_f[:, 0:1].clamp(0.0, 1.0)
        flow_len = (flow_uv.pow(2).sum(dim=1, keepdim=True).sqrt() * 32.0).clamp(0.0, 4.0)
        sc_t = torch.full_like(is_hull, scale)
        d_ctr = (depth_f - 0.5).abs().clamp(0.0, 1.0)

        gate_in = torch.cat([
            (y_cur - y_prev).abs().clamp(0.0, 4.0),
            sigma.clamp(0.0, 4.0),
            flow_len,
            in_b,
            is_hull,
            rough,
            sc_t,
            d_ctr,
        ], dim=1)
        h = F.silu(F.conv2d(gate_in, self.w_taau1[:, :, None, None], self.b_taau1).clamp(-10.0, 10.0))
        g = torch.sigmoid(F.conv2d(h, self.w_taau2[:, :, None, None], self.b_taau2).clamp(-14.0, 14.0))
        alpha = ((0.06 + 0.52 * g[:, 0:1]) + (1.0 - is_hull) * 0.14).clamp(0.06, 1.0) * in_b + (1.0 - in_b)
        gamma = 0.75 + 1.50 * g[:, 1:2]
        y_clip = torch.max(torch.min(y_prev, m1 + sigma * gamma), m1 - sigma * gamma)
        return ycocg_to_rgb(y_clip * (1.0 - alpha) + y_cur * alpha)

    def pack_nds2_v5(self) -> np.ndarray:
        flat = np.zeros(PARAM_COUNT_V5, dtype=np.float32)
        flat[:4768] = self.pack_nds2_v4()
        flat[OFF_V5["W_TAAU1"]:OFF_V5["W_TAAU1"] + 96] = self.w_taau1.detach().cpu().numpy().ravel()
        flat[OFF_V5["B_TAAU1"]:OFF_V5["B_TAAU1"] + 8] = self.b_taau1.detach().cpu().numpy().ravel()
        flat[OFF_V5["W_TAAU2"]:OFF_V5["W_TAAU2"] + 16] = self.w_taau2.detach().cpu().numpy().ravel()
        flat[OFF_V5["B_TAAU2"]:OFF_V5["B_TAAU2"] + 2] = self.b_taau2.detach().cpu().numpy().ravel()
        return flat


def save_nds2_v5(path: Path, model: CdiNdlss22V5Net) -> int:
    flat = model.pack_nds2_v5()
    header = struct.pack("<4sHHHHHHI12s", b"NDS2", 5, rr22.CIN, rr22.CH, rr22.CQ, rr22.CSE, rr22.COUT, PARAM_COUNT_V5, b"\x00" * 12)
    payload = np.clip(flat, -65504.0, 65504.0).astype(np.float16).tobytes()
    with open(path, "wb") as f:
        f.write(header)
        f.write(payload)
    return len(header) + len(payload)


def downsample_jittered(rgb_lin: torch.Tensor, scale: float, jx: float, jy: float) -> torch.Tensor:
    B, _, H, W = rgb_lin.shape
    IH = max(8, int(round(H * scale)))
    IW = max(8, int(round(W * scale)))
    # Simulate Halton sub-pixel camera shift inside internal-res frame
    gy, gx = torch.meshgrid(
        torch.linspace(0.5 / IH, 1.0 - 0.5 / IH, IH, device=rgb_lin.device),
        torch.linspace(0.5 / IW, 1.0 - 0.5 / IW, IW, device=rgb_lin.device),
        indexing="ij",
    )
    uv = torch.stack([gx - jx / IW, gy - jy / IH], dim=0).unsqueeze(0).expand(B, -1, -1, -1)
    grid = (uv.clamp(0.0, 1.0) * 2.0 - 1.0).permute(0, 2, 3, 1)
    return F.grid_sample(rgb_lin, grid, mode="bilinear", padding_mode="border", align_corners=False)


def eval_multiscale(model: CdiNdlss22V5Net, items: list[dict], device: torch.device):
    model.eval()
    out = {}
    with torch.no_grad():
        for sc in (0.33, 0.45, 0.62):
            psnrs = []
            for dom in items:
                acc, lat = None, None
                for t in range(len(dom["gt"])):
                    gt = dom["gt"][t].unsqueeze(0).to(device)
                    ef = {k: (v.unsqueeze(0).to(device) if isinstance(v, torch.Tensor) else v) for k, v in dom["epic"][t].items()}
                    jx = (halton(t + 1, 2) - 0.5) * 0.75
                    jy = (halton(t + 1, 3) - 0.5) * 0.75
                    lr = downsample_jittered(ef["rgb"], sc, jx, jy)
                    vel_f = F.interpolate(ef["vel_h"], size=gt.shape[2:], mode="bilinear", align_corners=False)
                    acc = model.neural_taau_step(lr, acc, vel_f, ef["depth"], ef["mr"], jx, jy, sc)
                    pred, lat, _, _ = model.forward_step(
                        acc, ef["gi_h"], ef["ao_h"], ef["ssr_h"], ef["alb"], ef["depth"],
                        ef["norm_h"], ef["mr"], ef["vel_h"], ef["rev"], lat, ef["near"], ef["far"], 1.0, 1.0,
                    )
                    psnrs.append(rr22.psnr_t(pred, gt))
            out[sc] = float(np.mean(psnrs))
        # Also evaluate High-WebGPU RR preservation/gain (scale 0.62)
        h_raw, h_rr = [], []
        for dom in items:
            acc, lat = None, None
            for t in range(len(dom["gt"])):
                gt = dom["gt"][t].unsqueeze(0).to(device)
                hf = {k: (v.unsqueeze(0).to(device) if isinstance(v, torch.Tensor) else v) for k, v in dom["high"][t].items()}
                vel_f = F.interpolate(hf["vel_h"], size=gt.shape[2:], mode="bilinear", align_corners=False)
                acc = model.neural_taau_step(hf["rgb"], acc, vel_f, hf["depth"], hf["mr"], 0.0, 0.0, 0.62)
                pred, lat, _, _ = model.forward_step(
                    acc, hf["gi_h"], hf["ao_h"], hf["ssr_h"], hf["alb"], hf["depth"],
                    hf["norm_h"], hf["mr"], hf["vel_h"], hf["rev"], lat, hf["near"], hf["far"], 0.0, 1.0,
                )
                h_raw.append(rr22.psnr_t(torch.sqrt(hf["rgb"].clamp(0.0, 1.0) + 1e-10), gt))
                h_rr.append(rr22.psnr_t(pred, gt))
        out["highRaw"] = float(np.mean(h_raw))
        out["highRr"] = float(np.mean(h_rr))
    model.train()
    return out


def main():
    dataset_dir = Path(sys.argv[1])
    out_dir = Path(sys.argv[2])
    steps = int(sys.argv[3]) if len(sys.argv) > 3 else 720
    batch_size = int(sys.argv[4]) if len(sys.argv) > 4 else 8
    patch = int(sys.argv[5]) if len(sys.argv) > 5 else 96
    lr_max = float(sys.argv[6]) if len(sys.argv) > 6 else 1.8e-3
    seed = int(sys.argv[7]) if len(sys.argv) > 7 else 2027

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
        epic_seq = [rr22.load_seq_frame(dd, "epic", t, H, W, dom["frames"][t], True) for t in range(seq_len)]
        high_seq = [rr22.load_seq_frame(dd, "high", t, H, W, dom["frames"][t], False) for t in range(seq_len)]
        all_items.append({"id": dom["id"], "gt": gt_seq, "epic": epic_seq, "high": high_seq})

    val_ids = {"03_golden_masts", "10_f14a_chase"}
    train_items = [x for x in all_items if x["id"] not in val_ids]
    val_items = [x for x in all_items if x["id"] in val_ids]

    model = CdiNdlss22V5Net().to(device)
    loaded = model.load_v4_bin(out_dir / "cdi-ndlss2-f16.bin")
    print(f"CDI-nDLSS 2.2-B NDS2 v5 ({PARAM_COUNT_V5} params) warm_start_v4={loaded}", flush=True)

    opt = torch.optim.AdamW(model.parameters(), lr=lr_max, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=steps, eta_min=lr_max * 0.08)
    init_m = eval_multiscale(model, val_items, device)
    print("INIT VAL:", json.dumps({str(k): round(v, 3) for k, v in init_m.items()}), flush=True)

    best_score, best_state, best_m = -1e9, None, init_m
    rng = np.random.default_rng(seed)
    t0 = time.time()
    hp = patch // 2
    scales = (0.33, 0.45, 0.62)

    for step in range(1, steps + 1):
        opt.zero_grad(set_to_none=True)
        sc = float(scales[step % len(scales)])
        chosen = [train_items[int(rng.integers(0, len(train_items)))] for _ in range(batch_size)]
        ys = [int(rng.integers(0, (H - patch) // 2 + 1)) * 2 for _ in range(batch_size)]
        xs = [int(rng.integers(0, (W - patch) // 2 + 1)) * 2 for _ in range(batch_size)]
        is_high_flags = [bi >= int(round(batch_size * 0.65)) for bi in range(batch_size)]

        accs = [None] * batch_size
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

            jx = (halton(t + 1 + step, 2) - 0.5) * 0.75
            jy = (halton(t + 1 + step, 3) - 0.5) * 0.75
            lr_t = downsample_jittered(rgb_t, sc, jx, jy)
            vel_f = F.interpolate(v_t, size=(patch, patch), mode="bilinear", align_corners=False)
            acc_in = None if t == 0 else torch.stack(accs)
            lat_in = None if t == 0 else torch.stack(lats)

            cur_acc = model.neural_taau_step(lr_t, acc_in, vel_f, d_t, mr_t, jx, jy, sc)
            pred, next_lat, is_hull, _ = model.forward_step(
                cur_acc, gi_t, ao_t, ssr_t, alb_t, d_t, n_t, mr_t, v_t, r_t,
                lat_in, chosen[0]["epic"][t]["near"], chosen[0]["epic"][t]["far"], 0.7, 1.0,
            )

            w = 0.8 + 2.2 * is_hull
            hi_mask = torch.tensor([1.0 if f else 0.0 for f in is_high_flags]).view(batch_size, 1, 1, 1)
            dir_enc = torch.sqrt(rgb_t.clamp(0.0, 1.0) + 1e-10)
            target = (1.0 - hi_mask) * gt_t + hi_mask * (is_hull * gt_t + (1.0 - is_hull) * dir_enc)

            charb = (torch.sqrt((pred - target) ** 2 + 1e-6) * w).sum() / (w.sum() * 3.0 + 1e-8)
            ms = rr22.ms_ssim_surrogate(pred, target)
            sob = rr22.sobel_loss(pred, target, w)
            step_loss = charb + 0.25 * ms + 0.35 * sob
            if t > 0:
                t_diff = ((pred - torch.stack(prev_preds)) - (target - torch.stack(prev_gts))).abs()
                step_loss = step_loss + 0.18 * t_diff.mean()
            total_loss = total_loss + step_loss / float(seq_len)

            accs = [cur_acc[bi] for bi in range(batch_size)]
            lats = [next_lat[bi] for bi in range(batch_size)]
            prev_preds = [pred[bi] for bi in range(batch_size)]
            prev_gts = [target[bi] for bi in range(batch_size)]

        total_loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
        opt.step()
        sched.step()

        if step == 1 or step % 60 == 0 or step == steps:
            vm = eval_multiscale(model, val_items, device)
            score = 0.30 * vm[0.33] + 0.30 * vm[0.45] + 0.25 * vm[0.62] + 0.15 * vm["highRr"]
            if score > best_score:
                best_score, best_m = score, vm
                best_state = {k: v.detach().clone() for k, v in model.state_dict().items()}
                save_nds2_v5(out_dir / "cdi-ndlss2-f16.bin", model)
            print(
                f"step {step:4d}/{steps} | sc={sc:.2f} | 0.33={vm[0.33]:.3f} 0.45={vm[0.45]:.3f} 0.62={vm[0.62]:.3f} | "
                f"high={vm['highRr']:.3f} (raw={vm['highRaw']:.3f}) | {time.time() - t0:.1f}s",
                flush=True,
            )

    if best_state is not None:
        model.load_state_dict(best_state)
    bbytes = save_nds2_v5(out_dir / "cdi-ndlss2-f16.bin", model)
    meta = {
        "version": 5,
        "magic": "NDS2",
        "arch": "neural-taau-rr-half-quarter-f16",
        "paramCount": PARAM_COUNT_V5,
        "bytes": bbytes,
        "trainSteps": steps,
        "batchSize": batch_size,
        "patchSize": patch,
        "seqFrames": seq_len,
        "trainDomains": [x["id"] for x in train_items],
        "valDomains": [x["id"] for x in val_items],
        "metrics": {
            "valV2PsnrDb": round(best_m[0.62], 3),
            "psnr033Db": round(best_m[0.33], 3),
            "psnr045Db": round(best_m[0.45], 3),
            "psnr062Db": round(best_m[0.62], 3),
            "highRawPsnrDb": round(best_m["highRaw"], 3),
            "highToEpicPsnrDb": round(best_m["highRr"], 3),
            "highGainDb": round(best_m["highRr"] - best_m["highRaw"], 3),
        },
    }
    (out_dir / "cdi-ndlss2-meta.json").write_text(json.dumps(meta, indent=2))
    print("DONE BEST V5:", json.dumps(meta, indent=2), flush=True)


if __name__ == "__main__":
    main()
