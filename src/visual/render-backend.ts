import * as THREE from "three";
import { WebGPURenderer } from "three/webgpu";
import { ClusteredLighting } from "three/addons/lighting/ClusteredLighting.js";
import type { GraphicsTier } from "../ui/settings";

export type RenderBackendMode = "webgl2" | "webgpu";
export type NativeUltraStatus = "idle" | "active" | "unsupported" | "failed";

export interface BootstrappedRenderer {
  readonly mode: RenderBackendMode;
  readonly canvas: HTMLCanvasElement;
  readonly webglRenderer: THREE.WebGLRenderer | null;
  readonly webgpuRenderer: WebGPURenderer | null;
  readonly renderer: THREE.WebGLRenderer | WebGPURenderer;
  readonly requestedTier: GraphicsTier;
  readonly activeTier: GraphicsTier;
  readonly ultraStatus: NativeUltraStatus;
  readonly ultraError: string;
  readonly adapterName: string;
  readonly adapterInfo: { subgroupMinSize?: number; subgroupMaxSize?: number } | null;
}

export function resolveRequestedGraphicsTier(settingsTier: GraphicsTier): GraphicsTier {
  const params = new URLSearchParams(location.search);
  const explicitTier = params.get("tier") ?? params.get("graphicsTier");
  if (explicitTier === "webgpu-ultra" || explicitTier === "ultra") return "webgpu-ultra";
  if (explicitTier === "high-quality" || explicitTier === "high") return "high-quality";
  if (explicitTier === "standard" || explicitTier === "low") return "standard";
  const flag = params.get("webgpuUltra");
  if (flag === "on" || flag === "true" || flag === "1") return "webgpu-ultra";
  if (flag === "off" || flag === "false" || flag === "0") return settingsTier === "webgpu-ultra" ? "high-quality" : settingsTier;
  return settingsTier;
}

function replaceCanvasInPlace(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const replacement = document.createElement("canvas");
  replacement.id = canvas.id;
  replacement.className = canvas.className;
  replacement.style.cssText = canvas.style.cssText;
  replacement.width = canvas.width;
  replacement.height = canvas.height;
  canvas.parentNode?.replaceChild(replacement, canvas);
  return replacement;
}

export async function bootstrapRenderer(
  initialCanvas: HTMLCanvasElement,
  settingsTier: GraphicsTier,
): Promise<BootstrappedRenderer> {
  const requestedTier = resolveRequestedGraphicsTier(settingsTier);
  const displayPixelRatio = Math.min(devicePixelRatio, 2);

  if (requestedTier === "webgpu-ultra") {
    const gpu = (navigator as Navigator & { gpu?: any }).gpu;
    if (!gpu) {
      const webglRenderer = createWebGlRenderer(initialCanvas, displayPixelRatio);
      return {
        mode: "webgl2",
        canvas: initialCanvas,
        webglRenderer,
        webgpuRenderer: null,
        renderer: webglRenderer,
        requestedTier,
        activeTier: "high-quality",
        ultraStatus: "unsupported",
        ultraError: "WebGPU is unavailable in this browser",
        adapterName: "",
        adapterInfo: null,
      };
    }

    let adapter: any = null;
    try {
      adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
      if (!adapter) adapter = await gpu.requestAdapter();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const webglRenderer = createWebGlRenderer(initialCanvas, displayPixelRatio);
      return {
        mode: "webgl2",
        canvas: initialCanvas,
        webglRenderer,
        webgpuRenderer: null,
        renderer: webglRenderer,
        requestedTier,
        activeTier: "high-quality",
        ultraStatus: "failed",
        ultraError: `WebGPU adapter request failed: ${message}`,
        adapterName: "",
        adapterInfo: null,
      };
    }

    if (!adapter) {
      const webglRenderer = createWebGlRenderer(initialCanvas, displayPixelRatio);
      return {
        mode: "webgl2",
        canvas: initialCanvas,
        webglRenderer,
        webgpuRenderer: null,
        renderer: webglRenderer,
        requestedTier,
        activeTier: "high-quality",
        ultraStatus: "unsupported",
        ultraError: "No WebGPU adapter was found",
        adapterName: "",
        adapterInfo: null,
      };
    }

    let adapterName = "";
    let adapterInfo: { subgroupMinSize?: number; subgroupMaxSize?: number } | null = null;
    try {
      const info = (adapter as unknown as {
        info?: { vendor?: string; architecture?: string; description?: string; subgroupMinSize?: number; subgroupMaxSize?: number };
      }).info;
      adapterName = info?.description || [info?.vendor, info?.architecture].filter(Boolean).join(" ") || "WebGPU Adapter";
      adapterInfo = info ? { subgroupMinSize: info.subgroupMinSize, subgroupMaxSize: info.subgroupMaxSize } : null;
    } catch {
      adapterName = "WebGPU Adapter";
    }

    let webgpuRenderer: WebGPURenderer | null = null;
    try {
      webgpuRenderer = new WebGPURenderer({
        canvas: initialCanvas,
        antialias: false,
        powerPreference: "high-performance",
      });
      webgpuRenderer.lighting = new ClusteredLighting(1024, 32, 24, 64);
      webgpuRenderer.setPixelRatio(displayPixelRatio);
      webgpuRenderer.setSize(innerWidth, innerHeight);
      webgpuRenderer.shadowMap.enabled = true;
      webgpuRenderer.shadowMap.type = THREE.PCFSoftShadowMap;
      webgpuRenderer.outputColorSpace = THREE.SRGBColorSpace;
      webgpuRenderer.toneMapping = THREE.ACESFilmicToneMapping;
      webgpuRenderer.toneMappingExposure = 1.08;
      await webgpuRenderer.init();
      const backend = webgpuRenderer.backend as unknown as { isWebGPUBackend?: boolean; device?: any; constructor?: { name?: string } };
      if (!backend?.device) {
        throw new Error("WebGPURenderer initialized without a native WebGPU device");
      }
      return {
        mode: "webgpu",
        canvas: initialCanvas,
        webglRenderer: null,
        webgpuRenderer,
        renderer: webgpuRenderer,
        requestedTier,
        activeTier: "webgpu-ultra",
        ultraStatus: "active",
        ultraError: "",
        adapterName,
        adapterInfo,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn("Native WebGPU Ultra initialization failed, falling back to WebGL2 High Quality:", error);
      try { webgpuRenderer?.dispose(); } catch { /* ignore */ }
      const freshCanvas = replaceCanvasInPlace(initialCanvas);
      const webglRenderer = createWebGlRenderer(freshCanvas, displayPixelRatio);
      return {
        mode: "webgl2",
        canvas: freshCanvas,
        webglRenderer,
        webgpuRenderer: null,
        renderer: webglRenderer,
        requestedTier,
        activeTier: "high-quality",
        ultraStatus: "failed",
        ultraError: message,
        adapterName,
        adapterInfo,
      };
    }
  }

  const webglRenderer = createWebGlRenderer(initialCanvas, displayPixelRatio);
  return {
    mode: "webgl2",
    canvas: initialCanvas,
    webglRenderer,
    webgpuRenderer: null,
    renderer: webglRenderer,
    requestedTier,
    activeTier: requestedTier,
    ultraStatus: "idle",
    ultraError: "",
    adapterName: "",
    adapterInfo: null,
  };
}

function createWebGlRenderer(canvas: HTMLCanvasElement, pixelRatio: number): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  return renderer;
}

let activeReloadBanner: HTMLElement | null = null;

export function showRendererReloadPrompt(targetTier: GraphicsTier, isZh: boolean) {
  activeReloadBanner?.remove();
  const banner = document.createElement("div");
  banner.id = "rendererReloadBanner";
  banner.setAttribute("role", "status");
  banner.style.cssText = [
    "position:fixed",
    "left:50%",
    "bottom:22px",
    "transform:translateX(-50%)",
    "z-index:12000",
    "display:flex",
    "align-items:center",
    "gap:12px",
    "padding:10px 14px",
    "background:rgba(7,18,30,0.94)",
    "border:1px solid rgba(94,218,255,0.55)",
    "box-shadow:0 12px 32px rgba(0,0,0,0.45)",
    "color:#d8f1ff",
    "font:12px/1.4 'IBM Plex Mono',monospace",
    "backdrop-filter:blur(8px)",
  ].join(";");
  const tierLabel = targetTier === "webgpu-ultra"
    ? "NATIVE WEBGPU ULTRA"
    : targetTier === "high-quality"
      ? "WEBGL2 HIGH QUALITY"
      : "WEBGL2 STANDARD";
  const text = document.createElement("span");
  text.textContent = isZh
    ? `切换至 ${tierLabel} 需要重载页面以初始化对应渲染后端。`
    : `Switching to ${tierLabel} requires a page reload to initialize the renderer backend.`;
  const reloadBtn = document.createElement("button");
  reloadBtn.type = "button";
  reloadBtn.id = "rendererReloadConfirm";
  reloadBtn.textContent = isZh ? "立即重载切换" : "RELOAD NOW";
  reloadBtn.style.cssText = "padding:6px 12px;border:1px solid #5edaff;background:#123c58;color:#e9f8ff;cursor:pointer;font:inherit;";
  reloadBtn.onclick = () => {
    const url = new URL(location.href);
    url.searchParams.delete("tier");
    url.searchParams.delete("graphicsTier");
    url.searchParams.delete("webgpuUltra");
    location.assign(url.toString());
  };
  const laterBtn = document.createElement("button");
  laterBtn.type = "button";
  laterBtn.textContent = isZh ? "稍后" : "LATER";
  laterBtn.style.cssText = "padding:6px 10px;border:1px solid rgba(255,255,255,0.22);background:transparent;color:#9bb6c8;cursor:pointer;font:inherit;";
  laterBtn.onclick = () => {
    banner.remove();
    if (activeReloadBanner === banner) activeReloadBanner = null;
  };
  banner.append(text, reloadBtn, laterBtn);
  document.body.appendChild(banner);
  activeReloadBanner = banner;
}
