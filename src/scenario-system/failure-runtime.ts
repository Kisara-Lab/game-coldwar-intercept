export type FailureRatePreset = "off" | "low" | "realistic" | "high" | "custom";

export type FailureKind =
  | "misfire"
  | "radar-dropout"
  | "seeker-failure"
  | "ecm-degrade"
  | "propulsion-degrade";

export interface FailureEvent {
  time: number;
  entityId: string;
  kind: FailureKind;
  recovered: boolean;
  recoveryAt?: number;
  detail: string;
}

export const FAILURE_PRESET_RATES: Readonly<Record<Exclude<FailureRatePreset, "custom">, number>> = {
  off: 0,
  low: 0.01,
  realistic: 0.03,
  high: 0.08,
};

export function resolveFailureRate(preset: FailureRatePreset, customPercent = 0): number {
  if (preset !== "custom") return FAILURE_PRESET_RATES[preset];
  if (!Number.isFinite(customPercent)) return 0;
  return Math.max(0, Math.min(1, customPercent / 100));
}

function deterministicUnitRoll(seed: number, salt: number, step: number): number {
  let x = (Math.imul(Math.floor(seed) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(salt + 17, 0xc2b2ae35) ^ Math.imul(step + 31, 0x27d4eb2d)) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x2c1b3c6d) >>> 0;
  x ^= x >>> 12;
  return (x >>> 0) / 4294967296;
}

function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

interface ActiveFailure {
  entityId: string;
  kind: FailureKind;
  startedAt: number;
  recoveryAt: number;
}

/**
 * Deterministic, seed-driven random failure model for replayable wargaming.
 * Rate defaults to 0 (off) so all legacy scenarios and tests stay unchanged.
 */
export class ScenarioFailureRuntime {
  private rate = 0;
  private seed = 1;
  private readonly active = new Map<string, ActiveFailure>();
  private readonly events: FailureEvent[] = [];
  private nextCheckAt = 10;

  configure(rate: number, seed = 1): void {
    this.rate = Number.isFinite(rate) ? Math.max(0, Math.min(1, rate)) : 0;
    this.seed = Math.floor(seed) || 1;
  }

  getRate(): number {
    return this.rate;
  }

  getActiveFailures(): readonly ActiveFailure[] {
    return [...this.active.values()];
  }

  getEvents(): readonly FailureEvent[] {
    return this.events;
  }

  isSystemFailed(entityId: string, kind: FailureKind): boolean {
    return this.active.has(`${entityId}:${kind}`);
  }

  /** Roll once per weapon launch/seeker activation. Returns true if it malfunctions. */
  rollInstantFailure(entityId: string, kind: "misfire" | "seeker-failure", time: number, label: string): FailureEvent | null {
    if (this.rate <= 0) return null;
    const roll = deterministicUnitRoll(this.seed, hashString(`${entityId}:${kind}:${label}`), Math.floor(time * 10));
    if (roll >= this.rate) return null;
    const event: FailureEvent = {
      time,
      entityId,
      kind,
      recovered: false,
      detail: kind === "misfire"
        ? `${entityId} ${label} MISFIRE / HANGFIRE (FAILURE ${(this.rate * 100).toFixed(1)}%)`
        : `${entityId} ${label} SEEKER FAILURE / FLY-OFF (FAILURE ${(this.rate * 100).toFixed(1)}%)`,
    };
    this.events.push(event);
    return event;
  }

  /** Periodically evaluate recoverable subsystem dropouts for ships/aircraft. */
  update(time: number, entityIds: readonly string[]): FailureEvent[] {
    const out: FailureEvent[] = [];
    // Recover expired failures
    for (const [key, entry] of [...this.active.entries()]) {
      if (time >= entry.recoveryAt) {
        this.active.delete(key);
        const rec: FailureEvent = {
          time,
          entityId: entry.entityId,
          kind: entry.kind,
          recovered: true,
          detail: `${entry.entityId} ${entry.kind.toUpperCase()} RESTORED BY DAMAGE CONTROL`,
        };
        this.events.push(rec);
        out.push(rec);
      }
    }
    if (this.rate <= 0 || time < this.nextCheckAt) return out;
    this.nextCheckAt = time + 12;

    const kinds: readonly Exclude<FailureKind, "misfire" | "seeker-failure">[] = [
      "radar-dropout",
      "ecm-degrade",
      "propulsion-degrade",
    ];
    for (const entityId of entityIds) {
      for (const kind of kinds) {
        const key = `${entityId}:${kind}`;
        if (this.active.has(key)) continue;
        // Per-interval check scaled down so 3% realistic feels plausible across a 15-min sortie.
        const prob = this.rate * 0.25;
        const r = deterministicUnitRoll(this.seed, hashString(key), Math.floor(time / 12));
        if (r < prob) {
          const duration = 12 + Math.floor(deterministicUnitRoll(this.seed, hashString(`${key}:dur`), Math.floor(time)) * 22);
          const failure: ActiveFailure = { entityId, kind, startedAt: time, recoveryAt: time + duration };
          this.active.set(key, failure);
          const ev: FailureEvent = {
            time,
            entityId,
            kind,
            recovered: false,
            recoveryAt: failure.recoveryAt,
            detail: `${entityId} ${kind.toUpperCase()} / TRANSIENT FAULT (${duration}s EST. REPAIR)`,
          };
          this.events.push(ev);
          out.push(ev);
        }
      }
    }
    return out;
  }

  reset(): void {
    this.active.clear();
    this.events.length = 0;
    this.nextCheckAt = 10;
  }
}
