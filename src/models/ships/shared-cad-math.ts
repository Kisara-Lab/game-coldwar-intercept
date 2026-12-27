import * as THREE from "three";

/**
 * Pure CAD/math geometry & procedural canvas PBR utilities.
 * Contains ZERO ship-specific hulls, proportions, weapons, or generic ship props.
 * Every warship (CGN-9, CG-57, Project 1164) authors its own independent hull,
 * superstructure, lattice masts, weapons, deck markings, and paint scheme on top of this math layer.
 */

export interface NavalHullStation {
  x: number;
  keelY: number;
  keelHalf: number;
  bilgeY: number;
  bilgeHalf: number;
  waterlineY: number;
  waterlineHalf: number;
  chineY: number;
  chineHalf: number;
  upperY: number;
  upperHalf: number;
  deckY: number;
  deckHalf: number;
  rakeKeel?: number;
  rakeBilge?: number;
  rakeWaterline?: number;
  rakeChine?: number;
  rakeUpper?: number;
}

export interface ShipTextureSet {
  colorMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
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

function clampHalf(val: number, a: number, b: number): number {
  return Math.max(0.005, THREE.MathUtils.clamp(val, Math.min(a, b) * 0.94, Math.max(a, b) * 1.03));
}

export function resampleNavalStations(stations: readonly NavalHullStation[], subdivX: number): NavalHullStation[] {
  const steps = Math.max(1, Math.round(subdivX));
  if (steps === 1 || stations.length < 3) return stations.map((s) => ({ ...s }));
  const n = stations.length;
  const out: NavalHullStation[] = [];
  for (let i = 0; i < n - 1; i++) {
    const s0 = stations[Math.max(0, i - 1)];
    const s1 = stations[i];
    const s2 = stations[i + 1];
    const s3 = stations[Math.min(n - 1, i + 2)];
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const cr = (fn: (s: NavalHullStation) => number) => catmullRom(fn(s0), fn(s1), fn(s2), fn(s3), t);
      out.push({
        x: THREE.MathUtils.lerp(s1.x, s2.x, t),
        keelY: cr((s) => s.keelY),
        keelHalf: clampHalf(cr((s) => s.keelHalf), s1.keelHalf, s2.keelHalf),
        bilgeY: cr((s) => s.bilgeY),
        bilgeHalf: clampHalf(cr((s) => s.bilgeHalf), s1.bilgeHalf, s2.bilgeHalf),
        waterlineY: cr((s) => s.waterlineY),
        waterlineHalf: clampHalf(cr((s) => s.waterlineHalf), s1.waterlineHalf, s2.waterlineHalf),
        chineY: cr((s) => s.chineY),
        chineHalf: clampHalf(cr((s) => s.chineHalf), s1.chineHalf, s2.chineHalf),
        upperY: cr((s) => s.upperY),
        upperHalf: clampHalf(cr((s) => s.upperHalf), s1.upperHalf, s2.upperHalf),
        deckY: cr((s) => s.deckY),
        deckHalf: clampHalf(cr((s) => s.deckHalf), s1.deckHalf, s2.deckHalf),
        rakeKeel: cr((s) => s.rakeKeel ?? 0),
        rakeBilge: cr((s) => s.rakeBilge ?? 0),
        rakeWaterline: cr((s) => s.rakeWaterline ?? 0),
        rakeChine: cr((s) => s.rakeChine ?? 0),
        rakeUpper: cr((s) => s.rakeUpper ?? 0),
      });
    }
  }
  out.push({ ...stations[n - 1] });
  return out;
}

export function sampleNavalStation(stations: readonly NavalHullStation[], x: number): NavalHullStation {
  if (x <= stations[0].x) return stations[0];
  if (x >= stations[stations.length - 1].x) return stations[stations.length - 1];
  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i];
    const b = stations[i + 1];
    if (x >= a.x && x <= b.x) {
      const t = (x - a.x) / Math.max(1e-5, b.x - a.x);
      const lr = (fn: (s: NavalHullStation) => number) => THREE.MathUtils.lerp(fn(a), fn(b), t);
      return {
        x,
        keelY: lr((s) => s.keelY),
        keelHalf: lr((s) => s.keelHalf),
        bilgeY: lr((s) => s.bilgeY),
        bilgeHalf: lr((s) => s.bilgeHalf),
        waterlineY: lr((s) => s.waterlineY),
        waterlineHalf: lr((s) => s.waterlineHalf),
        chineY: lr((s) => s.chineY),
        chineHalf: lr((s) => s.chineHalf),
        upperY: lr((s) => s.upperY),
        upperHalf: lr((s) => s.upperHalf),
        deckY: lr((s) => s.deckY),
        deckHalf: lr((s) => s.deckHalf),
        rakeKeel: lr((s) => s.rakeKeel ?? 0),
        rakeBilge: lr((s) => s.rakeBilge ?? 0),
        rakeWaterline: lr((s) => s.rakeWaterline ?? 0),
        rakeChine: lr((s) => s.rakeChine ?? 0),
        rakeUpper: lr((s) => s.rakeUpper ?? 0),
      };
    }
  }
  return stations[stations.length - 1];
}

/**
 * High-precision 6-point sculpted hull loft with hard chine crease splitting,
 * separate Port/Starboard/Keel/Transom/Bow normal islands (zero bow Gouraud dark triangles),
 * and normalized hull UVs (`u ∈ [0,1]` stern→bow, `v ∈ [0,1]` keel→sheer) so per-ship
 * 2K painted hull textures (with exact bow hull numbers, waterline boot-top, oil-canning) map accurately!
 */
export function buildNavalHullGeometry(
  stations: readonly NavalHullStation[],
  subdivX = 3,
  subdivSection = 3,
  splitChine = true,
): THREE.BufferGeometry {
  const rs = resampleNavalStations(stations, subdivX);
  const minX = rs[0].x;
  const maxX = rs[rs.length - 1].x;
  const lenSpan = Math.max(1e-4, maxX - minX);

  const buildChain = (s: NavalHullStation, anchors: Array<[number, number, number]>, steps: number) => {
    if (steps <= 1) return anchors;
    const out: Array<[number, number, number]> = [];
    for (let i = 0; i < anchors.length - 1; i++) {
      const p0 = anchors[Math.max(0, i - 1)];
      const p1 = anchors[i];
      const p2 = anchors[i + 1];
      const p3 = anchors[Math.min(anchors.length - 1, i + 2)];
      for (let k = 0; k < steps; k++) {
        const t = k / steps;
        out.push([
          catmullRom(p0[0], p1[0], p2[0], p3[0], t),
          THREE.MathUtils.lerp(p1[1], p2[1], t),
          Math.max(0.004, catmullRom(p0[2], p1[2], p2[2], p3[2], t)),
        ]);
      }
    }
    out.push(anchors[anchors.length - 1]);
    return out;
  };

  const lowerChains = rs.map((s) =>
    buildChain(
      s,
      [
        [s.x + (s.rakeKeel ?? 0), s.keelY, s.keelHalf],
        [s.x + (s.rakeBilge ?? 0), s.bilgeY, s.bilgeHalf],
        [s.x + (s.rakeWaterline ?? 0), s.waterlineY, s.waterlineHalf],
        [s.x + (s.rakeChine ?? 0), s.chineY, s.chineHalf],
      ],
      subdivSection,
    ),
  );
  const upperChains = rs.map((s) =>
    buildChain(
      s,
      [
        [s.x + (s.rakeChine ?? 0), s.chineY, s.chineHalf],
        [s.x + (s.rakeUpper ?? 0), s.upperY, s.upperHalf],
        [s.x, s.deckY, s.deckHalf],
      ],
      subdivSection,
    ),
  );

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const chineV = 0.54;

  const pushStripIsland = (
    chains: Array<Array<[number, number, number]>>,
    sideSign: -1 | 1,
    vMin: number,
    vMax: number,
  ) => {
    const base = positions.length / 3;
    const rows = chains.length;
    const cols = chains[0].length;
    for (let si = 0; si < rows; si++) {
      for (let ri = 0; ri < cols; ri++) {
        const [x, y, half] = chains[si][ri];
        positions.push(x, y, sideSign * half);
        const u = THREE.MathUtils.clamp((x - minX) / lenSpan, 0, 1);
        const v = THREE.MathUtils.lerp(vMin, vMax, ri / (cols - 1));
        uvs.push(u, v);
      }
    }
    for (let si = 0; si < rows - 1; si++) {
      const a0 = base + si * cols;
      const b0 = a0 + cols;
      for (let ri = 0; ri < cols - 1; ri++) {
        const a = a0 + ri;
        const b = b0 + ri;
        const c = b0 + ri + 1;
        const d = a0 + ri + 1;
        if (sideSign > 0) indices.push(a, b, c, a, c, d);
        else indices.push(a, c, b, a, d, c);
      }
    }
  };

  if (splitChine) {
    // Hard spray-knuckle crease separates lower hull from flared upper freeboard!
    pushStripIsland(lowerChains, 1, 0, chineV);
    pushStripIsland(upperChains, 1, chineV, 1);
    pushStripIsland(lowerChains, -1, 0, chineV);
    pushStripIsland(upperChains, -1, chineV, 1);
  } else {
    const merged = rs.map((_, i) => [...lowerChains[i], ...upperChains[i].slice(1)]);
    pushStripIsland(merged, 1, 0, 1);
    pushStripIsland(merged, -1, 0, 1);
  }

  // Keel bottom closure (-Y normal)
  const keelBase = positions.length / 3;
  for (let si = 0; si < rs.length; si++) {
    const [x, y, half] = lowerChains[si][0];
    const u = (x - minX) / lenSpan;
    positions.push(x, y, -half, x, y, half);
    uvs.push(u, 0.01, u, 0.03);
  }
  for (let si = 0; si < rs.length - 1; si++) {
    const a = keelBase + si * 2;
    const b = a + 2;
    indices.push(a, b, b + 1, a, b + 1, a + 1);
  }

  // Stern transom cap (-X normal)
  const sternFull = [...lowerChains[0], ...upperChains[0].slice(1)];
  const tBase = positions.length / 3;
  for (let ri = 0; ri < sternFull.length; ri++) {
    const [x, y, half] = sternFull[ri];
    const v = ri / (sternFull.length - 1);
    positions.push(x, y, -half, x, y, half);
    uvs.push(0.02, v, 0.06, v);
  }
  for (let ri = 0; ri < sternFull.length - 1; ri++) {
    const a = tBase + ri * 2;
    indices.push(a, a + 1, a + 3, a, a + 3, a + 2);
  }

  // Bow stem thin cap (+X normal)
  const bowFull = [...lowerChains[rs.length - 1], ...upperChains[rs.length - 1].slice(1)];
  const bBase = positions.length / 3;
  for (let ri = 0; ri < bowFull.length; ri++) {
    const [x, y, half] = bowFull[ri];
    const v = ri / (bowFull.length - 1);
    positions.push(x, y, -half, x, y, half);
    uvs.push(0.95, v, 0.99, v);
  }
  for (let ri = 0; ri < bowFull.length - 1; ri++) {
    const a = bBase + ri * 2;
    indices.push(a, a + 3, a + 1, a, a + 2, a + 3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Sculpted bulbous bow / SQS-53 sonar dome faired into the forefoot. */
export function buildBulbousBowGeometry(
  length: number,
  radiusY: number,
  radiusZ: number,
  segments = 24,
): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const steps = Math.max(8, Math.round(segments * 0.5));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps; // 0 = aft root, 1 = nose tip
    const r = Math.sin(Math.pow(t, 0.72) * Math.PI * 0.5) * Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, (t - 0.55) / 0.45), 2)));
    pts.push(new THREE.Vector2(Math.max(0.004, r), (t - 0.35) * length));
  }
  const geo = new THREE.LatheGeometry(pts, segments);
  geo.rotateZ(-Math.PI * 0.5);
  geo.scale(1, radiusY, radiusZ);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Full-hull sheer weather deck with slight camber & normalized [0,1]x[0,1] UVs
 * so per-ship 2K painted deck textures (non-skid seams, H-circle, RAST tracks, yellow lines)
 * align pixel-perfectly to the ship hull!
 */
export function buildNavalDeckGeometry(
  stations: readonly NavalHullStation[],
  subdivX = 3,
  camber = 0.045,
): THREE.BufferGeometry {
  const rs = resampleNavalStations(stations, subdivX);
  const minX = rs[0].x;
  const maxX = rs[rs.length - 1].x;
  const maxHalf = Math.max(...rs.map((s) => s.deckHalf));
  const lenSpan = Math.max(1e-4, maxX - minX);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (const s of rs) {
    const u = (s.x - minX) / lenSpan;
    positions.push(
      s.x, s.deckY + 0.03, -s.deckHalf,
      s.x, s.deckY + 0.03 + camber, 0,
      s.x, s.deckY + 0.03, s.deckHalf,
    );
    uvs.push(
      u, 0.5 - (s.deckHalf / maxHalf) * 0.5,
      u, 0.5,
      u, 0.5 + (s.deckHalf / maxHalf) * 0.5,
    );
  }
  for (let i = 0; i < rs.length - 1; i++) {
    const a = i * 3;
    const b = a + 3;
    // Outward normal +Y (upward!): cross((b+1 - a)=(+X,+Z), (b - a)=(+X)) = +Y
    indices.push(a, b + 1, b, a, a + 1, b + 1);
    indices.push(a + 1, b + 2, b + 1, a + 1, a + 2, b + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

export function buildBootTopBandGeometry(
  stations: readonly NavalHullStation[],
  lowerY: number,
  upperY: number,
  subdivX = 3,
): THREE.BufferGeometry {
  const rs = resampleNavalStations(stations, subdivX);
  const minX = rs[0].x;
  const maxX = rs[rs.length - 1].x;
  const lenSpan = Math.max(1e-4, maxX - minX);
  const halfAt = (s: NavalHullStation, y: number) => {
    const pairs: Array<[number, number]> = [
      [s.keelY, s.keelHalf],
      [s.bilgeY, s.bilgeHalf],
      [s.waterlineY, s.waterlineHalf],
      [s.chineY, s.chineHalf],
      [s.upperY, s.upperHalf],
      [s.deckY, s.deckHalf],
    ];
    for (let i = 0; i < pairs.length - 1; i++) {
      if (y <= pairs[i + 1][0]) {
        const t = THREE.MathUtils.clamp((y - pairs[i][0]) / Math.max(1e-5, pairs[i + 1][0] - pairs[i][0]), 0, 1);
        return THREE.MathUtils.lerp(pairs[i][1], pairs[i + 1][1], t);
      }
    }
    return s.deckHalf;
  };
  const rakeAt = (s: NavalHullStation, y: number) => {
    if (y <= s.waterlineY) {
      const t = THREE.MathUtils.clamp((y - s.bilgeY) / Math.max(1e-5, s.waterlineY - s.bilgeY), 0, 1);
      return THREE.MathUtils.lerp(s.rakeBilge ?? 0, s.rakeWaterline ?? 0, t);
    }
    const t = THREE.MathUtils.clamp((y - s.waterlineY) / Math.max(1e-5, s.chineY - s.waterlineY), 0, 1);
    return THREE.MathUtils.lerp(s.rakeWaterline ?? 0, s.rakeChine ?? 0, t);
  };
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (const s of rs) {
    const u = (s.x - minX) / lenSpan;
    const lowH = halfAt(s, lowerY) + 0.032;
    const hiH = halfAt(s, upperY) + 0.032;
    positions.push(
      s.x + rakeAt(s, lowerY), lowerY, -lowH,
      s.x + rakeAt(s, upperY), upperY, -hiH,
      s.x + rakeAt(s, lowerY), lowerY, lowH,
      s.x + rakeAt(s, upperY), upperY, hiH,
    );
    uvs.push(u, 0, u, 1, u, 0, u, 1);
  }
  for (let i = 0; i < rs.length - 1; i++) {
    const a = i * 4;
    const b = a + 4;
    indices.push(a, b + 1, b, a, a + 1, b + 1);
    indices.push(a + 2, b + 3, a + 3, a + 2, b + 2, b + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

export function applyTriplanarWorldUVs(geometry: THREE.BufferGeometry, tileSize = 5.5): THREE.BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.computeVertexNormals();
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  const norm = g.getAttribute("normal") as THREE.BufferAttribute;
  const uvs = new Float32Array(pos.count * 2);
  const inv = 1 / Math.max(0.1, tileSize);
  for (let i = 0; i < pos.count; i++) {
    const ax = Math.abs(norm.getX(i));
    const ay = Math.abs(norm.getY(i));
    const az = Math.abs(norm.getZ(i));
    if (ay >= ax && ay >= az) {
      uvs[i * 2] = pos.getX(i) * inv;
      uvs[i * 2 + 1] = pos.getZ(i) * inv;
    } else if (ax >= az) {
      uvs[i * 2] = pos.getZ(i) * inv;
      uvs[i * 2 + 1] = pos.getY(i) * inv;
    } else {
      uvs[i * 2] = pos.getX(i) * inv;
      uvs[i * 2 + 1] = pos.getY(i) * inv;
    }
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  g.computeBoundingSphere();
  return g;
}

/**
 * Sculpted octagonal/canted/tumblehome deckhouse block (used for real 45° canted
 * AEGIS SPY-1B houses, sloped Soviet wedding-cake bridge decks, and chamfered hangars).
 */
export function buildCantedDeckhouseGeometry(opts: {
  length: number;
  height: number;
  width: number;
  foreCut?: number;
  aftCut?: number;
  foreSlope?: number;
  aftSlope?: number;
  tumblehomeZ?: number;
  bevel?: number;
}): THREE.BufferGeometry {
  const hx = opts.length * 0.5;
  const hz = opts.width * 0.5;
  const fc = Math.min(opts.foreCut ?? 0.35, hx * 0.6, hz * 0.65);
  const ac = Math.min(opts.aftCut ?? 0.35, hx * 0.6, hz * 0.65);

  const shape = new THREE.Shape();
  shape.moveTo(-hx + ac, -hz);
  shape.lineTo(hx - fc, -hz);
  shape.lineTo(hx, -hz + fc);
  shape.lineTo(hx, hz - fc);
  shape.lineTo(hx - fc, hz);
  shape.lineTo(-hx + ac, hz);
  shape.lineTo(-hx, hz - ac);
  shape.lineTo(-hx, -hz + ac);
  shape.closePath();

  const bevel = Math.min(opts.bevel ?? 0.08, opts.height * 0.08);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.1, opts.height - bevel * 2),
    bevelEnabled: bevel > 0.01,
    bevelThickness: bevel,
    bevelSize: bevel * 0.6,
    bevelSegments: bevel > 0.01 ? 1 : 0,
  });
  geo.rotateX(-Math.PI * 0.5);
  geo.translate(0, -opts.height * 0.5 + bevel, 0);

  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const fs = opts.foreSlope ?? 0;
  const as = opts.aftSlope ?? 0;
  const th = opts.tumblehomeZ ?? 0;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = THREE.MathUtils.clamp((y + opts.height * 0.5) / opts.height, 0, 1);
    let x = pos.getX(i);
    let z = pos.getZ(i);
    if (x > 0 && fs !== 0) {
      x -= fs * t * (x / hx);
    } else if (x < 0 && as !== 0) {
      x += as * t * (-x / hx);
    }
    if (th !== 0) {
      const zScale = Math.max(0.4, (hz - th * t) / hz);
      z *= zScale;
    }
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  return applyTriplanarWorldUVs(geo, 5.2);
}

/** Instanced strut helper for crisp zero-draw-call-bloat lattice towers, rigging, and trusses. */
export function buildStrutBatch(
  pairs: ReadonlyArray<readonly [THREE.Vector3, THREE.Vector3]>,
  radius: number,
  material: THREE.Material,
  radialSegments = 8,
): THREE.InstancedMesh {
  const geo = new THREE.CylinderGeometry(radius, radius, 1, radialSegments);
  const mesh = new THREE.InstancedMesh(geo, material, Math.max(1, pairs.length));
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const sc = new THREE.Vector3();
  pairs.forEach(([a, b], idx) => {
    dir.subVectors(b, a);
    const len = dir.length();
    if (len < 1e-4) {
      m.makeScale(0, 0, 0);
    } else {
      dir.divideScalar(len);
      q.setFromUnitVectors(up, dir);
      mid.copy(a).add(b).multiplyScalar(0.5);
      sc.set(1, len, 1);
      m.compose(mid, q, sc);
    }
    mesh.setMatrixAt(idx, m);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.count = pairs.length;
  return mesh;
}

/**
 * Authentic 4-leg tapered naval open-truss lattice mast with horizontal bays,
 * 4-face X-diagonal cross-bracing, tiered grated crow's-nest platforms with perimeter railings,
 * and angled yardarms.
 */
export function buildOpenLatticeMast(opts: {
  height: number;
  baseWidthX: number;
  baseWidthZ: number;
  topWidthX: number;
  topWidthZ: number;
  bays: number;
  strutRadius: number;
  mat: THREE.Material;
  platformMat: THREE.Material;
  railMat: THREE.Material;
  platformFractions?: readonly number[];
  yardarmFractions?: ReadonlyArray<{ frac: number; spanZ: number }>;
  braceRadiusScale?: number;
  detailLevel: 0 | 1 | 2 | 3;
}): THREE.Group {
  const g = new THREE.Group();
  const segs = opts.detailLevel >= 3 ? 10 : opts.detailLevel >= 2 ? 8 : 6;
  const braceScale = opts.braceRadiusScale ?? 0.42;
  const cornerAt = (t: number): THREE.Vector3[] => {
    const hx = THREE.MathUtils.lerp(opts.baseWidthX, opts.topWidthX, t) * 0.5;
    const hz = THREE.MathUtils.lerp(opts.baseWidthZ, opts.topWidthZ, t) * 0.5;
    const y = opts.height * t;
    return [
      new THREE.Vector3(-hx, y, -hz),
      new THREE.Vector3(hx, y, -hz),
      new THREE.Vector3(hx, y, hz),
      new THREE.Vector3(-hx, y, hz),
    ];
  };

  const legPairs: Array<readonly [THREE.Vector3, THREE.Vector3]> = [];
  const bracePairs: Array<readonly [THREE.Vector3, THREE.Vector3]> = [];

  const bot = cornerAt(0);
  const top = cornerAt(1);
  for (let i = 0; i < 4; i++) legPairs.push([bot[i], top[i]]);

  const bays = Math.max(2, opts.detailLevel === 0 ? Math.min(3, opts.bays) : opts.bays);
  for (let b = 0; b <= bays; b++) {
    const c = cornerAt(b / bays);
    for (let i = 0; i < 4; i++) {
      bracePairs.push([c[i], c[(i + 1) % 4]]);
    }
    if (b < bays && opts.detailLevel >= 1) {
      const cNext = cornerAt((b + 1) / bays);
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        bracePairs.push([c[i], cNext[j]]);
        if (opts.detailLevel >= 2) bracePairs.push([c[j], cNext[i]]);
      }
    }
  }

  g.add(buildStrutBatch(legPairs, opts.strutRadius, opts.mat, segs));
  if (bracePairs.length) {
    g.add(buildStrutBatch(bracePairs, opts.strutRadius * braceScale, opts.mat, Math.max(5, segs - 2)));
  }

  // Platforms with perimeter stanchion guardrails
  for (const frac of opts.platformFractions ?? []) {
    const y = opts.height * frac;
    const wx = THREE.MathUtils.lerp(opts.baseWidthX, opts.topWidthX, frac) + 0.72;
    const wz = THREE.MathUtils.lerp(opts.baseWidthZ, opts.topWidthZ, frac) + 0.88;
    const plate = new THREE.Mesh(new THREE.BoxGeometry(wx, 0.11, wz), opts.platformMat);
    plate.position.y = y;
    g.add(plate);
    if (opts.detailLevel >= 2) {
      const corners = [
        new THREE.Vector3(-wx * 0.48, y + 0.06, -wz * 0.48),
        new THREE.Vector3(wx * 0.48, y + 0.06, -wz * 0.48),
        new THREE.Vector3(wx * 0.48, y + 0.06, wz * 0.48),
        new THREE.Vector3(-wx * 0.48, y + 0.06, wz * 0.48),
        new THREE.Vector3(-wx * 0.48, y + 0.06, -wz * 0.48),
      ];
      g.add(buildInstancedGuardrailPath(corners, 0.42, opts.railMat, Math.max(5, segs - 2)));
    }
  }

  // Yardarms
  for (const ya of opts.yardarmFractions ?? []) {
    const y = opts.height * ya.frac;
    const half = ya.spanZ * 0.5;
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.052, ya.spanZ, segs), opts.mat);
    bar.rotation.x = Math.PI * 0.5;
    bar.position.y = y;
    g.add(bar);
    if (opts.detailLevel >= 2) {
      const supports: Array<readonly [THREE.Vector3, THREE.Vector3]> = [
        [new THREE.Vector3(0, y - 0.75, 0), new THREE.Vector3(0, y, half * 0.84)],
        [new THREE.Vector3(0, y - 0.75, 0), new THREE.Vector3(0, y, -half * 0.84)],
      ];
      g.add(buildStrutBatch(supports, 0.022, opts.mat, 6));
    }
  }

  return g;
}

/**
 * Authentic Soviet enclosed 4-sided tapered steel tower mast (used on Project 1164 Slava-class foremast).
 * Renders a solid Haze-Gray armored pyramidal core with recessed louvers/portholes, stepped radar sponsons,
 * perimeter guardrails, and slender yardarms.
 */
export function buildSolidPyramidalMast(opts: {
  height: number;
  baseWidthX: number;
  baseWidthZ: number;
  topWidthX: number;
  topWidthZ: number;
  mat: THREE.Material;
  darkMat: THREE.Material;
  platformMat: THREE.Material;
  railMat: THREE.Material;
  sponsons?: ReadonlyArray<{ frac: number; widthX: number; widthZ: number; offsetX?: number }>;
  yardarmFractions?: ReadonlyArray<{ frac: number; spanZ: number }>;
  detailLevel: 0 | 1 | 2 | 3;
}): THREE.Group {
  const g = new THREE.Group();
  const segs = opts.detailLevel >= 3 ? 10 : opts.detailLevel >= 2 ? 8 : 6;
  const foreSlope = (opts.baseWidthX - opts.topWidthX) * 0.5;
  const aftSlope = (opts.baseWidthX - opts.topWidthX) * 0.5;
  const tumblehomeZ = (opts.baseWidthZ - opts.topWidthZ) * 0.5;

  const coreGeo = buildCantedDeckhouseGeometry({
    length: opts.baseWidthX,
    height: opts.height,
    width: opts.baseWidthZ,
    foreCut: 0.24,
    aftCut: 0.24,
    foreSlope,
    aftSlope,
    tumblehomeZ,
    bevel: 0.06,
  });
  const core = new THREE.Mesh(coreGeo, opts.mat);
  core.position.y = opts.height * 0.5;
  g.add(core);

  // Dark masthead cap collar
  const cap = new THREE.Mesh(
    new THREE.BoxGeometry(opts.topWidthX + 0.16, 0.2, opts.topWidthZ + 0.16),
    opts.darkMat,
  );
  cap.position.y = opts.height + 0.04;
  g.add(cap);

  // Stepped enclosed louvers / observation slits & portholes on port & starboard walls
  if (opts.detailLevel >= 1) {
    for (const frac of [0.22, 0.44, 0.66, 0.84]) {
      const y = opts.height * frac;
      const wz = THREE.MathUtils.lerp(opts.baseWidthZ, opts.topWidthZ, frac);
      const wx = THREE.MathUtils.lerp(opts.baseWidthX, opts.topWidthX, frac);
      for (const side of [-1, 1]) {
        const louver = new THREE.Mesh(new THREE.BoxGeometry(wx * 0.56, 0.28, 0.1), opts.darkMat);
        louver.position.set(0, y, side * (wz * 0.5));
        g.add(louver);
      }
      if (opts.detailLevel >= 2) {
        const fwdSlit = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.22, wz * 0.5), opts.darkMat);
        fwdSlit.position.set(wx * 0.5, y, 0);
        g.add(fwdSlit);
      }
    }
  }

  // Stepped cantilevered radar / EW sponsons with guardrails
  for (const sp of opts.sponsons ?? []) {
    const y = opts.height * sp.frac;
    const ox = sp.offsetX ?? 0;
    const plate = new THREE.Mesh(new THREE.BoxGeometry(sp.widthX, 0.22, sp.widthZ), opts.platformMat);
    plate.position.set(ox, y, 0);
    g.add(plate);
    const lip = new THREE.Mesh(new THREE.BoxGeometry(sp.widthX + 0.08, 0.34, sp.widthZ + 0.08), opts.mat);
    lip.position.set(ox, y + 0.18, 0);
    lip.scale.set(1, 0.32, 1);
    g.add(lip);
    if (opts.detailLevel >= 2) {
      const hw = sp.widthX * 0.48;
      const hz = sp.widthZ * 0.48;
      const corners = [
        new THREE.Vector3(ox - hw, y + 0.14, -hz),
        new THREE.Vector3(ox + hw, y + 0.14, -hz),
        new THREE.Vector3(ox + hw, y + 0.14, hz),
        new THREE.Vector3(ox - hw, y + 0.14, hz),
        new THREE.Vector3(ox - hw, y + 0.14, -hz),
      ];
      g.add(buildInstancedGuardrailPath(corners, 0.42, opts.railMat, Math.max(5, segs - 2)));
    }
  }

  // Slender angled yardarms
  for (const ya of opts.yardarmFractions ?? []) {
    const y = opts.height * ya.frac;
    const half = ya.spanZ * 0.5;
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.056, ya.spanZ, segs), opts.mat);
    bar.rotation.x = Math.PI * 0.5;
    bar.position.y = y;
    g.add(bar);
    if (opts.detailLevel >= 2) {
      const supports: Array<readonly [THREE.Vector3, THREE.Vector3]> = [
        [new THREE.Vector3(0, y - 0.85, 0), new THREE.Vector3(0, y, half * 0.84)],
        [new THREE.Vector3(0, y - 0.85, 0), new THREE.Vector3(0, y, -half * 0.84)],
      ];
      g.add(buildStrutBatch(supports, 0.024, opts.mat, 6));
    }
  }

  return g;
}

/** True curved open-rib/slatted naval radar antenna (SPS-49, SPS-48E, Top Pair, Top Steer). */
export function buildRibbedRadarDish(opts: {
  width: number;
  height: number;
  curvature: number;
  ribCols: number;
  ribRows: number;
  ribMat: THREE.Material;
  frameMat: THREE.Material;
  includeFeedArm?: boolean;
}): THREE.Group {
  const g = new THREE.Group();
  const halfW = opts.width * 0.5;
  const halfH = opts.height * 0.5;
  const xAt = (v: number) => -opts.curvature * (1 - v * v);
  const segs: Array<readonly [THREE.Vector3, THREE.Vector3]> = [];
  const stepR = Math.max(3, Math.round(opts.ribCols * 0.5));

  // Horizontal curved slats / mesh bars
  for (let r = 0; r <= opts.ribRows; r++) {
    const fy = -1 + (2 * r) / opts.ribRows;
    const y = fy * halfH;
    const curveBack = opts.curvature * (fy * fy * 0.15);
    for (let c = 0; c < stepR; c++) {
      const u0 = -1 + (2 * c) / stepR;
      const u1 = -1 + (2 * (c + 1)) / stepR;
      segs.push([
        new THREE.Vector3(xAt(u0) - curveBack, y, u0 * halfW),
        new THREE.Vector3(xAt(u1) - curveBack, y, u1 * halfW),
      ]);
    }
  }
  // Vertical ribs
  for (let c = 0; c <= opts.ribCols; c++) {
    const u = -1 + (2 * c) / opts.ribCols;
    const x = xAt(u);
    segs.push([new THREE.Vector3(x, -halfH, u * halfW), new THREE.Vector3(x, halfH, u * halfW)]);
  }
  g.add(buildStrutBatch(segs, 0.032, opts.ribMat, 6));

  // Heavy perimeter outer rim
  const framePairs: Array<readonly [THREE.Vector3, THREE.Vector3]> = [];
  for (let c = 0; c < stepR; c++) {
    const u0 = -1 + (2 * c) / stepR;
    const u1 = -1 + (2 * (c + 1)) / stepR;
    framePairs.push([new THREE.Vector3(xAt(u0), -halfH, u0 * halfW), new THREE.Vector3(xAt(u1), -halfH, u1 * halfW)]);
    framePairs.push([new THREE.Vector3(xAt(u0), halfH, u0 * halfW), new THREE.Vector3(xAt(u1), halfH, u1 * halfW)]);
  }
  framePairs.push([new THREE.Vector3(xAt(-1), -halfH, -halfW), new THREE.Vector3(xAt(-1), halfH, -halfW)]);
  framePairs.push([new THREE.Vector3(xAt(1), -halfH, halfW), new THREE.Vector3(xAt(1), halfH, halfW)]);
  g.add(buildStrutBatch(framePairs, 0.058, opts.frameMat, 8));

  // Rear backing truss
  const trussBack = -opts.curvature - 0.55;
  const backPairs: Array<readonly [THREE.Vector3, THREE.Vector3]> = [
    [new THREE.Vector3(trussBack, 0, -halfW * 0.4), new THREE.Vector3(xAt(-0.7), halfH * 0.65, -halfW * 0.7)],
    [new THREE.Vector3(trussBack, 0, -halfW * 0.4), new THREE.Vector3(xAt(-0.7), -halfH * 0.65, -halfW * 0.7)],
    [new THREE.Vector3(trussBack, 0, halfW * 0.4), new THREE.Vector3(xAt(0.7), halfH * 0.65, halfW * 0.7)],
    [new THREE.Vector3(trussBack, 0, halfW * 0.4), new THREE.Vector3(xAt(0.7), -halfH * 0.65, halfW * 0.7)],
    [new THREE.Vector3(trussBack, 0, -halfW * 0.4), new THREE.Vector3(trussBack, 0, halfW * 0.4)],
  ];
  g.add(buildStrutBatch(backPairs, 0.048, opts.frameMat, 6));

  if (opts.includeFeedArm) {
    const feedLen = Math.max(1.2, opts.width * 0.38);
    const feedTip = new THREE.Vector3(feedLen * 0.85, 0, 0);
    g.add(
      buildStrutBatch(
        [
          [new THREE.Vector3(xAt(0), -halfH * 0.55, 0), feedTip],
          [new THREE.Vector3(xAt(0), halfH * 0.55, 0), feedTip],
          [new THREE.Vector3(xAt(-0.5), 0, -halfW * 0.45), feedTip],
          [new THREE.Vector3(xAt(0.5), 0, halfW * 0.45), feedTip],
        ],
        0.036,
        opts.frameMat,
        6,
      ),
    );
    const horn = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 0.38), opts.frameMat);
    horn.position.copy(feedTip);
    g.add(horn);
  }
  return g;
}

/** Instanced stanchions + dual/triple lifelines along any 3D polyline. */
export function buildInstancedGuardrailPath(
  points: readonly THREE.Vector3[],
  height: number,
  railMat: THREE.Material,
  segs = 6,
  wires = 2,
): THREE.Group {
  const g = new THREE.Group();
  const pairs: Array<readonly [THREE.Vector3, THREE.Vector3]> = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    pairs.push([p, new THREE.Vector3(p.x, p.y + height, p.z)]);
    if (i < points.length - 1) {
      const q = points[i + 1];
      const dist = p.distanceTo(q);
      const midPosts = Math.floor(dist / 1.9);
      for (let m = 1; m <= midPosts; m++) {
        const mp = new THREE.Vector3().lerpVectors(p, q, m / (midPosts + 1));
        pairs.push([mp, new THREE.Vector3(mp.x, mp.y + height, mp.z)]);
      }
      for (let w = 1; w <= wires; w++) {
        const wy = (w / wires) * height;
        pairs.push([new THREE.Vector3(p.x, p.y + wy, p.z), new THREE.Vector3(q.x, q.y + wy, q.z)]);
      }
    }
  }
  if (pairs.length) g.add(buildStrutBatch(pairs, 0.02, railMat, segs));
  return g;
}

/** Deep recessed naval bridge glazing row with storm brow, sill, mullions & optional wipers. */
export function buildRecessedGlazingStrip(opts: {
  count: number;
  spacing: number;
  paneWidth: number;
  paneHeight: number;
  windowMat: THREE.Material;
  frameMat: THREE.Material;
  includeWipers?: boolean;
}): { group: THREE.Group; glassMeshes: THREE.Mesh[] } {
  const group = new THREE.Group();
  const glassMeshes: THREE.Mesh[] = [];
  const totalW = (opts.count - 1) * opts.spacing + opts.paneWidth + 0.18;
  const back = new THREE.Mesh(new THREE.BoxGeometry(totalW, opts.paneHeight + 0.18, 0.14), opts.frameMat);
  back.position.z = -0.04;
  const brow = new THREE.Mesh(new THREE.BoxGeometry(totalW + 0.14, 0.065, 0.28), opts.frameMat);
  brow.position.set(0, opts.paneHeight * 0.5 + 0.09, 0.09);
  brow.rotation.x = 0.22;
  const sill = new THREE.Mesh(new THREE.BoxGeometry(totalW + 0.08, 0.075, 0.18), opts.frameMat);
  sill.position.set(0, -opts.paneHeight * 0.5 - 0.08, 0.05);
  group.add(back, brow, sill);

  const paneGeo = new THREE.BoxGeometry(opts.paneWidth * 0.85, opts.paneHeight * 0.86, 0.045);
  const mulGeo = new THREE.BoxGeometry(0.06, opts.paneHeight + 0.08, 0.13);
  for (let i = 0; i < opts.count; i++) {
    const x = (i - (opts.count - 1) * 0.5) * opts.spacing;
    const glass = new THREE.Mesh(paneGeo, opts.windowMat);
    glass.position.set(x, 0, 0.025);
    group.add(glass);
    glassMeshes.push(glass);
    if (i < opts.count - 1) {
      const m = new THREE.Mesh(mulGeo, opts.frameMat);
      m.position.set(x + opts.spacing * 0.5, 0, 0.032);
      group.add(m);
    }
    if (opts.includeWipers && i % 2 === 0) {
      const wiper = new THREE.Mesh(new THREE.BoxGeometry(0.024, opts.paneHeight * 0.68, 0.022), opts.frameMat);
      wiper.position.set(x + opts.paneWidth * 0.1, -opts.paneHeight * 0.05, 0.058);
      wiper.rotation.z = 0.26;
      group.add(wiper);
    }
  }
  return { group, glassMeshes };
}

export function buildInclinedStaircase(
  height: number,
  width: number,
  darkMat: THREE.Material,
  railMat: THREE.Material,
  slopeDeg = 50,
): THREE.Group {
  const g = new THREE.Group();
  const rad = THREE.MathUtils.degToRad(slopeDeg);
  const len = height / Math.sin(rad);
  const inner = new THREE.Group();
  inner.rotation.z = Math.PI * 0.5 - rad;
  for (const side of [-1, 1]) {
    const st = new THREE.Mesh(new THREE.BoxGeometry(0.11, len, 0.05), darkMat);
    st.position.set(0, len * 0.5, side * width * 0.5);
    const rl = new THREE.Mesh(new THREE.BoxGeometry(0.036, len, 0.036), railMat);
    rl.position.set(0.32, len * 0.5, side * width * 0.5);
    const pTop = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.036, 0.036), railMat);
    pTop.position.set(0.16, len * 0.96, side * width * 0.5);
    const pBot = pTop.clone();
    pBot.position.y = len * 0.05;
    inner.add(st, rl, pTop, pBot);
  }
  const steps = Math.max(4, Math.round(height / 0.34));
  const treadGeo = new THREE.BoxGeometry(0.18, 0.03, width - 0.04);
  for (let i = 1; i < steps; i++) {
    const t = new THREE.Mesh(treadGeo, darkMat);
    t.position.set(0, (i / steps) * len, 0);
    inner.add(t);
  }
  g.add(inner);
  return g;
}

const perShipTexCache = new Map<string, ShipTextureSet>();

/**
 * Generates a tileable per-ship superstructure steel bulkhead PBR texture set
 * (welded vertical/horizontal seams, subtle ±3% plate variation, soft oil-canning normal pillows,
 * subtle vertical overhang rain/grime streaks, roughness variation 0.48–0.64).
 */
export function createPerShipSuperstructurePbrSet(opts: {
  cacheKey: string;
  resolution: 256 | 512 | 1024 | 2048;
  anisotropy: number;
  baseHex: string;
}): ShipTextureSet {
  const res = Math.min(1024, opts.resolution) as 256 | 512 | 1024;
  const key = `${opts.cacheKey}:super:${res}`;
  const cached = perShipTexCache.get(key);
  if (cached) {
    cached.colorMap.anisotropy = Math.max(cached.colorMap.anisotropy, opts.anisotropy);
    cached.normalMap.anisotropy = Math.max(cached.normalMap.anisotropy, opts.anisotropy);
    cached.roughnessMap.anisotropy = Math.max(cached.roughnessMap.anisotropy, opts.anisotropy);
    return cached;
  }

  const cCol = document.createElement("canvas");
  const cRgh = document.createElement("canvas");
  const cNrm = document.createElement("canvas");
  cCol.width = cRgh.width = cNrm.width = res;
  cCol.height = cRgh.height = cNrm.height = res;
  const ctxC = cCol.getContext("2d")!;
  const ctxR = cRgh.getContext("2d")!;
  const ctxN = cNrm.getContext("2d")!;

  ctxC.fillStyle = opts.baseHex;
  ctxC.fillRect(0, 0, res, res);
  ctxR.fillStyle = "rgb(142,142,142)";
  ctxR.fillRect(0, 0, res, res);
  ctxN.fillStyle = "rgb(128,128,255)";
  ctxN.fillRect(0, 0, res, res);

  const cols = 8;
  const rows = 8;
  const pw = res / cols;
  const ph = res / rows;
  const seedHash = (a: number, b: number) => {
    const x = Math.sin(a * 91.7 + b * 241.3 + opts.cacheKey.length * 13.7) * 43758.5453;
    return x - Math.floor(x);
  };

  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * pw * 0.5;
    for (let c = -1; c <= cols; c++) {
      const px = c * pw + offset;
      const py = r * ph;
      const rnd = seedHash(c + 5, r + 9);
      const alpha = (rnd - 0.5) * 0.06;
      ctxC.fillStyle = alpha > 0 ? `rgba(255,255,255,${alpha.toFixed(3)})` : `rgba(12,18,26,${(-alpha).toFixed(3)})`;
      ctxC.fillRect(px, py, pw, ph);

      // Subtle welded seam grooves
      const sw = Math.max(1, res / 512);
      ctxC.fillStyle = "rgba(18,24,32,0.14)";
      ctxC.fillRect(px, py, sw, ph);
      ctxC.fillRect(px, py, pw, sw);
      ctxC.fillStyle = "rgba(255,255,255,0.045)";
      ctxC.fillRect(px + sw, py + sw, pw - sw, sw);

      // Soft oil-canning normal pillow per welded panel
      const nGrad = ctxN.createLinearGradient(px, py, px + pw, py);
      nGrad.addColorStop(0.0, "rgb(110,128,255)");
      nGrad.addColorStop(0.22, "rgb(128,128,255)");
      nGrad.addColorStop(0.78, "rgb(128,128,255)");
      nGrad.addColorStop(1.0, "rgb(146,128,255)");
      ctxN.fillStyle = nGrad;
      ctxN.fillRect(px, py, pw, ph);
      ctxN.fillStyle = "rgb(98,128,240)";
      ctxN.fillRect(px, py, sw, ph);
      ctxN.fillStyle = "rgb(128,104,242)";
      ctxN.fillRect(px, py, pw, sw);

      // Subtle roughness variation (0.48–0.64 → 122–163)
      const rv = Math.round(142 + (rnd - 0.5) * 38);
      ctxR.fillStyle = `rgb(${rv},${rv},${rv})`;
      ctxR.fillRect(px, py, pw, ph);
    }
  }

  // Faint vertical rainwater/salt drip streaks under horizontal panel seams
  for (let i = 0; i < 22; i++) {
    const sx = seedHash(i, 77) * res;
    const sy = seedHash(i, 19) * res;
    const len = ph * (0.45 + seedHash(i, 41) * 1.15);
    const sw = Math.max(1.5, res * 0.008 * (0.6 + seedHash(i, 53)));
    const sg = ctxC.createLinearGradient(sx, sy, sx, sy + len);
    sg.addColorStop(0, "rgba(28,32,36,0.14)");
    sg.addColorStop(0.55, "rgba(38,44,48,0.05)");
    sg.addColorStop(1, "rgba(38,44,48,0)");
    ctxC.fillStyle = sg;
    ctxC.fillRect(sx - sw * 0.5, sy, sw, len);
  }

  const mkTex = (canvas: HTMLCanvasElement, isColor: boolean, name: string) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = opts.anisotropy;
    t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.name = name;
    t.needsUpdate = true;
    return t;
  };
  const set: ShipTextureSet = {
    colorMap: mkTex(cCol, true, `${opts.cacheKey}-super-color`),
    roughnessMap: mkTex(cRgh, false, `${opts.cacheKey}-super-rough`),
    normalMap: mkTex(cNrm, false, `${opts.cacheKey}-super-normal`),
  };
  perShipTexCache.set(key, set);
  return set;
}

/**
 * Generates a dedicated per-ship 256/512/1024/2048px hull side PBR texture set on <canvas>
 * with authentic ship-specific hull gray, oil-canning armor strakes, wet dark boot-top,
 * anti-fouling red lower hull, subtle sea-salt mist, faint realistic scupper stains,
 * bow draft marks, and crisp painted bow hull number ("9", "57", "121")!
 */
export function createPerShipHullPbrSet(opts: {
  cacheKey: string;
  resolution: 256 | 512 | 1024 | 2048;
  anisotropy: number;
  hullColorHex: string;
  bootTopHex: string;
  antiFoulingHex: string;
  hullNumber: string;
  hullNumberU?: number;
  hullNumberV?: number;
  hullNumberFontScale?: number;
  scupperCount?: number;
}): ShipTextureSet {
  const key = `${opts.cacheKey}:hull:${opts.resolution}`;
  const cached = perShipTexCache.get(key);
  if (cached) {
    cached.colorMap.anisotropy = Math.max(cached.colorMap.anisotropy, opts.anisotropy);
    cached.normalMap.anisotropy = Math.max(cached.normalMap.anisotropy, opts.anisotropy);
    cached.roughnessMap.anisotropy = Math.max(cached.roughnessMap.anisotropy, opts.anisotropy);
    return cached;
  }

  const w = opts.resolution;
  const h = Math.max(128, Math.round(opts.resolution * 0.375));
  const cCol = document.createElement("canvas");
  const cRgh = document.createElement("canvas");
  const cNrm = document.createElement("canvas");
  cCol.width = cRgh.width = cNrm.width = w;
  cCol.height = cRgh.height = cNrm.height = h;
  const ctxC = cCol.getContext("2d")!;
  const ctxR = cRgh.getContext("2d")!;
  const ctxN = cNrm.getContext("2d")!;

  // Base flat normal (128, 128, 255)
  ctxN.fillStyle = "rgb(128,128,255)";
  ctxN.fillRect(0, 0, w, h);

  // Base hull gray (note: canvas y=0 is v=1 top sheer, y=h is v=0 keel!)
  ctxC.fillStyle = opts.hullColorHex;
  ctxC.fillRect(0, 0, w, h);
  ctxR.fillStyle = "rgb(148,148,148)";
  ctxR.fillRect(0, 0, w, h);

  // Staggered welded steel plate tonal variation & oil-canning pillow normal bands
  const cols = 32;
  const rows = 8;
  const pw = w / cols;
  const ph = h / rows;
  const seedHash = (a: number, b: number) => {
    const x = Math.sin(a * 127.1 + b * 311.7 + opts.cacheKey.length * 19.1) * 43758.5453;
    return x - Math.floor(x);
  };
  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * pw * 0.5;
    for (let c = -1; c <= cols; c++) {
      const px = c * pw + offset;
      const py = r * ph;
      const rnd = seedHash(c + 10, r + 3);
      const alpha = (rnd - 0.5) * 0.036;
      ctxC.fillStyle = alpha > 0 ? `rgba(255,255,255,${alpha.toFixed(3)})` : `rgba(10,18,26,${(-alpha).toFixed(3)})`;
      ctxC.fillRect(px, py, pw, ph);

      // Subtle vertical weld seam
      ctxC.fillStyle = "rgba(18,26,34,0.075)";
      ctxC.fillRect(px, py, Math.max(1, w / 1024), ph);
      ctxC.fillRect(px, py, pw, Math.max(1, h / 512));

      // Oil-canning gentle horizontal pillow in normal map
      const nGrad = ctxN.createLinearGradient(px, py, px + pw, py);
      nGrad.addColorStop(0.0, "rgb(112,128,255)");
      nGrad.addColorStop(0.2, "rgb(128,128,255)");
      nGrad.addColorStop(0.8, "rgb(128,128,255)");
      nGrad.addColorStop(1.0, "rgb(144,128,255)");
      ctxN.fillStyle = nGrad;
      ctxN.fillRect(px, py, pw, ph);
      // Seam crease in normal
      ctxN.fillStyle = "rgb(96,128,240)";
      ctxN.fillRect(px, py, Math.max(1, w / 1024), ph);

      // Subtle plate roughness micro-variation
      const rv = Math.round(138 + (rnd - 0.5) * 30);
      ctxR.fillStyle = `rgb(${rv},${rv},${rv})`;
      ctxR.fillRect(px, py, pw, ph);
    }
  }

  // Sheer top shadow & subtle sun-faded upper freeboard gradient
  const sheerGrad = ctxC.createLinearGradient(0, 0, 0, h * 0.72);
  sheerGrad.addColorStop(0.0, "rgba(255,255,255,0.06)");
  sheerGrad.addColorStop(0.7, "rgba(0,0,0,0.02)");
  sheerGrad.addColorStop(1.0, "rgba(220,235,245,0.08)");
  ctxC.fillStyle = sheerGrad;
  ctxC.fillRect(0, 0, w, h * 0.72);

  // Subtle scuppers & realistic faint rust/salt streaks along upper freeboard
  const scuppers = opts.scupperCount ?? 10;
  for (let i = 1; i < scuppers; i++) {
    const sx = (i / scuppers) * w;
    const sw = Math.max(2, w * 0.004);
    const sh = Math.max(2, h * 0.026);
    const sy = h * 0.14;
    ctxC.fillStyle = "rgba(18,22,26,0.68)";
    ctxC.fillRect(sx - sw * 0.5, sy, sw, sh);
    const stGrad = ctxC.createLinearGradient(sx, sy + sh, sx, sy + h * 0.22);
    stGrad.addColorStop(0.0, "rgba(96,58,36,0.22)");
    stGrad.addColorStop(0.45, "rgba(82,62,48,0.08)");
    stGrad.addColorStop(1.0, "rgba(82,62,48,0.0)");
    ctxC.fillStyle = stGrad;
    ctxC.fillRect(sx - sw * 0.75, sy + sh, sw * 1.5, h * 0.22);
  }

  // Dark wet waterline boot-top stripe straddling hull waterline (v ≈ 0.36 → canvas y ≈ 0.64h)
  const bootTopY = h * 0.59;
  const antiFoulY = h * 0.68;
  ctxC.fillStyle = opts.bootTopHex;
  ctxC.fillRect(0, bootTopY, w, antiFoulY - bootTopY);
  ctxC.fillStyle = opts.antiFoulingHex;
  ctxC.fillRect(0, antiFoulY, w, h - antiFoulY);

  // Sea-salt splash mist just above boot-top
  const saltGrad = ctxC.createLinearGradient(0, bootTopY - h * 0.1, 0, bootTopY);
  saltGrad.addColorStop(0, "rgba(215,228,236,0)");
  saltGrad.addColorStop(1, "rgba(215,228,236,0.16)");
  ctxC.fillStyle = saltGrad;
  ctxC.fillRect(0, bootTopY - h * 0.1, w, h * 0.1);

  // Wet low roughness on boot-top & lower hull
  const rGrad = ctxR.createLinearGradient(0, bootTopY - h * 0.04, 0, h);
  rGrad.addColorStop(0, "rgba(155,155,155,0)");
  rGrad.addColorStop(0.18, "rgb(56,56,56)");
  rGrad.addColorStop(1, "rgb(48,48,48)");
  ctxR.fillStyle = rGrad;
  ctxR.fillRect(0, bootTopY - h * 0.04, w, h - (bootTopY - h * 0.04));

  // Bow & stern waterline draft marks (hull numbers rendered via crisp unstretched 3D decals!)
  ctxC.fillStyle = "rgba(235,240,244,0.72)";
  for (const dmU of [0.06, 0.935]) {
    const dx = w * dmU;
    for (let tick = 0; tick < 6; tick++) {
      const ty = bootTopY - tick * (h * 0.035);
      ctxC.fillRect(dx, ty, Math.max(2, w * 0.0045), Math.max(1.5, h * 0.01));
    }
  }

  const mkTex = (canvas: HTMLCanvasElement, isColor: boolean, name: string) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = THREE.ClampToEdgeWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.anisotropy = opts.anisotropy;
    t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.name = name;
    t.needsUpdate = true;
    return t;
  };
  const set: ShipTextureSet = {
    colorMap: mkTex(cCol, true, `${opts.cacheKey}-hull-color`),
    roughnessMap: mkTex(cRgh, false, `${opts.cacheKey}-hull-rough`),
    normalMap: mkTex(cNrm, false, `${opts.cacheKey}-hull-normal`),
  };
  perShipTexCache.set(key, set);
  return set;
}

/**
 * Generates a dedicated per-ship 256/512/1024/2048px weather-deck & flight-deck PBR texture set
 * with ship-specific deck paint (US dark charcoal non-skid vs Soviet brick-red oxide),
 * non-skid grit, deck plate seams, and crisp flight-deck markings (H-circle, yellow/white
 * lineup stripes, RAST track, perimeter safety lines).
 */
/**
 * Crisp unstretched, properly oriented naval bow hull number decals for BOTH port (+Z) & starboard (-Z) flare.
 * Guarantees upright, left-to-right readable digits ("9", "57", "121") on both sides of the ship!
 */
export function buildBowHullNumberDecals(
  text: string,
  stations: readonly NavalHullStation[],
  x: number,
  width: number,
  height: number,
  yOffsetBelowDeck = 1.65,
): THREE.Group {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.font = '800 210px "Arial Narrow", Arial, sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 14;
  ctx.strokeStyle = "rgba(16,22,28,0.88)";
  ctx.strokeText(text, 256 + 6, 134 + 6);
  ctx.fillStyle = "#f0f4f8";
  ctx.fillText(text, 256, 134);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;

  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    alphaTest: 0.15,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const geo = new THREE.PlaneGeometry(width, height);
  const g = new THREE.Group();
  const s = sampleNavalStation(stations, x);
  const sAhead = sampleNavalStation(stations, Math.min(stations[stations.length - 1].x, x + 1.0));
  const half = THREE.MathUtils.lerp(s.upperHalf, s.deckHalf, 0.55);
  const halfAhead = THREE.MathUtils.lerp(sAhead.upperHalf, sAhead.deckHalf, 0.55);
  const yaw = Math.atan2(half - halfAhead, 1.0);
  const flare = Math.atan2(s.deckHalf - s.chineHalf, Math.max(0.25, s.deckY - s.chineY));

  for (const side of [-1, 1]) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x + (s.rakeUpper ?? 0), s.deckY - yOffsetBelowDeck, side * (half + 0.08));
    if (side > 0) {
      // Port (+Z) facing outward +Z: local +X points right (towards stern -X)
      m.rotation.y = -yaw;
      m.rotation.x = -flare * 0.5;
    } else {
      // Starboard (-Z) facing outward -Z: local +X points right (towards bow +X)
      m.rotation.y = Math.PI + yaw;
      m.rotation.x = flare * 0.5;
    }
    g.add(m);
  }
  return g;
}

export function createPerShipDeckPbrSet(opts: {
  cacheKey: string;
  resolution: 256 | 512 | 1024 | 2048;
  anisotropy: number;
  baseHex: string;
  flightDeckHex: string;
  markingPrimaryHex: string;
  markingAccentHex: string;
  helipadU: number;
  helipadRadiusU: number;
  flightDeckStartU: number;
  hasRastTrack?: boolean;
  drawLetterH?: boolean;
}): ShipTextureSet {
  const key = `${opts.cacheKey}:deck:${opts.resolution}`;
  const cached = perShipTexCache.get(key);
  if (cached) {
    cached.colorMap.anisotropy = Math.max(cached.colorMap.anisotropy, opts.anisotropy);
    cached.normalMap.anisotropy = Math.max(cached.normalMap.anisotropy, opts.anisotropy);
    cached.roughnessMap.anisotropy = Math.max(cached.roughnessMap.anisotropy, opts.anisotropy);
    return cached;
  }

  const w = opts.resolution;
  const h = Math.max(128, Math.round(opts.resolution * 0.25));
  const cCol = document.createElement("canvas");
  const cRgh = document.createElement("canvas");
  const cNrm = document.createElement("canvas");
  cCol.width = cRgh.width = cNrm.width = w;
  cCol.height = cRgh.height = cNrm.height = h;
  const ctxC = cCol.getContext("2d")!;
  const ctxR = cRgh.getContext("2d")!;
  const ctxN = cNrm.getContext("2d")!;

  ctxC.fillStyle = opts.baseHex;
  ctxC.fillRect(0, 0, w, h);
  ctxR.fillStyle = "rgb(208,208,208)";
  ctxR.fillRect(0, 0, w, h);
  ctxN.fillStyle = "rgb(128,128,255)";
  ctxN.fillRect(0, 0, w, h);

  // Flight-deck non-skid zone (aft section: u <= flightDeckStartU)
  const fdEndX = w * opts.flightDeckStartU;
  ctxC.fillStyle = opts.flightDeckHex;
  ctxC.fillRect(0, 0, fdEndX, h);

  // Deck plate seams + non-skid subtle micro-specks
  const gridX = 40;
  const gridY = 8;
  const cw = w / gridX;
  const ch = h / gridY;
  ctxC.strokeStyle = "rgba(12,16,20,0.16)";
  ctxC.lineWidth = Math.max(1, w / 1024);
  for (let i = 1; i < gridX; i++) {
    ctxC.beginPath(); ctxC.moveTo(i * cw, 0); ctxC.lineTo(i * cw, h); ctxC.stroke();
  }
  for (let j = 1; j < gridY; j++) {
    ctxC.beginPath(); ctxC.moveTo(0, j * ch); ctxC.lineTo(w, j * ch); ctxC.stroke();
  }
  const speckCount = Math.min(9000, Math.round(w * h * 0.025));
  for (let s = 0; s < speckCount; s++) {
    const sx = (Math.sin(s * 12.9898) * 43758.5453) % 1;
    const sy = (Math.sin(s * 78.233 + 1.5) * 43758.5453) % 1;
    const px = Math.abs(sx) * w;
    const py = Math.abs(sy) * h;
    ctxC.fillStyle = s % 2 === 0 ? "rgba(255,255,255,0.035)" : "rgba(0,0,0,0.055)";
    ctxC.fillRect(px, py, 2, 2);
    ctxN.fillStyle = s % 2 === 0 ? "rgb(138,136,250)" : "rgb(118,120,250)";
    ctxN.fillRect(px, py, 2, 2);
  }

  // Crisp perimeter safety stripe along flight deck edges
  const padCx = w * opts.helipadU;
  const padCy = h * 0.5;
  const padRx = w * opts.helipadRadiusU;
  const padRy = h * 0.34;
  ctxC.strokeStyle = opts.markingAccentHex;
  ctxC.lineWidth = Math.max(2, h * 0.028);
  ctxC.strokeRect(w * 0.015, h * 0.1, fdEndX - w * 0.025, h * 0.8);

  // Landing circle (crisp ellipse matching ship UV aspect!)
  ctxC.save();
  ctxC.translate(padCx, padCy);
  ctxC.scale(1, padRy / padRx);
  ctxC.beginPath();
  ctxC.arc(0, 0, padRx, 0, Math.PI * 2);
  ctxC.strokeStyle = opts.markingPrimaryHex;
  ctxC.lineWidth = Math.max(3, padRx * 0.08);
  ctxC.stroke();
  ctxC.restore();

  // Approach lineup cross / RAST track
  ctxC.fillStyle = opts.markingPrimaryHex;
  const lineH = Math.max(2, h * 0.024);
  ctxC.fillRect(w * 0.02, padCy - lineH * 0.5, fdEndX - w * 0.04, lineH);
  if (opts.hasRastTrack) {
    ctxC.fillStyle = "#161c20";
    ctxC.fillRect(w * 0.05, padCy - h * 0.028, fdEndX - w * 0.07, h * 0.056);
    ctxC.fillStyle = "#c8d0d6";
    ctxC.fillRect(w * 0.05, padCy - h * 0.008, fdEndX - w * 0.07, h * 0.016);
  }
  if (opts.drawLetterH) {
    const hPx = Math.round(h * 0.34);
    ctxC.font = `800 ${hPx}px Arial, sans-serif`;
    ctxC.textAlign = "center";
    ctxC.textBaseline = "middle";
    ctxC.fillStyle = opts.markingPrimaryHex;
    ctxC.fillText("H", padCx, padCy);
  } else {
    // Soviet cross-bar inside circle
    ctxC.fillStyle = opts.markingAccentHex;
    ctxC.fillRect(padCx - padRx * 0.08, padCy - padRy * 0.65, padRx * 0.16, padRy * 1.3);
  }

  const mkTex = (canvas: HTMLCanvasElement, isColor: boolean, name: string) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = THREE.ClampToEdgeWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.anisotropy = opts.anisotropy;
    t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.name = name;
    t.needsUpdate = true;
    return t;
  };
  const set: ShipTextureSet = {
    colorMap: mkTex(cCol, true, `${opts.cacheKey}-deck-color`),
    roughnessMap: mkTex(cRgh, false, `${opts.cacheKey}-deck-rough`),
    normalMap: mkTex(cNrm, false, `${opts.cacheKey}-deck-normal`),
  };
  perShipTexCache.set(key, set);
  return set;
}
