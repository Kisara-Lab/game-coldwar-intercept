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
  readonly epicRiskAccepted: boolean;
  readonly epicRiskGatePending: boolean;
  readonly epicCapabilityWarnings: readonly string[];
}

export function isWebGpuTier(tier: GraphicsTier): boolean {
  return tier === "webgpu-ultra" || tier === "webgpu-epic";
}

export function hasUrlEpicForceOverride(): boolean {
  const params = new URLSearchParams(location.search);
  for (const key of ["epicForce", "acceptEpicRisk"]) {
    const val = params.get(key)?.toLowerCase();
    if (val === "1" || val === "true" || val === "on") return true;
  }
  return false;
}

export function resolveRequestedGraphicsTier(settingsTier: GraphicsTier): GraphicsTier {
  const params = new URLSearchParams(location.search);
  const explicitTier = params.get("tier") ?? params.get("graphicsTier");
  if (explicitTier === "webgpu-epic" || explicitTier === "epic" || explicitTier === "observatory") return "webgpu-epic";
  if (explicitTier === "webgpu-ultra" || explicitTier === "ultra") return "webgpu-ultra";
  if (explicitTier === "high-quality" || explicitTier === "high") return "high-quality";
  if (explicitTier === "standard" || explicitTier === "low") return "standard";
  const flag = params.get("webgpuUltra");
  if (flag === "on" || flag === "true" || flag === "1") return "webgpu-ultra";
  if (flag === "off" || flag === "false" || flag === "0") return isWebGpuTier(settingsTier) ? "high-quality" : settingsTier;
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
  options?: { epicRiskAccepted?: boolean },
): Promise<BootstrappedRenderer> {
  const requestedTier = resolveRequestedGraphicsTier(settingsTier);
  const epicRiskAccepted = Boolean(options?.epicRiskAccepted || hasUrlEpicForceOverride());
  const wantsEpic = requestedTier === "webgpu-epic";
  const epicRiskGatePending = wantsEpic && !epicRiskAccepted;
  const effectiveTargetTier: GraphicsTier = epicRiskGatePending ? "webgpu-ultra" : requestedTier;
  const epicCapabilityWarnings: string[] = [];
  const displayPixelRatio = Math.min(devicePixelRatio, 2);

  const params = new URLSearchParams(location.search);
  const webgl2Forced =
    params.get("webgl2") === "1" ||
    params.get("webgpuHigh") === "off" ||
    params.get("webgpuUltra") === "off";
  const wantsHighWebGpu =
    effectiveTargetTier === "high-quality" && !webgl2Forced;
  const tryWebGpu = isWebGpuTier(effectiveTargetTier) || wantsHighWebGpu;

  if (tryWebGpu) {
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
        ultraStatus: wantsHighWebGpu ? "idle" : "unsupported",
        ultraError: wantsHighWebGpu ? "" : "WebGPU is unavailable in this browser",
        adapterName: "",
        adapterInfo: null,
        epicRiskAccepted,
        epicRiskGatePending,
        epicCapabilityWarnings: wantsEpic ? ["WEBGPU_UNAVAILABLE"] : [],
      };
    }

    let adapter: any = null;
    try {
      adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
      if (!adapter && !wantsHighWebGpu) adapter = await gpu.requestAdapter();
      if (!adapter && wantsEpic && epicRiskAccepted) {
        adapter = await gpu.requestAdapter({ forceFallbackAdapter: true });
      }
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
        ultraStatus: wantsHighWebGpu ? "idle" : "failed",
        ultraError: wantsHighWebGpu ? "" : `WebGPU adapter request failed: ${message}`,
        adapterName: "",
        adapterInfo: null,
        epicRiskAccepted,
        epicRiskGatePending,
        epicCapabilityWarnings: wantsEpic ? ["ADAPTER_REQUEST_FAILED"] : [],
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
        ultraStatus: wantsHighWebGpu ? "idle" : "unsupported",
        ultraError: wantsHighWebGpu ? "" : "No WebGPU adapter was found",
        adapterName: "",
        adapterInfo: null,
        epicRiskAccepted,
        epicRiskGatePending,
        epicCapabilityWarnings: wantsEpic ? ["NO_WEBGPU_ADAPTER"] : [],
      };
    }

    let adapterName = "";
    let adapterInfo: { subgroupMinSize?: number; subgroupMaxSize?: number } | null = null;
    let isFallbackAdapter = false;
    try {
      const info = (adapter as unknown as {
        info?: {
          vendor?: string;
          architecture?: string;
          description?: string;
          isFallbackAdapter?: boolean;
          subgroupMinSize?: number;
          subgroupMaxSize?: number;
        };
      }).info;
      adapterName = info?.description || [info?.vendor, info?.architecture].filter(Boolean).join(" ") || "WebGPU Adapter";
      adapterInfo = info ? { subgroupMinSize: info.subgroupMinSize, subgroupMaxSize: info.subgroupMaxSize } : null;
      isFallbackAdapter =
        Boolean(info?.isFallbackAdapter || (adapter as { isFallbackAdapter?: boolean }).isFallbackAdapter) ||
        /swiftshader|llvmpipe|warp|software/i.test(adapterName);
      if (wantsHighWebGpu && isFallbackAdapter) {
        // Keep High Quality on WebGL2 when only a software WebGPU adapter is present (e.g. SwiftShader CI).
        const webglRenderer = createWebGlRenderer(initialCanvas, displayPixelRatio);
        return {
          mode: "webgl2",
          canvas: initialCanvas,
          webglRenderer,
          webgpuRenderer: null,
          renderer: webglRenderer,
          requestedTier,
          activeTier: "high-quality",
          ultraStatus: "idle",
          ultraError: "",
          adapterName,
          adapterInfo,
          epicRiskAccepted,
          epicRiskGatePending: false,
          epicCapabilityWarnings: [],
        };
      }
      if (wantsEpic) {
        if (isFallbackAdapter) {
          epicCapabilityWarnings.push("FALLBACK_SOFTWARE_ADAPTER");
        }
        const features = adapter.features as { has?: (name: string) => boolean } | undefined;
        if (features?.has) {
          if (!features.has("shader-f16")) epicCapabilityWarnings.push("NO_SHADER_F16");
          if (!features.has("subgroups")) epicCapabilityWarnings.push("NO_SUBGROUPS");
        }
        const limits = adapter.limits as {
          maxTextureDimension2D?: number;
          maxTextureArrayLayers?: number;
          maxStorageBufferBindingSize?: number;
        } | undefined;
        if (limits) {
          if (Number(limits.maxTextureDimension2D ?? 0) < 4096) {
            epicCapabilityWarnings.push("LOW_MAX_TEXTURE_2D(<4096)");
          }
          if (Number(limits.maxTextureArrayLayers ?? 0) < 16) {
            epicCapabilityWarnings.push("LOW_ARRAY_LAYERS(<16)");
          }
          if (Number(limits.maxStorageBufferBindingSize ?? 0) < 128 * 1024 * 1024) {
            epicCapabilityWarnings.push("LOW_STORAGE_BINDING(<128MB)");
          }
        }
      }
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
        activeTier: effectiveTargetTier,
        ultraStatus: "active",
        ultraError: "",
        adapterName,
        adapterInfo,
        epicRiskAccepted,
        epicRiskGatePending,
        epicCapabilityWarnings,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!wantsHighWebGpu) {
        console.warn("Native WebGPU Ultra initialization failed, falling back to WebGL2 High Quality:", error);
      }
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
        ultraStatus: wantsHighWebGpu ? "idle" : "failed",
        ultraError: wantsHighWebGpu ? "" : message,
        adapterName,
        adapterInfo,
        epicRiskAccepted,
        epicRiskGatePending,
        epicCapabilityWarnings,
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
    epicRiskAccepted,
    epicRiskGatePending: false,
    epicCapabilityWarnings: [],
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
  const isEpic = targetTier === "webgpu-epic";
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
    isEpic ? "background:rgba(20,14,6,0.96)" : "background:rgba(7,18,30,0.94)",
    isEpic ? "border:1px solid rgba(255,210,122,0.72)" : "border:1px solid rgba(94,218,255,0.55)",
    "box-shadow:0 12px 32px rgba(0,0,0,0.45)",
    isEpic ? "color:#ffe8b8" : "color:#d8f1ff",
    "font:12px/1.4 'IBM Plex Mono',monospace",
    "backdrop-filter:blur(8px)",
  ].join(";");
  const tierLabel = isEpic
    ? "EPIC • NORTH ATLANTIC OBSERVATORY"
    : targetTier === "webgpu-ultra"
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
  reloadBtn.style.cssText = isEpic
    ? "padding:6px 12px;border:1px solid #ffd88a;background:#4a3510;color:#fff2d1;cursor:pointer;font:inherit;"
    : "padding:6px 12px;border:1px solid #5edaff;background:#123c58;color:#e9f8ff;cursor:pointer;font:inherit;";
  reloadBtn.onclick = () => {
    const url = new URL(location.href);
    url.searchParams.delete("tier");
    url.searchParams.delete("graphicsTier");
    url.searchParams.delete("webgpuUltra");
    url.searchParams.delete("epicForce");
    url.searchParams.delete("acceptEpicRisk");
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
