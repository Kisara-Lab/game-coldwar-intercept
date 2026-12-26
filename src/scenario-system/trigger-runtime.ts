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

  observe(event: TriggerObservation, time = this.time): void {
    this.time = Math.max(this.time, time);
    this.lastSignificantEventAt = this.time;
    switch (event.type) {
      case "space-weather-phase":
        this.observedEvents.add(`sw:${event.phase}`);
        break;
      case "network-state":
        this.observedEvents.add(`net:${event.side}:${event.state}`);
        break;
      case "platform-lost-comms":
        this.observedEvents.add(`lc:${event.platformId}`);
        break;
      case "confirmed-track":
        this.observedEvents.add(`trk:${event.side}:${event.classification}`);
        break;
      case "weapon-launch":
        this.observedEvents.add("wl:any");
        if (event.side) this.observedEvents.add(`wl:${event.side}`);
        if (event.platformId) this.observedEvents.add(`wl:p:${event.platformId}`);
        if (event.side && event.platformId) this.observedEvents.add(`wl:${event.side}:p:${event.platformId}`);
        break;
      case "objective-state":
        this.observedEvents.add(`obj:${event.objectiveId}:${event.state}`);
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

      const matched = trigger.conditions.length === 0
        ? trigger.kind === "mission-start"
        : trigger.conditions.every((cond) => this.evaluateCondition(cond, context));
      if (!matched) continue;

      if (trigger.kind === "once" || trigger.kind === "mission-start") {
        this.firedOnce.add(trigger.id);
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

  private evaluateCondition(condition: ScenarioTriggerCondition, context: TriggerEvaluationContext): boolean {
    switch (condition.type) {
      case "time":
        return this.time >= condition.at;
      case "space-weather-phase":
        return context.spaceWeatherPhase === condition.phase || this.observedEvents.has(`sw:${condition.phase}`);
      case "network-state":
        return context.networkStates?.get(condition.side) === condition.state
          || this.observedEvents.has(`net:${condition.side}:${condition.state}`);
      case "platform-lost-comms":
        return context.lostCommsPlatforms?.has(condition.platformId) === true
          || this.observedEvents.has(`lc:${condition.platformId}`);
      case "confirmed-track":
        return this.observedEvents.has(`trk:${condition.side}:${condition.classification}`);
      case "weapon-launch":
        if (condition.side && condition.platformId) return this.observedEvents.has(`wl:${condition.side}:p:${condition.platformId}`);
        if (condition.side) return this.observedEvents.has(`wl:${condition.side}`);
        if (condition.platformId) return this.observedEvents.has(`wl:p:${condition.platformId}`);
        return this.observedEvents.has("wl:any");
      case "objective-state":
        return context.objectiveStates?.get(condition.objectiveId) === condition.state
          || this.observedEvents.has(`obj:${condition.objectiveId}:${condition.state}`);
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
    this.audit.length = 0;
    this.time = 0;
    this.lastSignificantEventAt = 0;
    this.missionStartDone = false;
  }
}
