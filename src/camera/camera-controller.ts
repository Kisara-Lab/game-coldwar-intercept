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
  | { kind: "top-down-tactical" }
  | { kind: "free-cam" };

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
  cameraFreeCam: string;
  cameraPitchDeg: string;
  cameraYawDeg: string;
  cameraPosY: string;
}

type FlyKeyName = "forward" | "backward" | "left" | "right" | "up" | "down" | "boost";

const ENVELOPES: Record<CameraMode["kind"], CameraEnvelope> = {
  "ship-orbit": {
    minDist: 18,
    maxDist: 1200,
    defaultAz: 0.78,
    defaultEl: 0.24,
    defaultDist: 100,
    minEl: -1.18,
    maxEl: 1.48,
    damping: 11,
  },
  "tactical-standoff": {
    minDist: 18,
    maxDist: 1200,
    defaultAz: 0.72,
    defaultEl: 0.24,
    defaultDist: 108,
    minEl: -1.18,
    maxEl: 1.48,
    damping: 11,
  },
  "tactical-midpoint": {
    minDist: 45,
    maxDist: 1200,
    defaultAz: 0.15,
    defaultEl: 0.25,
    defaultDist: 240,
    minEl: -1.12,
    maxEl: 1.48,
    damping: 10,
  },
  "missile-chase": {
    minDist: 12,
    maxDist: 260,
    defaultAz: 0.8,
    defaultEl: 0.18,
    defaultDist: 28,
    minEl: -1.12,
    maxEl: 1.35,
    damping: 14,
  },
  "enemy-platform": {
    minDist: 18,
    maxDist: 900,
    defaultAz: 0.78,
    defaultEl: 0.28,
    defaultDist: 110,
    minEl: -1.18,
    maxEl: 1.48,
    damping: 11,
  },
  "aircraft-chase": {
    minDist: 12,
    maxDist: 280,
    defaultAz: 0,
    defaultEl: 0.2,
    defaultDist: 42,
    minEl: -0.65,
    maxEl: 1.35,
    damping: 14,
  },
  "air-overview": {
    minDist: 60,
    maxDist: (cam) => Math.max(1200, cam.far * 0.45),
    defaultAz: 0.65,
    defaultEl: 0.56,
    defaultDist: 300,
    minEl: -0.95,
    maxEl: 1.48,
    damping: 9,
  },
  "fleet-overview": {
    minDist: 60,
    maxDist: (cam) => Math.max(1200, cam.far * 0.45),
    defaultAz: 0.65,
    defaultEl: 0.58,
    defaultDist: 280,
    minEl: -0.95,
    maxEl: 1.48,
    damping: 9,
  },
  "top-down-tactical": {
    minDist: 60,
    maxDist: (cam) => Math.max(1200, cam.far * 0.45),
    defaultAz: 0,
    defaultEl: 1.48,
    defaultDist: 360,
    minEl: 0.35,
    maxEl: 1.52,
    damping: 9,
  },
  "free-cam": {
    minDist: 1,
    maxDist: 2000,
    defaultAz: 0,
    defaultEl: 0,
    defaultDist: 1,
    minEl: -1.48,
    maxEl: 1.48,
    damping: 14,
  },
};

export const OCEAN_SURFACE_MIN_Y = 2.0;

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
  private readonly freePos = new THREE.Vector3();
  private readonly freeVel = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpMove = new THREE.Vector3();
  private readonly tmpFocus = new THREE.Vector3();
  private readonly flyKeys: Record<FlyKeyName, boolean> = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    up: false,
    down: false,
    boost: false,
  };
  private previousNonFreeMode: CameraMode = { kind: "tactical-standoff" };
  private azVel = 0;
  private elVel = 0;
  private freeLookYaw = 0;
  private freeLookPitch = 0;
  private freeLookYawVel = 0;
  private freeLookPitchVel = 0;
  private freeYaw = 0;
  private freePitch = 0;
  private lastLookPitchDeg = 0;
  private lastLookYawDeg = 0;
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

  isFreeCam(): boolean {
    return this.mode.kind === "free-cam";
  }

  enterFreeCam(): void {
    if (this.mode.kind === "free-cam") return;
    this.previousNonFreeMode = this.mode;
    this.freePos.copy(this.initialized ? this.currentPos : this.camera.position);
    this.freePos.y = Math.max(OCEAN_SURFACE_MIN_Y, this.freePos.y);
    if (this.initialized) {
      this.tmpDir.subVectors(this.currentLookAt, this.currentPos);
    } else {
      this.camera.getWorldDirection(this.tmpDir);
    }
    if (this.tmpDir.lengthSq() < 1e-6) {
      this.tmpDir.set(0, 0, -1);
    } else {
      this.tmpDir.normalize();
    }
    this.freeYaw = Math.atan2(-this.tmpDir.x, -this.tmpDir.z);
    this.freePitch = Math.asin(THREE.MathUtils.clamp(this.tmpDir.y, -0.999, 0.999));
    this.freeVel.set(0, 0, 0);
    this.azVel = 0;
    this.elVel = 0;
    this.freeLookYaw = 0;
    this.freeLookPitch = 0;
    this.freeLookYawVel = 0;
    this.freeLookPitchVel = 0;
    this.autoOrbit = false;
    this.clearFlyKeys();
    this.mode = { kind: "free-cam" };
  }

  exitFreeCam(): void {
    if (this.mode.kind !== "free-cam") return;
    this.clearFlyKeys();
    this.freeVel.set(0, 0, 0);
    this.azVel = 0;
    this.elVel = 0;
    this.freeLookYaw = 0;
    this.freeLookPitch = 0;
    this.freeLookYawVel = 0;
    this.freeLookPitchVel = 0;
    this.setMode(this.previousNonFreeMode, { resetAngles: false });
  }

  toggleFreeCam(): boolean {
    if (this.mode.kind === "free-cam") {
      this.exitFreeCam();
    } else {
      this.enterFreeCam();
    }
    return this.isFreeCam();
  }

  setFlyKey(key: FlyKeyName, pressed: boolean): void {
    this.flyKeys[key] = pressed;
  }

  clearFlyKeys(): void {
    this.flyKeys.forward = false;
    this.flyKeys.backward = false;
    this.flyKeys.left = false;
    this.flyKeys.right = false;
    this.flyKeys.up = false;
    this.flyKeys.down = false;
    this.flyKeys.boost = false;
  }

  resetFreeLook(): void {
    this.freeLookYaw = 0;
    this.freeLookPitch = 0;
    this.freeLookYawVel = 0;
    this.freeLookPitchVel = 0;
    this.panOffset.set(0, 0, 0);
  }

  setMode(
    nextMode: CameraMode,
    options: { resetAngles?: boolean; preserveAutoOrbit?: boolean; distOverride?: number } = {},
  ): void {
    if (nextMode.kind === "free-cam") {
      this.enterFreeCam();
      return;
    }

    const resetAngles = options.resetAngles ?? true;
    this.previousNonFreeMode = nextMode;
    this.mode = nextMode;
    this.panOffset.set(0, 0, 0);
    this.freeLookYaw = 0;
    this.freeLookPitch = 0;
    this.freeLookYawVel = 0;
    this.freeLookPitchVel = 0;
    this.azVel = 0;
    this.elVel = 0;
    this.clearFlyKeys();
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
    this.autoOrbit = false;
    if (this.mode.kind === "free-cam") {
      this.freeLook(dx, dy);
      return;
    }
    const env = this.getEnvelope();
    const dAz = -dx * 0.0075;
    const dEl = dy * 0.0065;
    this.az += dAz;
    this.el = THREE.MathUtils.clamp(this.el + dEl, env.minEl, env.maxEl);
    this.azVel = THREE.MathUtils.clamp(this.azVel * 0.45 + dAz * 7.5, -4.5, 4.5);
    this.elVel = THREE.MathUtils.clamp(this.elVel * 0.45 + dEl * 7.5, -3.5, 3.5);
    // Softly re-center any RMB free-look offset when actively orbiting
    this.freeLookYaw *= 0.85;
    this.freeLookPitch *= 0.85;
    if (Math.abs(this.freeLookYaw) < 0.0005) this.freeLookYaw = 0;
    if (Math.abs(this.freeLookPitch) < 0.0005) this.freeLookPitch = 0;
  }

  freeLook(dx: number, dy: number): void {
    this.autoOrbit = false;
    const dYaw = -dx * 0.0055;
    const dPitch = -dy * 0.005;
    if (this.mode.kind === "free-cam") {
      this.freeYaw += dYaw;
      this.freePitch = THREE.MathUtils.clamp(this.freePitch + dPitch, -1.48, 1.48);
    } else {
      this.freeLookYaw += dYaw;
      this.freeLookPitch = THREE.MathUtils.clamp(this.freeLookPitch + dPitch, -1.45, 1.45);
    }
    this.freeLookYawVel = THREE.MathUtils.clamp(this.freeLookYawVel * 0.4 + dYaw * 5.0, -3.5, 3.5);
    this.freeLookPitchVel = THREE.MathUtils.clamp(this.freeLookPitchVel * 0.4 + dPitch * 5.0, -3.0, 3.0);
  }

  pan(dx: number, dy: number): void {
    this.autoOrbit = false;
    this.camera.updateMatrixWorld();
    const elements = this.camera.matrixWorld.elements;
    this.tmpRight.set(elements[0], elements[1], elements[2]);
    this.tmpUp.set(elements[4], elements[5], elements[6]);
    if (this.tmpRight.lengthSq() < 1e-6) {
      this.tmpRight.set(Math.cos(this.az), 0, -Math.sin(this.az));
    } else {
      this.tmpRight.normalize();
    }
    if (this.tmpUp.lengthSq() < 1e-6) {
      this.tmpUp.set(0, 1, 0);
    } else {
      this.tmpUp.normalize();
    }

    if (this.mode.kind === "free-cam") {
      const scale = Math.max(0.08, (20 + this.freePos.y * 0.4) * 0.004);
      this.freePos.addScaledVector(this.tmpRight, -dx * scale);
      this.freePos.addScaledVector(this.tmpUp, dy * scale);
      this.freePos.y = Math.max(OCEAN_SURFACE_MIN_Y, this.freePos.y);
      return;
    }

    const scale = Math.max(0.08, this.dist * 0.0018);
    this.panOffset.addScaledVector(this.tmpRight, -dx * scale);
    this.panOffset.addScaledVector(this.tmpUp, dy * scale);
    this.panOffset.y = THREE.MathUtils.clamp(this.panOffset.y, -40, 600);
  }

  zoomBy(factor: number): void {
    if (this.mode.kind === "free-cam") {
      const cosPitch = Math.cos(this.freePitch);
      this.tmpDir.set(
        -Math.sin(this.freeYaw) * cosPitch,
        Math.sin(this.freePitch),
        -Math.cos(this.freeYaw) * cosPitch,
      );
      const step = -Math.log(Math.max(0.1, factor)) * THREE.MathUtils.clamp(22 + this.freePos.y * 0.5, 14, 180);
      this.freePos.addScaledVector(this.tmpDir, step);
      this.freePos.y = Math.max(OCEAN_SURFACE_MIN_Y, this.freePos.y);
      return;
    }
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
      case "free-cam":
        cameraViewMode = "free";
        break;
    }

    return {
      cameraViewMode,
      cameraFleetOverview: String(this.mode.kind === "fleet-overview"),
      cameraFleetLaunchShip: this.activeFleetShipId() ?? "",
      cameraAircraftId:
        this.mode.kind === "aircraft-chase" ? (this.mode.aircraftId ?? "") : "",
      cameraFreeCam: String(this.mode.kind === "free-cam"),
      cameraPitchDeg: this.lastLookPitchDeg.toFixed(1),
      cameraYawDeg: this.lastLookYawDeg.toFixed(1),
      cameraPosY: (this.initialized ? this.currentPos.y : this.camera.position.y).toFixed(2),
    };
  }

  update(dtSeconds: number, resolver: CameraTargetResolver): void {
    const dt = Math.max(0, Math.min(dtSeconds, 0.1));
    const reduced = prefersReducedMotion();
    const env = this.getEnvelope();

    if (dt > 0 && !reduced) {
      const decay = Math.exp(-12 * dt);
      if (this.mode.kind === "free-cam") {
        this.freeYaw += this.freeLookYawVel * dt;
        this.freePitch = THREE.MathUtils.clamp(this.freePitch + this.freeLookPitchVel * dt, -1.48, 1.48);
        this.freeLookYawVel *= decay;
        this.freeLookPitchVel *= decay;
        if (Math.abs(this.freeLookYawVel) < 0.0005) this.freeLookYawVel = 0;
        if (Math.abs(this.freeLookPitchVel) < 0.0005) this.freeLookPitchVel = 0;
      } else {
        this.az += this.azVel * dt;
        this.el = THREE.MathUtils.clamp(this.el + this.elVel * dt, env.minEl, env.maxEl);
        this.freeLookYaw += this.freeLookYawVel * dt;
        this.freeLookPitch = THREE.MathUtils.clamp(this.freeLookPitch + this.freeLookPitchVel * dt, -1.45, 1.45);
        this.azVel *= decay;
        this.elVel *= decay;
        this.freeLookYawVel *= decay;
        this.freeLookPitchVel *= decay;
        if (Math.abs(this.azVel) < 0.0005) this.azVel = 0;
        if (Math.abs(this.elVel) < 0.0005) this.elVel = 0;
        if (Math.abs(this.freeLookYawVel) < 0.0005) this.freeLookYawVel = 0;
        if (Math.abs(this.freeLookPitchVel) < 0.0005) this.freeLookPitchVel = 0;
      }
    }

    if (this.mode.kind === "free-cam") {
      const cosPitch = Math.cos(this.freePitch);
      this.tmpDir.set(
        -Math.sin(this.freeYaw) * cosPitch,
        Math.sin(this.freePitch),
        -Math.cos(this.freeYaw) * cosPitch,
      );
      this.tmpRight.set(Math.cos(this.freeYaw), 0, -Math.sin(this.freeYaw));
      this.tmpMove.set(0, 0, 0);
      const fwdInput = (this.flyKeys.forward ? 1 : 0) - (this.flyKeys.backward ? 1 : 0);
      const rightInput = (this.flyKeys.right ? 1 : 0) - (this.flyKeys.left ? 1 : 0);
      const upInput = (this.flyKeys.up ? 1 : 0) - (this.flyKeys.down ? 1 : 0);
      if (fwdInput !== 0) this.tmpMove.addScaledVector(this.tmpDir, fwdInput);
      if (rightInput !== 0) this.tmpMove.addScaledVector(this.tmpRight, rightInput);
      if (upInput !== 0) this.tmpMove.y += upInput;
      if (this.tmpMove.lengthSq() > 1) this.tmpMove.normalize();

      const speed =
        THREE.MathUtils.clamp(24 + this.freePos.y * 0.65, 24, 240) *
        (this.flyKeys.boost ? 3.5 : 1.0);
      const targetVx = this.tmpMove.x * speed;
      const targetVy = this.tmpMove.y * speed;
      const targetVz = this.tmpMove.z * speed;

      if (dt > 0 && !reduced) {
        this.freeVel.x = THREE.MathUtils.damp(this.freeVel.x, targetVx, 10, dt);
        this.freeVel.y = THREE.MathUtils.damp(this.freeVel.y, targetVy, 10, dt);
        this.freeVel.z = THREE.MathUtils.damp(this.freeVel.z, targetVz, 10, dt);
        this.freePos.addScaledVector(this.freeVel, dt);
      } else if (dt > 0) {
        this.freeVel.set(targetVx, targetVy, targetVz);
        this.freePos.addScaledVector(this.freeVel, dt);
      }
      this.freePos.y = Math.max(OCEAN_SURFACE_MIN_Y, this.freePos.y);
      this.desiredPos.copy(this.freePos);
      this.desiredLookAt.copy(this.freePos).addScaledVector(this.tmpDir, 100);
    } else {
      if (this.autoOrbit) {
        this.az += 0.108 * dt;
      }

      const resolved = resolver(this.mode, {
        az: this.az,
        el: this.el,
        dist: this.dist,
      });

      const effectiveDist = resolved.distOverride ?? this.dist;
      this.tmpFocus.copy(resolved.focus).add(this.panOffset);
      this.desiredLookAt.copy(resolved.lookAt ?? resolved.focus).add(this.panOffset);

      if (resolved.cameraPosition) {
        this.desiredPos.copy(resolved.cameraPosition).add(this.panOffset);
      } else {
        const clampEl = Math.asin(
          THREE.MathUtils.clamp(
            (OCEAN_SURFACE_MIN_Y - this.tmpFocus.y) / Math.max(1, effectiveDist),
            -0.95,
            0.95,
          ),
        );
        if (this.el >= clampEl) {
          const x = Math.cos(this.el) * Math.sin(this.az) * effectiveDist;
          const z = Math.cos(this.el) * Math.cos(this.az) * effectiveDist;
          const y = Math.sin(this.el) * effectiveDist;
          this.desiredPos.set(this.tmpFocus.x + x, this.tmpFocus.y + y, this.tmpFocus.z + z);
        } else {
          // Sky-Look Elevation Unlock: skim cleanly at OCEAN_SURFACE_MIN_Y and pitch lookAt upward
          const r = Math.cos(clampEl) * effectiveDist;
          this.desiredPos.set(
            this.tmpFocus.x + Math.sin(this.az) * r,
            OCEAN_SURFACE_MIN_Y,
            this.tmpFocus.z + Math.cos(this.az) * r,
          );
          const basePitch = Math.atan2(this.tmpFocus.y - OCEAN_SURFACE_MIN_Y, Math.max(0.001, r));
          const lookPitch = Math.min(1.42, basePitch + (clampEl - this.el));
          const horizDirX = -Math.sin(this.az);
          const horizDirZ = -Math.cos(this.az);
          this.desiredLookAt.set(
            this.desiredPos.x + horizDirX * Math.cos(lookPitch) * effectiveDist,
            this.desiredPos.y + Math.sin(lookPitch) * effectiveDist,
            this.desiredPos.z + horizDirZ * Math.cos(lookPitch) * effectiveDist,
          );
        }
      }

      if (Math.abs(this.freeLookYaw) > 1e-5 || Math.abs(this.freeLookPitch) > 1e-5) {
        this.tmpDir.subVectors(this.desiredLookAt, this.desiredPos);
        const lookDist = Math.max(1, this.tmpDir.length());
        this.tmpDir.normalize();
        const baseYaw = Math.atan2(-this.tmpDir.x, -this.tmpDir.z);
        const basePitch = Math.asin(THREE.MathUtils.clamp(this.tmpDir.y, -0.999, 0.999));
        const finalYaw = baseYaw + this.freeLookYaw;
        const finalPitch = THREE.MathUtils.clamp(basePitch + this.freeLookPitch, -1.48, 1.48);
        const cosFinal = Math.cos(finalPitch);
        this.desiredLookAt.set(
          this.desiredPos.x - Math.sin(finalYaw) * cosFinal * lookDist,
          this.desiredPos.y + Math.sin(finalPitch) * lookDist,
          this.desiredPos.z - Math.cos(finalYaw) * cosFinal * lookDist,
        );
      }
    }

    // Clamp above ocean surface so camera never clips below sea level
    this.desiredPos.y = Math.max(OCEAN_SURFACE_MIN_Y, this.desiredPos.y);

    if (!this.initialized || dt <= 0 || reduced) {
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

    this.tmpDir.subVectors(this.currentLookAt, this.currentPos);
    if (this.tmpDir.lengthSq() > 1e-6) {
      this.tmpDir.normalize();
      this.lastLookPitchDeg = THREE.MathUtils.radToDeg(
        Math.asin(THREE.MathUtils.clamp(this.tmpDir.y, -1, 1)),
      );
      this.lastLookYawDeg = THREE.MathUtils.radToDeg(
        Math.atan2(-this.tmpDir.x, -this.tmpDir.z),
      );
    }
  }
}
