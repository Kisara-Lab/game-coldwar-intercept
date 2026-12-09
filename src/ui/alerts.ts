export type AlertSeverity = "critical" | "warning" | "info";

interface ToastEntry {
  element: HTMLElement;
  timer: number;
}

export class AlertManager {
  private readonly bannerEl: HTMLElement;
  private readonly bannerTextEl: HTMLElement;
  private readonly toastStackEl: HTMLElement;
  private bannerTimer: number | undefined;
  private readonly toasts: ToastEntry[] = [];
  private readonly cooldowns = new Map<string, number>();

  constructor(host: HTMLElement) {
    this.bannerEl = document.createElement("div");
    this.bannerEl.className = "critical-alert-banner";
    this.bannerEl.id = "criticalAlertBanner";
    this.bannerEl.setAttribute("role", "alert");
    this.bannerEl.setAttribute("aria-live", "assertive");
    this.bannerEl.hidden = true;

    this.bannerTextEl = document.createElement("span");
    this.bannerTextEl.className = "critical-alert-text";
    const dismissBtn = document.createElement("button");
    dismissBtn.type = "button";
    dismissBtn.className = "critical-alert-dismiss";
    dismissBtn.setAttribute("aria-label", "Dismiss critical alert");
    dismissBtn.textContent = "×";
    dismissBtn.addEventListener("click", () => this.clearBanner());
    this.bannerEl.append(this.bannerTextEl, dismissBtn);

    this.toastStackEl = document.createElement("div");
    this.toastStackEl.className = "tactical-toast-stack";
    this.toastStackEl.id = "tacticalToastStack";
    this.toastStackEl.setAttribute("aria-live", "polite");

    host.append(this.bannerEl, this.toastStackEl);
  }

  pushCritical(text: string, dedupeKey?: string, durationMs = 5200): void {
    if (dedupeKey && this.isCoolingDown(dedupeKey, 3500)) return;
    this.bannerTextEl.textContent = text;
    this.bannerEl.hidden = false;
    if (this.bannerTimer !== undefined) {
      window.clearTimeout(this.bannerTimer);
    }
    this.bannerTimer = window.setTimeout(() => this.clearBanner(), durationMs);
  }

  clearBanner(): void {
    this.bannerEl.hidden = true;
    if (this.bannerTimer !== undefined) {
      window.clearTimeout(this.bannerTimer);
      this.bannerTimer = undefined;
    }
  }

  pushToast(
    text: string,
    severity: AlertSeverity = "info",
    dedupeKey?: string,
    durationMs = 3600,
  ): void {
    if (dedupeKey && this.isCoolingDown(dedupeKey, 2000)) return;
    while (this.toasts.length >= 3) {
      const oldest = this.toasts.shift();
      if (oldest) {
        window.clearTimeout(oldest.timer);
        oldest.element.remove();
      }
    }
    const el = document.createElement("div");
    el.className = `tactical-toast tactical-toast-${severity}`;
    el.textContent = text;
    this.toastStackEl.appendChild(el);
    const entry: ToastEntry = {
      element: el,
      timer: window.setTimeout(() => {
        const idx = this.toasts.indexOf(entry);
        if (idx >= 0) this.toasts.splice(idx, 1);
        el.remove();
      }, durationMs),
    };
    this.toasts.push(entry);
  }

  private isCoolingDown(key: string, windowMs: number): boolean {
    const now = performance.now();
    const prev = this.cooldowns.get(key) ?? -Infinity;
    if (now - prev < windowMs) return true;
    this.cooldowns.set(key, now);
    return false;
  }

  dispose(): void {
    this.clearBanner();
    for (const toast of this.toasts) {
      window.clearTimeout(toast.timer);
      toast.element.remove();
    }
    this.toasts.length = 0;
    this.bannerEl.remove();
    this.toastStackEl.remove();
  }
}
