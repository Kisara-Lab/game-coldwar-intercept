import * as THREE from "three";
import type { HullStation } from "./hull-geometry.js";

export type ShipDamageRigClass = "long-beach" | "ticonderoga" | "moskva";

export interface ShipDamagePart {
  id: string;
  object: THREE.Object3D;
  /** Subsystem key matching ShipDefinition or EnemyPlatformDefinition. */
  subsystem?: string;
  /** How the part deforms when damaged/destroyed. */
  mode: "mast-fold" | "radar-tilt" | "launcher-twist" | "turret-slump" | "funnel-smoke" | "bridge-window" | "hangar" | "canister-bank";
  /** Hinge/lean direction in ship-local radians multiplier. */
  foldAxis?: "x" | "z";
  foldSign?: number;
  foldMaxAngle?: number;
  /** Optional local pivot around which this part folds (keeps sibling radars/flags attached to bent masts!). */
  foldPivot?: THREE.Vector3;
  /** Optional world-like local anchor for smoke/spark venting. */
  ventLocal?: THREE.Vector3;
}

export interface ShipDamageZoneSpec {
  id: string;
  minX: number;
  maxX: number;
  centerY: number;
  height: number;
  halfBeam: number;
}

export interface ShipDamageRig {
  shipClass: ShipDamageRigClass;
  hullStations: readonly HullStation[];
  hullLength: number;
  hullBeam: number;
  verticalScale: number;
  /** Main deck Y at midships for grounding breaches/craters. */
  midDeckY: number;
  /** Key destructible assemblies/subsystems. */
  parts: ShipDamagePart[];
  /** Optional fixed phased-array radar face meshes (CG-57 SPY-1B). */
  sensorFaces?: THREE.Object3D[];
  /** Optional window meshes on the bridge to shatter/blacken. */
  bridgeWindows?: THREE.Mesh[];
  /** Optional navigation/deck light objects to extinguish on heavy damage/sink. */
  lights?: THREE.Object3D[];
  /** Zonal bounding envelopes for progressive soot/scorch charring. */
  zones: ShipDamageZoneSpec[];
  /** Optional VLS bank centers (CG-57 Mk 41). */
  vlsBanks?: Array<{ id: "FWD" | "AFT"; position: THREE.Vector3; width: number; depth: number }>;
  /** Optional Bazalt canister bank anchors (Moskva). */
  canisterBanks?: Array<{ id: string; position: THREE.Vector3; side: number }>;
  /** Representative superstructure silhouette boxes for accurate breach projection. */
  superBoxes: Array<{ minX: number; maxX: number; minY: number; maxY: number; halfWidth: number }>;
}

export function registerShipDamageRig(ship: THREE.Group, rig: ShipDamageRig) {
  ship.userData.damageRig = rig;
}

export function sampleHullStation(
  stations: readonly HullStation[],
  x: number,
): { deckY: number; shoulderY: number; waterlineY: number; deckHalf: number; shoulderHalf: number; waterlineHalf: number } {
  if (stations.length === 0) {
    return { deckY: 5.8, shoulderY: 3.3, waterlineY: 0.3, deckHalf: 3.2, shoulderHalf: 3.0, waterlineHalf: 2.7 };
  }
  const first = stations[0];
  const last = stations[stations.length - 1];
  if (x <= first.x) return first;
  if (x >= last.x) return last;
  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i];
    const b = stations[i + 1];
    if (x >= a.x && x <= b.x) {
      const t = (x - a.x) / Math.max(1e-5, b.x - a.x);
      return {
        deckY: THREE.MathUtils.lerp(a.deckY, b.deckY, t),
        shoulderY: THREE.MathUtils.lerp(a.shoulderY, b.shoulderY, t),
        waterlineY: THREE.MathUtils.lerp(a.waterlineY, b.waterlineY, t),
        deckHalf: THREE.MathUtils.lerp(a.deckHalf, b.deckHalf, t),
        shoulderHalf: THREE.MathUtils.lerp(a.shoulderHalf, b.shoulderHalf, t),
        waterlineHalf: THREE.MathUtils.lerp(a.waterlineHalf, b.waterlineHalf, t),
      };
    }
  }
  return last;
}

/**
 * Continuous sheer-following deck-edge stanchions + dual horizontal lifelines (port & starboard).
 * Uses InstancedMesh to keep draw calls minimal across all 3 warships.
 */
export function createDeckGuardrails(
  stations: readonly HullStation[],
  startX: number,
  endX: number,
  railMat: THREE.Material,
  opts?: { height?: number; spacing?: number; inset?: number; skipRanges?: readonly [number, number][] },
): THREE.Group {
  const group = new THREE.Group();
  group.name = "deckGuardrails";
  const height = opts?.height ?? 0.56;
  const spacing = opts?.spacing ?? 1.85;
  const inset = opts?.inset ?? 0.08;
  const skipRanges = opts?.skipRanges ?? [];

  const isSkipped = (x: number) => skipRanges.some(([a, b]) => x >= a && x <= b);

  const stanchionMatrices: THREE.Matrix4[] = [];
  const railMatrices: THREE.Matrix4[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const segDir = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const scale = new THREE.Vector3();

  for (const side of [-1, 1]) {
    let prev: THREE.Vector3 | null = null;
    for (let x = startX; x <= endX + 0.01; x += spacing) {
      const clampedX = Math.min(x, endX);
      if (isSkipped(clampedX)) {
        prev = null;
        continue;
      }
      const s = sampleHullStation(stations, clampedX);
      const half = Math.max(0.18, s.deckHalf - inset);
      const pt = new THREE.Vector3(clampedX, s.deckY + 0.03, side * half);

      m.makeTranslation(pt.x, pt.y + height * 0.5, pt.z);
      stanchionMatrices.push(m.clone());

      if (prev) {
        segDir.subVectors(pt, prev);
        const len = segDir.length();
        if (len > 0.08 && len < spacing * 1.45) {
          segDir.normalize();
          q.setFromUnitVectors(up, segDir);
          scale.set(1, len, 1);
          for (const hFrac of [0.52, 0.96]) {
            mid.copy(prev).add(pt).multiplyScalar(0.5);
            mid.y += height * hFrac;
            m.compose(mid, q, scale);
            railMatrices.push(m.clone());
          }
        }
      }
      prev = pt;
    }
  }

  if (stanchionMatrices.length > 0) {
    const stanchionGeo = new THREE.CylinderGeometry(0.022, 0.024, height, 4);
    const stanchions = new THREE.InstancedMesh(stanchionGeo, railMat, stanchionMatrices.length);
    stanchionMatrices.forEach((mat, idx) => stanchions.setMatrixAt(idx, mat));
    stanchions.instanceMatrix.needsUpdate = true;
    group.add(stanchions);
  }
  if (railMatrices.length > 0) {
    const railGeo = new THREE.CylinderGeometry(0.016, 0.016, 1, 4);
    const rails = new THREE.InstancedMesh(railGeo, railMat, railMatrices.length);
    railMatrices.forEach((mat, idx) => rails.setMatrixAt(idx, mat));
    rails.instanceMatrix.needsUpdate = true;
    group.add(rails);
  }
  return group;
}

/** Detailed ship's RHIB / motor whaleboat mounted in twin curved steel davits with falls & cradle chocks. */
export function createDetailedShipBoat(
  hullMat: THREE.Material,
  interiorMat: THREE.Material,
  darkMat: THREE.Material,
  length = 3.2,
  width = 1.15,
): THREE.Group {
  const group = new THREE.Group();
  // Boat hull body (tapered rounded bottom)
  const hull = new THREE.Mesh(new THREE.CapsuleGeometry(width * 0.36, length * 0.68, 5, 10), hullMat);
  hull.rotation.z = Math.PI / 2;
  hull.scale.set(0.68, 1.0, 1.0);
  hull.position.y = 0.72;
  group.add(hull);

  // Dark rubberized sponson collar / gunwale trim
  const collar = new THREE.Mesh(new THREE.TorusGeometry(length * 0.34, 0.11, 6, 16), darkMat);
  collar.rotation.x = Math.PI / 2;
  collar.scale.set(1.38, width * 0.48, 1.0);
  collar.position.y = 0.9;
  group.add(collar);

  // Deck cockpit & helm console
  const deck = new THREE.Mesh(new THREE.BoxGeometry(length * 0.74, 0.08, width * 0.72), interiorMat);
  deck.position.y = 0.88;
  group.add(deck);
  const console = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.44, 0.42), hullMat);
  console.position.set(0.18, 1.14, 0);
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.24, 0.4), darkMat);
  windshield.position.set(0.38, 1.38, 0);
  windshield.rotation.z = 0.25;
  group.add(console, windshield);

  // Twin curved davit arms + cradle chocks + hoist falls
  for (const x of [-length * 0.36, length * 0.36]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.75, 0.16), darkMat);
    post.position.set(x, 0.88, -width * 0.56);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, width * 0.72), darkMat);
    arm.position.set(x, 1.72, -width * 0.22);
    const fall = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.82, 4), darkMat);
    fall.position.set(x, 1.3, 0);
    const chock = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.38, width * 0.78), darkMat);
    chock.position.set(x, 0.22, 0);
    group.add(post, arm, fall, chock);
  }
  return group;
}

/** Angled rack carrying strapped cylindrical inflatable life raft canisters. */
export function createLifeRaftRack(
  canisterMat: THREE.Material,
  darkMat: THREE.Material,
  count = 3,
): THREE.Group {
  const group = new THREE.Group();
  const baseWidth = Math.max(0.8, count * 0.62);
  const rail = new THREE.Mesh(new THREE.BoxGeometry(baseWidth, 0.12, 0.78), darkMat);
  rail.position.y = 0.18;
  group.add(rail);
  for (let i = 0; i < count; i++) {
    const x = (i - (count - 1) * 0.5) * 0.58;
    const can = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.74, 10), canisterMat);
    can.rotation.x = Math.PI / 2;
    can.position.set(x, 0.44, 0);
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.226, 0.018, 4, 12), darkMat);
    strap.position.set(x, 0.44, 0);
    group.add(can, strap);
  }
  return group;
}

/** Forecastle ground tackle: breakwater coaming, twin anchor windlass/capstans, chains, bollards & cable reel. */
export function createForecastleGroundTackle(
  stations: readonly HullStation[],
  deckStartX: number,
  deckEndX: number,
  darkMat: THREE.Material,
  chainMat: THREE.Material,
  hullMat: THREE.Material,
): THREE.Group {
  const group = new THREE.Group();
  group.name = "forecastleGroundTackle";
  const midX = (deckStartX + deckEndX) * 0.5;
  const sMid = sampleHullStation(stations, midX);
  const sBreak = sampleHullStation(stations, deckStartX + 0.8);

  // V-shaped wave breakwater
  for (const side of [-1, 1]) {
    const bw = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.56, Math.max(1.1, sBreak.deckHalf * 0.92)), hullMat);
    bw.position.set(deckStartX + 1.0, sBreak.deckY + 0.28, side * sBreak.deckHalf * 0.44);
    bw.rotation.y = side * -0.46;
    group.add(bw);
  }

  // Twin anchor windlass drums / capstans + chains leading forward to hawse pipes
  for (const side of [-1, 1]) {
    const capstan = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 0.52, 10), darkMat);
    capstan.position.set(midX + 0.5, sMid.deckY + 0.26, side * 0.72);
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.26, 0.14, 10), darkMat);
    head.position.set(midX + 0.5, sMid.deckY + 0.54, side * 0.72);
    group.add(capstan, head);

    const chainLen = Math.max(1.8, (deckEndX - midX) * 0.85);
    const chain = new THREE.Mesh(new THREE.BoxGeometry(chainLen, 0.08, 0.12), chainMat);
    chain.position.set(midX + 0.5 + chainLen * 0.5, sMid.deckY + 0.12, side * 0.62);
    chain.rotation.y = side * 0.18;
    group.add(chain);

    // Twin mooring bollards
    const sBoll = sampleHullStation(stations, deckStartX + 2.2);
    const bollBase = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.1, 0.3), darkMat);
    bollBase.position.set(deckStartX + 2.2, sBoll.deckY + 0.05, side * Math.max(0.5, sBoll.deckHalf - 0.38));
    group.add(bollBase);
    for (const bx of [-0.22, 0.22]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 0.34, 8), darkMat);
      post.position.set(deckStartX + 2.2 + bx, sBoll.deckY + 0.22, side * Math.max(0.5, sBoll.deckHalf - 0.38));
      group.add(post);
    }
  }

  // Mooring hawser reel
  const reel = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.58, 12), chainMat);
  reel.rotation.x = Math.PI / 2;
  reel.position.set(deckStartX + 2.1, sBreak.deckY + 0.38, 0);
  group.add(reel);

  return group;
}

export interface SuperstructureFittingSpec {
  kind: "door" | "louver" | "ladder" | "porthole" | "lifebuoy" | "searchlight";
  position: THREE.Vector3;
  rotationY?: number;
  scale?: number;
}

/** Instanced exterior fittings for naval superstructures (watertight doors, HVAC louvers, ladders, portholes, lifebuoys, searchlights). */
export function createSuperstructureFittings(
  specs: readonly SuperstructureFittingSpec[],
  doorMat: THREE.Material,
  darkMat: THREE.Material,
  accentMat: THREE.Material,
  lightMat: THREE.Material,
): THREE.Group {
  const group = new THREE.Group();
  group.name = "superstructureFittings";
  const byKind = new Map<SuperstructureFittingSpec["kind"], SuperstructureFittingSpec[]>();
  for (const s of specs) {
    const arr = byKind.get(s.kind) ?? [];
    arr.push(s);
    byKind.set(s.kind, arr);
  }
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const yAxis = new THREE.Vector3(0, 1, 0);

  const place = (
    items: SuperstructureFittingSpec[],
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    extraOffset = new THREE.Vector3(),
  ) => {
    const mesh = new THREE.InstancedMesh(geo, mat, items.length);
    items.forEach((it, idx) => {
      const k = it.scale ?? 1;
      q.setFromAxisAngle(yAxis, it.rotationY ?? 0);
      p.copy(extraOffset).multiplyScalar(k).applyQuaternion(q).add(it.position);
      sc.setScalar(k);
      m.compose(p, q, sc);
      mesh.setMatrixAt(idx, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  };

  const doors = byKind.get("door");
  if (doors?.length) {
    place(doors, new THREE.BoxGeometry(0.12, 1.38, 0.72), doorMat);
    place(doors, new THREE.TorusGeometry(0.13, 0.025, 5, 10), darkMat, new THREE.Vector3(0.08, 0, 0));
  }

  const louvers = byKind.get("louver");
  if (louvers?.length) {
    place(louvers, new THREE.BoxGeometry(0.12, 0.92, 1.45), darkMat);
    for (const dy of [-0.28, 0, 0.28]) {
      place(louvers, new THREE.BoxGeometry(0.18, 0.06, 1.32), doorMat, new THREE.Vector3(0.04, dy, 0));
    }
  }

  const ladders = byKind.get("ladder");
  if (ladders?.length) {
    place(ladders, new THREE.BoxGeometry(0.08, 2.55, 0.06), darkMat, new THREE.Vector3(0.08, 0, -0.22));
    place(ladders, new THREE.BoxGeometry(0.08, 2.55, 0.06), darkMat, new THREE.Vector3(0.08, 0, 0.22));
    for (let r = -1.0; r <= 1.01; r += 0.4) {
      place(ladders, new THREE.BoxGeometry(0.06, 0.04, 0.46), darkMat, new THREE.Vector3(0.08, r, 0));
    }
  }

  const portholes = byKind.get("porthole");
  if (portholes?.length) {
    const portholeGeo = new THREE.CylinderGeometry(0.19, 0.19, 0.1, 10);
    portholeGeo.rotateX(Math.PI / 2);
    place(portholes, portholeGeo, darkMat);
    place(portholes, new THREE.TorusGeometry(0.19, 0.032, 5, 10), accentMat, new THREE.Vector3(0, 0, 0));
  }

  const lifebuoys = byKind.get("lifebuoy");
  if (lifebuoys?.length) {
    place(lifebuoys, new THREE.TorusGeometry(0.28, 0.075, 6, 14), accentMat);
  }

  const searchlights = byKind.get("searchlight");
  if (searchlights?.length) {
    place(searchlights, new THREE.CylinderGeometry(0.2, 0.24, 0.42, 10), darkMat);
    place(searchlights, new THREE.CircleGeometry(0.19, 10), lightMat, new THREE.Vector3(0.22, 0, 0));
  }

  return group;
}

/** Flight deck perimeter foldable safety nets, deck padeye grid & approach guidance bars. */
export function createFlightDeckFittings(
  aftX: number,
  foreX: number,
  halfBeam: number,
  deckY: number,
  darkMat: THREE.Material,
  paintMat: THREE.Material,
): THREE.Group {
  const group = new THREE.Group();
  group.name = "flightDeckFittings";
  const length = foreX - aftX;
  const cx = (aftX + foreX) * 0.5;
  for (const side of [-1, 1]) {
    const netFrame = new THREE.Mesh(new THREE.BoxGeometry(length * 0.92, 0.05, 0.82), darkMat);
    netFrame.position.set(cx, deckY - 0.1, side * (halfBeam + 0.36));
    netFrame.rotation.x = side * 0.24;
    group.add(netFrame);
    for (let x = aftX + 0.8; x <= foreX - 0.6; x += 2.2) {
      const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.88), darkMat);
      bracket.position.set(x, deckY - 0.1, side * (halfBeam + 0.36));
      bracket.rotation.x = side * 0.24;
      group.add(bracket);
    }
  }
  // Aft transom safety net
  const aftNet = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.05, halfBeam * 1.65), darkMat);
  aftNet.position.set(aftX - 0.32, deckY - 0.12, 0);
  aftNet.rotation.z = 0.26;
  group.add(aftNet);

  // Subtle landing guidance centerline edge bars
  for (const side of [-1, 1]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(length * 0.72, 0.025, 0.1), paintMat);
    bar.position.set(cx, deckY + 0.025, side * (halfBeam * 0.62));
    group.add(bar);
  }
  return group;
}
