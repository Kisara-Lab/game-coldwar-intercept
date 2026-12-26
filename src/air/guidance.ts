import { radarCrossSectionFactor } from "../radar/model.js";
export function seekerFieldOfViewEligible(input: {
  range: number;
  seekerRange: number;
  offBoresightDeg: number;
  fieldOfViewDeg: number;
}) {
  return (
    input.range <= input.seekerRange &&
    input.offBoresightDeg <= input.fieldOfViewDeg / 2
  );
}

export function seekerMeasurementPoint(input: {
  targetPosition: { x: number; y: number; z: number };
  uncertainty: number;
  noise: readonly [number, number, number];
}) {
  const uncertainty = Math.max(0, input.uncertainty);
  return {
    x: input.targetPosition.x + (input.noise[0] - 0.5) * uncertainty * 2,
    y: input.targetPosition.y + (input.noise[1] - 0.5) * uncertainty * 0.7,
    z: input.targetPosition.z + (input.noise[2] - 0.5) * uncertainty * 2,
  };
}

export function radarSeekerCaptureProbability(input: {
  range: number;
  seekerRange: number;
  offBoresightDeg: number;
  fieldOfViewDeg: number;
  targetRcs: number;
  ecmStrength: number;
  burnThroughRange: number;
}) {
  if (!seekerFieldOfViewEligible(input)) return 0;
  const ratio = input.range / Math.max(1, input.seekerRange);
  const rcsFactor = radarCrossSectionFactor(input.targetRcs, "airSeeker");
  const burnedThrough = input.range <= input.burnThroughRange;
  const jammingPenalty = burnedThrough
    ? 1
    : Math.max(0.28, 1 - input.ecmStrength * ratio * ratio);
  return Math.max(
    0.05,
    Math.min(0.96, (0.94 - ratio * ratio * 0.58) * rcsFactor * jammingPenalty),
  );
}

export function evaluateIrSunGlint(input: {
  seekerDirection: { x: number; y: number; z: number };
  sunDirection: { x: number; y: number; z: number };
  sunGlintHalfAngleDeg: number;
  cloudAttenuation?: number;
}): { sunAngleDeg: number; seized: boolean; penalty: number } {
  const sLen = Math.hypot(input.seekerDirection.x, input.seekerDirection.y, input.seekerDirection.z) || 1;
  const sunLen = Math.hypot(input.sunDirection.x, input.sunDirection.y, input.sunDirection.z) || 1;
  const dot = Math.max(-1, Math.min(1,
    (input.seekerDirection.x * input.sunDirection.x +
     input.seekerDirection.y * input.sunDirection.y +
     input.seekerDirection.z * input.sunDirection.z) / (sLen * sunLen),
  ));
  const sunAngleDeg = (Math.acos(dot) * 180) / Math.PI;
  const cloudFactor = 1 - Math.max(0, Math.min(0.85, input.cloudAttenuation ?? 0));
  const effectiveHalfAngle = input.sunGlintHalfAngleDeg * cloudFactor;
  if (effectiveHalfAngle <= 0 || sunAngleDeg > effectiveHalfAngle) {
    return { sunAngleDeg, seized: false, penalty: 1 };
  }
  const proximity = 1 - sunAngleDeg / effectiveHalfAngle;
  // Early uncooled/wide-band seekers get completely pulled off toward the sun.
  const seized = input.sunGlintHalfAngleDeg >= 12 && proximity >= 0.25;
  const penalty = seized ? 0 : Math.max(0.25, 1 - proximity * 0.72);
  return { sunAngleDeg, seized, penalty };
}

export function infraredSeekerCaptureProbability(input: {
  range: number;
  seekerRange: number;
  offBoresightDeg: number;
  fieldOfViewDeg: number;
  infraredSignature: number;
  rearAspect: number;
  targetAltitude: number;
  flareSignal?: number;
  rearAspectOnly?: boolean;
  weatherAttenuation?: number;
  sunPenalty?: number;
}) {
  if (!seekerFieldOfViewEligible(input)) return 0;
  // Early Sidewinders (AIM-9B/E) cannot lock head-on/beam targets cleanly.
  if (input.rearAspectOnly && input.rearAspect < 0.42) return 0;
  const weatherFactor = Math.max(0.25, 1 - Math.max(0, Math.min(0.75, input.weatherAttenuation ?? 0)));
  const effectiveRange = Math.max(1, input.seekerRange * weatherFactor);
  if (input.range > effectiveRange) return 0;
  const ratio = input.range / effectiveRange;
  const aspectFactor = 0.48 + Math.max(0, Math.min(1, input.rearAspect)) * 0.52;
  const backgroundFactor = input.targetAltitude < 4 ? 0.72 : 1;
  const targetSignal = Math.max(0.05, input.infraredSignature) * aspectFactor * backgroundFactor * weatherFactor;
  const flareCompetition = input.flareSignal
    ? targetSignal / (targetSignal + input.flareSignal)
    : 1;
  const sunFactor = input.sunPenalty === undefined ? 1 : Math.max(0, Math.min(1, input.sunPenalty));
  return Math.max(
    0.0,
    Math.min(0.95, (0.92 - ratio * ratio * 0.62) * targetSignal * flareCompetition * sunFactor),
  );
}

export function semiActiveIlluminationValid(input: {
  shooterAlive: boolean;
  trackClassification: "unknown" | "aircraft" | "ship";
  trackQuality: number;
  trackAge: number;
  maximumTrackAge: number;
  offBoresightDeg: number;
  illuminationFieldOfViewDeg: number;
}) {
  return (
    input.shooterAlive &&
    input.trackClassification === "aircraft" &&
    input.trackQuality >= 0.25 &&
    input.trackAge <= input.maximumTrackAge &&
    input.offBoresightDeg <= input.illuminationFieldOfViewDeg / 2
  );
}
