export interface TelemetryBridgeOptions {
  immediate?: boolean;
  intervalMs?: number;
}

export function detectImmediateMode(): boolean {
  const hasWebdriver = typeof navigator !== "undefined" && navigator.webdriver === true;
  const hasQueryFlag =
    typeof location !== "undefined" &&
    new URLSearchParams(location.search).get("diagnostics") === "1";
  return hasWebdriver || hasQueryFlag;
}

export class TelemetryBridge {
  readonly immediate: boolean;
  readonly intervalMs: number;
  readonly datasetSink: DOMStringMap;

  private readonly canvas: HTMLCanvasElement;
  private readonly committed = new Map<string, string>();
  private readonly pending = new Map<string, string | null>();
  private lastFlushMs = -Infinity;

  constructor(canvas: HTMLCanvasElement, options: TelemetryBridgeOptions = {}) {
    this.canvas = canvas;
    this.immediate = options.immediate ?? detectImmediateMode();
    this.intervalMs = options.intervalMs ?? 100;

    const bridge = this;
    this.datasetSink = new Proxy(canvas.dataset, {
      set(_target, prop, value) {
        if (typeof prop !== "string") return false;
        bridge.set(prop, value == null ? undefined : String(value));
        return true;
      },
      deleteProperty(_target, prop) {
        if (typeof prop !== "string") return false;
        bridge.set(prop, undefined);
        return true;
      },
      get(_target, prop) {
        if (typeof prop !== "string") {
          return Reflect.get(bridge.canvas.dataset, prop);
        }
        if (bridge.pending.has(prop)) {
          const pendingValue = bridge.pending.get(prop);
          return pendingValue === null ? undefined : pendingValue;
        }
        if (bridge.committed.has(prop)) {
          return bridge.committed.get(prop);
        }
        return bridge.canvas.dataset[prop];
      },
      has(_target, prop) {
        if (typeof prop !== "string") {
          return Reflect.has(bridge.canvas.dataset, prop);
        }
        if (bridge.pending.has(prop)) {
          return bridge.pending.get(prop) !== null;
        }
        if (bridge.committed.has(prop)) {
          return true;
        }
        return prop in bridge.canvas.dataset;
      },
    });
  }

  shouldCollect(nowMs: number): boolean {
    return this.immediate || nowMs - this.lastFlushMs >= this.intervalMs;
  }

  set(key: string, value: string | undefined | null): void {
    if (value === null || value === undefined) {
      if (this.immediate) {
        if (this.committed.has(key) || key in this.canvas.dataset) {
          delete this.canvas.dataset[key];
        }
        this.committed.delete(key);
        this.pending.delete(key);
      } else {
        this.pending.set(key, null);
      }
      return;
    }

    if (this.immediate) {
      if (this.committed.get(key) !== value) {
        this.canvas.dataset[key] = value;
        this.committed.set(key, value);
      }
      this.pending.delete(key);
      return;
    }

    this.pending.set(key, value);
  }

  setMany(entries: Record<string, string | undefined | null>): void {
    for (const [key, value] of Object.entries(entries)) {
      this.set(key, value);
    }
  }

  flush(nowMs = performance.now(), force = false): void {
    if (!force && !this.immediate && nowMs - this.lastFlushMs < this.intervalMs) {
      return;
    }

    for (const [key, value] of this.pending) {
      if (value === null) {
        if (this.committed.has(key) || key in this.canvas.dataset) {
          delete this.canvas.dataset[key];
        }
        this.committed.delete(key);
      } else if (this.committed.get(key) !== value) {
        this.canvas.dataset[key] = value;
        this.committed.set(key, value);
      }
    }

    this.pending.clear();
    this.lastFlushMs = nowMs;
  }
}
