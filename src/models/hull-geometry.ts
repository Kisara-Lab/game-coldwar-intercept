import * as THREE from "three";

export type HullStation = {
  x: number;
  deckHalf: number;
  shoulderHalf: number;
  waterlineHalf: number;
  keelHalf: number;
  deckY: number;
  shoulderY: number;
  waterlineY: number;
  keelY: number;
};

export interface HullBowRakeOffset {
  shoulderX: number;
  waterlineX: number;
  keelX: number;
}

export interface HullLoftOptions {
  subdivX?: number;
  subdivSection?: number;
  bowRakeOffset?: (station: HullStation) => HullBowRakeOffset;
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/** Smoothly resample hull stations longitudinally via clamped Catmull-Rom interpolation. */
export function resampleHullStations(
  stations: readonly HullStation[],
  subdivX = 1,
): HullStation[] {
  const steps = Math.max(1, Math.round(subdivX));
  if (steps === 1 || stations.length < 3) return stations.map((s) => ({ ...s }));
  const n = stations.length;
  const out: HullStation[] = [];
  for (let i = 0; i < n - 1; i++) {
    const s0 = stations[Math.max(0, i - 1)];
    const s1 = stations[i];
    const s2 = stations[i + 1];
    const s3 = stations[Math.min(n - 1, i + 2)];
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const clampHalf = (v: number, a: number, b: number) =>
        Math.max(0.004, THREE.MathUtils.clamp(v, Math.min(a, b) * 0.92, Math.max(a, b) * 1.04));
      out.push({
        x: THREE.MathUtils.lerp(s1.x, s2.x, t),
        deckHalf: clampHalf(catmullRom(s0.deckHalf, s1.deckHalf, s2.deckHalf, s3.deckHalf, t), s1.deckHalf, s2.deckHalf),
        shoulderHalf: clampHalf(catmullRom(s0.shoulderHalf, s1.shoulderHalf, s2.shoulderHalf, s3.shoulderHalf, t), s1.shoulderHalf, s2.shoulderHalf),
        waterlineHalf: clampHalf(catmullRom(s0.waterlineHalf, s1.waterlineHalf, s2.waterlineHalf, s3.waterlineHalf, t), s1.waterlineHalf, s2.waterlineHalf),
        keelHalf: clampHalf(catmullRom(s0.keelHalf, s1.keelHalf, s2.keelHalf, s3.keelHalf, t), s1.keelHalf, s2.keelHalf),
        deckY: catmullRom(s0.deckY, s1.deckY, s2.deckY, s3.deckY, t),
        shoulderY: catmullRom(s0.shoulderY, s1.shoulderY, s2.shoulderY, s3.shoulderY, t),
        waterlineY: catmullRom(s0.waterlineY, s1.waterlineY, s2.waterlineY, s3.waterlineY, t),
        keelY: catmullRom(s0.keelY, s1.keelY, s2.keelY, s3.keelY, t),
      });
    }
  }
  out.push({ ...stations[n - 1] });
  return out;
}

/** Build one half-section profile from keel (index 0) up to deck sheer (last index). */
function buildHalfProfile(
  station: HullStation,
  subdivSection: number,
  rake: HullBowRakeOffset,
): Array<[number, number, number]> {
  const anchors: Array<[number, number, number]> = [
    [station.x + rake.keelX, station.keelY, station.keelHalf],
    [station.x + rake.waterlineX, station.waterlineY, station.waterlineHalf],
    [station.x + rake.shoulderX, station.shoulderY, station.shoulderHalf],
    [station.x, station.deckY, station.deckHalf],
  ];
  const steps = Math.max(1, Math.round(subdivSection));
  if (steps === 1) return anchors;
  const result: Array<[number, number, number]> = [];
  for (let i = 0; i < anchors.length - 1; i++) {
    const p0 = anchors[Math.max(0, i - 1)];
    const p1 = anchors[i];
    const p2 = anchors[i + 1];
    const p3 = anchors[Math.min(anchors.length - 1, i + 2)];
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const x = catmullRom(p0[0], p1[0], p2[0], p3[0], t);
      const y = THREE.MathUtils.lerp(p1[1], p2[1], t);
      const half = Math.max(0.004, catmullRom(p0[2], p1[2], p2[2], p3[2], t));
      result.push([x, y, half]);
    }
  }
  result.push(anchors[anchors.length - 1]);
  return result;
}

/**
 * High-precision lofted warship hull with:
 *  - Catmull-Rom longitudinal & vertical section subdivision
 *  - Separate vertex islands for Port, Starboard, Keel Bottom, and Stern Transom
 *    (eliminating dark Gouraud shading triangles at the sharp bow stem & transom!)
 *  - World-scale UVs (`u` along hull length, `v` normalized 0 keel -> 1 deck sheer)
 */
export function createLoftedHullGeometry(
  stations: readonly HullStation[],
  options?: HullLoftOptions,
) {
  const subdivX = options?.subdivX ?? 1;
  const subdivSection = options?.subdivSection ?? 1;
  const resampled = resampleHullStations(stations, subdivX);
  const rakeFn = options?.bowRakeOffset;
  const minX = resampled[0].x;
  const profiles = resampled.map((s) =>
    buildHalfProfile(s, subdivSection, rakeFn ? rakeFn(s) : { shoulderX: 0, waterlineX: 0, keelX: 0 }),
  );
  const ringLen = profiles[0].length;
  const stationCount = resampled.length;
  const uScale = 1 / 14.0;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Helper to append a grid island of (stationCount x ringLen) with outward normals.
  // For starboard (-Z side), flip triangle winding so normals always point outward.
  const pushSideIsland = (sideSign: -1 | 1) => {
    const baseVertex = positions.length / 3;
    for (let si = 0; si < stationCount; si++) {
      const prof = profiles[si];
      for (let ri = 0; ri < ringLen; ri++) {
        const [x, y, half] = prof[ri];
        positions.push(x, y, sideSign * half);
        const u = (x - minX) * uScale;
        const v = ri / (ringLen - 1);
        uvs.push(u, v);
      }
    }
    for (let si = 0; si < stationCount - 1; si++) {
      const rowA = baseVertex + si * ringLen;
      const rowB = rowA + ringLen;
      for (let ri = 0; ri < ringLen - 1; ri++) {
        const a = rowA + ri;
        const b = rowB + ri;
        const c = rowB + ri + 1;
        const d = rowA + ri + 1;
        if (sideSign > 0) {
          // +Z (port): cross((b - a), (d - a)) = (+X) x (+Y) = +Z (outward!)
          indices.push(a, b, c, a, c, d);
        } else {
          // -Z (starboard): flip winding so outward normal points -Z
          indices.push(a, c, b, a, d, c);
        }
      }
    }
  };

  // Island 1: Port (+Z) & Island 2: Starboard (-Z) — split cleanly at bow stem & keel!
  pushSideIsland(1);
  pushSideIsland(-1);

  // Island 3: Keel bottom closure (normal -Y)
  const keelBase = positions.length / 3;
  for (let si = 0; si < stationCount; si++) {
    const [x, y, half] = profiles[si][0];
    positions.push(x, y, -half);
    uvs.push((x - minX) * uScale, 0.02);
    positions.push(x, y, half);
    uvs.push((x - minX) * uScale, 0.05);
  }
  for (let si = 0; si < stationCount - 1; si++) {
    const a = keelBase + si * 2;
    const b = a + 2;
    // cross((+Z), (+X)) = +Y, so reverse for -Y outward normal:
    indices.push(a, b, b + 1, a, b + 1, a + 1);
  }

  // Island 4: Stern transom flat cap (outward normal -X, razor-sharp split edge)
  const transomBase = positions.length / 3;
  const sternProf = profiles[0];
  for (let ri = 0; ri < ringLen; ri++) {
    const [x, y, half] = sternProf[ri];
    const v = ri / (ringLen - 1);
    positions.push(x, y, -half);
    uvs.push(-half / 8.0 + 0.5, v);
    positions.push(x, y, half);
    uvs.push(half / 8.0 + 0.5, v);
  }
  for (let ri = 0; ri < ringLen - 1; ri++) {
    const a = transomBase + ri * 2; // (y, -half)
    const b = a + 1; // (y, +half)
    const c = a + 3; // (y+, +half)
    const d = a + 2; // (y+, -half)
    // cross((b - a)=(+Z), (d - a)=(+Y)) = -X (outward stern normal!)
    indices.push(a, b, c, a, c, d);
  }

  // Island 5: Bow stem thin cap (outward normal +X)
  const bowBase = positions.length / 3;
  const bowProf = profiles[stationCount - 1];
  for (let ri = 0; ri < ringLen; ri++) {
    const [x, y, half] = bowProf[ri];
    const v = ri / (ringLen - 1);
    positions.push(x, y, -half);
    uvs.push(0.5 - half / 4.0, v);
    positions.push(x, y, half);
    uvs.push(0.5 + half / 4.0, v);
  }
  for (let ri = 0; ri < ringLen - 1; ri++) {
    const a = bowBase + ri * 2;
    const b = a + 1;
    const c = a + 3;
    const d = a + 2;
    // Outward normal +X
    indices.push(a, c, b, a, d, c);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

export function createSheerDeckGeometry(
  stations: readonly HullStation[],
  options?: { subdivX?: number },
) {
  const resampled = resampleHullStations(stations, options?.subdivX ?? 1);
  const minX = resampled[0].x;
  const vertices: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const tile = 7.5;
  for (const station of resampled) {
    const u = (station.x - minX) / tile;
    vertices.push(
      station.x, station.deckY + 0.03, -station.deckHalf,
      station.x, station.deckY + 0.055, 0,
      station.x, station.deckY + 0.03, station.deckHalf,
    );
    uvs.push(
      u, -station.deckHalf / tile + 0.5,
      u, 0.5,
      u, station.deckHalf / tile + 0.5,
    );
  }
  for (let station = 0; station < resampled.length - 1; station++) {
    const a = station * 3;
    const b = a + 3;
    indices.push(a, b, b + 1, a, b + 1, a + 1);
    indices.push(a + 1, b + 1, b + 2, a + 1, b + 2, a + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

function halfWidthAt(station: HullStation, y: number) {
  if (y >= station.shoulderY) {
    const t = THREE.MathUtils.inverseLerp(station.shoulderY, station.deckY, y);
    return THREE.MathUtils.lerp(station.shoulderHalf, station.deckHalf, t);
  }
  if (y >= station.waterlineY) {
    const t = THREE.MathUtils.inverseLerp(station.waterlineY, station.shoulderY, y);
    return THREE.MathUtils.lerp(station.waterlineHalf, station.shoulderHalf, t);
  }
  const t = THREE.MathUtils.inverseLerp(station.keelY, station.waterlineY, y);
  return THREE.MathUtils.lerp(station.keelHalf, station.waterlineHalf, t);
}

export function createWaterlineBandGeometry(
  stations: readonly HullStation[],
  lowerY = 0.16,
  upperY = 0.62,
  options?: { subdivX?: number; bowRakeOffset?: (station: HullStation) => HullBowRakeOffset },
) {
  const resampled = resampleHullStations(stations, options?.subdivX ?? 1);
  const minX = resampled[0].x;
  const rakeFn = options?.bowRakeOffset;
  const vertices: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const uScale = 1 / 10.0;

  for (const station of resampled) {
    const rake = rakeFn ? rakeFn(station) : { shoulderX: 0, waterlineX: 0, keelX: 0 };
    const low = halfWidthAt(station, lowerY) + 0.028;
    const high = halfWidthAt(station, upperY) + 0.028;
    const lowT = THREE.MathUtils.clamp(THREE.MathUtils.inverseLerp(station.waterlineY, station.shoulderY, lowerY), 0, 1);
    const highT = THREE.MathUtils.clamp(THREE.MathUtils.inverseLerp(station.waterlineY, station.shoulderY, upperY), 0, 1);
    const lowX = station.x + THREE.MathUtils.lerp(rake.waterlineX, rake.shoulderX, lowT);
    const highX = station.x + THREE.MathUtils.lerp(rake.waterlineX, rake.shoulderX, highT);
    const u = (station.x - minX) * uScale;
    vertices.push(
      lowX, lowerY, -low,
      highX, upperY, -high,
      lowX, lowerY, low,
      highX, upperY, high,
    );
    uvs.push(u, 0, u, 1, u, 0, u, 1);
  }
  for (let station = 0; station < resampled.length - 1; station++) {
    const a = station * 4;
    const b = a + 4;
    // Starboard (-Z) outward normal
    indices.push(a, b + 1, b, a, a + 1, b + 1);
    // Port (+Z) outward normal
    indices.push(a + 2, b + 3, a + 3, a + 2, b + 2, b + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}
