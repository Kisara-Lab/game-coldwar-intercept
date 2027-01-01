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
  seq: number;
  mode: AcommanderMode;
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
  private activeOrders = new Map<string, { order: AcommanderUnitOrder; seq: number }>();
  private events: AcommanderEventView[] = [];
  private eventSerial = 0;
  private orderSeq = 0;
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
    if (mode === "off") {
      this.reset();
    } else {
      // A09: Switching mode (e.g. tactical <-> ruthless) drops stale queued/active orders from the previous mode
      this.pending = [];
      this.activeOrders.clear();
      this.focusTargetId = null;
      this.focusTargetPosition = null;
      this.jointArrivalAt = null;
      this.lastIssuedDirective = null;
      this.nextDecisionAt = 0;
    }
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
      // A07: Release loadingPromise on failure so subsequent calls can retry after transient errors.
      this.loadingPromise = loadAcommanderWeights(binUrl, metaUrl)
        .then((w) => {
          if (w) {
            this.weights = w;
          } else {
            this.loadingPromise = null;
          }
        })
        .catch(() => {
          this.loadingPromise = null;
        });
    }
    return this.loadingPromise;
  }

  reset(resetSessionSerials = false): void {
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
    // A06: Keep eventSerial monotonic across mode toggles within a session unless explicitly reset.
    if (resetSessionSerials) {
      this.eventSerial = 0;
      this.orderSeq = 0;
    }
    this.lastDegradedLog = false;
  }

  private pushEvent(time: number, text: string, degraded = false): void {
    this.events.push({ id: `ACMD-${++this.eventSerial}`, time, text, degraded });
    if (this.events.length > MAX_EVENTS) this.events.shift();
  }

  update(state: AcommanderFogOfWarState): void {
    const { time, commsReliability, commsDelaySeconds, commandNodeAlive, commandNodeHealth } = state.context;
    if (this.mode === "off") return;

    const unitById = new Map(state.redUnits.map((u) => [u.id, u]));
    const isDegraded = !commandNodeAlive || commandNodeHealth <= 0.05 || commsReliability < 0.15;
    this.degraded = isDegraded;

    // 1. Prune expired, dead, scripted, or locked-role active orders (A05/A09)
    for (const [unitId, entry] of this.activeOrders) {
      const unit = unitById.get(unitId);
      if (
        !unit ||
        time > entry.order.expiresAt ||
        unit.aiControl === "scripted" ||
        unit.lockedRole !== "none"
      ) {
        this.activeOrders.delete(unitId);
      }
    }

    // 2. Deliver orders that have cleared the real Red C2 latency queue (A05/A09)
    const due = this.pending.filter((p) => p.deliverAt <= time).sort((a, b) => a.seq - b.seq);
    this.pending = this.pending.filter((p) => p.deliverAt > time);
    for (const entry of due) {
      const unit = unitById.get(entry.order.unitId);
      if (
        !unit ||
        isDegraded ||
        entry.mode !== this.mode ||
        time > entry.order.expiresAt ||
        unit.aiControl === "scripted" ||
        unit.lockedRole !== "none"
      ) {
        this.droppedOrders++;
        continue;
      }
      const current = this.activeOrders.get(entry.order.unitId);
      if (current && current.seq > entry.seq) {
        // Older delayed packet must not overwrite a newer order already executed (A05)
        this.droppedOrders++;
        continue;
      }
      this.activeOrders.set(entry.order.unitId, {
        order: { ...entry.order, deliveredAt: time },
        seq: entry.seq,
      });
    }

    // 3. Enforce real C2 degradation on node loss or blackout (A09: drop queued & stale active orders when C2 fails)
    if (isDegraded) {
      if (this.pending.length > 0) {
        this.droppedOrders += this.pending.length;
        this.pending = [];
      }
      this.activeOrders.clear();
      this.focusTargetId = null;
      this.focusTargetPosition = null;
      this.jointArrivalAt = null;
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

    // A10: Clear stale focus summary when there are no eligible units or no observed tracks
    const hasEligibleUnits = state.redUnits.some((u) => u.aiControl !== "scripted" && u.lockedRole === "none");
    if (!hasEligibleUnits || !state.blueTracks.length) {
      if (this.activeOrders.size === 0) {
        this.focusTargetId = null;
        this.focusTargetPosition = null;
        this.jointArrivalAt = null;
      }
      return;
    }

    if (time + 1e-6 < this.nextDecisionAt) return;
    this.nextDecisionAt = time + DECISION_INTERVAL_SECONDS;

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
      this.pending.push({ order, deliverAt, seq: ++this.orderSeq, mode: this.mode });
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
    const entry = this.activeOrders.get(unitId);
    return entry && time <= entry.order.expiresAt ? entry.order : undefined;
  }

  lastDirective(): import("./types.js").AcommanderDirective | null {
    return this.lastIssuedDirective;
  }

  observation(time: number): AcommanderObservation {
    const activeOrders = [...this.activeOrders.values()]
      .filter((e) => time <= e.order.expiresAt)
      .map((e) => e.order);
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
