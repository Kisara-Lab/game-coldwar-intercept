import "../styles/viewer-shell.css";

export type ViewerPageId = "aircraft" | "surface" | "webgpu";

export interface ViewerAssetOption {
  id: string;
  label: string;
}

export interface ViewerShellOptions {
  activePage: ViewerPageId;
  items?: readonly ViewerAssetOption[];
  selectedId?: string;
  onSelect?: (id: string) => void;
}

export function shouldSuppressViewerChrome(): boolean {
  if (typeof window === "undefined") return true;
  const params = new URLSearchParams(window.location.search);
  if (params.get("ui") === "1") return false;
  return navigator.webdriver === true || params.get("headless") === "1";
}

export function mountViewerShell(options: ViewerShellOptions): {
  suppressed: boolean;
  toolbar: HTMLElement | null;
} {
  if (shouldSuppressViewerChrome()) {
    return { suppressed: true, toolbar: null };
  }

  document.body.classList.add("viewer-has-shell");

  const nav = document.createElement("nav");
  nav.className = "viewer-nav";
  nav.setAttribute("aria-label", "Viewer navigation");
  nav.innerHTML = `
    <div class="viewer-nav-links">
      <a class="return-sim" href="./index.html">← RETURN TO SIMULATION</a>
      <a href="./aircraft-gallery.html" class="${options.activePage === "aircraft" ? "active" : ""}">AIRCRAFT</a>
      <a href="./surface-gallery.html" class="${options.activePage === "surface" ? "active" : ""}">SURFACE FLEET</a>
      <a href="./webgpu-lab.html" class="${options.activePage === "webgpu" ? "active" : ""}">WEBGPU LAB</a>
    </div>
    <span>NTU INTERCEPT // ASSET &amp; RENDERER LAB</span>
  `;
  document.body.appendChild(nav);

  let toolbar: HTMLElement | null = null;
  if (options.items && options.items.length > 0 && options.onSelect) {
    toolbar = document.createElement("div");
    toolbar.className = "viewer-toolbar";
    const label = document.createElement("label");
    label.textContent = "MODEL ";
    const select = document.createElement("select");
    select.setAttribute("aria-label", "Select asset model");
    for (const item of options.items) {
      const opt = document.createElement("option");
      opt.value = item.id;
      opt.textContent = item.label;
      if (item.id === options.selectedId) opt.selected = true;
      select.appendChild(opt);
    }
    select.addEventListener("change", () => options.onSelect?.(select.value));
    label.appendChild(select);
    toolbar.appendChild(label);
    document.body.appendChild(toolbar);
  }

  return { suppressed: false, toolbar };
}

export function showWebGpuFallbackCard(reason: string): void {
  if (shouldSuppressViewerChrome()) return;
  const existing = document.querySelector(".webgpu-fallback-card");
  if (existing) existing.remove();
  const card = document.createElement("section");
  card.className = "webgpu-fallback-card";
  card.setAttribute("role", "alert");
  card.innerHTML = `
    <h2>WEBGPU ADAPTER UNAVAILABLE</h2>
    <p>WebGPU hardware/software compute initialization did not succeed in this browser context.</p>
    <p><strong>Diagnostic:</strong> <span class="webgpu-diag"></span></p>
    <div class="webgpu-fallback-actions">
      <button type="button" id="webgpuRetryBtn">RETRY WEBGPU</button>
      <a href="./index.html">LAUNCH WEBGL2 SIMULATION</a>
    </div>
  `;
  (card.querySelector(".webgpu-diag") as HTMLElement).textContent = reason;
  (card.querySelector("#webgpuRetryBtn") as HTMLButtonElement).addEventListener(
    "click",
    () => window.location.reload(),
  );
  document.body.appendChild(card);
}
