import { GPUTimer, type WebGPURenderer } from "three/webgpu";
import type { UpscalerMode, UpscalerPresetId } from "../ui/settings";
import type { WebGpuComputeFeatures } from "./webgpu-features";

export interface GpuTimestampPassHook {
  readonly querySet: any;
  readonly beginIndex: number;
  readonly endIndex: number;
  commit(encoder: any): void;
}

export interface GpuProfilerSnapshot {
  frameMs: number;
  particlesPhysicsMs: number;
  particlesCompactMs: number;
  froxelMs: number;
  hizMs: number;
  ndlssSrMs: number;
  ndlssFgMs: number;
  fps: number;
  sampleCount: number;
}

export interface WebGpuProfiler {
  readonly supported: boolean;
  readonly renderTimer: GPUTimer | null;
  readonly particlesTimer: GPUTimer | null;
  readonly snapshot: GpuProfilerSnapshot;
  createPassTimer(label: "froxel" | "hiz" | "particlesCompact" | "ndlssSr" | "ndlssFg"): GpuTimestampPassHook | null;
  recordRenderMs(ms: number): void;
  recordParticlesPhysicsMs(ms: number): void;
  recordFpsTick(nowMs: number): void;
  toggleOverlay(): void;
  setOverlayVisible(visible: boolean): void;
  isOverlayVisible(): boolean;
  updateHud(meta: {
    upscaler: UpscalerMode;
    internalScale: number;
    isEpic?: boolean;
    activePreset?: UpscalerPresetId;
    scaleClamped?: boolean;
    internalWidth?: number;
    internalHeight?: number;
    outputWidth?: number;
    outputHeight?: number;
    epicCineEnabled?: boolean;
    godrays3dEnabled?: boolean;
    stochasticSsrEnabled?: boolean;
    oitEnabled?: boolean;
    multiBounceSsgiEnabled?: boolean;
    cdiNdlssSrWeights?: string;
    cdiNdlssDrsEnabled?: boolean;
    cdiNdlssFgEnabled?: boolean;
    cdiNdlssFgMode?: "off" | "2x" | "3x" | "4x";
    cdiNdlssFgRealFrames?: number;
    cdiNdlssFgGenFrames?: number;
    cdiNdlssFgCuts?: number;
    cdiNdlssVersion?: "v1" | "v2" | "v3" | "none";
    ssgiEnabled: boolean;
    ssgiSupported: boolean;
    tileShadowEnabled: boolean;
    shadowResolution: string;
    shadowGridLabel?: string;
    tierLabel?: string;
    froxelLabel?: string;
    ssgiLabel?: string;
    waterReflEnabled?: boolean;
    waterReflMode?: string;
    features: WebGpuComputeFeatures;
    adapterName: string;
    indirectParticlesActive: number;
    indirectEnabled: boolean;
    bundleGroupActive: boolean;
    bundleGroupVersion: number;
    onSelectUpscaler: (mode: UpscalerMode) => void;
    onSelectPreset?: (preset: UpscalerPresetId) => void;
    onToggleCine?: () => void;
    onToggleGodrays3d?: () => void;
    onToggleSsrMode?: () => void;
    onToggleCdiNdlssFg?: () => void;
    onToggleSsgi?: () => void;
    onToggleTileShadow?: () => void;
    onToggleWaterRefl?: () => void;
  }): void;
  dispose(): void;
}

const SLOTS = 3; // Ring buffer slots for zero-stall async timestamp readback
const QUERY_PAIRS_PER_SLOT = 5; // froxel, hiz, particlesCompact, ndlssSr, ndlssFg
const QUERIES_PER_SLOT = QUERY_PAIRS_PER_SLOT * 2;
const RESOLVE_STRIDE_BYTES = 256; // WebGPU spec requires resolveQuerySet destinationOffset aligned to 256 bytes
const LABEL_PAIR: Record<"froxel" | "hiz" | "particlesCompact" | "ndlssSr" | "ndlssFg", number> = {
  froxel: 0,
  hiz: 1,
  particlesCompact: 2,
  ndlssSr: 3,
  ndlssFg: 4,
};

function ema(prev: number, next: number, alpha = 0.16): number {
  if (!Number.isFinite(next) || next < 0 || next > 1000) return prev;
  return prev === 0 ? next : prev * (1 - alpha) + next * alpha;
}

export function createWebGpuProfiler(
  renderer: WebGPURenderer,
  features: WebGpuComputeFeatures,
): WebGpuProfiler {
  const device = (renderer.backend as unknown as { device?: any }).device;
  const supported = Boolean(features.timestampQueryEnabled && device);
  const renderTimer = supported ? new GPUTimer(renderer) : null;
  const particlesTimer = supported ? new GPUTimer(renderer) : null;

  const usage = (globalThis as any).GPUBufferUsage;
  const mapMode = (globalThis as any).GPUMapMode;

  const slots: Array<{
    querySet: any;
    resolveBuffer: any;
    readBuffer: any;
    inFlight: boolean;
    dirty: boolean;
    usedPairs: Set<number>;
  }> = [];

  if (supported && usage && mapMode) {
    for (let i = 0; i < SLOTS; i++) {
      const querySet = device.createQuerySet({ type: "timestamp", count: QUERIES_PER_SLOT });
      const byteSize = QUERY_PAIRS_PER_SLOT * RESOLVE_STRIDE_BYTES;
      const resolveBuffer = device.createBuffer({
        size: byteSize,
        usage: usage.QUERY_RESOLVE | usage.COPY_SRC,
      });
      const readBuffer = device.createBuffer({
        size: byteSize,
        usage: usage.COPY_DST | usage.MAP_READ,
      });
      slots.push({
        querySet,
        resolveBuffer,
        readBuffer,
        inFlight: false,
        dirty: false,
        usedPairs: new Set(),
      });
    }
  }

  let slotCursor = 0;
  let lastFpsStamp = performance.now();
  let fpsAccumFrames = 0;
  let disposed = false;

  const snapshot: GpuProfilerSnapshot = {
    frameMs: 0,
    particlesPhysicsMs: 0,
    particlesCompactMs: 0,
    froxelMs: 0,
    hizMs: 0,
    ndlssSrMs: 0,
    ndlssFgMs: 0,
    fps: 0,
    sampleCount: 0,
  };

  const pollReadback = (slotIndex: number) => {
    const slot = slots[slotIndex];
    if (!slot || slot.inFlight || !slot.dirty || disposed) return;
    slot.inFlight = true;
    const pairsSnapshot = [...slot.usedPairs];
    slot.usedPairs.clear();
    slot.dirty = false;
    void slot.readBuffer.mapAsync(mapMode.READ)
      .then(() => {
        if (disposed) return;
        const times = new BigUint64Array(slot.readBuffer.getMappedRange());
        for (const pair of pairsSnapshot) {
          const base = (pair * RESOLVE_STRIDE_BYTES) / 8;
          const start = times[base];
          const end = times[base + 1];
          if (end >= start && start > 0n) {
            const ms = Number(end - start) / 1_000_000;
            if (pair === LABEL_PAIR.froxel) snapshot.froxelMs = ema(snapshot.froxelMs, ms);
            else if (pair === LABEL_PAIR.hiz) snapshot.hizMs = ema(snapshot.hizMs, ms);
            else if (pair === LABEL_PAIR.particlesCompact) snapshot.particlesCompactMs = ema(snapshot.particlesCompactMs, ms);
            else if (pair === LABEL_PAIR.ndlssSr) snapshot.ndlssSrMs = ema(snapshot.ndlssSrMs, ms);
            else if (pair === LABEL_PAIR.ndlssFg) snapshot.ndlssFgMs = ema(snapshot.ndlssFgMs, ms);
          }
        }
        snapshot.sampleCount++;
      })
      .catch(() => { /* ignore transient lost/unmapped readbacks */ })
      .finally(() => {
        try { slot.readBuffer.unmap(); } catch { /* ignore */ }
        slot.inFlight = false;
      });
  };

  let overlay: HTMLElement | null = null;
  let overlayTitleEl: HTMLElement | null = null;
  let overlayStatsEl: HTMLElement | null = null;
  let overlayButtons: Record<"traa" | "taau" | "fsr1", HTMLButtonElement> | null = null;
  let overlayEpicButtons: Record<string, HTMLButtonElement> | null = null;
  let overlayUpscalerContainer: HTMLElement | null = null;
  let overlayEpicPresetContainer: HTMLElement | null = null;
  let overlayCineRow: HTMLElement | null = null;
  let overlayCineBtn: HTMLButtonElement | null = null;
  let overlayEpicPhysicsRow: HTMLElement | null = null;
  let overlayGodraysBtn: HTMLButtonElement | null = null;
  let overlaySsrModeBtn: HTMLButtonElement | null = null;
  let overlayCdiNdlssFgBtn: HTMLButtonElement | null = null;
  let overlaySsgiBtn: HTMLButtonElement | null = null;
  let overlayShadowBtn: HTMLButtonElement | null = null;
  let overlayWaterReflBtn: HTMLButtonElement | null = null;
  let overlayVisible = new URLSearchParams(location.search).get("gpuStats") === "on";
  let currentUpscalerHandler: ((mode: UpscalerMode) => void) | null = null;
  let currentPresetHandler: ((preset: UpscalerPresetId) => void) | null = null;
  let currentCineHandler: (() => void) | null = null;
  let currentGodraysHandler: (() => void) | null = null;
  let currentSsrModeHandler: (() => void) | null = null;
  let currentCdiNdlssFgHandler: (() => void) | null = null;
  let currentSsgiHandler: (() => void) | null = null;
  let currentShadowHandler: (() => void) | null = null;
  let currentWaterReflHandler: (() => void) | null = null;

  const ensureOverlay = () => {
    if (overlay) return;
    overlay = document.createElement("aside");
    overlay.id = "gpuProfilerOverlay";
    overlay.hidden = !overlayVisible;
    overlay.style.cssText = [
      "position:fixed",
      "left:344px",
      "top:106px",
      "z-index:11500",
      "min-width:300px",
      "padding:10px 12px",
      "background:rgba(4,13,22,0.84)",
      "border:1px solid rgba(94,218,255,0.45)",
      "box-shadow:0 10px 28px rgba(0,0,0,0.45)",
      "color:#d8f1ff",
      "font:11px/1.45 'IBM Plex Mono',monospace",
      "backdrop-filter:blur(8px)",
      "pointer-events:auto",
    ].join(";");
    overlay.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;border-bottom:1px solid rgba(94,218,255,0.22);padding-bottom:4px">
        <strong id="gpuProfTitle" style="letter-spacing:1px;color:#6be6ff">WEBGPU PROFILER [P]</strong>
        <span id="gpuProfClose" style="cursor:pointer;opacity:0.75;padding:0 4px">×</span>
      </div>
      <div id="gpuProfUpscalers" style="display:flex;gap:4px;margin-bottom:6px">
        <button type="button" data-upscaler="traa" style="flex:1;padding:3px 4px;font:inherit;cursor:pointer;border:1px solid rgba(94,218,255,0.3);background:#0c2235;color:#cde8f7">TRAA 1.0x</button>
        <button type="button" data-upscaler="taau" style="flex:1;padding:3px 4px;font:inherit;cursor:pointer;border:1px solid rgba(94,218,255,0.3);background:#0c2235;color:#cde8f7">TAAU 0.75x</button>
        <button type="button" data-upscaler="fsr1" style="flex:1;padding:3px 4px;font:inherit;cursor:pointer;border:1px solid rgba(94,218,255,0.3);background:#0c2235;color:#cde8f7">FSR1 0.75x</button>
      </div>
      <div id="gpuProfEpicPresets" hidden style="display:flex;gap:3px;margin-bottom:6px">
        <button type="button" data-preset="taau-2.0" style="flex:1;padding:3px 2px;font:inherit;cursor:pointer;border:1px solid rgba(255,216,138,0.35);background:#1a1508;color:#ffe6b3">2.0x</button>
        <button type="button" data-preset="taau-1.5" style="flex:1;padding:3px 2px;font:inherit;cursor:pointer;border:1px solid rgba(255,216,138,0.35);background:#1a1508;color:#ffe6b3">1.5x</button>
        <button type="button" data-preset="taau-1.25" style="flex:1;padding:3px 2px;font:inherit;cursor:pointer;border:1px solid rgba(255,216,138,0.35);background:#1a1508;color:#ffe6b3">1.25x</button>
        <button type="button" data-preset="traa" style="flex:1;padding:3px 2px;font:inherit;cursor:pointer;border:1px solid rgba(94,218,255,0.3);background:#0c2235;color:#cde8f7">1.0x</button>
        <button type="button" data-preset="cdi-ndlss-balanced" style="flex:1;padding:3px 2px;font:inherit;cursor:pointer;border:1px solid rgba(110,255,196,0.4);background:#092620;color:#aef7dc">nDLSS</button>
        <button type="button" data-preset="taau-0.85" style="flex:1;padding:3px 2px;font:inherit;cursor:pointer;border:1px solid rgba(94,218,255,0.3);background:#0c2235;color:#cde8f7">0.85x</button>
        <button type="button" data-preset="fsr1" style="flex:1;padding:3px 2px;font:inherit;cursor:pointer;border:1px solid rgba(94,218,255,0.3);background:#0c2235;color:#cde8f7">FSR1</button>
      </div>
      <div id="gpuProfCineRow" hidden style="display:flex;gap:4px;margin-bottom:6px">
        <button type="button" id="gpuProfCineBtn" style="flex:1;padding:3px 4px;font:inherit;cursor:pointer;border:1px solid rgba(255,216,138,0.45);background:#33260b;color:#ffe6b3">CINE: ON (32³+1.0x)</button>
        <button type="button" id="gpuProfNdlssFgBtn" style="flex:1;padding:3px 4px;font:inherit;cursor:pointer;border:1px solid rgba(110,255,196,0.35);background:#0c2235;color:#9cc0d6">nFG 2x: OFF</button>
      </div>
      <div id="gpuProfEpicPhysicsRow" hidden style="display:flex;gap:4px;margin-bottom:6px">
        <button type="button" id="gpuProfGodraysBtn" style="flex:1;padding:3px 4px;font:inherit;cursor:pointer;border:1px solid rgba(255,216,138,0.4);background:#33260b;color:#ffe6b3">GODRAYS 3D: ON</button>
        <button type="button" id="gpuProfSsrModeBtn" style="flex:1;padding:3px 4px;font:inherit;cursor:pointer;border:1px solid rgba(255,216,138,0.4);background:#33260b;color:#ffe6b3">SSR: GGX</button>
      </div>
      <div id="gpuProfQualityToggles" style="display:flex;gap:4px;margin-bottom:6px">
        <button type="button" id="gpuProfSsgiBtn" style="flex:1;padding:3px 4px;font:inherit;cursor:pointer;border:1px solid rgba(94,218,255,0.3);background:#0c2235;color:#cde8f7">SSGI: ON</button>
        <button type="button" id="gpuProfShadowBtn" style="flex:1;padding:3px 4px;font:inherit;cursor:pointer;border:1px solid rgba(94,218,255,0.3);background:#0c2235;color:#cde8f7">TILE SHADOW: 4K</button>
      </div>
      <div style="display:flex;gap:4px;margin-bottom:6px">
        <button type="button" id="gpuProfWaterReflBtn" style="flex:1;padding:3px 4px;font:inherit;cursor:pointer;border:1px solid rgba(94,218,255,0.3);background:#0c2235;color:#cde8f7">WATER REFL: PLANAR</button>
      </div>
      <pre id="gpuProfStats" style="margin:0;white-space:pre;font:inherit;color:#b8d7ea"></pre>
    `;
    document.body.appendChild(overlay);
    overlayTitleEl = overlay.querySelector("#gpuProfTitle") as HTMLElement;
    overlayStatsEl = overlay.querySelector("#gpuProfStats") as HTMLElement;
    (overlay.querySelector("#gpuProfClose") as HTMLElement).onclick = () => {
      overlayVisible = false;
      if (overlay) overlay.hidden = true;
    };
    overlayUpscalerContainer = overlay.querySelector("#gpuProfUpscalers") as HTMLElement;
    overlayEpicPresetContainer = overlay.querySelector("#gpuProfEpicPresets") as HTMLElement;
    overlayCineRow = overlay.querySelector("#gpuProfCineRow") as HTMLElement;
    overlayCineBtn = overlay.querySelector("#gpuProfCineBtn") as HTMLButtonElement;
    overlayCineBtn.onclick = () => currentCineHandler?.();
    overlayCdiNdlssFgBtn = overlay.querySelector("#gpuProfNdlssFgBtn") as HTMLButtonElement;
    overlayCdiNdlssFgBtn.onclick = () => currentCdiNdlssFgHandler?.();
    overlayEpicPhysicsRow = overlay.querySelector("#gpuProfEpicPhysicsRow") as HTMLElement;
    overlayGodraysBtn = overlay.querySelector("#gpuProfGodraysBtn") as HTMLButtonElement;
    overlaySsrModeBtn = overlay.querySelector("#gpuProfSsrModeBtn") as HTMLButtonElement;
    overlayGodraysBtn.onclick = () => currentGodraysHandler?.();
    overlaySsrModeBtn.onclick = () => currentSsrModeHandler?.();
    const epicPresetIds: UpscalerPresetId[] = ["taau-2.0", "taau-1.5", "taau-1.25", "traa", "cdi-ndlss-balanced", "taau-0.85", "fsr1"];
    overlayEpicButtons = {};
    for (const preset of epicPresetIds) {
      const btn = overlay.querySelector(`[data-preset="${preset}"]`) as HTMLButtonElement;
      btn.onclick = () => currentPresetHandler?.(preset);
      overlayEpicButtons[preset] = btn;
    }
    const btnTraa = overlay.querySelector('[data-upscaler="traa"]') as HTMLButtonElement;
    const btnTaau = overlay.querySelector('[data-upscaler="taau"]') as HTMLButtonElement;
    const btnFsr1 = overlay.querySelector('[data-upscaler="fsr1"]') as HTMLButtonElement;
    overlayButtons = { traa: btnTraa, taau: btnTaau, fsr1: btnFsr1 };
    (["traa", "taau", "fsr1"] as const).forEach((mode) => {
      overlayButtons![mode].onclick = () => currentUpscalerHandler?.(mode);
    });
    overlaySsgiBtn = overlay.querySelector("#gpuProfSsgiBtn") as HTMLButtonElement;
    overlayShadowBtn = overlay.querySelector("#gpuProfShadowBtn") as HTMLButtonElement;
    overlayWaterReflBtn = overlay.querySelector("#gpuProfWaterReflBtn") as HTMLButtonElement;
    overlaySsgiBtn.onclick = () => currentSsgiHandler?.();
    overlayShadowBtn.onclick = () => currentShadowHandler?.();
    overlayWaterReflBtn.onclick = () => currentWaterReflHandler?.();
  };

  if (overlayVisible) ensureOverlay();

  return {
    supported,
    renderTimer,
    particlesTimer,
    snapshot,
    createPassTimer(label) {
      if (!supported || slots.length === 0) return null;
      const pair = LABEL_PAIR[label];
      const slotIndex = slotCursor;
      const slot = slots[slotIndex];
      if (slot.inFlight || slot.readBuffer.mapState !== "unmapped") return null;
      return {
        querySet: slot.querySet,
        beginIndex: pair * 2,
        endIndex: pair * 2 + 1,
        commit(encoder) {
          slot.usedPairs.add(pair);
          slot.dirty = true;
          const offset = pair * RESOLVE_STRIDE_BYTES;
          encoder.resolveQuerySet(slot.querySet, pair * 2, 2, slot.resolveBuffer, offset);
          encoder.copyBufferToBuffer(slot.resolveBuffer, offset, slot.readBuffer, offset, 16);
          if (label === "hiz" || slot.usedPairs.size >= 2) {
            slotCursor = (slotCursor + 1) % slots.length;
            // Defer mapAsync until after the caller submits the finished command buffer.
            queueMicrotask(() => pollReadback(slotIndex));
          }
        },
      };
    },
    recordRenderMs(ms) {
      snapshot.frameMs = ema(snapshot.frameMs, ms);
      snapshot.sampleCount++;
    },
    recordParticlesPhysicsMs(ms) {
      snapshot.particlesPhysicsMs = ema(snapshot.particlesPhysicsMs, ms);
    },
    recordFpsTick(nowMs) {
      fpsAccumFrames++;
      const dt = nowMs - lastFpsStamp;
      if (dt >= 400) {
        snapshot.fps = (fpsAccumFrames * 1000) / dt;
        fpsAccumFrames = 0;
        lastFpsStamp = nowMs;
      }
    },
    toggleOverlay() {
      overlayVisible = !overlayVisible;
      ensureOverlay();
      if (overlay) overlay.hidden = !overlayVisible;
    },
    setOverlayVisible(visible) {
      overlayVisible = visible;
      if (visible) ensureOverlay();
      if (overlay) overlay.hidden = !visible;
    },
    isOverlayVisible() {
      return overlayVisible;
    },
    updateHud(meta) {
      currentUpscalerHandler = meta.onSelectUpscaler;
      currentPresetHandler = meta.onSelectPreset ?? null;
      currentCineHandler = meta.onToggleCine ?? null;
      currentGodraysHandler = meta.onToggleGodrays3d ?? null;
      currentSsrModeHandler = meta.onToggleSsrMode ?? null;
      currentCdiNdlssFgHandler = meta.onToggleCdiNdlssFg ?? null;
      currentSsgiHandler = meta.onToggleSsgi ?? null;
      currentShadowHandler = meta.onToggleTileShadow ?? null;
      currentWaterReflHandler = meta.onToggleWaterRefl ?? null;
      if (!overlayVisible) return;
      ensureOverlay();
      if (overlay) overlay.hidden = false;
      const isEpicMode = Boolean(meta.isEpic);
      if (overlayUpscalerContainer) overlayUpscalerContainer.style.display = isEpicMode ? "none" : "flex";
      if (overlayEpicPresetContainer) {
        overlayEpicPresetContainer.hidden = !isEpicMode;
        overlayEpicPresetContainer.style.display = isEpicMode ? "flex" : "none";
      }
      if (overlayCineRow) {
        overlayCineRow.hidden = !isEpicMode;
        overlayCineRow.style.display = isEpicMode ? "flex" : "none";
      }
      if (overlayEpicPhysicsRow) {
        overlayEpicPhysicsRow.hidden = !isEpicMode;
        overlayEpicPhysicsRow.style.display = isEpicMode ? "flex" : "none";
      }
      if (isEpicMode && overlayGodraysBtn) {
        const gOn = Boolean(meta.godrays3dEnabled);
        overlayGodraysBtn.textContent = gOn ? "GODRAYS 3D: ON" : "GODRAYS: 2D";
        overlayGodraysBtn.style.background = gOn ? "#5c4212" : "#0c2235";
        overlayGodraysBtn.style.borderColor = gOn ? "#ffd88a" : "rgba(94,218,255,0.28)";
        overlayGodraysBtn.style.color = gOn ? "#fff6dc" : "#9cc0d6";
      }
      if (isEpicMode && overlaySsrModeBtn) {
        const ggxOn = Boolean(meta.stochasticSsrEnabled);
        overlaySsrModeBtn.textContent = ggxOn ? "SSR: GGX" : "SSR: MIRROR";
        overlaySsrModeBtn.style.background = ggxOn ? "#5c4212" : "#0c2235";
        overlaySsrModeBtn.style.borderColor = ggxOn ? "#ffd88a" : "rgba(94,218,255,0.28)";
        overlaySsrModeBtn.style.color = ggxOn ? "#fff6dc" : "#9cc0d6";
      }
      if (isEpicMode && overlayEpicButtons) {
        for (const [preset, btn] of Object.entries(overlayEpicButtons)) {
          const isDlssBtn = preset === "cdi-ndlss-balanced";
          const active = isDlssBtn
            ? meta.upscaler === "cdi-ndlss"
            : meta.activePreset === preset;
          const isSsaa = preset === "taau-2.0" || preset === "taau-1.5" || preset === "taau-1.25";
          btn.style.background = active ? (isDlssBtn ? "#115e46" : isSsaa ? "#5c4212" : "#1a567a") : (isDlssBtn ? "#092620" : isSsaa ? "#1a1508" : "#0c2235");
          btn.style.borderColor = active ? (isDlssBtn ? "#6effc4" : isSsaa ? "#ffd88a" : "#6be6ff") : (isDlssBtn ? "rgba(110,255,196,0.4)" : isSsaa ? "rgba(255,216,138,0.32)" : "rgba(94,218,255,0.28)");
          btn.style.color = active ? "#ffffff" : (isDlssBtn ? "#aef7dc" : isSsaa ? "#ffe6b3" : "#9cc0d6");
        }
      }
      if (isEpicMode && overlayCdiNdlssFgBtn) {
        const fgMode = meta.cdiNdlssFgMode ?? (meta.cdiNdlssFgEnabled ? "2x" : "off");
        const fgOn = fgMode !== "off";
        overlayCdiNdlssFgBtn.textContent = fgOn ? `MFG ${fgMode.toUpperCase()}` : "MFG: OFF";
        overlayCdiNdlssFgBtn.style.background = fgOn ? "#115e46" : "#0c2235";
        overlayCdiNdlssFgBtn.style.borderColor = fgOn ? "#6effc4" : "rgba(110,255,196,0.35)";
        overlayCdiNdlssFgBtn.style.color = fgOn ? "#eafff5" : "#9cc0d6";
      }
      if (isEpicMode && overlayCineBtn) {
        const cineOn = Boolean(meta.epicCineEnabled);
        overlayCineBtn.textContent = cineOn ? "CINE: ON (32³+1.0x)" : "CINE: OFF (16³+0.75x)";
        overlayCineBtn.style.background = cineOn ? "#5c4212" : "#0c2235";
        overlayCineBtn.style.borderColor = cineOn ? "#ffd88a" : "rgba(94,218,255,0.28)";
        overlayCineBtn.style.color = cineOn ? "#fff6dc" : "#9cc0d6";
      }
      if (overlayButtons) {
        (["traa", "taau", "fsr1"] as const).forEach((mode) => {
          const active = meta.upscaler === mode;
          overlayButtons![mode].style.background = active ? "#1a567a" : "#0c2235";
          overlayButtons![mode].style.borderColor = active ? "#6be6ff" : "rgba(94,218,255,0.28)";
          overlayButtons![mode].style.color = active ? "#ffffff" : "#9cc0d6";
        });
      }
      if (overlaySsgiBtn) {
        const ssgiLabel = !meta.ssgiSupported ? "SSGI: N/A" : meta.ssgiEnabled ? "SSGI: ON" : "SSGI: OFF (GTAO)";
        overlaySsgiBtn.textContent = ssgiLabel;
        overlaySsgiBtn.disabled = !meta.ssgiSupported;
        overlaySsgiBtn.style.background = meta.ssgiEnabled ? "#1a567a" : "#0c2235";
        overlaySsgiBtn.style.borderColor = meta.ssgiEnabled ? "#6be6ff" : "rgba(94,218,255,0.28)";
        overlaySsgiBtn.style.color = meta.ssgiEnabled ? "#ffffff" : "#9cc0d6";
      }
      if (overlayTitleEl) {
        const isEpicTitle = Boolean(meta.tierLabel?.includes("EPIC"));
        overlayTitleEl.textContent = meta.tierLabel ? `${meta.tierLabel} [P]` : "WEBGPU PROFILER [P]";
        overlayTitleEl.style.color = isEpicTitle ? "#ffd88a" : "#6be6ff";
      }
      if (overlayShadowBtn) {
        const gridTag = meta.shadowGridLabel === "4x4" ? "8K (4x4)" : "4K";
        overlayShadowBtn.textContent = meta.tileShadowEnabled ? `TILE SHADOW: ${gridTag}` : "SHADOW: 2K";
        overlayShadowBtn.style.background = meta.tileShadowEnabled ? "#1a567a" : "#0c2235";
        overlayShadowBtn.style.borderColor = meta.tileShadowEnabled ? "#6be6ff" : "rgba(94,218,255,0.28)";
        overlayShadowBtn.style.color = meta.tileShadowEnabled ? "#ffffff" : "#9cc0d6";
      }
      if (overlayWaterReflBtn) {
        const reflOn = Boolean(meta.waterReflEnabled);
        const reflScale = meta.waterReflMode?.includes("0.75X") ? "0.75x" : "0.5x";
        overlayWaterReflBtn.textContent = reflOn ? `WATER REFL: PLANAR ${reflScale}` : "WATER REFL: LUT ONLY";
        overlayWaterReflBtn.style.background = reflOn ? "#1a567a" : "#0c2235";
        overlayWaterReflBtn.style.borderColor = reflOn ? "#6be6ff" : "rgba(94,218,255,0.28)";
        overlayWaterReflBtn.style.color = reflOn ? "#ffffff" : "#9cc0d6";
      }
      if (overlayStatsEl) {
        const particlesTotal = snapshot.particlesPhysicsMs + snapshot.particlesCompactMs;
        const grid = meta.shadowGridLabel ?? "2x2";
        const resLine = meta.internalWidth && meta.outputWidth
          ? `RES     : ${meta.internalWidth}x${meta.internalHeight} -> ${meta.outputWidth}x${meta.outputHeight}${meta.scaleClamped ? " (CLAMPED!)" : ""}`
          : null;
        const cineLine = isEpicMode
          ? meta.upscaler === "cdi-ndlss"
            ? `CINE    : ${meta.epicCineEnabled ? "ON (32³ LUT + ANAMORPHIC · nDLSS BUDGET)" : "OFF (16³ LUT · nDLSS BUDGET)"}`
            : `CINE    : ${meta.epicCineEnabled ? "ON (32³ LUT + ANAMORPHIC + 1.0x SSGI/SSR)" : "OFF (16³ LUT + 0.75x SSGI/SSR)"}`
          : null;
        const physicsLine = isEpicMode
          ? `OPTICS  : RAY=${meta.godrays3dEnabled ? "3D_SHADOW" : "2D_RADIAL"} | SSR=${meta.stochasticSsrEnabled ? "GGX_DENOISED" : "MIRROR"} | OIT=${meta.oitEnabled ? "ON" : "OFF"}`
          : null;
        const fgModeLabel = meta.cdiNdlssFgMode ?? (meta.cdiNdlssFgEnabled ? "2x" : "off");
        const fgMult = fgModeLabel === "4x" ? 4 : fgModeLabel === "3x" ? 3 : fgModeLabel === "2x" ? 2 : 1;
        const verTag = meta.cdiNdlssVersion && meta.cdiNdlssVersion !== "none" ? meta.cdiNdlssVersion.toUpperCase() : "ON";
        const dlssLine = meta.upscaler === "cdi-ndlss" || meta.cdiNdlssFgEnabled
          ? `nDLSS   : SR=${meta.upscaler === "cdi-ndlss" ? `${verTag} (${meta.cdiNdlssSrWeights ?? "ON"})` : "OFF"}${meta.cdiNdlssDrsEnabled ? " [DRS]" : ""} | MFG=${fgModeLabel !== "off" ? `${fgModeLabel.toUpperCase()} (${meta.cdiNdlssFgRealFrames ?? 0}R/${meta.cdiNdlssFgGenFrames ?? 0}G c=${meta.cdiNdlssFgCuts ?? 0})` : "OFF"}`
          : null;
        const fpsLabel = fgMult > 1
          ? `${(snapshot.fps / fgMult).toFixed(1)} -> ${snapshot.fps.toFixed(1)} (${fgMult}X)`
          : snapshot.fps.toFixed(1);
        overlayStatsEl.textContent = [
          `TIER    : ${meta.tierLabel ?? "WEBGPU ULTRA"}`,
          `ADAPTER : ${meta.adapterName || "WebGPU"}`,
          `FPS     : ${fpsLabel} | SCALE: ${meta.internalScale.toFixed(2)}x (${meta.upscaler.toUpperCase()})`,
          ...(resLine ? [resLine] : []),
          ...(cineLine ? [cineLine] : []),
          ...(physicsLine ? [physicsLine] : []),
          ...(dlssLine ? [dlssLine] : []),
          `FRAME   : ${snapshot.frameMs.toFixed(2)} ms  (GPUTimer)`,
          `FROXEL  : ${snapshot.froxelMs.toFixed(3)} ms  (${meta.froxelLabel ?? "120x68x48"})`,
          `HI-Z    : ${snapshot.hizMs.toFixed(3)} ms  (rg32float)`,
          `PARTICLE: ${particlesTotal.toFixed(3)} ms  (phy ${snapshot.particlesPhysicsMs.toFixed(3)} / cmp ${snapshot.particlesCompactMs.toFixed(3)})`,
          `SSGI    : ${!meta.ssgiSupported ? "UNSUPPORTED" : meta.ssgiEnabled ? (meta.ssgiLabel ?? "ON (RECURRENT 0.5x)") : "OFF (GTAO FALLBACK)"}`,
          `WATER   : ${meta.waterReflMode ?? (meta.waterReflEnabled ? "PLANAR_0.5X_SKY_LUT" : "SKY_LUT_ONLY")}`,
          `SHADOW  : ${meta.tileShadowEnabled ? `TILE ${grid} (${meta.shadowResolution} FOLLOW)` : `SINGLE (${meta.shadowResolution})`}`,
          `INDIRECT: ${meta.indirectEnabled ? `ON (${meta.indirectParticlesActive} alive)` : "OFF"}`,
          `BUNDLE  : ${meta.bundleGroupActive ? `ON (v${meta.bundleGroupVersion})` : "OFF"}`,
          `HW FLAGS: f16=${meta.features.shaderF16Enabled ? "ON" : "OFF"} sg=${meta.features.subgroupsEnabled ? `ON(${meta.features.subgroupMinSize}-${meta.features.subgroupMaxSize})` : "OFF"} tq=${meta.features.timestampQueryEnabled ? "ON" : "OFF"}`,
        ].join("\n");
      }
    },
    dispose() {
      disposed = true;
      for (const slot of slots) {
        try { slot.querySet.destroy(); } catch { /* ignore */ }
        try { slot.resolveBuffer.destroy(); } catch { /* ignore */ }
        try { slot.readBuffer.destroy(); } catch { /* ignore */ }
      }
      overlay?.remove();
      overlay = null;
    },
  };
}
