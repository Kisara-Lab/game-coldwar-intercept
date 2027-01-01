import type {
  AcommanderBlueTrackInput,
  AcommanderFogOfWarState,
  AcommanderRedUnitInput,
  AcommanderZoneConstraint,
} from "./types.js";

export const ACOMMANDER_D_RED = 16;
export const ACOMMANDER_D_BLUE = 12;
export const ACOMMANDER_D_GLOBAL = 10;
export const ACOMMANDER_D_EDGE = 8;

export interface AcommanderFeatureBatch {
  nRed: number;
  nBlue: number;
  refOrigin: readonly [number, number];
  refAngleRad: number;
  refScale: number;
  red: Float32Array;     // [nRed * D_RED]
  blue: Float32Array;    // [nBlue * D_BLUE]
  global: Float32Array;  // [D_GLOBAL]
  edges: Float32Array;   // [nRed * nBlue * D_EDGE]
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

function segmentWeatherAttenuation(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  fronts: readonly AcommanderZoneConstraint[],
): number {
  if (!fronts.length) return 0;
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  let atten = 0;
  for (const front of fronts) {
    const r = Math.max(1e-3, front.radius);
    let t = 0;
    if (lenSq > 1e-6) {
      t = clamp(((front.center[0] - ax) * dx + (front.center[2] - az) * dz) / lenSq, 0, 1);
    }
    const px = ax + t * dx;
    const pz = az + t * dz;
    const dist = Math.hypot(px - front.center[0], pz - front.center[2]);
    if (dist < r) {
      const penetration = 1 - dist / r;
      atten = Math.max(atten, penetration * clamp(front.radarAttenuation ?? 0.5, 0, 1));
    }
  }
  return clamp(atten, 0, 1);
}

/**
 * Pure SE(2) translation-, rotation-, and scale-invariant feature encoder.
 * Zero platform-ID one-hots and zero absolute world coordinates leave this function.
 */
export function extractAcommanderFeatures(state: AcommanderFogOfWarState): AcommanderFeatureBatch {
  const { redUnits, blueTracks, context } = state;
  const nRed = redUnits.length;
  const nBlue = blueTracks.length;
  const unitsPerKm = Math.max(0.001, context.worldUnitsPerKm);

  // Reference origin: quality-weighted centroid of observed Blue tracks (or Red centroid if no tracks)
  let ox = 0;
  let oz = 0;
  let wSum = 0;
  if (nBlue > 0) {
    for (const track of blueTracks) {
      const w = Math.max(0.1, track.quality);
      ox += track.estimatedPosition[0] * w;
      oz += track.estimatedPosition[2] * w;
      wSum += w;
    }
    ox /= wSum;
    oz /= wSum;
  } else if (nRed > 0) {
    for (const unit of redUnits) {
      ox += unit.position[0];
      oz += unit.position[2];
    }
    ox /= nRed;
    oz /= nRed;
  }

  // Reference axis: from Red centroid toward Blue centroid (for rotational invariance)
  let rx = 0;
  let rz = 0;
  if (nRed > 0) {
    for (const unit of redUnits) {
      rx += unit.position[0];
      rz += unit.position[2];
    }
    rx /= nRed;
    rz /= nRed;
  }
  const axisDx = ox - rx;
  const axisDz = oz - rz;
  const axisDist = Math.hypot(axisDx, axisDz);
  const refAngleRad = axisDist > 1e-4 ? Math.atan2(axisDz, axisDx) : 0;
  const cosA = Math.cos(-refAngleRad);
  const sinA = Math.sin(-refAngleRad);

  // Reference scale: characteristic weapon range or observed engagement radius (for scale invariance)
  let maxRange = 0;
  for (const unit of redUnits) {
    if (unit.maxWeaponRange > maxRange) maxRange = unit.maxWeaponRange;
  }
  const refScale = Math.max(1e-3, 40 * unitsPerKm, axisDist, maxRange);

  const red = new Float32Array(nRed * ACOMMANDER_D_RED);
  for (let i = 0; i < nRed; i++) {
    const u: AcommanderRedUnitInput = redUnits[i];
    const base = i * ACOMMANDER_D_RED;
    const dx = u.position[0] - ox;
    const dz = u.position[2] - oz;
    const lx = (dx * cosA - dz * sinA) / refScale;
    const lz = (dx * sinA + dz * cosA) / refScale;
    const spdNorm = Math.max(0, u.speed) / Math.max(1e-4, 0.3 * unitsPerKm);
    const velScale = Math.max(1e-4, refScale * 0.01);
    const vx = (u.velocity[0] * cosA - u.velocity[2] * sinA) / velScale;
    const vz = (u.velocity[0] * sinA + u.velocity[2] * cosA) / velScale;
    const holdRemain = clamp((u.weaponsHoldUntil - context.time) / 180, 0, 1);

    red[base + 0] = clamp(lx, -3, 3);
    red[base + 1] = clamp(lz, -3, 3);
    red[base + 2] = clamp(vx, -2, 2);
    red[base + 3] = clamp(vz, -2, 2);
    red[base + 4] = u.kind === "ship" ? 1 : 0;
    red[base + 5] = clamp(u.roleCapability.antiShip, 0, 1);
    red[base + 6] = clamp(u.roleCapability.sead, 0, 1);
    red[base + 7] = clamp(u.roleCapability.escort, 0, 1);
    red[base + 8] = clamp(u.roleCapability.aew, 0, 1);
    red[base + 9] = clamp(u.antiShipAmmoRatio, 0, 1);
    red[base + 10] = clamp(u.armAmmoRatio, 0, 1);
    red[base + 11] = clamp(u.aaAmmoRatio, 0, 1);
    red[base + 12] = clamp(u.health, 0, 1);
    red[base + 13] = u.launcherReady ? 1 : 0;
    red[base + 14] = u.radarSilent ? 1 : 0;
    red[base + 15] = clamp(holdRemain + (spdNorm * 0.02 - 0.02), 0, 1);
  }

  const blue = new Float32Array(nBlue * ACOMMANDER_D_BLUE);
  for (let j = 0; j < nBlue; j++) {
    const t: AcommanderBlueTrackInput = blueTracks[j];
    const base = j * ACOMMANDER_D_BLUE;
    const dx = t.estimatedPosition[0] - ox;
    const dz = t.estimatedPosition[2] - oz;
    const lx = (dx * cosA - dz * sinA) / refScale;
    const lz = (dx * sinA + dz * cosA) / refScale;
    const velScale = Math.max(1e-4, refScale * 0.01);
    const vx = (t.estimatedVelocity[0] * cosA - t.estimatedVelocity[2] * sinA) / velScale;
    const vz = (t.estimatedVelocity[0] * sinA + t.estimatedVelocity[2] * cosA) / velScale;

    blue[base + 0] = clamp(lx, -3, 3);
    blue[base + 1] = clamp(lz, -3, 3);
    blue[base + 2] = clamp(vx, -2, 2);
    blue[base + 3] = clamp(vz, -2, 2);
    blue[base + 4] = t.classification === "ship" ? 1 : 0;
    blue[base + 5] = t.classification === "aircraft" ? 1 : 0;
    blue[base + 6] = t.classification === "aew" ? 1 : 0;
    blue[base + 7] = clamp(t.quality, 0, 1);
    blue[base + 8] = clamp(t.uncertainty / refScale, 0, 1);
    blue[base + 9] = clamp(t.esmStrength, 0, 1);
    blue[base + 10] = clamp(t.observedSamDensity, 0, 1);
    blue[base + 11] = clamp(t.ageSeconds / 60, 0, 1);
  }

  const global = new Float32Array(ACOMMANDER_D_GLOBAL);
  const shipCount = blueTracks.filter((t) => t.classification === "ship").length;
  const airCount = blueTracks.filter((t) => t.classification === "aircraft" || t.classification === "aew").length;
  const hasSead = redUnits.some((u) => u.roleCapability.sead > 0.5 && u.armAmmoRatio > 0);
  const totalAntiShipAmmo = redUnits.reduce((sum, u) => sum + u.antiShipAmmoRatio * u.roleCapability.antiShip, 0);

  global[0] = clamp(context.time / 900, 0, 2);
  global[1] = clamp(context.commsReliability, 0, 1);
  global[2] = clamp(context.commsDelaySeconds / 15, 0, 1);
  global[3] = context.commandNodeAlive ? clamp(context.commandNodeHealth, 0, 1) : 0;
  global[4] = clamp(context.spaceWeatherAttenuation, 0, 1);
  global[5] = clamp(context.eraIndex / 3, 0, 1);
  global[6] = clamp(context.redForceRatio, 0, 1);
  global[7] = context.mode === "ruthless" ? 1 : context.mode === "tactical" ? 0.5 : 0;
  global[8] = clamp((shipCount + airCount) / 10, 0, 1);
  global[9] = clamp((hasSead ? 0.5 : 0) + clamp(totalAntiShipAmmo / 6, 0, 0.5), 0, 1);

  const edges = new Float32Array(nRed * nBlue * ACOMMANDER_D_EDGE);
  for (let i = 0; i < nRed; i++) {
    const u = redUnits[i];
    const uRange = Math.max(1e-3, u.maxWeaponRange);
    const mSpeed = Math.max(1e-4, u.missileSpeed);
    for (let j = 0; j < nBlue; j++) {
      const t = blueTracks[j];
      const base = (i * nBlue + j) * ACOMMANDER_D_EDGE;
      const dx = t.estimatedPosition[0] - u.position[0];
      const dz = t.estimatedPosition[2] - u.position[2];
      const dist = Math.hypot(dx, dz);
      const bearing = Math.atan2(dz, dx) - refAngleRad;
      const tof = dist / mSpeed;
      const weatherAtten = segmentWeatherAttenuation(
        u.position[0], u.position[2],
        t.estimatedPosition[0], t.estimatedPosition[2],
        context.weatherFronts,
      );

      let compat = 0.1;
      if (t.classification === "ship") {
        compat = Math.max(u.roleCapability.antiShip * u.antiShipAmmoRatio, u.roleCapability.sead * u.armAmmoRatio * (0.35 + 0.65 * t.esmStrength));
      } else if (t.classification === "aew") {
        compat = u.roleCapability.escort * Math.max(0.3, u.aaAmmoRatio) * 1.0;
      } else if (t.classification === "aircraft") {
        compat = u.roleCapability.escort * Math.max(0.25, u.aaAmmoRatio) * 0.85;
      }

      edges[base + 0] = clamp(dist / uRange, 0, 3);
      edges[base + 1] = Math.sin(bearing);
      edges[base + 2] = Math.cos(bearing);
      edges[base + 3] = clamp(tof / 180, 0, 2);
      edges[base + 4] = clamp(t.quality, 0, 1);
      edges[base + 5] = clamp(Math.max(t.esmStrength, t.observedSamDensity), 0, 1);
      edges[base + 6] = weatherAtten;
      edges[base + 7] = clamp(compat, 0, 1);
    }
  }

  return { nRed, nBlue, refOrigin: [ox, oz], refAngleRad, refScale, red, blue, global, edges };
}
