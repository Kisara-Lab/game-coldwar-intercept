import type { ScenarioObjectiveDefinition } from "./types.js";
import type { ScenarioObjectiveState } from "./runtime.js";

export interface ScenarioLaunchFact {
  time: number;
  side: "blue" | "red";
  platformId: string;
  formationId?: string;
  weaponId: string;
  targetTrackId?: string;
}

export interface ObjectiveEvaluationContext {
  time: number;
  ended: boolean;
  phase: string;
  entityAlive(id: string): boolean;
}

export interface ObjectiveTransition {
  objectiveId: string;
  previous: ScenarioObjectiveState;
  state: ScenarioObjectiveState;
  reason: string;
  assessment?: "complete-success" | "success" | "partial-success" | "partial-failure" | "failure";
  score?: number;
}

export class ScenarioObjectiveRuntime {
  private readonly states = new Map<string, ScenarioObjectiveState>();
  private readonly manualOverrides = new Set<string>();
  private readonly launches: ScenarioLaunchFact[] = [];
  private readonly observedPhases = new Set<string>();

  constructor(private readonly objectives: readonly ScenarioObjectiveDefinition[]) { this.reset(); }
  reset() {
    this.states.clear();
    this.manualOverrides.clear();
    for (const objective of this.objectives) this.states.set(objective.id, "active");
    this.launches.length = 0;
    this.observedPhases.clear();
  }
  recordLaunch(fact: ScenarioLaunchFact) { this.launches.push({ ...fact }); }
  state(id: string) { return this.states.get(id) ?? "pending"; }

  /** R01: Single source of truth for trigger-driven objective overrides. */
  setState(id: string, state: ScenarioObjectiveState) {
    if (!this.states.has(id)) return;
    this.states.set(id, state);
    if (state === "complete" || state === "failed") {
      this.manualOverrides.add(id);
    } else {
      this.manualOverrides.delete(id);
    }
  }

  private launchMatchesTargets(launch: ScenarioLaunchFact, targetIds: readonly string[], hasExplicitCriteria: boolean): boolean {
    if (!targetIds.length) return true;
    const rawTarget = launch.targetTrackId?.trim();
    if (!rawTarget) return hasExplicitCriteria;
    const normalized = rawTarget.startsWith("TRK-") ? rawTarget.slice(4) : rawTarget;
    return targetIds.some((id) =>
      rawTarget === id ||
      normalized === id ||
      normalized.startsWith(`${id}-`),
    );
  }

  evaluate(context: ObjectiveEvaluationContext): ObjectiveTransition[] {
    this.observedPhases.add(context.phase);
    const transitions: ObjectiveTransition[] = [];
    for (const objective of this.objectives) {
      const previous = this.states.get(objective.id) ?? "pending";
      // R01: Terminal states and manual trigger overrides must not be overwritten by auto-evaluation.
      if (previous === "complete" || previous === "failed" || this.manualOverrides.has(objective.id)) continue;
      const alive = objective.targetIds.map(context.entityAlive);
      const criteria = objective.criteria;
      const hasExplicitStrikeCriteria = Boolean(criteria?.requiredLaunchByFormationIds?.length || criteria?.requiredWeaponIds?.length);
      // R05: Require strike launch target to match objective.targetIds when specified.
      const relevantLaunches = this.launches.filter((launch) =>
        launch.side === objective.side &&
        (!criteria?.requiredLaunchByFormationIds?.length || criteria.requiredLaunchByFormationIds.includes(launch.formationId ?? launch.platformId)) &&
        (!criteria?.requiredWeaponIds?.length || criteria.requiredWeaponIds.includes(launch.weaponId)) &&
        (objective.kind !== "strike" || this.launchMatchesTargets(launch, objective.targetIds, hasExplicitStrikeCriteria)));
      // R12: When forbiddenLaunchByFormationIds is omitted/empty on intercept, fall back to objective.targetIds.
      const forbiddenFormations = criteria?.forbiddenLaunchByFormationIds?.length
        ? criteria.forbiddenLaunchByFormationIds
        : objective.targetIds;
      const forbiddenLaunches = this.launches.filter((launch) =>
        forbiddenFormations.includes(launch.formationId ?? launch.platformId) &&
        (!criteria?.requiredWeaponIds?.length || criteria.requiredWeaponIds.includes(launch.weaponId)));
      const requiredPhases = criteria?.requiredSpaceWeatherPhases ?? [];
      let state: ScenarioObjectiveState = previous;
      let reason = "";
      if ((objective.kind === "protect" || objective.kind === "survive") && !alive.some(Boolean)) {
        state="failed"; reason="all protected entities are no longer alive";
      } else if (objective.kind === "intercept" && !alive.some(Boolean)) {
        const raidLaunches = forbiddenLaunches.length;
        state = raidLaunches <= 4 ? "complete" : "failed";
        reason =
          raidLaunches === 0
            ? "all designated raid formations neutralized before prohibited release"
            : raidLaunches <= 4
              ? `all designated raid formations neutralized after ${raidLaunches}-weapon salvo`
              : `designated raid formations exceeded planned salvo control with ${raidLaunches} weapons before neutralization`;
      } else if (objective.kind === "strike" && relevantLaunches.length) {
        state="complete"; reason=`legal strike release recorded from ${relevantLaunches[0].formationId ?? relevantLaunches[0].platformId}`;
      } else if (objective.kind === "observe" && requiredPhases.length > 0 && requiredPhases.every((phase) => this.observedPhases.has(phase))) {
        // R11: Empty requiredSpaceWeatherPhases must NOT trivially succeed at t=0.
        state="complete"; reason=`required phases observed: ${requiredPhases.join(", ")}`;
      } else if (context.ended && (objective.kind === "protect" || objective.kind === "survive")) {
        state=alive.some(Boolean)?"complete":"failed"; reason=alive.some(Boolean)?"protected force survived to scenario end":"protected force did not survive";
      } else if (context.ended && objective.kind === "intercept") {
        const raidLaunches = forbiddenLaunches.length;
        state = raidLaunches <= 4 ? "complete" : "failed";
        reason = raidLaunches === 0 ? "main strike released no weapons" :
          raidLaunches <= 2 ? `main strike limited to ${raidLaunches} weapons` :
          raidLaunches <= 4 ? `main strike completed a ${raidLaunches}-weapon salvo; defensive result decides tactical quality` :
          `main strike exceeded planned salvo control with ${raidLaunches} weapons`;
      } else if (context.ended && objective.kind === "strike") {
        state=relevantLaunches.length?"complete":"failed"; reason=relevantLaunches.length?"required strike release occurred":"required strike release did not occur";
      } else if (context.ended && objective.kind === "observe") {
        state="failed"; reason=requiredPhases.length === 0
          ? "observe objective has no required space-weather phases configured"
          : "required observation phases were not all reached";
      }
      if (state !== previous) {
        this.states.set(objective.id,state);
        const launchCount = objective.kind === "intercept"
          ? forbiddenLaunches.length
          : relevantLaunches.length;
        const assessment = objective.kind === "intercept"
          ? launchCount === 0 ? "complete-success" : launchCount <= 2 ? "success" : launchCount <= 4 ? "partial-success" : "failure"
          : state === "complete" ? "success" : "failure";
        const score = assessment === "complete-success" ? 100 : assessment === "success" ? 80 : assessment === "partial-success" ? 55 : 0;
        transitions.push({objectiveId:objective.id,previous,state,reason,assessment,score});
      }
    }
    return transitions;
  }
}
