import type {
  AcommanderDirective,
  AcommanderFogOfWarState,
  AcommanderUnitOrder,
  AcommanderZoneConstraint,
} from "./types.js";

const EXCLUSION_MARGIN_FACTOR = 1.08;

export function projectOutsideExclusions(
  point: readonly [number, number, number],
  exclusions: readonly AcommanderZoneConstraint[],
): { point: readonly [number, number, number] | null; adjusted: boolean } {
  let x = point[0];
  const y = point[1];
  let z = point[2];
  let adjusted = false;
  for (let pass = 0; pass < 6; pass++) {
    let movedThisPass = false;
    for (const zone of exclusions) {
      if (zone.kind !== "exclusion") continue;
      const minRadius = Math.max(1, zone.radius) * EXCLUSION_MARGIN_FACTOR;
      const dx = x - zone.center[0];
      const dz = z - zone.center[2];
      const dist = Math.hypot(dx, dz);
      if (dist < minRadius) {
        const nx = dist > 1e-4 ? dx / dist : 1;
        const nz = dist > 1e-4 ? dz / dist : 0;
        x = zone.center[0] + nx * minRadius;
        z = zone.center[2] + nz * minRadius;
        adjusted = true;
        movedThisPass = true;
      }
    }
    if (!movedThisPass) break;
  }
  for (const zone of exclusions) {
    if (zone.kind !== "exclusion") continue;
    const dist = Math.hypot(x - zone.center[0], z - zone.center[2]);
    if (dist < zone.radius) {
      return { point: null, adjusted: true };
    }
  }
  return { point: [x, y, z], adjusted };
}

/**
 * Enforces hard scenario-editor & realism invariants on every Acommander directive:
 * 1. `aiControl === "scripted"` units are never overridden.
 * 2. `lockedRole` (`aew`, `egress`, `return`) units never receive offensive strike orders.
 * 3. `weaponsHoldUntil` strictly prevents pre-window weapon release (`holdFire = true`, shifted TOT).
 * 4. Every generated `approachPoint` is projected outside `exclusion` zones.
 */
export function applyScenarioConstraints(
  directive: AcommanderDirective,
  state: AcommanderFogOfWarState,
): { directive: AcommanderDirective; adjustments: number } {
  const unitById = new Map(state.redUnits.map((u) => [u.id, u]));
  const trackById = new Map(state.blueTracks.map((t) => [t.trackId, t]));
  const safeOrders: AcommanderUnitOrder[] = [];
  let adjustments = 0;

  for (const raw of directive.orders) {
    const unit = unitById.get(raw.unitId);
    if (!unit) continue;

    // 1. Respect Scripted Only units
    if (unit.aiControl === "scripted") {
      adjustments++;
      continue;
    }

    // 2. Respect locked non-offensive roles
    if (unit.lockedRole === "aew" || unit.lockedRole === "egress" || unit.lockedRole === "return") {
      adjustments++;
      continue;
    }

    let tactic = raw.tactic;
    let holdFire = raw.holdFire;
    let jointTotAt = raw.jointTotAt;
    let approachPoint = raw.approachPoint;
    let reason = raw.reason;
    let targetTrackId = raw.targetTrackId && trackById.has(raw.targetTrackId) ? raw.targetTrackId : null;

    // 2b. Validate target classification compatibility (Q21)
    if (targetTrackId) {
      const targetTrack = trackById.get(targetTrackId)!;
      const isSurfaceOrSead = unit.roleCapability.antiShip > 0.4 || unit.roleCapability.sead > 0.4;
      const isEscortOnly = !isSurfaceOrSead && unit.roleCapability.escort > 0.4;
      if (isSurfaceOrSead && targetTrack.classification !== "ship" && unit.roleCapability.escort < 0.4) {
        targetTrackId = null;
        reason = `${reason} [INCOMPAT TARGET CLEARED]`;
        adjustments++;
      } else if (isEscortOnly && targetTrack.classification === "ship") {
        targetTrackId = null;
        reason = `${reason} [INCOMPAT TARGET CLEARED]`;
        adjustments++;
      }
    }

    // 3. Respect weaponsHoldUntil
    if (state.context.time < unit.weaponsHoldUntil) {
      holdFire = true;
      if (tactic === "commit" || tactic === "sead-lead") {
        tactic = "hold-regroup";
        reason = `${reason} [HOLD UNTIL ${unit.weaponsHoldUntil.toFixed(0)}s]`;
        adjustments++;
      }
      if (jointTotAt !== null) {
        const track = targetTrackId ? trackById.get(targetTrackId) : undefined;
        const dist = track
          ? Math.hypot(track.estimatedPosition[0] - unit.position[0], track.estimatedPosition[2] - unit.position[2])
          : 0;
        const minTot = unit.weaponsHoldUntil + dist / Math.max(1, unit.missileSpeed);
        if (jointTotAt < minTot) {
          jointTotAt = minTot;
          adjustments++;
        }
      }
    }

    // 4. Project approachPoint outside exclusion zones
    if (approachPoint && state.context.exclusionZones.length > 0) {
      const projected = projectOutsideExclusions(approachPoint, state.context.exclusionZones);
      if (projected.adjusted) {
        approachPoint = projected.point;
        reason = projected.point === null
          ? `${reason} [EXCLUSION CLEARED]`
          : `${reason} [EXCLUSION AVOID]`;
        adjustments++;
      }
    }

    safeOrders.push({
      ...raw,
      targetTrackId,
      tactic,
      jointTotAt,
      approachPoint,
      holdFire,
      reason,
    });
  }

  return {
    directive: { ...directive, orders: safeOrders },
    adjustments,
  };
}

export function auditAcommanderInvariants(
  state: AcommanderFogOfWarState,
  directive: AcommanderDirective,
): { fogViolations: number; constraintViolations: number } {
  const unitById = new Map(state.redUnits.map((u) => [u.id, u]));
  const knownTrackIds = new Set(state.blueTracks.map((t) => t.trackId));
  let fogViolations = 0;
  let constraintViolations = 0;

  for (const order of directive.orders) {
    if (order.targetTrackId !== null && !knownTrackIds.has(order.targetTrackId)) {
      fogViolations++;
    }
    const unit = unitById.get(order.unitId);
    if (!unit) continue;
    if (unit.aiControl === "scripted") constraintViolations++;
    if (unit.lockedRole !== "none") constraintViolations++;
    if (state.context.time < unit.weaponsHoldUntil && !order.holdFire) constraintViolations++;
    if (order.approachPoint) {
      for (const z of state.context.exclusionZones) {
        if (z.kind !== "exclusion") continue;
        const d = Math.hypot(order.approachPoint[0] - z.center[0], order.approachPoint[2] - z.center[2]);
        if (d < z.radius * 0.999) constraintViolations++;
      }
    }
  }
  return { fogViolations, constraintViolations };
}
