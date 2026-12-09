import * as THREE from "three";

export const DRAG_CLICK_THRESHOLD_PX = 5;

export function isClickGesture(
  downX: number,
  downY: number,
  upX: number,
  upY: number,
  thresholdPx = DRAG_CLICK_THRESHOLD_PX,
): boolean {
  return Math.hypot(upX - downX, upY - downY) <= thresholdPx;
}

export type PickEntity =
  | { kind: "ship"; shipId: string }
  | { kind: "enemy-platform" }
  | { kind: "aircraft"; aircraftId: string; side: "blue" | "red" }
  | { kind: "missile"; targetId: number }
  | { kind: "interceptor"; targetId: number };

export interface PickCandidate {
  object: THREE.Object3D;
  entity: PickEntity;
  worldRadius?: number;
}

export class ViewportPicker {
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly worldPos = new THREE.Vector3();

  pick(
    clientX: number,
    clientY: number,
    canvas: HTMLCanvasElement,
    camera: THREE.Camera,
    candidates: readonly PickCandidate[],
  ): PickEntity | null {
    if (candidates.length === 0) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    this.ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.ndc, camera);

    const objectToCandidate = new Map<THREE.Object3D, PickCandidate>();
    const roots: THREE.Object3D[] = [];
    for (const candidate of candidates) {
      if (!candidate.object.visible) continue;
      roots.push(candidate.object);
      objectToCandidate.set(candidate.object, candidate);
    }

    if (roots.length === 0) return null;

    // Pass 1: exact mesh intersection
    const hits = this.raycaster.intersectObjects(roots, true);
    for (const hit of hits) {
      let cursor: THREE.Object3D | null = hit.object;
      while (cursor) {
        const matched = objectToCandidate.get(cursor);
        if (matched) return matched.entity;
        cursor = cursor.parent;
      }
    }

    // Pass 2: generous hit-proxy fallback for fast-moving or distant entities
    let bestEntity: PickEntity | null = null;
    let bestScore = Infinity;
    for (const candidate of candidates) {
      if (!candidate.object.visible) continue;
      candidate.object.getWorldPosition(this.worldPos);
      const camDist = camera.position.distanceTo(this.worldPos);
      const baseRadius = candidate.worldRadius ?? 3;
      const effectiveRadius = Math.max(baseRadius, camDist * 0.025);
      const rayDistSq = this.raycaster.ray.distanceSqToPoint(this.worldPos);
      if (rayDistSq <= effectiveRadius * effectiveRadius) {
        const score = camDist + Math.sqrt(rayDistSq) * 4;
        if (score < bestScore) {
          bestScore = score;
          bestEntity = candidate.entity;
        }
      }
    }

    return bestEntity;
  }
}
