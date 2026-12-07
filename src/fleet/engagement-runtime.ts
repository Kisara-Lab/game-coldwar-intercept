import type {
  ForceEngagementAssignment,
  ForceEngagementRecord,
  NavalForceRuntime,
} from "./types.js";

const ASSESSMENT_OBSERVATION_SECONDS = 6;
const ACCEPTED_EXECUTION_SECONDS = 16;

function assignment(force: NavalForceRuntime, assignmentId: string) {
  return force.assignments.get(assignmentId);
}

function recordForAssignment(force: NavalForceRuntime, item: ForceEngagementAssignment) {
  return force.engagements.get(item.forceTrackId);
}

export function registerForceAssignment(
  force: NavalForceRuntime,
  item: ForceEngagementAssignment,
) {
  force.assignments.set(item.id, item);
  const existing = force.engagements.get(item.forceTrackId);
  const record: ForceEngagementRecord = existing ?? {
    targetId: item.forceTrackId,
    assignmentIds: [],
    assignedShooters: [],
    weaponsCommitted: 0,
    estimatedPk: 0,
    expectedInterceptTimes: [],
    assessmentDueAt: Number.POSITIVE_INFINITY,
    lastUpdatedAt: item.assignedAt,
    status: "assigned",
  };
  if (!record.assignmentIds.includes(item.id)) record.assignmentIds.push(item.id);
  if (!record.assignedShooters.includes(item.shooterId)) record.assignedShooters.push(item.shooterId);
  record.status = "assigned";
  record.lastUpdatedAt = item.assignedAt;
  record.resolvedAt = undefined;
  force.engagements.set(item.forceTrackId, record);
  return record;
}

export function acceptForceAssignment(
  force: NavalForceRuntime,
  assignmentId: string,
  shooterId: string,
  now: number,
) {
  const item = assignment(force, assignmentId);
  if (!item || item.shooterId !== shooterId || item.status !== "assigned" || now >= item.expiresAt)
    return false;
  item.status = "accepted";
  item.updatedAt = now;
  item.expiresAt = Math.max(item.expiresAt, now + ACCEPTED_EXECUTION_SECONDS);
  const record = recordForAssignment(force, item);
  if (record) record.lastUpdatedAt = now;
  return true;
}

export function rejectForceAssignment(
  force: NavalForceRuntime,
  assignmentId: string,
  shooterId: string,
  reason: string,
  now: number,
) {
  const item = assignment(force, assignmentId);
  if (!item || item.shooterId !== shooterId
    || (item.status !== "assigned" && item.status !== "accepted")) return false;
  item.status = "rejected";
  item.rejectionReason = reason;
  item.updatedAt = now;
  const record = recordForAssignment(force, item);
  if (record && record.weaponsCommitted === 0) {
    record.status = "leaker";
    record.lastUpdatedAt = now;
  }
  return true;
}

export interface WeaponsAwayReport {
  assignmentId: string;
  shooterId: string;
  count: number;
  estimatedSingleShotPk: number;
  expectedInterceptTimes: readonly number[];
  now: number;
}

export function reportForceWeaponsAway(force: NavalForceRuntime, report: WeaponsAwayReport) {
  const item = assignment(force, report.assignmentId);
  if (!item || item.shooterId !== report.shooterId
    || (item.status !== "accepted" && item.status !== "weapons-away") || report.count <= 0) return false;
  const record = recordForAssignment(force, item);
  if (!record) return false;
  const alreadyReported = item.weaponsAwayCount ?? 0;
  const count = Math.min(
    Math.max(0, item.requestedShots - alreadyReported),
    Math.max(0, Math.floor(report.count)),
  );
  if (count <= 0) return false;
  item.status = "weapons-away";
  item.weaponsAwayCount = alreadyReported + count;
  item.updatedAt = report.now;
  const singlePk = Math.max(0, Math.min(0.99, report.estimatedSingleShotPk));
  const salvoPk = 1 - Math.pow(1 - singlePk, count);
  record.weaponsCommitted += count;
  record.estimatedPk = 1 - (1 - record.estimatedPk) * (1 - salvoPk);
  record.expectedInterceptTimes.push(...report.expectedInterceptTimes.slice(0, count));
  record.expectedInterceptTimes.sort((a, b) => a - b);
  record.assessmentDueAt = Math.max(
    report.now,
    ...record.expectedInterceptTimes,
  );
  record.status = "weapons-away";
  record.lastUpdatedAt = report.now;
  return true;
}

export function reportForceAssessment(
  force: NavalForceRuntime,
  targetId: string,
  result: "kill" | "miss" | "partial",
  now: number,
) {
  const record = force.engagements.get(targetId);
  if (!record || record.status === "resolved") return false;
  record.status = result === "kill" ? "resolved" : "leaker";
  record.lastUpdatedAt = now;
  if (result === "kill") record.resolvedAt = now;
  return true;
}

export function forceEngagementSuppressesAssignment(
  record: ForceEngagementRecord | undefined,
) {
  return !!record && (
    record.status === "assigned"
    || record.status === "weapons-away"
    || record.status === "assessing"
    || record.status === "resolved"
  );
}

function isTargetActiveInForce(force: NavalForceRuntime, targetId: string) {
  if (force.picture.has(targetId)) return true;
  const organicMarker = ":organic:";
  const idx = targetId.indexOf(organicMarker);
  if (idx > 0) {
    const shipId = targetId.slice(0, idx);
    const localId = targetId.slice(idx + organicMarker.length);
    const ship = force.ships.get(shipId);
    const disconnected = force.shipComms.get(shipId)?.connected === false;
    return Boolean(ship?.alive && disconnected && ship.localTracks.has(localId));
  }
  return false;
}

export function updateForceEngagements(force: NavalForceRuntime, now: number) {
  for (const item of force.assignments.values()) {
    if ((item.status !== "assigned" && item.status !== "accepted") || now < item.expiresAt) continue;
    item.status = "expired";
    item.updatedAt = now;
    const record = recordForAssignment(force, item);
    if (record?.status === "assigned" && record.weaponsCommitted === 0) {
      record.status = "leaker";
      record.lastUpdatedAt = now;
    }
  }
  for (const [targetId, record] of force.engagements) {
    if (record.status === "weapons-away" && now >= record.assessmentDueAt) {
      record.status = "assessing";
      record.lastUpdatedAt = now;
    } else if (record.status === "assessing"
      && now >= record.assessmentDueAt + ASSESSMENT_OBSERVATION_SECONDS) {
      record.status = "leaker";
      record.lastUpdatedAt = now;
    }
    const isOrganic = targetId.includes(":organic:");
    if (isOrganic && !isTargetActiveInForce(force, targetId)
      && (record.status === "assigned" || record.status === "resolved" || record.status === "leaker")) {
      force.engagements.delete(targetId);
      continue;
    }
    if ((record.status === "resolved" || record.status === "leaker")
      && !isTargetActiveInForce(force, targetId)
      && now - record.lastUpdatedAt > 15) {
      force.engagements.delete(targetId);
    }
  }
  for (const [id, item] of force.assignments) {
    if (item.status !== "expired" && item.status !== "rejected" && item.status !== "weapons-away") continue;
    const engagementGone = !force.engagements.has(item.forceTrackId);
    if (now - item.updatedAt > 45 || (engagementGone && now - item.updatedAt > 15)) {
      force.assignments.delete(id);
    }
  }
}

export function resetForceEngagements(force: NavalForceRuntime) {
  force.assignments.clear();
  force.engagements.clear();
}
