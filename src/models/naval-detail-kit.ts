import * as THREE from "three";
import type { HullStation } from "./hull-geometry.js";
import { getShipDetailProfile } from "./ship-detail-config.js";

export type ShipDamageRigClass = "long-beach" | "ticonderoga" | "moskva";

export interface ShipDamagePart {
  id: string;
  object: THREE.Object3D;
  /** Subsystem key matching ShipDefinition or EnemyPlatformDefinition. */
  subsystem?: string;
  /** How the part deforms when damaged/destroyed. */
  mode:
    | "mast-fold"
    | "pyramidal-mast"
    | "radar-tilt"
    | "launcher-twist"
    | "turret-slump"
    | "funnel-smoke"
    | "bridge-window"
    | "hangar"
    | "canister-bank"
    | "equipment-scorch";
  /** Hinge/lean direction in ship-local radians multiplier. */
  foldAxis?: "x" | "z";
  foldSign?: number;
  foldMaxAngle?: number;
  /** Optional local pivot around which this part folds (keeps sibling radars/flags attached to bent masts!). */
  foldPivot?: THREE.Vector3;
  /** Optional world-like local anchor for smoke/spark venting. */
  ventLocal?: THREE.Vector3;
  /** Optional electric arc / compact smoke anchor for damaged precision electronics & weapons. */
  sparkLocal?: THREE.Vector3;
  /** Optional blow-off covers or blast doors that detach/tilt open when heavily damaged. */
  blowOffObjects?: THREE.Object3D[];
}

export interface SensorFaceOverlaySpec {
  object: THREE.Object3D;
  width: number;
  height: number;
  offsetZ: number;
  subsystem?: string;
  faceIndex?: number;
  circular?: boolean;
}

export interface ShipDamageZoneSpec {
  id: string;
  minX: number;
  maxX: number;
  centerY: number;
  height: number;
  halfBeam: number;
}

export interface VlsDamageCellRef {
  lid: THREE.Object3D;
  localPos: THREE.Vector3;
  index: number;
}

export interface VlsDamageDrumRef {
  cap: THREE.Object3D;
  localPos: THREE.Vector3;
  radius: number;
}

export interface VlsDamageBankSpec {
  id: string;
  position: THREE.Vector3;
  width: number;
  depth: number;
  subsystem?: string;
  style?: "mk41-cells" | "rotary-drums";
  parentObject?: THREE.Object3D;
  cells?: VlsDamageCellRef[];
  drums?: VlsDamageDrumRef[];
}

export interface ShipDamageRig {
  shipClass: ShipDamageRigClass;
  hullStations: readonly HullStation[];
  hullLength: number;
  hullBeam: number;
  verticalScale: number;
  /** Main deck Y at midships for grounding breaches/craters. */
  midDeckY: number;
  /** Optional superstructure material to char/darken alongside hullMat. */
  superMaterial?: THREE.MeshStandardMaterial;
  /** Key destructible assemblies/subsystems. */
  parts: ShipDamagePart[];
  /** Optional fixed phased-array radar face meshes (legacy fallback). */
  sensorFaces?: THREE.Object3D[];
  /** Flush local-+Z fracture/char overlays for SPY-1B, SCANFAR billboards, and Top Dome lens. */
  sensorFaceOverlays?: SensorFaceOverlaySpec[];
  /** Optional window meshes on the bridge to shatter/blacken. */
  bridgeWindows?: THREE.Mesh[];
  /** Optional navigation/deck light objects to extinguish on heavy damage/sink. */
  lights?: THREE.Object3D[];
  /** Zonal bounding envelopes for progressive soot/scorch charring. */
  zones: ShipDamageZoneSpec[];
  /** Optional VLS bank centers (CG-57 Mk 41, Moskva S-300F). */
  vlsBanks?: VlsDamageBankSpec[];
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
): HullStation {
  if (stations.length === 0) {
    return { x, deckY: 5.8, shoulderY: 3.3, waterlineY: 0.3, keelY: -0.9, deckHalf: 3.2, shoulderHalf: 3.0, waterlineHalf: 2.7, keelHalf: 1.0 };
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
        x,
        deckY: THREE.MathUtils.lerp(a.deckY, b.deckY, t),
        shoulderY: THREE.MathUtils.lerp(a.shoulderY, b.shoulderY, t),
        waterlineY: THREE.MathUtils.lerp(a.waterlineY, b.waterlineY, t),
        keelY: THREE.MathUtils.lerp(a.keelY, b.keelY, t),
        deckHalf: THREE.MathUtils.lerp(a.deckHalf, b.deckHalf, t),
        shoulderHalf: THREE.MathUtils.lerp(a.shoulderHalf, b.shoulderHalf, t),
        waterlineHalf: THREE.MathUtils.lerp(a.waterlineHalf, b.waterlineHalf, t),
        keelHalf: THREE.MathUtils.lerp(a.keelHalf, b.keelHalf, t),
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
  const segs = getShipDetailProfile().microSegments >= 12 ? 6 : 4;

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
    const stanchionGeo = new THREE.CylinderGeometry(0.022, 0.026, height, segs);
    const stanchions = new THREE.InstancedMesh(stanchionGeo, railMat, stanchionMatrices.length);
    stanchionMatrices.forEach((mat, idx) => stanchions.setMatrixAt(idx, mat));
    stanchions.instanceMatrix.needsUpdate = true;
    group.add(stanchions);
  }
  if (railMatrices.length > 0) {
    const railGeo = new THREE.CylinderGeometry(0.016, 0.016, 1, segs);
    const rails = new THREE.InstancedMesh(railGeo, railMat, railMatrices.length);
    railMatrices.forEach((mat, idx) => rails.setMatrixAt(idx, mat));
    rails.instanceMatrix.needsUpdate = true;
    group.add(rails);
  }
  return group;
}

/**
 * Hull architectural furniture (Ultra/EPIC):
 *  - Continuous sheer rub-rail / gunwale molding strip (port & starboard)
 *  - Recessed bow anchor pockets + sculpted 3D stockless bower anchors
 *  - Instanced sheer freeing ports / scuppers
 *  - Twin mid-body bilge keels
 *  - Subtle bow/stern waterline draft mark plates
 */
export function createHullArchitecturalDetails(
  stations: readonly HullStation[],
  hullMat: THREE.Material,
  darkMat: THREE.Material,
  anchorMat: THREE.Material,
  opts?: { anchorX?: number; bilgeStartX?: number; bilgeEndX?: number; bowRakeX?: (s: HullStation) => number },
): THREE.Group {
  const group = new THREE.Group();
  group.name = "hullArchitecturalDetails";
  const firstX = stations[0].x;
  const lastX = stations[stations.length - 1].x;
  const span = lastX - firstX;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const segDir = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const sc = new THREE.Vector3();

  // 1) Continuous sheer rub-rail / gunwale molding & spray strake along bow
  const rubMatrices: THREE.Matrix4[] = [];
  const stepX = 1.8;
  for (const side of [-1, 1]) {
    let prev: THREE.Vector3 | null = null;
    for (let x = firstX + 0.5; x <= lastX - 0.8; x += stepX) {
      const s = sampleHullStation(stations, x);
      const pt = new THREE.Vector3(x, s.deckY - 0.14, side * (s.deckHalf + 0.045));
      if (prev) {
        segDir.subVectors(pt, prev);
        const len = segDir.length();
        if (len > 0.1) {
          segDir.divideScalar(len);
          q.setFromUnitVectors(up, segDir);
          mid.copy(prev).add(pt).multiplyScalar(0.5);
          sc.set(1, len * 1.02, 1);
          m.compose(mid, q, sc);
          rubMatrices.push(m.clone());
        }
      }
      prev = pt;
    }
  }
  if (rubMatrices.length > 0) {
    const rubGeo = new THREE.BoxGeometry(0.11, 1, 0.12);
    const rubMesh = new THREE.InstancedMesh(rubGeo, darkMat, rubMatrices.length);
    rubMatrices.forEach((mat, i) => rubMesh.setMatrixAt(i, mat));
    rubMesh.instanceMatrix.needsUpdate = true;
    group.add(rubMesh);
  }

  // 2) Twin mid-body bilge keels along the turn of bilge
  const bilgeA = opts?.bilgeStartX ?? firstX + span * 0.24;
  const bilgeB = opts?.bilgeEndX ?? firstX + span * 0.72;
  for (const side of [-1, 1]) {
    const sMid = sampleHullStation(stations, (bilgeA + bilgeB) * 0.5);
    const bkLen = bilgeB - bilgeA;
    const bk = new THREE.Mesh(new THREE.BoxGeometry(bkLen, 0.09, 0.34), darkMat);
    bk.position.set((bilgeA + bilgeB) * 0.5, sMid.waterlineY - 0.42, side * (sMid.waterlineHalf - 0.15));
    bk.rotation.x = side * 0.35;
    group.add(bk);
  }

  // 3) Scupper / freeing port dark slots along upper freeboard
  const scupperMats: THREE.Matrix4[] = [];
  for (const side of [-1, 1]) {
    for (let x = firstX + 3.5; x <= lastX - 6.0; x += 4.2) {
      const s = sampleHullStation(stations, x);
      const next = sampleHullStation(stations, Math.min(lastX, x + 0.8));
      const yaw = Math.atan2(next.deckHalf - s.deckHalf, 0.8) * side;
      q.setFromAxisAngle(up, -yaw);
      mid.set(x, s.deckY - 0.55, side * (s.deckHalf + 0.015));
      sc.set(1, 1, 1);
      m.compose(mid, q, sc);
      scupperMats.push(m.clone());
    }
  }
  if (scupperMats.length > 0) {
    const scuppers = new THREE.InstancedMesh(new THREE.BoxGeometry(0.65, 0.16, 0.06), darkMat, scupperMats.length);
    scupperMats.forEach((mat, i) => scuppers.setMatrixAt(i, mat));
    scuppers.instanceMatrix.needsUpdate = true;
    group.add(scuppers);
  }

  // 4) Recessed bow anchor pockets + sculpted 3D stockless bower anchors (port & starboard)
  const anchorX = opts?.anchorX ?? lastX - span * 0.13;
  const sAnchor = sampleHullStation(stations, anchorX);
  const sAhead = sampleHullStation(stations, Math.min(lastX, anchorX + 1.0));
  const halfAtAnchor = THREE.MathUtils.lerp(sAnchor.shoulderHalf, sAnchor.deckHalf, 0.72);
  const halfAhead = THREE.MathUtils.lerp(sAhead.shoulderHalf, sAhead.deckHalf, 0.72);
  const flareAngle = Math.atan2(sAnchor.deckHalf - sAnchor.shoulderHalf, Math.max(0.1, sAnchor.deckY - sAnchor.shoulderY));
  const hullYaw = Math.atan2(halfAtAnchor - halfAhead, 1.0);
  const anchorY = sAnchor.deckY - 1.38;
  const extraX = opts?.bowRakeX ? opts.bowRakeX(sAnchor) : 0;

  for (const side of [-1, 1]) {
    const pocket = new THREE.Group();
    pocket.position.set(anchorX + extraX, anchorY, side * (halfAtAnchor + 0.04));
    pocket.rotation.y = side * hullYaw;
    pocket.rotation.x = side * flareAngle * 0.75;

    const recess = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.42, 0.14), darkMat);
    const lip = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.075, 6, 14), hullMat);
    lip.position.set(0.08, 0.48, side * 0.07);
    pocket.add(recess, lip);

    // Stockless anchor crown, twin flukes, shank — seated cleanly inside recessed pocket
    const anchor = new THREE.Group();
    anchor.position.set(0.04, 0.08, side * 0.09);
    const shank = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.085, 0.92, 8), anchorMat);
    shank.position.y = 0.06;
    const crown = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.16, 0.14), anchorMat);
    crown.position.y = -0.32;
    for (const fx of [-0.24, 0.24]) {
      const fluke = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.5, 0.1), anchorMat);
      fluke.position.set(fx, -0.12, side * 0.03);
      fluke.rotation.z = fx < 0 ? 0.18 : -0.18;
      anchor.add(fluke);
    }
    pocket.add(anchor);
    anchor.add(shank, crown);
    group.add(pocket);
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
  const segs = Math.max(10, getShipDetailProfile().microSegments);
  const group = new THREE.Group();
  const hull = new THREE.Mesh(new THREE.CapsuleGeometry(width * 0.36, length * 0.68, 6, segs), hullMat);
  hull.rotation.z = Math.PI / 2;
  hull.scale.set(0.68, 1.0, 1.0);
  hull.position.y = 0.72;
  group.add(hull);

  const collar = new THREE.Mesh(new THREE.TorusGeometry(length * 0.34, 0.11, 7, Math.max(16, segs + 4)), darkMat);
  collar.rotation.x = Math.PI / 2;
  collar.scale.set(1.38, width * 0.48, 1.0);
  collar.position.y = 0.9;
  group.add(collar);

  const deck = new THREE.Mesh(new THREE.BoxGeometry(length * 0.74, 0.08, width * 0.72), interiorMat);
  deck.position.y = 0.88;
  group.add(deck);
  const console = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.44, 0.42), hullMat);
  console.position.set(0.18, 1.14, 0);
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.24, 0.4), darkMat);
  windshield.position.set(0.38, 1.38, 0);
  windshield.rotation.z = 0.25;
  group.add(console, windshield);

  for (const x of [-length * 0.36, length * 0.36]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.75, 0.16), darkMat);
    post.position.set(x, 0.88, -width * 0.56);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, width * 0.72), darkMat);
    arm.position.set(x, 1.72, -width * 0.22);
    const fall = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.82, 6), darkMat);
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
  const segs = Math.max(10, getShipDetailProfile().microSegments);
  const group = new THREE.Group();
  const baseWidth = Math.max(0.8, count * 0.62);
  const rail = new THREE.Mesh(new THREE.BoxGeometry(baseWidth, 0.12, 0.78), darkMat);
  rail.position.y = 0.18;
  group.add(rail);
  for (let i = 0; i < count; i++) {
    const x = (i - (count - 1) * 0.5) * 0.58;
    const can = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.74, segs), canisterMat);
    can.rotation.x = Math.PI / 2;
    can.position.set(x, 0.44, 0);
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.226, 0.018, 5, segs), darkMat);
    strap.position.set(x, 0.44, 0);
    group.add(can, strap);
  }
  return group;
}

/** Forecastle ground tackle: breakwater coaming, twin anchor windlass/capstans, linked chains, bollards & cable reel. */
export function createForecastleGroundTackle(
  stations: readonly HullStation[],
  deckStartX: number,
  deckEndX: number,
  darkMat: THREE.Material,
  chainMat: THREE.Material,
  hullMat: THREE.Material,
): THREE.Group {
  const segs = Math.max(10, getShipDetailProfile().microSegments);
  const group = new THREE.Group();
  group.name = "forecastleGroundTackle";
  const midX = (deckStartX + deckEndX) * 0.5;
  const sMid = sampleHullStation(stations, midX);
  const sBreak = sampleHullStation(stations, deckStartX + 0.8);

  // V-shaped wave breakwater with stiffener knees
  for (const side of [-1, 1]) {
    const bwWidth = Math.max(1.1, sBreak.deckHalf * 0.92);
    const bw = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.58, bwWidth), hullMat);
    bw.position.set(deckStartX + 1.0, sBreak.deckY + 0.29, side * sBreak.deckHalf * 0.44);
    bw.rotation.y = side * -0.46;
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.06, bwWidth + 0.04), darkMat);
    cap.position.set(deckStartX + 1.0, sBreak.deckY + 0.6, side * sBreak.deckHalf * 0.44);
    cap.rotation.y = side * -0.46;
    group.add(bw, cap);
  }

  // Twin anchor windlass drums / capstans + ribbed chains + bollards
  for (const side of [-1, 1]) {
    const capstan = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.31, 0.52, segs), darkMat);
    capstan.position.set(midX + 0.5, sMid.deckY + 0.26, side * 0.72);
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.26, 0.14, segs), darkMat);
    head.position.set(midX + 0.5, sMid.deckY + 0.54, side * 0.72);
    const brakeWheel = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.025, 5, segs), chainMat);
    brakeWheel.position.set(midX + 0.5, sMid.deckY + 0.66, side * 0.72);
    brakeWheel.rotation.x = Math.PI / 2;
    group.add(capstan, head, brakeWheel);

    const chainLen = Math.max(1.8, (deckEndX - midX) * 0.85);
    const links = Math.max(6, Math.round(chainLen / 0.28));
    const linkGeo = new THREE.TorusGeometry(0.085, 0.025, 5, 8);
    const linkMesh = new THREE.InstancedMesh(linkGeo, chainMat, links);
    const lm = new THREE.Matrix4();
    const lq = new THREE.Quaternion();
    const le = new THREE.Euler();
    for (let i = 0; i < links; i++) {
      const f = i / Math.max(1, links - 1);
      const lx = midX + 0.5 + f * chainLen;
      const lz = side * (0.72 - f * 0.22);
      le.set(i % 2 === 0 ? Math.PI * 0.5 : 0, side * 0.18, 0);
      lq.setFromEuler(le);
      lm.compose(new THREE.Vector3(lx, sMid.deckY + 0.12, lz), lq, new THREE.Vector3(1.25, 0.9, 1));
      linkMesh.setMatrixAt(i, lm);
    }
    linkMesh.instanceMatrix.needsUpdate = true;
    group.add(linkMesh);

    const sBoll = sampleHullStation(stations, deckStartX + 2.2);
    const bollBase = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.1, 0.32), darkMat);
    bollBase.position.set(deckStartX + 2.2, sBoll.deckY + 0.05, side * Math.max(0.5, sBoll.deckHalf - 0.38));
    group.add(bollBase);
    for (const bx of [-0.24, 0.24]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.105, 0.36, segs), darkMat);
      post.position.set(deckStartX + 2.2 + bx, sBoll.deckY + 0.23, side * Math.max(0.5, sBoll.deckHalf - 0.38));
      const lip = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.125, 0.05, segs), darkMat);
      lip.position.set(deckStartX + 2.2 + bx, sBoll.deckY + 0.42, side * Math.max(0.5, sBoll.deckHalf - 0.38));
      group.add(post, lip);
    }
  }

  const reel = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.58, segs), chainMat);
  reel.rotation.x = Math.PI / 2;
  reel.position.set(deckStartX + 2.1, sBreak.deckY + 0.38, 0);
  const reelFlangeGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.04, segs);
  reelFlangeGeo.rotateX(Math.PI / 2);
  for (const rz of [-0.31, 0.31]) {
    const f = new THREE.Mesh(reelFlangeGeo, darkMat);
    f.position.set(deckStartX + 2.1, sBreak.deckY + 0.38, rz);
    group.add(f);
  }
  group.add(reel);

  return group;
}

export interface SuperstructureFittingSpec {
  kind:
    | "door"
    | "louver"
    | "ladder"
    | "porthole"
    | "lifebuoy"
    | "searchlight"
    | "firehose"
    | "mushroomVent"
    | "pelorus"
    | "whipAntenna";
  position: THREE.Vector3;
  rotationY?: number;
  scale?: number;
}

/** Instanced exterior fittings for naval superstructures. */
export function createSuperstructureFittings(
  specs: readonly SuperstructureFittingSpec[],
  doorMat: THREE.Material,
  darkMat: THREE.Material,
  accentMat: THREE.Material,
  lightMat: THREE.Material,
): THREE.Group {
  const segs = Math.max(8, getShipDetailProfile().microSegments);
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
    place(doors, new THREE.BoxGeometry(0.14, 1.42, 0.76), darkMat);
    place(doors, new THREE.BoxGeometry(0.12, 1.28, 0.62), doorMat, new THREE.Vector3(0.03, 0, 0));
    place(doors, new THREE.TorusGeometry(0.13, 0.025, 5, segs), darkMat, new THREE.Vector3(0.1, 0, 0));
  }

  const louvers = byKind.get("louver");
  if (louvers?.length) {
    place(louvers, new THREE.BoxGeometry(0.14, 0.96, 1.48), darkMat);
    for (const dy of [-0.3, -0.1, 0.1, 0.3]) {
      place(louvers, new THREE.BoxGeometry(0.18, 0.06, 1.34), doorMat, new THREE.Vector3(0.05, dy, 0));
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
    const portholeGeo = new THREE.CylinderGeometry(0.19, 0.19, 0.1, segs);
    portholeGeo.rotateX(Math.PI / 2);
    place(portholes, portholeGeo, darkMat);
    place(portholes, new THREE.TorusGeometry(0.19, 0.032, 6, segs), accentMat);
  }

  const lifebuoys = byKind.get("lifebuoy");
  if (lifebuoys?.length) {
    place(lifebuoys, new THREE.TorusGeometry(0.28, 0.075, 7, Math.max(12, segs)), accentMat);
  }

  const searchlights = byKind.get("searchlight");
  if (searchlights?.length) {
    place(searchlights, new THREE.CylinderGeometry(0.2, 0.24, 0.42, segs), darkMat);
    place(searchlights, new THREE.CircleGeometry(0.19, segs), lightMat, new THREE.Vector3(0.22, 0, 0));
  }

  const firehoses = byKind.get("firehose");
  if (firehoses?.length) {
    place(firehoses, new THREE.BoxGeometry(0.16, 0.62, 0.56), accentMat);
    place(firehoses, new THREE.TorusGeometry(0.18, 0.035, 5, segs), darkMat, new THREE.Vector3(0.09, 0, 0));
  }

  const vents = byKind.get("mushroomVent");
  if (vents?.length) {
    place(vents, new THREE.CylinderGeometry(0.14, 0.16, 0.52, segs), doorMat, new THREE.Vector3(0, 0.26, 0));
    place(
      vents,
      new THREE.SphereGeometry(0.28, segs, 6, 0, Math.PI * 2, 0, Math.PI * 0.55),
      darkMat,
      new THREE.Vector3(0, 0.48, 0),
    );
  }

  const peloruses = byKind.get("pelorus");
  if (peloruses?.length) {
    place(peloruses, new THREE.CylinderGeometry(0.11, 0.14, 0.88, segs), darkMat, new THREE.Vector3(0, 0.44, 0));
    place(peloruses, new THREE.CylinderGeometry(0.19, 0.15, 0.16, segs), doorMat, new THREE.Vector3(0, 0.9, 0));
    place(peloruses, new THREE.BoxGeometry(0.24, 0.1, 0.18), darkMat, new THREE.Vector3(0.08, 1.02, 0));
  }

  const whips = byKind.get("whipAntenna");
  if (whips?.length) {
    place(whips, new THREE.CylinderGeometry(0.075, 0.095, 0.28, 8), accentMat, new THREE.Vector3(0, 0.14, 0));
    place(whips, new THREE.CylinderGeometry(0.012, 0.035, 5.2, 6), darkMat, new THREE.Vector3(0, 2.75, 0));
  }

  return group;
}

/** Exterior firemain / cable conduit pipe run with steel clamp collars. */
export function createDeckPipingRun(
  points: readonly THREE.Vector3[],
  radius: number,
  pipeMat: THREE.Material,
  clampMat: THREE.Material,
): THREE.Group {
  const segs = Math.max(6, Math.round(getShipDetailProfile().microSegments * 0.75));
  const group = new THREE.Group();
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  const mid = new THREE.Vector3();
  for (let i = 0; i < points.length - 1; i++) {
    dir.subVectors(points[i + 1], points[i]);
    const len = dir.length();
    if (len < 0.08) continue;
    dir.divideScalar(len);
    q.setFromUnitVectors(up, dir);
    mid.copy(points[i]).add(points[i + 1]).multiplyScalar(0.5);
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, segs), pipeMat);
    pipe.position.copy(mid);
    pipe.quaternion.copy(q);
    group.add(pipe);
    const clamps = Math.max(1, Math.floor(len / 2.6));
    for (let c = 1; c <= clamps; c++) {
      const f = c / (clamps + 1);
      m.compose(
        new THREE.Vector3().lerpVectors(points[i], points[i + 1], f),
        q,
        new THREE.Vector3(1, 1, 1),
      );
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.45, radius * 1.45, 0.08, segs), clampMat);
      collar.applyMatrix4(m);
      group.add(collar);
    }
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
  const aftNet = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.05, halfBeam * 1.65), darkMat);
  aftNet.position.set(aftX - 0.32, deckY - 0.12, 0);
  aftNet.rotation.z = 0.26;
  group.add(aftNet);

  for (const side of [-1, 1]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(length * 0.72, 0.025, 0.1), paintMat);
    bar.position.set(cx, deckY + 0.025, side * (halfBeam * 0.62));
    group.add(bar);
  }
  return group;
}
