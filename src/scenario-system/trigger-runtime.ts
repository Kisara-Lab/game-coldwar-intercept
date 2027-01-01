import type {
  ScenarioDocument,
  ScenarioSide,
  ScenarioTriggerAction,
  ScenarioTriggerCondition,
  ScenarioTriggerDefinition,
  ScenarioVec3,
  ScenarioZoneDefinition,
} from "./types.js";

export type TriggerObservation =
  | { type: "space-weather-phase"; phase: string }
  | { type: "network-state"; side: ScenarioSide; state: "degraded" | "disconnected" | "recovering" }
  | { type: "platform-lost-comms"; platformId: string }
  | { type: "confirmed-track"; side: ScenarioSide; classification: "aircraft" | "ship" | "missile" }
  | { type: "weapon-launch"; side?: ScenarioSide; platformId?: string }
  | { type: "objective-state"; objectiveId: string; state: "active" | "complete" | "failed" };

export interface TriggerEvaluationContext {
  time: number;
  spaceWeatherPhase?: string;
  unitPositions?: ReadonlyMap<string, ScenarioVec3>;
  zones?: ReadonlyMap<string, ScenarioZoneDefinition>;
  objectiveStates?: ReadonlyMap<string, "pending" | "active" | "complete" | "failed">;
  networkStates?: ReadonlyMap<ScenarioSide, "connected" | "degraded" | "disconnected" | "recovering">;
  lostCommsPlatforms?: ReadonlySet<string>;
}

export interface TriggerActionDispatch {
  triggerId: string;
  time: number;
  action: ScenarioTriggerAction;
}

export interface TriggerAuditEntry {
  triggerId: string;
  time: number;
  kind: ScenarioTriggerDefinition["kind"];
  actionCount: number;
}

function isPointInZone(point: ScenarioVec3, zone: ScenarioZoneDefinition): boolean {
  const dx = point[0] - zone.center[0];
  const dz = point[2] - zone.center[2];
  return dx * dx + dz * dz <= zone.radius * zone.radius;
}

/**
 * Deterministic, eval-free DCS-style trigger evaluator.
 * Evaluates MISSION START / ONCE / REPETITIVE triggers with AND-composed
 * conditions (time, events, unit-in-zone, flags) and returns action dispatches
 * for the host runtime to execute.
 */
export class ScenarioTriggerRuntime {
  private readonly triggers: readonly ScenarioTriggerDefinition[];
  private readonly flags = new Map<string, number>();
  private readonly firedOnce = new Set<string>();
  private readonly lastFiredAt = new Map<string, number>();
  private readonly observedEvents = new Set<string>();
  private readonly eventLog: Array<{ seq: number; key: string; time: number }> = [];
  private readonly triggerCursor = new Map<string, number>();
  private eventSeq = 0;
  private readonly audit: TriggerAuditEntry[] = [];
  private time = 0;
  private lastSignificantEventAt = 0;
  private missionStartDone = false;

  constructor(document: Pick<ScenarioDocument, "triggers">) {
    this.triggers = document.triggers ?? [];
  }

  getFlag(name: string): number {
    return this.flags.get(name) ?? 0;
  }

  setFlag(name: string, value: number): void {
    this.flags.set(name, value);
  }

  getFlagsSnapshot(): Record<string, number> {
    return Object.fromEntries(this.flags.entries());
  }

  getAuditLog(): readonly TriggerAuditEntry[] {
    return this.audit;
  }

  getFiredTriggerIds(): readonly string[] {
    return [...this.firedOnce];
  }

  private pushEvent(key: string, time: number): void {
    this.observedEvents.add(key);
    this.eventLog.push({ seq: ++this.eventSeq, key, time });
    if (this.eventLog.length > 2048) {
      this.eventLog.splice(0, this.eventLog.length - 2048);
    }
  }

  observe(event: TriggerObservation, time = this.time): void {
    this.time = Math.max(this.time, time);
    this.lastSignificantEventAt = this.time;
    switch (event.type) {
      case "space-weather-phase":
        this.pushEvent(`sw:${event.phase}`, this.time);
        break;
      case "network-state":
        this.pushEvent(`net:${event.side}:${event.state}`, this.time);
        break;
      case "platform-lost-comms":
        this.pushEvent(`lc:${event.platformId}`, this.time);
        break;
      case "confirmed-track":
        this.pushEvent(`trk:${event.side}:${event.classification}`, this.time);
        break;
      case "weapon-launch":
        this.pushEvent("wl:any", this.time);
        if (event.side) this.pushEvent(`wl:${event.side}`, this.time);
        if (event.platformId) this.pushEvent(`wl:p:${event.platformId}`, this.time);
        if (event.side && event.platformId) this.pushEvent(`wl:${event.side}:p:${event.platformId}`, this.time);
        break;
      case "objective-state":
        this.pushEvent(`obj:${event.objectiveId}:${event.state}`, this.time);
        break;
    }
  }

  update(context: TriggerEvaluationContext): TriggerActionDispatch[] {
    this.time = Math.max(this.time, context.time);
    const dispatches: TriggerActionDispatch[] = [];
    const runMissionStart = !this.missionStartDone;
    this.missionStartDone = true;

    for (const trigger of this.triggers) {
      if (trigger.enabled === false) continue;
      if (trigger.kind === "mission-start" && !runMissionStart) continue;
      if (trigger.kind === "once" && this.firedOnce.has(trigger.id)) continue;
      if (trigger.kind === "repetitive" && trigger.cooldownSeconds !== undefined) {
        const last = this.lastFiredAt.get(trigger.id);
        if (last !== undefined && this.time - last < trigger.cooldownSeconds) continue;
      }

      const cursor = trigger.kind === "repetitive" ? (this.triggerCursor.get(trigger.id) ?? 0) : 0;
      const matched = trigger.conditions.length === 0
        ? trigger.kind === "mission-start"
        : trigger.conditions.every((cond) => this.evaluateCondition(cond, context, cursor, trigger.kind === "repetitive"));
      if (!matched) continue;

      if (trigger.kind === "once" || trigger.kind === "mission-start") {
        this.firedOnce.add(trigger.id);
      } else if (trigger.kind === "repetitive") {
        // R10: Advance per-trigger event cursor so each discrete event fires a repetitive trigger only once.
        this.triggerCursor.set(trigger.id, this.eventSeq);
      }
      this.lastFiredAt.set(trigger.id, this.time);

      for (const action of trigger.actions) {
        if (action.type === "flag") {
          const current = this.flags.get(action.flag) ?? 0;
          if (action.op === "set") this.flags.set(action.flag, action.value ?? 1);
          else if (action.op === "inc") this.flags.set(action.flag, current + (action.value ?? 1));
          else if (action.op === "clear") this.flags.delete(action.flag);
        }
        dispatches.push({ triggerId: trigger.id, time: this.time, action });
      }
      this.audit.push({
        triggerId: trigger.id,
        time: this.time,
        kind: trigger.kind,
        actionCount: trigger.actions.length,
      });
    }

    return dispatches;
  }

  private hasEvent(key: string, minSeqExclusive: number, requireFresh: boolean): boolean {
    if (!requireFresh) return this.observedEvents.has(key);
    for (let i = this.eventLog.length - 1; i >= 0; i--) {
      const ev = this.eventLog[i];
      if (ev.seq <= minSeqExclusive) break;
      if (ev.key === key) return true;
    }
    return false;
  }

  private evaluateCondition(
    condition: ScenarioTriggerCondition,
    context: TriggerEvaluationContext,
    cursor: number,
    isRepetitive: boolean,
  ): boolean {
    switch (condition.type) {
      case "time":
        return this.time >= condition.at;
      case "space-weather-phase":
        // R10: When live current phase is supplied, compare strictly against current state.
        if (context.spaceWeatherPhase !== undefined) {
          return context.spaceWeatherPhase === condition.phase;
        }
        return this.hasEvent(`sw:${condition.phase}`, cursor, isRepetitive);
      case "network-state":
        // R10: When live network state map is supplied for this side, compare strictly against current state.
        if (context.networkStates && context.networkStates.has(condition.side)) {
          return context.networkStates.get(condition.side) === condition.state;
        }
        return this.hasEvent(`net:${condition.side}:${condition.state}`, cursor, isRepetitive);
      case "platform-lost-comms":
        return context.lostCommsPlatforms?.has(condition.platformId) === true
          || this.hasEvent(`lc:${condition.platformId}`, cursor, isRepetitive);
      case "confirmed-track":
        return this.hasEvent(`trk:${condition.side}:${condition.classification}`, cursor, isRepetitive);
      case "weapon-launch": {
        let key = "wl:any";
        if (condition.side && condition.platformId) key = `wl:${condition.side}:p:${condition.platformId}`;
        else if (condition.side) key = `wl:${condition.side}`;
        else if (condition.platformId) key = `wl:p:${condition.platformId}`;
        return this.hasEvent(key, cursor, isRepetitive);
      }
      case "objective-state":
        if (context.objectiveStates && context.objectiveStates.has(condition.objectiveId)) {
          return context.objectiveStates.get(condition.objectiveId) === condition.state;
        }
        return this.hasEvent(`obj:${condition.objectiveId}:${condition.state}`, cursor, isRepetitive);
      case "inactivity":
        return this.time - this.lastSignificantEventAt >= condition.seconds;
      case "unit-in-zone": {
        const pos = context.unitPositions?.get(condition.unitId);
        const zone = context.zones?.get(condition.zoneId);
        if (!pos || !zone) return false;
        const inside = isPointInZone(pos, zone);
        return condition.mode === "inside" ? inside : !inside;
      }
      case "flag": {
        const current = this.flags.get(condition.flag) ?? 0;
        const target = condition.value ?? 1;
        switch (condition.op) {
          case "truthy": return current !== 0;
          case "falsy": return current === 0;
          case "equals": return current === target;
          case "gte": return current >= target;
          case "lte": return current <= target;
        }
      }
    }
  }

  reset(): void {
    this.flags.clear();
    this.firedOnce.clear();
    this.lastFiredAt.clear();
    this.observedEvents.clear();
    this.eventLog.length = 0;
    this.triggerCursor.clear();
    this.eventSeq = 0;
    this.audit.length = 0;
    this.time = 0;
    this.lastSignificantEventAt = 0;
    this.missionStartDone = false;
  }
}
