import * as THREE from "three";

export type CameraMode =
  | { kind: "ship-orbit"; shipId: string | "defender" }
  | { kind: "tactical-standoff" }
  | { kind: "tactical-midpoint" }
  | { kind: "missile-chase"; targetId?: number }
  | { kind: "enemy-platform" }
  | { kind: "aircraft-chase"; aircraftId: string | null; side?: "blue" | "red" }
  | { kind: "air-overview" }
  | { kind: "fleet-overview" }
  | { kind: "top-down-tactical" };

export interface CameraEnvelope {
  minDist: number;
  maxDist: number | ((camera: THREE.PerspectiveCamera) => number);
  defaultAz: number;
  defaultEl: number;
  defaultDist: number;
  minEl: number;
  maxEl: number;
  damping: number;
}

export interface CameraTargetResolution {
  focus: THREE.Vector3;
  cameraPosition?: THREE.Vector3;
  lookAt?: THREE.Vector3;
  distOverride?: number;
}

export type CameraTargetResolver = (
  mode: CameraMode,
  state: { az: number; el: number; dist: number },
) => CameraTargetResolution;

export interface CameraTelemetrySnapshot {
  cameraViewMode: string;
  cameraFleetOverview: string;
  cameraFleetLaunchShip: string;
  cameraAircraftId: string;
}

const ENVELOPES: Record<CameraMode["kind"], CameraEnvelope> = {
  "ship-orbit": {
    minDist: 28,
    maxDist: 420,
    defaultAz: 0.8,
    defaultEl: 0.32,
    defaultDist: 125,
    minEl: -0.25,
    maxEl: 1.35,
    damping: 10,
  },
  "tactical-standoff": {
    minDist: 45,
    maxDist: 650,
    defaultAz: 0.65,
    defaultEl: 0.48,
    defaultDist: 210,
    minEl: -0.2,
    maxEl: 1.35,
    damping: 10,
  },
  "tactical-midpoint": {
    minDist: 60,
    maxDist: 900,
    defaultAz: 0.15,
    defaultEl: 0.25,
    defaultDist: 260,
    minEl: -0.15,
    maxEl: 1.35,
    damping: 9,
  },
  "missile-chase": {
    minDist: 14,
    maxDist: 220,
    defaultAz: 0.8,
    defaultEl: 0.18,
    defaultDist: 28,
    minEl: -0.35,
    maxEl: 1.25,
    damping: 14,
  },
  "enemy-platform": {
    minDist: 28,
    maxDist: 420,
    defaultAz: 0.78,
    defaultEl: 0.3,
    defaultDist: 115,
    minEl: -0.25,
    maxEl: 1.35,
    damping: 10,
  },
  "aircraft-chase": {
    minDist: 14,
    maxDist: 240,
    defaultAz: 0,
    defaultEl: 0.2,
    defaultDist: 42,
    minEl: -0.35,
    maxEl: 1.25,
    damping: 14,
  },
  "air-overview": {
    minDist: 80,
    maxDist: (cam) => Math.max(800, cam.far * 0.45),
    defaultAz: 0.65,
    defaultEl: 0.58,
    defaultDist: 300,
    minEl: 0.05,
    maxEl: 1.48,
    damping: 8,
  },
  "fleet-overview": {
    minDist: 80,
    maxDist: (cam) => Math.max(900, cam.far * 0.45),
    defaultAz: 0.65,
    defaultEl: 0.62,
    defaultDist: 280,
    minEl: 0.05,
    maxEl: 1.48,
    damping: 8,
  },
  "top-down-tactical": {
    minDist: 80,
    maxDist: (cam) => Math.max(900, cam.far * 0.45),
    defaultAz: 0,
    defaultEl: 1.48,
    defaultDist: 360,
    minEl: 0.6,
    maxEl: 1.52,
    damping: 9,
  },
};

export const OCEAN_SURFACE_MIN_Y = 1.5;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export class CameraController {
  mode: CameraMode = { kind: "tactical-standoff" };
  autoOrbit = false;
  az = ENVELOPES["tactical-standoff"].defaultAz;
  el = ENVELOPES["tactical-standoff"].defaultEl;
  dist = ENVELOPES["tactical-standoff"].defaultDist;

  private readonly camera: THREE.PerspectiveCamera;
  private readonly panOffset = new THREE.Vector3();
  private readonly currentPos = new THREE.Vector3();
  private readonly currentLookAt = new THREE.Vector3();
  private readonly desiredPos = new THREE.Vector3();
  private readonly desiredLookAt = new THREE.Vector3();
  private initialized = false;

  constructor(camera: THREE.PerspectiveCamera, initialMode?: CameraMode) {
    this.camera = camera;
    if (initialMode) {
      this.setMode(initialMode, { resetAngles: true });
    }
  }

  getEnvelope(mode: CameraMode = this.mode): CameraEnvelope {
    return ENVELOPES[mode.kind];
  }

  private resolveMaxDist(envelope: CameraEnvelope): number {
    return typeof envelope.maxDist === "function"
      ? envelope.maxDist(this.camera)
      : envelope.maxDist;
  }

  setMode(
    nextMode: CameraMode,
    options: { resetAngles?: boolean; preserveAutoOrbit?: boolean; distOverride?: number } = {},
  ): void {
    const resetAngles = options.resetAngles ?? true;
    this.mode = nextMode;
    this.panOffset.set(0, 0, 0);
    if (!options.preserveAutoOrbit) {
      this.autoOrbit = false;
    }

    const env = this.getEnvelope(nextMode);
    if (resetAngles) {
      this.az = env.defaultAz;
      this.el = env.defaultEl;
      if (options.distOverride !== undefined) {
        this.dist = options.distOverride;
      } else if (nextMode.kind === "ship-orbit" && nextMode.shipId !== "defender") {
        this.dist = 55;
      } else {
        this.dist = env.defaultDist;
      }
    }

    this.el = THREE.MathUtils.clamp(this.el, env.minEl, env.maxEl);
    this.dist = THREE.MathUtils.clamp(this.dist, env.minDist, this.resolveMaxDist(env));
  }

  toggleAutoOrbit(): boolean {
    this.autoOrbit = !this.autoOrbit;
    return this.autoOrbit;
  }

  toggleFleetOverview(hasFleet: boolean): CameraMode {
    if (this.mode.kind === "fleet-overview" || !hasFleet) {
      this.setMode({ kind: "tactical-standoff" });
    } else {
      this.setMode({ kind: "fleet-overview" });
    }
    return this.mode;
  }

  activeFleetShipId(): string | null {
    return this.mode.kind === "ship-orbit" && this.mode.shipId !== "defender"
      ? this.mode.shipId
      : null;
  }

  orbit(dx: number, dy: number): void {
    const env = this.getEnvelope();
    this.az -= dx * 0.006;
    this.el = THREE.MathUtils.clamp(this.el + dy * 0.005, env.minEl, env.maxEl);
  }

  pan(dx: number, dy: number): void {
    const forward = new THREE.Vector3(Math.sin(this.az), 0, Math.cos(this.az)).normalize();
    const right = new THREE.Vector3(forward.z, 0, -forward.x).normalize();
    const scale = Math.max(0.08, this.dist * 0.0018);
    this.panOffset.addScaledVector(right, dx * scale);
    this.panOffset.addScaledVector(forward, -dy * scale);
  }

  zoomBy(factor: number): void {
    const env = this.getEnvelope();
    const maxDist = this.resolveMaxDist(env);
    this.dist = THREE.MathUtils.clamp(this.dist * factor, env.minDist, maxDist);
  }

  focusSelected(context: {
    selectedAircraftId: string | null;
    selectedAircraftSide?: "blue" | "red";
    selectedTargetId: number;
    hasVisibleSelectedMissile: boolean;
    hasSelectedTrack: boolean;
  }): CameraMode {
    if (
      context.selectedAircraftId &&
      (this.mode.kind === "aircraft-chase" ||
        this.mode.kind === "air-overview" ||
        !context.hasSelectedTrack)
    ) {
      this.setMode({
        kind: "aircraft-chase",
        aircraftId: context.selectedAircraftId,
        side: context.selectedAircraftSide,
      });
      return this.mode;
    }

    if (context.hasVisibleSelectedMissile) {
      this.setMode({ kind: "missile-chase", targetId: context.selectedTargetId });
      return this.mode;
    }

    if (context.hasSelectedTrack) {
      this.setMode({ kind: "tactical-midpoint" });
      return this.mode;
    }

    this.setMode({ kind: "ship-orbit", shipId: "defender" });
    return this.mode;
  }

  getTelemetry(): CameraTelemetrySnapshot {
    let cameraViewMode = "2";
    switch (this.mode.kind) {
      case "ship-orbit":
        cameraViewMode = this.mode.shipId === "defender" ? "1" : "2";
        break;
      case "tactical-standoff":
        cameraViewMode = "2";
        break;
      case "tactical-midpoint":
        cameraViewMode = "3";
        break;
      case "missile-chase":
        cameraViewMode = "4";
        break;
      case "enemy-platform":
        cameraViewMode = "5";
        break;
      case "aircraft-chase":
        cameraViewMode =
          this.mode.side === "blue" ? "7" : this.mode.side === "red" ? "8" : "6";
        break;
      case "air-overview":
      case "fleet-overview":
      case "top-down-tactical":
        cameraViewMode = "9";
        break;
    }

    return {
      cameraViewMode,
      cameraFleetOverview: String(this.mode.kind === "fleet-overview"),
      cameraFleetLaunchShip: this.activeFleetShipId() ?? "",
      cameraAircraftId:
        this.mode.kind === "aircraft-chase" ? (this.mode.aircraftId ?? "") : "",
    };
  }

  update(dtSeconds: number, resolver: CameraTargetResolver): void {
    const dt = Math.max(0, Math.min(dtSeconds, 0.1));
    if (this.autoOrbit) {
      this.az += 0.108 * dt;
    }

    const env = this.getEnvelope();
    const resolved = resolver(this.mode, {
      az: this.az,
      el: this.el,
      dist: this.dist,
    });

    const effectiveDist = resolved.distOverride ?? this.dist;
    this.desiredLookAt.copy(resolved.lookAt ?? resolved.focus).add(this.panOffset);

    if (resolved.cameraPosition) {
      this.desiredPos.copy(resolved.cameraPosition).add(this.panOffset);
    } else {
      const x = Math.cos(this.el) * Math.sin(this.az) * effectiveDist;
      const z = Math.cos(this.el) * Math.cos(this.az) * effectiveDist;
      const y = Math.sin(this.el) * effectiveDist;
      this.desiredPos.set(
        resolved.focus.x + this.panOffset.x + x,
        resolved.focus.y + y,
        resolved.focus.z + this.panOffset.z + z,
      );
    }

    // Clamp above ocean surface so camera never clips below y = 0
    this.desiredPos.y = Math.max(OCEAN_SURFACE_MIN_Y, this.desiredPos.y);

    if (!this.initialized || dt <= 0 || prefersReducedMotion()) {
      this.currentPos.copy(this.desiredPos);
      this.currentLookAt.copy(this.desiredLookAt);
      this.initialized = true;
    } else {
      this.currentPos.x = THREE.MathUtils.damp(this.currentPos.x, this.desiredPos.x, env.damping, dt);
      this.currentPos.y = THREE.MathUtils.damp(this.currentPos.y, this.desiredPos.y, env.damping, dt);
      this.currentPos.z = THREE.MathUtils.damp(this.currentPos.z, this.desiredPos.z, env.damping, dt);
      this.currentLookAt.x = THREE.MathUtils.damp(this.currentLookAt.x, this.desiredLookAt.x, env.damping, dt);
      this.currentLookAt.y = THREE.MathUtils.damp(this.currentLookAt.y, this.desiredLookAt.y, env.damping, dt);
      this.currentLookAt.z = THREE.MathUtils.damp(this.currentLookAt.z, this.desiredLookAt.z, env.damping, dt);
      this.currentPos.y = Math.max(OCEAN_SURFACE_MIN_Y, this.currentPos.y);
    }

    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLookAt);
  }
}
