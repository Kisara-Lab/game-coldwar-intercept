import type { HudSnapshot, HudStore, HudTargetMarkerSnapshot } from "./store";
import type { TelemetryBridge } from "./telemetry-bridge";

export interface UiSchedulerOptions {
  store: HudStore;
  telemetryBridge?: TelemetryBridge;
  collectHudSnapshot: () => HudSnapshot;
  collectTargetMarker: () => HudTargetMarkerSnapshot;
  renderRadar?: () => void;
  onHudTick?: (snapshot: HudSnapshot, nowMs: number) => void;
  hudIntervalSeconds?: number;
}

export class UiScheduler {
  private readonly store: HudStore;
  private readonly telemetryBridge?: TelemetryBridge;
  private readonly collectHudSnapshot: () => HudSnapshot;
  private readonly collectTargetMarker: () => HudTargetMarkerSnapshot;
  private readonly renderRadar?: () => void;
  private readonly onHudTick?: (snapshot: HudSnapshot, nowMs: number) => void;
  private readonly hudIntervalSeconds: number;
  private hudAccumulator = 0;
  private forceNextHudTick = true;

  constructor(options: UiSchedulerOptions) {
    this.store = options.store;
    this.telemetryBridge = options.telemetryBridge;
    this.collectHudSnapshot = options.collectHudSnapshot;
    this.collectTargetMarker = options.collectTargetMarker;
    this.renderRadar = options.renderRadar;
    this.onHudTick = options.onHudTick;
    this.hudIntervalSeconds = options.hudIntervalSeconds ?? 0.1;
  }

  requestHudFlush(): void {
    this.forceNextHudTick = true;
  }

  tick(nowMs: number, realDtSeconds: number): void {
    // 60 Hz (every animation frame): GPU-composited target marker pass
    this.store.setMarkerSnapshot(this.collectTargetMarker());

    // 10 Hz (0.1s accumulator): HUD panels, radar PPI, and TelemetryBridge
    this.hudAccumulator += Math.max(0, realDtSeconds);
    if (this.forceNextHudTick || this.hudAccumulator >= this.hudIntervalSeconds) {
      this.hudAccumulator = 0;
      this.forceNextHudTick = false;
      const snapshot = this.collectHudSnapshot();
      this.store.setSnapshot(snapshot);
      this.renderRadar?.();
      this.onHudTick?.(snapshot, nowMs);
      this.telemetryBridge?.flush(nowMs);
    }
  }
}

export function applyTargetMarkerTransform(
  markerElement: HTMLElement,
  labelElement: HTMLElement,
  marker: HudTargetMarkerSnapshot,
  prev?: HudTargetMarkerSnapshot,
): void {
  if (!marker.visible) {
    if (!prev || prev.visible) {
      markerElement.style.display = "none";
    }
    return;
  }

  if (!prev || !prev.visible) {
    markerElement.style.display = "block";
  }

  if (!prev || prev.x !== marker.x || prev.y !== marker.y) {
    markerElement.style.transform = `translate3d(${marker.x}px, ${marker.y}px, 0) translate(-50%, -50%)`;
  }

  if (!prev || prev.bearingRad !== marker.bearingRad) {
    markerElement.style.setProperty("--bearing", `${marker.bearingRad}rad`);
  }

  if (!prev || prev.offscreen !== marker.offscreen) {
    markerElement.classList.toggle("offscreen", marker.offscreen);
  }

  if (!prev || prev.rightEdge !== marker.rightEdge) {
    markerElement.classList.toggle("right-edge", marker.rightEdge);
  }

  if (!prev || prev.label !== marker.label) {
    labelElement.textContent = marker.label;
  }
}
