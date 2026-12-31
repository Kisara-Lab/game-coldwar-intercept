import { applyScenarioConstraints } from "./constraints.js";
import { decideWithAcommander, loadAcommanderWeights, type AcommanderWeights } from "./model.js";
import type {
  AcommanderEventView,
  AcommanderFogOfWarState,
  AcommanderMode,
  AcommanderObservation,
  AcommanderUnitOrder,
} from "./types.js";

const DECISION_INTERVAL_SECONDS = 2.0;
const MAX_EVENTS = 24;

function deterministicHash(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x7feb352d);
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x846ca68b);
  hash ^= hash >>> 16;
  return (hash >>> 0) / 0xffffffff;
}

interface PendingDelivery {
  order: AcommanderUnitOrder;
  deliverAt: number;
}

/**
 * Runtime orchestrator for Acommander v1.
 * Respects Red C2 blackout/delay/packet-drop and command-node destruction identically to Classic C2.
 */
export class AcommanderRuntime {
  private mode: AcommanderMode = "off";
  private weights: AcommanderWeights | null = null;
  private loadingPromise: Promise<void> | null = null;
  private nextDecisionAt = 0;
  private decisionCount = 0;
  private lastDecisionAt = -Infinity;
  private lastInferenceMs = 0;
  private constraintAdjustments = 0;
  private droppedOrders = 0;
  private degraded = false;
  private focusTargetId: string | null = null;
  private focusTargetPosition: readonly [number, number, number] | null = null;
  private jointArrivalAt: number | null = null;
  private lastIssuedDirective: import("./types.js").AcommanderDirective | null = null;
  private pending: PendingDelivery[] = [];
  private activeOrders = new Map<string, AcommanderUnitOrder>();
  private events: AcommanderEventView[] = [];
  private eventSerial = 0;
  private lastDegradedLog = false;

  constructor(initialMode: AcommanderMode = "off", weights: AcommanderWeights | null = null) {
    this.mode = initialMode;
    this.weights = weights;
  }

  getMode(): AcommanderMode {
    return this.mode;
  }

  setMode(mode: AcommanderMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    if (mode === "off") this.reset();
    else this.nextDecisionAt = 0;
  }

  setWeights(weights: AcommanderWeights | null): void {
    this.weights = weights;
  }

  isWeightsLoaded(): boolean {
    return this.weights !== null;
  }

  ensureWeightsLoaded(
    binUrl = "./models/acommander-v1-f16.bin",
    metaUrl = "./models/acommander-v1-meta.json",
  ): Promise<void> {
    if (this.weights) return Promise.resolve();
    if (!this.loadingPromise) {
      this.loadingPromise = loadAcommanderWeights(binUrl, metaUrl).then((w) => {
        if (w) this.weights = w;
      });
    }
    return this.loadingPromise;
  }

  reset(): void {
    this.nextDecisionAt = 0;
    this.decisionCount = 0;
    this.lastDecisionAt = -Infinity;
    this.lastInferenceMs = 0;
    this.constraintAdjustments = 0;
    this.droppedOrders = 0;
    this.degraded = false;
    this.focusTargetId = null;
    this.focusTargetPosition = null;
    this.jointArrivalAt = null;
    this.lastIssuedDirective = null;
    this.pending = [];
    this.activeOrders.clear();
    this.events = [];
    this.eventSerial = 0;
    this.lastDegradedLog = false;
  }

  private pushEvent(time: number, text: string, degraded = false): void {
    this.events.push({ id: `ACMD-${++this.eventSerial}`, time, text, degraded });
    if (this.events.length > MAX_EVENTS) this.events.shift();
  }

  update(state: AcommanderFogOfWarState): void {
    const { time, commsReliability, commsDelaySeconds, commandNodeAlive, commandNodeHealth } = state.context;
    if (this.mode === "off") return;

    // 1. Prune expired orders and dead units
    const aliveIds = new Set(state.redUnits.map((u) => u.id));
    for (const [unitId, order] of this.activeOrders) {
      if (time > order.expiresAt || !aliveIds.has(unitId)) this.activeOrders.delete(unitId);
    }

    // 2. Deliver orders that have cleared the real Red C2 latency queue
    const due = this.pending.filter((p) => p.deliverAt <= time);
    this.pending = this.pending.filter((p) => p.deliverAt > time);
    for (const entry of due) {
      if (!aliveIds.has(entry.order.unitId)) {
        this.droppedOrders++;
        continue;
      }
      this.activeOrders.set(entry.order.unitId, { ...entry.order, deliveredAt: time });
    }

    // 3. Enforce real C2 degradation on node loss or blackout
    const isDegraded = !commandNodeAlive || commandNodeHealth <= 0.05 || commsReliability < 0.15;
    this.degraded = isDegraded;
    if (isDegraded) {
      if (!this.lastDegradedLog) {
        this.pushEvent(
          time,
          !commandNodeAlive || commandNodeHealth <= 0.05
            ? "ACOMMANDER DEGRADED / COMMAND NODE LOST — FALLBACK AUTONOMOUS"
            : `ACOMMANDER DEGRADED / BLACKOUT (REL ${(commsReliability * 100).toFixed(0)}%)`,
          true,
        );
        this.lastDegradedLog = true;
      }
      return;
    }
    this.lastDegradedLog = false;

    if (time + 1e-6 < this.nextDecisionAt) return;
    this.nextDecisionAt = time + DECISION_INTERVAL_SECONDS;

    if (!state.redUnits.length || !state.blueTracks.length) return;

    const { directive: rawDirective, inferenceMs } = decideWithAcommander(
      { ...state, context: { ...state.context, mode: this.mode } },
      this.weights,
    );
    const { directive, adjustments } = applyScenarioConstraints(rawDirective, state);
    this.lastInferenceMs = inferenceMs;
    this.constraintAdjustments += adjustments;
    this.decisionCount++;
    this.lastDecisionAt = time;
    this.focusTargetId = directive.focusTargetTrackId;
    this.focusTargetPosition = directive.focusTargetPosition;
    this.jointArrivalAt = directive.jointArrivalAt;
    this.lastIssuedDirective = directive;

    let enqueued = 0;
    for (const order of directive.orders) {
      // Real probabilistic packet drop under degraded space weather / era links
      const dropRoll = deterministicHash(`${this.decisionCount}:${order.unitId}:${Math.round(time * 10)}`);
      if (dropRoll > Math.max(0.05, commsReliability)) {
        this.droppedOrders++;
        continue;
      }
      const deliverAt = time + Math.max(0, commsDelaySeconds);
      this.pending.push({ order, deliverAt });
      enqueued++;
    }

    if (this.decisionCount === 1 || this.decisionCount % 4 === 0) {
      const totLabel = directive.jointArrivalAt !== null ? `TOT ${directive.jointArrivalAt.toFixed(0)}s` : "NO TOT";
      this.pushEvent(
        time,
        `${this.mode.toUpperCase()} / FOCUS ${directive.focusTargetTrackId ?? "--"} / ${totLabel} / TX ${enqueued}/${directive.orders.length}`,
      );
    }
  }

  orderFor(unitId: string, time: number): AcommanderUnitOrder | undefined {
    const o = this.activeOrders.get(unitId);
    return o && time <= o.expiresAt ? o : undefined;
  }

  lastDirective(): import("./types.js").AcommanderDirective | null {
    return this.lastIssuedDirective;
  }

  observation(time: number): AcommanderObservation {
    const activeOrders = [...this.activeOrders.values()].filter((o) => time <= o.expiresAt);
    return {
      mode: this.mode,
      active: this.mode !== "off",
      degraded: this.degraded,
      weightsLoaded: this.weights !== null,
      weightsSource: this.weights ? "trained-f16-bin" : "heuristic-fallback",
      modelVersion: this.weights?.meta.version ?? "fallback",
      decisionCount: this.decisionCount,
      lastDecisionAt: Number.isFinite(this.lastDecisionAt) ? this.lastDecisionAt : 0,
      focusTargetId: this.focusTargetId,
      focusTargetPosition: this.focusTargetPosition,
      jointArrivalAt: this.jointArrivalAt,
      activeOrders,
      recentEvents: this.events.slice(-8),
      lastInferenceMs: this.lastInferenceMs,
      constraintAdjustments: this.constraintAdjustments,
      droppedOrders: this.droppedOrders,
    };
  }
}
