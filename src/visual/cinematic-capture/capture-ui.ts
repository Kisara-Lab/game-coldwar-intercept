import "./capture-ui.css";
import { CAPTURE_LOOK_PRESETS, DEFAULT_CAPTURE_SETTINGS, applyCapturePreset } from "./presets";
import type {
  CaptureBackend,
  CaptureFormat,
  CaptureProgress,
  CaptureResolutionPreset,
  CaptureResult,
  CaptureSettings,
} from "./types";

export interface PhotoStudioControllerOptions {
  isZh: () => boolean;
  getInitialSunAngles?: () => { elevationDeg: number; azimuthDeg: number };
  onStartCapture: (
    settings: CaptureSettings,
    signal: AbortSignal,
    onProgress: (p: CaptureProgress) => void,
    onPreview: (url: string) => void,
  ) => Promise<CaptureResult | null>;
  onClose: () => void;
  detectBackend: () => Promise<CaptureBackend>;
}

export class PhotoStudioController {
  private readonly root = document.createElement("div");
  private readonly previewStage = document.createElement("div");
  private readonly badgeEl: HTMLSpanElement;
  private readonly tuningEl: HTMLDivElement;
  private readonly progressWrap: HTMLDivElement;
  private readonly progressFill: HTMLDivElement;
  private readonly progressText: HTMLSpanElement;
  private readonly captureBtn: HTMLButtonElement;
  private readonly cancelBtn: HTMLButtonElement;
  private readonly downloadBtn: HTMLButtonElement;
  private readonly backFrameBtn: HTMLButtonElement;
  private readonly viewCompositeBtn: HTMLButtonElement;
  private readonly viewPtRawBtn: HTMLButtonElement;
  private readonly rightLabelEl: HTMLDivElement;
  private readonly compareWrap: HTMLDivElement;
  private readonly afterImg: HTMLImageElement;
  private readonly beforeClip: HTMLDivElement;
  private readonly beforeImg: HTMLImageElement;
  private readonly splitLine: HTMLDivElement;

  private settings: CaptureSettings = { ...DEFAULT_CAPTURE_SETTINGS };
  private abortController: AbortController | null = null;
  private lastResult: CaptureResult | null = null;
  private openState = false;
  private tuningOpen = false;
  private splitRatio = 0.5;
  private draggingSplit = false;

  constructor(private readonly opts: PhotoStudioControllerOptions) {
    this.root.className = "photo-studio-overlay";
    this.root.hidden = true;

    this.previewStage.className = "photo-studio-preview-stage";
    this.previewStage.hidden = true;

    // Preview compare stage
    this.compareWrap = document.createElement("div");
    this.compareWrap.className = "photo-studio-compare-wrap";
    this.afterImg = document.createElement("img");
    this.afterImg.alt = "BVH path traced frame";
    this.beforeClip = document.createElement("div");
    this.beforeClip.className = "photo-studio-before-clip";
    this.beforeImg = document.createElement("img");
    this.beforeImg.alt = "Original realtime frame";
    this.beforeClip.appendChild(this.beforeImg);
    this.splitLine = document.createElement("div");
    this.splitLine.className = "photo-studio-split-line";
    const handle = document.createElement("div");
    handle.className = "photo-studio-split-handle";
    handle.textContent = "⇄";
    this.splitLine.appendChild(handle);
    const lblLeft = document.createElement("div");
    lblLeft.className = "photo-studio-corner-label left";
    lblLeft.textContent = "BEFORE · REALTIME";
    this.rightLabelEl = document.createElement("div");
    this.rightLabelEl.className = "photo-studio-corner-label right";
    this.rightLabelEl.textContent = "AFTER · BVH PATH TRACED";
    this.compareWrap.append(this.afterImg, this.beforeClip, this.splitLine, lblLeft, this.rightLabelEl);
    this.previewStage.appendChild(this.compareWrap);

    const updateSplit = (clientX: number) => {
      const rect = this.compareWrap.getBoundingClientRect();
      if (rect.width <= 0) return;
      this.splitRatio = Math.max(0.02, Math.min(0.98, (clientX - rect.left) / rect.width));
      this.applySplit();
    };
    this.compareWrap.addEventListener("pointerdown", (e) => {
      this.draggingSplit = true;
      this.compareWrap.setPointerCapture(e.pointerId);
      updateSplit(e.clientX);
    });
    this.compareWrap.addEventListener("pointermove", (e) => {
      if (this.draggingSplit) updateSplit(e.clientX);
    });
    this.compareWrap.addEventListener("pointerup", () => {
      this.draggingSplit = false;
    });

    // Top bar
    const topbar = document.createElement("div");
    topbar.className = "photo-studio-topbar";
    const titleGrp = document.createElement("div");
    titleGrp.className = "photo-studio-title-group";
    const titleEl = document.createElement("span");
    titleEl.className = "photo-studio-title";
    titleEl.textContent = "BVH PATH TRACING STUDIO";
    this.badgeEl = document.createElement("span");
    this.badgeEl.className = "photo-studio-badge";
    this.badgeEl.textContent = "BVH PATH TRACER";
    const hintEl = document.createElement("span");
    hintEl.className = "photo-studio-hint";
    hintEl.textContent = opts.isZh() ? "拖拽旋转微调机位 · 按 ESC 退出" : "Orbit to frame shot · ESC to exit";
    titleGrp.append(titleEl, this.badgeEl, hintEl);

    const exitBtn = document.createElement("button");
    exitBtn.type = "button";
    exitBtn.className = "photo-btn danger";
    exitBtn.id = "photoStudioExit";
    exitBtn.textContent = opts.isZh() ? "退出" : "EXIT";
    exitBtn.onclick = () => this.close();
    topbar.append(titleGrp, exitBtn);

    // Bottom dock
    const dock = document.createElement("div");
    dock.className = "photo-studio-dock";

    this.tuningEl = document.createElement("div");
    this.tuningEl.className = "photo-studio-tuning";
    this.tuningEl.hidden = true;

    const row1 = document.createElement("div");
    row1.className = "photo-studio-dock-row";
    const presetGrp = document.createElement("div");
    presetGrp.className = "photo-studio-group";
    const presetBtns: HTMLButtonElement[] = [];
    for (const preset of CAPTURE_LOOK_PRESETS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `photo-btn${this.settings.presetId === preset.id ? " active" : ""}`;
      btn.dataset.preset = preset.id;
      btn.textContent = opts.isZh() ? preset.labelZh : preset.labelEn;
      btn.onclick = () => {
        this.settings = applyCapturePreset(this.settings, preset.id);
        for (const b of presetBtns) {
          b.classList.toggle("active", b.dataset.preset === preset.id);
        }
        this.renderTuning();
      };
      presetBtns.push(btn);
      presetGrp.appendChild(btn);
    }

    const resSel = document.createElement("select");
    resSel.className = "photo-select";
    resSel.id = "photoStudioRes";
    for (const [val, label] of [
      ["viewport", opts.isZh() ? "视口 1x" : "1x VIEWPORT"],
      ["2k", "2K (2560px)"],
      ["4k", "4K (3840px)"],
    ] as const) {
      const o = document.createElement("option");
      o.value = val;
      o.textContent = label;
      resSel.appendChild(o);
    }
    resSel.value = this.settings.resolution;
    resSel.onchange = () => {
      this.settings.resolution = resSel.value as CaptureResolutionPreset;
    };

    const fmtSel = document.createElement("select");
    fmtSel.className = "photo-select";
    fmtSel.id = "photoStudioFmt";
    for (const [val, label] of [["png", "PNG"], ["webp", "WEBP"]] as const) {
      const o = document.createElement("option");
      o.value = val;
      o.textContent = label;
      fmtSel.appendChild(o);
    }
    fmtSel.value = this.settings.format;
    fmtSel.onchange = () => {
      this.settings.format = fmtSel.value as CaptureFormat;
    };

    const tuneBtn = document.createElement("button");
    tuneBtn.type = "button";
    tuneBtn.className = "photo-btn";
    tuneBtn.id = "photoStudioTune";
    tuneBtn.textContent = opts.isZh() ? "光追参数" : "PT TUNING";
    tuneBtn.onclick = () => {
      this.tuningOpen = !this.tuningOpen;
      this.tuningEl.hidden = !this.tuningOpen;
      tuneBtn.classList.toggle("active", this.tuningOpen);
    };

    const rightOpts = document.createElement("div");
    rightOpts.className = "photo-studio-group";
    rightOpts.append(resSel, fmtSel, tuneBtn);
    row1.append(presetGrp, rightOpts);

    // Action row
    const row2 = document.createElement("div");
    row2.className = "photo-studio-dock-row";
    this.progressWrap = document.createElement("div");
    this.progressWrap.className = "photo-progress-wrap";
    this.progressWrap.hidden = true;
    const track = document.createElement("div");
    track.className = "photo-progress-track";
    this.progressFill = document.createElement("div");
    this.progressFill.className = "photo-progress-fill";
    track.appendChild(this.progressFill);
    this.progressText = document.createElement("span");
    this.progressText.className = "photo-progress-text";
    this.progressText.textContent = "0%";
    this.progressWrap.append(track, this.progressText);

    const actions = document.createElement("div");
    actions.className = "photo-studio-group";

    this.viewCompositeBtn = document.createElement("button");
    this.viewCompositeBtn.type = "button";
    this.viewCompositeBtn.className = "photo-btn active";
    this.viewCompositeBtn.id = "photoStudioViewFinal";
    this.viewCompositeBtn.hidden = true;
    this.viewCompositeBtn.textContent = "FINAL COMPOSITE";
    this.viewCompositeBtn.onclick = () => this.switchView("final");

    this.viewPtRawBtn = document.createElement("button");
    this.viewPtRawBtn.type = "button";
    this.viewPtRawBtn.className = "photo-btn";
    this.viewPtRawBtn.id = "photoStudioViewPtRaw";
    this.viewPtRawBtn.hidden = true;
    this.viewPtRawBtn.textContent = "PT RAW";
    this.viewPtRawBtn.onclick = () => this.switchView("pt-raw");

    this.captureBtn = document.createElement("button");
    this.captureBtn.type = "button";
    this.captureBtn.className = "photo-btn primary";
    this.captureBtn.id = "photoStudioCapture";
    this.captureBtn.textContent = opts.isZh() ? "✦ 开始 BVH 路径追踪" : "✦ TRACE BVH PATHS";
    this.captureBtn.onclick = () => void this.runCapture();

    this.cancelBtn = document.createElement("button");
    this.cancelBtn.type = "button";
    this.cancelBtn.className = "photo-btn danger";
    this.cancelBtn.hidden = true;
    this.cancelBtn.textContent = opts.isZh() ? "停止并重构" : "STOP & RECONSTRUCT";
    this.cancelBtn.onclick = () => this.abortController?.abort();

    this.backFrameBtn = document.createElement("button");
    this.backFrameBtn.type = "button";
    this.backFrameBtn.className = "photo-btn";
    this.backFrameBtn.hidden = true;
    this.backFrameBtn.textContent = opts.isZh() ? "← 返回构图" : "← REFRAME";
    this.backFrameBtn.onclick = () => {
      this.previewStage.hidden = true;
      this.backFrameBtn.hidden = true;
      this.downloadBtn.hidden = true;
      this.viewCompositeBtn.hidden = true;
      this.viewPtRawBtn.hidden = true;
    };

    this.downloadBtn = document.createElement("button");
    this.downloadBtn.type = "button";
    this.downloadBtn.className = "photo-btn primary";
    this.downloadBtn.id = "photoStudioDownload";
    this.downloadBtn.hidden = true;
    this.downloadBtn.textContent = opts.isZh() ? "↓ 下载电影截图" : "↓ DOWNLOAD";
    this.downloadBtn.onclick = () => this.downloadResult();

    actions.append(
      this.viewCompositeBtn,
      this.viewPtRawBtn,
      this.backFrameBtn,
      this.cancelBtn,
      this.captureBtn,
      this.downloadBtn,
    );
    row2.append(this.progressWrap, actions);

    dock.append(this.tuningEl, row1, row2);
    this.root.append(topbar, dock);

    document.body.append(this.previewStage, this.root);
    this.renderTuning();
  }

  private switchView(mode: "final" | "pt-raw"): void {
    this.settings.viewMode = mode;
    this.viewCompositeBtn.classList.toggle("active", mode === "final");
    this.viewPtRawBtn.classList.toggle("active", mode === "pt-raw");
    if (!this.lastResult) return;
    if (mode === "pt-raw") {
      this.afterImg.src = this.lastResult.ptRawDataUrl;
      this.rightLabelEl.textContent = "AFTER · BVH PT RAW (HDR SKY)";
    } else {
      this.afterImg.src = this.lastResult.compositeDataUrl;
      this.rightLabelEl.textContent = "AFTER · BVH PT + OCEAN COMPOSITE";
    }
  }

  private applySplit(): void {
    const pct = `${(this.splitRatio * 100).toFixed(2)}%`;
    this.beforeClip.style.clipPath = `inset(0 ${(100 - this.splitRatio * 100).toFixed(2)}% 0 0)`;
    this.splitLine.style.left = pct;
  }

  private renderTuning(): void {
    const zh = this.opts.isZh();
    this.tuningEl.innerHTML = "";

    const slider = (
      label: string,
      min: number,
      max: number,
      step: number,
      value: number,
      fmt: (v: number) => string,
      onChange: (v: number) => void,
    ) => {
      const wrap = document.createElement("label");
      wrap.className = "photo-slider-field";
      const head = document.createElement("span");
      const nameEl = document.createTextNode(label);
      const valEl = document.createElement("b");
      valEl.textContent = fmt(value);
      head.append(nameEl, valEl);
      const inp = document.createElement("input");
      inp.type = "range";
      inp.min = String(min);
      inp.max = String(max);
      inp.step = String(step);
      inp.value = String(value);
      inp.oninput = () => {
        const v = Number(inp.value);
        valEl.textContent = fmt(v);
        onChange(v);
      };
      wrap.append(head, inp);
      return wrap;
    };

    const toggle = (label: string, checked: boolean, onChange: (v: boolean) => void) => {
      const wrap = document.createElement("label");
      wrap.className = "photo-check-field";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = checked;
      cb.onchange = () => onChange(cb.checked);
      wrap.append(cb, document.createTextNode(label));
      return wrap;
    };

    this.tuningEl.append(
      slider(zh ? "采样 SPP" : "SAMPLES", 8, 128, 8, this.settings.samples, (v) => `${v}`, (v) => { this.settings.samples = v; }),
      slider(zh ? "弹射次数" : "BOUNCES", 1, 8, 1, this.settings.bounces, (v) => `${v}`, (v) => { this.settings.bounces = v; }),
      slider(zh ? "太阳高度角" : "SUN ELEV", -8, 80, 1, this.settings.sunElevationDeg, (v) => `${v}°`, (v) => { this.settings.sunElevationDeg = v; }),
      slider(zh ? "太阳方位角" : "SUN AZIM", -180, 180, 5, this.settings.sunAzimuthDeg, (v) => `${v}°`, (v) => { this.settings.sunAzimuthDeg = v; }),
      slider(zh ? "太阳强度" : "SUN POWER", 0.3, 2.5, 0.05, this.settings.sunIntensity, (v) => v.toFixed(2), (v) => { this.settings.sunIntensity = v; }),
      slider(zh ? "耶稣光强度" : "GOD RAYS", 0, 1.4, 0.04, this.settings.godRaysIntensity, (v) => v.toFixed(2), (v) => { this.settings.godRaysIntensity = v; }),
      slider(zh ? "云量密度" : "CLOUD COVER", 0, 1.0, 0.04, this.settings.cloudDensity, (v) => v.toFixed(2), (v) => { this.settings.cloudDensity = v; }),
      slider(zh ? "曝光" : "EXPOSURE", 0.5, 1.8, 0.02, this.settings.exposure, (v) => v.toFixed(2), (v) => { this.settings.exposure = v; }),
      slider(zh ? "高阈值辉光" : "BLOOM", 0, 1.0, 0.02, this.settings.bloomIntensity, (v) => v.toFixed(2), (v) => { this.settings.bloomIntensity = v; }),
      slider(zh ? "胶片颗粒" : "FILM GRAIN", 0, 0.4, 0.02, this.settings.filmGrain, (v) => v.toFixed(2), (v) => { this.settings.filmGrain = v; }),
      slider(zh ? "暗角" : "VIGNETTE", 0, 0.6, 0.02, this.settings.vignette, (v) => v.toFixed(2), (v) => { this.settings.vignette = v; }),
      toggle(zh ? "天空保护去噪 (À-Trous)" : "SKY-SAFE DENOISE", this.settings.denoiseEnabled, (v) => { this.settings.denoiseEnabled = v; }),
      toggle(zh ? "物理景深 (DoF)" : "PHYSICAL DOF", this.settings.dofEnabled, (v) => { this.settings.dofEnabled = v; }),
      toggle(zh ? "2.39:1 宽银幕" : "2.39:1 LETTERBOX", this.settings.letterbox, (v) => { this.settings.letterbox = v; }),
      toggle("AgX (off = ACES)", this.settings.toneMapping === "agx", (v) => { this.settings.toneMapping = v ? "agx" : "aces"; }),
    );
  }

  isOpen(): boolean {
    return this.openState;
  }

  async open(): Promise<void> {
    if (this.openState) return;
    this.openState = true;
    const angles = this.opts.getInitialSunAngles?.();
    if (angles) {
      this.settings.sunElevationDeg = angles.elevationDeg;
      this.settings.sunAzimuthDeg = angles.azimuthDeg;
      this.renderTuning();
    }
    document.body.classList.add("photo-studio-active");
    this.root.hidden = false;
    this.previewStage.hidden = true;
    this.backFrameBtn.hidden = true;
    this.downloadBtn.hidden = true;
    this.viewCompositeBtn.hidden = true;
    this.viewPtRawBtn.hidden = true;
    const backend = await this.opts.detectBackend();
    this.badgeEl.textContent =
      backend === "bvh-pathtracer"
        ? "BVH PATH TRACER"
        : backend === "webgpu-compute"
          ? "WEBGPU COMPUTE"
          : "WEBGL2 FALLBACK";
    this.badgeEl.classList.toggle("fallback", backend === "webgl2-fallback");
  }

  close(): void {
    if (!this.openState) return;
    this.abortController?.abort();
    this.openState = false;
    document.body.classList.remove("photo-studio-active");
    this.root.hidden = true;
    this.previewStage.hidden = true;
    this.opts.onClose();
  }

  private async runCapture(): Promise<void> {
    if (this.abortController) return;
    this.abortController = new AbortController();
    this.captureBtn.disabled = true;
    this.cancelBtn.hidden = false;
    this.progressWrap.hidden = false;
    this.downloadBtn.hidden = true;
    this.backFrameBtn.hidden = true;
    this.viewCompositeBtn.hidden = true;
    this.viewPtRawBtn.hidden = true;
    this.progressFill.style.width = "3%";
    this.progressText.textContent = "BUILDING BVH...";

    try {
      const result = await this.opts.onStartCapture(
        { ...this.settings },
        this.abortController.signal,
        (p) => {
          this.progressFill.style.width = `${Math.round(p.progress * 100)}%`;
          const geo = p.triangleCount ? ` · ${(p.triangleCount / 1000).toFixed(1)}k tris` : "";
          this.progressText.textContent = `${p.phase.toUpperCase()} · ${p.sample}/${p.totalSamples} SPP${geo} · ${(p.elapsedMs / 1000).toFixed(1)}s`;
        },
        (previewUrl) => {
          this.previewStage.hidden = false;
          this.afterImg.src = previewUrl;
          this.beforeClip.hidden = true;
          this.splitLine.hidden = true;
          this.rightLabelEl.textContent = "LIVE BVH CONVERGING...";
        },
      );
      if (result) {
        this.lastResult = result;
        this.beforeImg.src = result.beforeDataUrl;
        this.beforeClip.hidden = false;
        this.splitLine.hidden = false;
        this.previewStage.hidden = false;
        this.splitRatio = 0.5;
        this.applySplit();
        this.viewCompositeBtn.hidden = false;
        this.viewPtRawBtn.hidden = false;
        this.switchView(this.settings.viewMode === "pt-raw" ? "pt-raw" : "final");
        this.downloadBtn.hidden = false;
        this.backFrameBtn.hidden = false;
        this.progressText.textContent = `DONE · ${result.width}×${result.height} · ${result.samples} SPP · ${(result.triangleCount / 1000).toFixed(1)}k tris · ${(result.elapsedMs / 1000).toFixed(1)}s`;
      } else {
        this.progressText.textContent = "CANCELLED";
        this.previewStage.hidden = true;
      }
    } catch (err) {
      this.progressText.textContent = `ERROR: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      this.abortController = null;
      this.captureBtn.disabled = false;
      this.cancelBtn.hidden = true;
    }
  }

  private downloadResult(): void {
    if (!this.lastResult) return;
    const href =
      this.settings.viewMode === "pt-raw"
        ? this.lastResult.ptRawDataUrl
        : this.lastResult.compositeDataUrl;
    const suffix = this.settings.viewMode === "pt-raw" ? "pt-raw" : "composite";
    const a = document.createElement("a");
    const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    a.href = href;
    a.download = `ntu-intercept-bvh-${suffix}-${ts}.${this.lastResult.format}`;
    a.click();
  }
}
