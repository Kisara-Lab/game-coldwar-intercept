import * as THREE from "three";
import type { FlashveilRig } from "../threats/p98-flashveil.js";
import type { RcsMissileRig } from "../models/rcs-plume.js";
import type { ThreatProfile } from "../threats/types.js";

export type GpuParticleKind = "chaff" | "flare" | "debris" | "spray";

export interface FlashBurstEffect {
  core: THREE.Mesh;
  ring: THREE.Mesh;
  light: THREE.PointLight;
  age: number;
  maxAge: number;
  maxRadius: number;
}

export interface MetallicDustPuff {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  age: number;
  maxAge: number;
  baseScale: number;
  phase: number;
}

export interface FlashveilTrackState {
  stage: "approach" | "ascent" | "descent" | "spent";
  stageStartedAt: number;
  flashesFired: number;
  anchorPos: THREE.Vector3;
  standoffDir: THREE.Vector3;
  followUpSpawned: boolean;
}

export interface P105RcsState {
  burstUntil: number;
  cooldownUntil: number;
  burstDirWorld: THREE.Vector3;
  lastJinkSign: number;
  jinkActive: boolean;
  jinkIntensity: number;
  totalBursts: number;
}

export interface SpeculativeWeaponsRuntimeOptions {
  scene: THREE.Scene;
  onLog?: (message: string) => void;
  onEmitGpuParticles?: (
    worldPos: THREE.Vector3,
    kind: GpuParticleKind,
    count: number,
    energy: number,
    velocityBias?: THREE.Vector3,
  ) => void;
  onInjectChaffCloud?: (
    position: THREE.Vector3,
    velocity: THREE.Vector3,
    rcs: number,
    lifetime: number,
  ) => void;
  onSpawnFollowUpWave?: (count: number, threatType: string, center: THREE.Vector3) => void;
  onFlashDazzle?: (strength: number) => void;
  onSplash?: (position: THREE.Vector3) => void;
}

export interface SpeculativeTelemetry {
  flashveilFlashes: number;
  flashveilStage: string;
  flashveilDustClouds: number;
  flashveilCiwsBlinded: boolean;
  flashveilRadarVeilActive: boolean;
  p105RcsBursts: number;
  rim165RcsBursts: number;
  rim165Intercepts: number;
  dazzleIntensity: number;
}

const _tmpVec = new THREE.Vector3();
const _tmpVec2 = new THREE.Vector3();
const _tmpVec3 = new THREE.Vector3();
const _tmpQuatInv = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);

function createDustTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
  grad.addColorStop(0, "rgba(235, 242, 250, 0.92)");
  grad.addColorStop(0.45, "rgba(182, 196, 212, 0.56)");
  grad.addColorStop(0.8, "rgba(128, 146, 166, 0.18)");
  grad.addColorStop(1, "rgba(120, 138, 158, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  // Metallic glitter specks inside dust puff
  for (let i = 0; i < 65; i++) {
    const a = (i * 137.508 * Math.PI) / 180;
    const r = 8 + ((i * 29) % 44);
    const x = 64 + Math.cos(a) * r;
    const y = 64 + Math.sin(a) * r;
    ctx.fillStyle = i % 3 === 0 ? "rgba(255,255,255,0.95)" : "rgba(205,225,245,0.75)";
    ctx.fillRect(x, y, 2.2, 2.2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export function createSpeculativeWeaponsRuntime(options: SpeculativeWeaponsRuntimeOptions) {
  const { scene } = options;
  const dustTexture = createDustTexture();
  const flashSphereGeom = new THREE.SphereGeometry(1, 18, 14);
  const shockRingGeom = new THREE.RingGeometry(0.76, 1.0, 32);
  const dustPlaneGeom = new THREE.PlaneGeometry(1, 1);

  const flashveilStates = new WeakMap<THREE.Object3D, FlashveilTrackState>();
  const p105States = new WeakMap<THREE.Object3D, P105RcsState>();

  const flashBursts: FlashBurstEffect[] = [];
  const dustPuffs: MetallicDustPuff[] = [];

  // Reusable capped pool of RCS dynamic point lights (max 3 active to protect bloom/clustered lighting)
  const rcsLights: Array<{ light: THREE.PointLight; life: number }> = [];
  for (let i = 0; i < 3; i++) {
    const light = new THREE.PointLight(0x66e4ff, 0, 42);
    light.visible = false;
    scene.add(light);
    rcsLights.push({ light, life: 0 });
  }
  let rcsLightCursor = 0;

  let flashveilFlashes = 0;
  let flashveilStage = "idle";
  let p105RcsBursts = 0;
  let rim165RcsBursts = 0;
  let rim165Intercepts = 0;
  let ciwsBlindUntil = -1;
  let radarVeilUntil = -1;
  let radarVeilPenalty = 0;
  const radarVeilCenter = new THREE.Vector3();
  let dazzleIntensity = 0;
  let autoFollowUpEnabled = true;

  function setAutoFollowUp(enabled: boolean) {
    autoFollowUpEnabled = enabled;
  }

  function triggerRcsLight(worldPos: THREE.Vector3, colorHex: number, intensity: number) {
    const slot = rcsLights[rcsLightCursor % rcsLights.length];
    rcsLightCursor++;
    slot.light.position.copy(worldPos);
    slot.light.color.setHex(colorHex);
    slot.light.intensity = Math.min(26, intensity);
    slot.light.visible = true;
    slot.life = 0.14;
  }

  function spawnFlashAirburst(
    position: THREE.Vector3,
    flashNumber: number,
    config: NonNullable<ThreatProfile["flashChaffPrecursor"]>,
  ) {
    flashveilFlashes++;
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xf4fbff,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const core = new THREE.Mesh(flashSphereGeom, coreMat);
    core.position.copy(position);
    core.scale.setScalar(2.4);
    scene.add(core);

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xbce8ff,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(shockRingGeom, ringMat);
    ring.position.copy(position);
    ring.rotation.x = Math.PI * 0.5;
    ring.scale.setScalar(2.2);
    scene.add(ring);

    const light = new THREE.PointLight(0xf6fbff, 88, 220);
    light.position.copy(position);
    scene.add(light);

    flashBursts.push({
      core,
      ring,
      light,
      age: 0,
      maxAge: 0.62,
      maxRadius: config.flashRadius,
    });

    // Controlled screen-space optical dazzle pulse (dramatic glare without whiteout)
    dazzleIntensity = Math.min(0.36, dazzleIntensity + 0.30);
    options.onFlashDazzle?.(dazzleIntensity);

    // Massive billowing silver-metallic dust veil
    const puffCount = config.dustPuffsPerFlash;
    for (let i = 0; i < puffCount; i++) {
      const a = (i / puffCount) * Math.PI * 2 + flashNumber * 0.73;
      const spreadR = 3.5 + ((i * 19) % 15);
      const vBias = (i % 3 === 0 ? 1 : -0.6) * (2.5 + ((i * 7) % 6));
      const puffMat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xdde7f2 : 0xb2c3d4,
        map: dustTexture ?? undefined,
        transparent: true,
        opacity: 0.56,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(dustPlaneGeom, puffMat);
      mesh.position.set(
        position.x + Math.cos(a) * spreadR * 0.4,
        Math.max(2.5, position.y + ((i % 5) - 2) * 2.2),
        position.z + Math.sin(a) * spreadR * 0.35,
      );
      const baseScale = 14 + ((i * 11) % 14);
      mesh.scale.setScalar(baseScale * 0.45);
      scene.add(mesh);
      dustPuffs.push({
        mesh,
        velocity: new THREE.Vector3(
          Math.cos(a) * (4.5 + ((i * 5) % 5)),
          vBias * 0.32 - 0.65,
          Math.sin(a) * (3.2 + ((i * 7) % 4)),
        ),
        age: 0,
        maxAge: config.dustDurationSeconds + (i % 4) * 1.8,
        baseScale,
        phase: i * 1.3 + flashNumber,
      });
    }

    // Emit shimmering WebGPU GPU chaff cloud particles
    options.onEmitGpuParticles?.(position.clone(), "chaff", 420, 1.35);
    options.onEmitGpuParticles?.(position.clone(), "flare", 140, 1.15);

    // Inject high-RCS metallic chaff decoy into tactical radar simulation
    options.onInjectChaffCloud?.(
      position.clone().add(new THREE.Vector3((flashNumber - 2) * 9, -2.5, 4)),
      new THREE.Vector3((flashNumber - 2) * 0.6, -0.35, 0.25),
      config.dustRcs,
      config.dustDurationSeconds,
    );

    options.onLog?.(
      `P-98 FLASHVEIL FLASH #${flashNumber}/3 / MAGNESIUM AIRBURST + METALLIC DUST VEIL (RCS ${config.dustRcs}) / CIWS & BRIDGE BLINDED`,
    );
  }

  /**
   * Drives a P-98 Flashveil precursor weapon through approach -> ascent ->
   * slow airbraked descent -> 3 timed magnesium flashes + metallic dust veil
   * -> harmless splash into the sea (zero hull damage).
   * Returns `true` when the runtime took ownership of the missile's motion this frame.
   */
  function updateFlashveil(
    missileMesh: THREE.Group,
    missileVelocity: THREE.Vector3,
    profile: ThreatProfile,
    defenderPos: THREE.Vector3,
    elapsed: number,
    dt: number,
    setAttitude: (mesh: THREE.Object3D, dir: THREE.Vector3, axis: "-Z" | "+Y", bank: number) => void,
    onSpent: () => void,
  ): boolean {
    const config = profile.flashChaffPrecursor;
    if (!config) return false;

    let state = flashveilStates.get(missileMesh);
    if (!state) {
      state = {
        stage: "approach",
        stageStartedAt: elapsed,
        flashesFired: 0,
        anchorPos: new THREE.Vector3(),
        standoffDir: new THREE.Vector3(0, 0, -1),
        followUpSpawned: false,
      };
      flashveilStates.set(missileMesh, state);
    }

    const rig = missileMesh.userData.flashveilRig as FlashveilRig | undefined;
    const dist = missileMesh.position.distanceTo(defenderPos);

    if (state.stage === "approach") {
      if (dist <= config.triggerRange) {
        state.stage = "ascent";
        state.stageStartedAt = elapsed;
        state.standoffDir
          .copy(missileMesh.position)
          .sub(defenderPos)
          .setY(0);
        if (state.standoffDir.lengthSq() < 1) state.standoffDir.set(0, 0, -1);
        state.standoffDir.normalize();
        state.anchorPos
          .copy(defenderPos)
          .addScaledVector(state.standoffDir, config.standoffRange);
        state.anchorPos.y = config.ascentAltitude;
        flashveilStage = "ascent";
        options.onLog?.("P-98 FLASHVEIL / PRECURSOR POP-UP & AIRBRAKE DEPLOY INITIATED");
      } else {
        return false;
      }
    }

    if (state.stage === "ascent") {
      const targetPos = state.anchorPos;
      const toTarget = _tmpVec.copy(targetPos).sub(missileMesh.position);
      const d = toTarget.length();
      if (d < 4.5 || elapsed - state.stageStartedAt > 1.75) {
        state.stage = "descent";
        state.stageStartedAt = elapsed;
        state.anchorPos.copy(missileMesh.position);
        missileMesh.position.y = Math.max(missileMesh.position.y, config.ascentAltitude - 2.5);
        flashveilStage = "descent";
        options.onLog?.("P-98 FLASHVEIL / DECELERATOR PETALS FLARED — SLOW DESCENT STARTED");
      } else {
        const dir = toTarget.normalize();
        missileVelocity.copy(dir).multiplyScalar(17.5);
        missileMesh.position.addScaledVector(missileVelocity, dt);
        setAttitude(missileMesh, dir, "-Z", 0);
        // Begin opening airbrakes subtly near peak
        if (rig) {
          const open = THREE.MathUtils.clamp((elapsed - state.stageStartedAt) * 0.45, 0, 0.35);
          for (const pivot of rig.airbrakePivots) {
            pivot.rotation.x = THREE.MathUtils.lerp(Math.PI * 0.5 - 0.08, Math.PI * 0.5 - 1.18, open);
          }
        }
        return true;
      }
    }

    if (state.stage === "descent") {
      const descentAge = elapsed - state.stageStartedAt;
      // Full flared aerobraking petals
      if (rig) {
        const open = THREE.MathUtils.smoothstep(descentAge, 0, 0.38);
        for (const pivot of rig.airbrakePivots) {
          pivot.rotation.x = THREE.MathUtils.lerp(Math.PI * 0.5 - 0.08, Math.PI * 0.5 - 1.18, open);
        }
      }

      // Gentle drift toward standoff while slowly dropping downward
      const driftVel = _tmpVec
        .copy(state.standoffDir)
        .multiplyScalar(-1.6)
        .setY(-config.descentSpeed);
      missileVelocity.copy(driftVel);
      missileMesh.position.addScaledVector(missileVelocity, dt);
      missileMesh.position.y = Math.max(3.2, missileMesh.position.y);

      // Pitch nose steeply downward slightly as if parachute/airbrake suspended
      const lookDir = _tmpVec2.set(
        -state.standoffDir.x * 0.32,
        -0.94,
        -state.standoffDir.z * 0.32,
      ).normalize();
      setAttitude(missileMesh, lookDir, "-Z", descentAge * 0.9);

      // Subtle charge-ring glow telegraphing next flash
      if (rig) {
        for (let idx = 0; idx < rig.flashRings.length; idx++) {
          const mat = rig.flashRings[idx].material as THREE.MeshStandardMaterial;
          if (idx < state.flashesFired) {
            mat.emissive.setHex(0x28323c);
            mat.emissiveIntensity = 0.05;
          } else if (idx === state.flashesFired) {
            const nextAt = config.flashTimes[idx] ?? 99;
            const charge = THREE.MathUtils.clamp(1 - (nextAt - descentAge) / 0.55, 0.15, 1);
            mat.emissive.setHex(0xffffff);
            mat.emissiveIntensity = 0.6 + charge * 2.2;
          }
        }
      }

      // Trigger the 3 timed flashes!
      while (
        state.flashesFired < config.flashTimes.length &&
        descentAge >= config.flashTimes[state.flashesFired]
      ) {
        const flashNum = state.flashesFired + 1;
        spawnFlashAirburst(missileMesh.position.clone(), flashNum, config);
        state.flashesFired++;
        ciwsBlindUntil = Math.max(ciwsBlindUntil, elapsed + config.ciwsBlindSeconds);
        radarVeilUntil = Math.max(radarVeilUntil, elapsed + config.dustDurationSeconds);
        radarVeilPenalty = Math.max(radarVeilPenalty, config.radarPenalty);
        radarVeilCenter.copy(missileMesh.position);

        if (
          flashNum === 3 &&
          autoFollowUpEnabled &&
          !state.followUpSpawned &&
          config.followUpCount &&
          config.followUpType
        ) {
          state.followUpSpawned = true;
          const spawnCenter = defenderPos
            .clone()
            .addScaledVector(state.standoffDir, 225);
          spawnCenter.y = 4.6;
          options.onSpawnFollowUpWave?.(config.followUpCount, config.followUpType, spawnCenter);
        }
      }

      // Spent carrier splashes harmlessly into the sea after Flash #3 + 1.1s
      const lastFlashAt = config.flashTimes[config.flashTimes.length - 1] ?? 2.45;
      if (descentAge > lastFlashAt + 1.15 || missileMesh.position.y <= 3.4) {
        state.stage = "spent";
        flashveilStage = "spent";
        options.onSplash?.(new THREE.Vector3(missileMesh.position.x, 0.2, missileMesh.position.z));
        options.onLog?.("P-98 FLASHVEIL / CARRIER SPENT — HARMLESS SEA SPLASH (0 HULL DMG)");
        onSpent();
      }
      return true;
    }

    return true;
  }

  /**
   * Drives the radial RCS thruster plume meshes matching the opposing direction
   * of `lateralAccelWorld`, with crisp Mach-diamond oscillation and lateral
   * WebGPU GPU exhaust particles.
   */
  function applyRcsPlumes(
    missileMesh: THREE.Object3D,
    rig: RcsMissileRig | undefined,
    lateralAccelWorld: THREE.Vector3,
    strength: number,
    elapsed: number,
    dt: number,
    isInterceptor: boolean,
  ) {
    if (!rig) return;
    if (strength <= 0.04 || lateralAccelWorld.lengthSq() < 1e-4) {
      for (const thruster of rig.thrusters) {
        thruster.intensity = THREE.MathUtils.lerp(thruster.intensity, 0, Math.min(1, dt * 16));
        thruster.plumeGroup.visible = thruster.intensity > 0.05;
        if (thruster.plumeGroup.visible) {
          const s = 0.35 + thruster.intensity * 0.9;
          thruster.plumeGroup.scale.set(0.75 + thruster.intensity * 0.3, s, 0.75 + thruster.intensity * 0.3);
        }
      }
      return;
    }

    missileMesh.getWorldQuaternion(_tmpQuatInv).invert();
    // To accelerate along +lateralAccelWorld, the thruster fires exhaust along -lateralAccelWorld!
    const exhaustLocal = _tmpVec3
      .copy(lateralAccelWorld)
      .normalize()
      .multiplyScalar(-1)
      .applyQuaternion(_tmpQuatInv);

    let firedAny = false;
    let emitPosWorld: THREE.Vector3 | null = null;
    let emitDirWorld: THREE.Vector3 | null = null;

    for (const thruster of rig.thrusters) {
      const alignment = thruster.dirLocal.dot(exhaustLocal);
      const targetIntensity = alignment > 0.38 ? THREE.MathUtils.clamp((alignment - 0.25) * 1.45 * strength, 0, 1.35) : 0;
      thruster.intensity = THREE.MathUtils.lerp(thruster.intensity, targetIntensity, Math.min(1, dt * 22));
      const flicker = 0.88 + Math.sin(elapsed * 58 + thruster.nozzlePosLocal.x * 13) * 0.14;
      thruster.plumeGroup.visible = thruster.intensity > 0.08;
      if (thruster.plumeGroup.visible) {
        firedAny = true;
        const lengthScale = (0.45 + thruster.intensity * 1.25) * flicker;
        const widthScale = 0.75 + thruster.intensity * 0.38;
        thruster.plumeGroup.scale.set(widthScale, lengthScale, widthScale);
        (thruster.coreMesh.material as THREE.MeshBasicMaterial).opacity = Math.min(0.95, 0.55 + thruster.intensity * 0.35);
        (thruster.outerMesh.material as THREE.MeshBasicMaterial).opacity = Math.min(0.68, 0.25 + thruster.intensity * 0.35);
        (thruster.shockMesh.material as THREE.MeshBasicMaterial).opacity = Math.min(0.9, 0.45 + thruster.intensity * 0.4);
        if (!emitPosWorld && targetIntensity > 0.35) {
          emitPosWorld = thruster.nozzlePosLocal.clone().applyMatrix4(missileMesh.matrixWorld);
          emitDirWorld = thruster.dirLocal.clone().applyQuaternion(missileMesh.quaternion).normalize();
        }
      }
    }

    if (firedAny && emitPosWorld && emitDirWorld) {
      triggerRcsLight(emitPosWorld, rig.plumeColor, isInterceptor ? 18 : 22);
      if (Math.random() < (isInterceptor ? 0.55 : 0.65)) {
        options.onEmitGpuParticles?.(
          emitPosWorld,
          "flare",
          isInterceptor ? 6 : 8,
          0.72,
          emitDirWorld.clone().multiplyScalar(14),
        );
      }
    }
  }

  /**
   * Computes P-105 Sidestep's 25G+ terminal aerospace DACS lateral divert
   * acceleration & animates its 8-nozzle RCS plumes.
   */
  function updateP105Rcs(
    missileMesh: THREE.Group,
    missileVelocity: THREE.Vector3,
    profile: ThreatProfile,
    defenderPos: THREE.Vector3,
    interceptorPositions: readonly THREE.Vector3[],
    elapsed: number,
    dt: number,
  ): { lateralAccel: THREE.Vector3; jinkActive: boolean; jinkIntensity: number } {
    const cfg = profile.rcsManeuver;
    const out = new THREE.Vector3();
    if (!cfg) return { lateralAccel: out, jinkActive: false, jinkIntensity: 0 };

    let state = p105States.get(missileMesh);
    if (!state) {
      state = {
        burstUntil: -1,
        cooldownUntil: 0,
        burstDirWorld: new THREE.Vector3(1, 0, 0),
        lastJinkSign: 1,
        jinkActive: false,
        jinkIntensity: 0,
        totalBursts: 0,
      };
      p105States.set(missileMesh, state);
    }

    const range = missileMesh.position.distanceTo(defenderPos);
    let nearestIntDist = Number.POSITIVE_INFINITY;
    let nearestIntPos: THREE.Vector3 | null = null;
    for (const ip of interceptorPositions) {
      const d = ip.distanceTo(missileMesh.position);
      if (d < nearestIntDist) {
        nearestIntDist = d;
        nearestIntPos = ip;
      }
    }

    const triggered =
      elapsed >= state.cooldownUntil &&
      (nearestIntDist < cfg.evadeInterceptorRange || range < cfg.terminalTriggerRange);

    if (triggered && elapsed >= state.burstUntil) {
      state.burstUntil = elapsed + cfg.burstDurationSeconds;
      state.cooldownUntil = state.burstUntil + cfg.cooldownSeconds;
      state.totalBursts++;
      p105RcsBursts++;
      state.lastJinkSign *= -1;

      const forward = _tmpVec.copy(missileVelocity).normalize();
      const side = _tmpVec2.crossVectors(forward, _up);
      if (side.lengthSq() < 0.01) side.set(1, 0, 0);
      side.normalize();

      if (nearestIntPos && nearestIntDist < cfg.evadeInterceptorRange) {
        // Orthogonal escape away from closest inbound interceptor
        const fromInt = missileMesh.position.clone().sub(nearestIntPos);
        fromInt.addScaledVector(forward, -fromInt.dot(forward));
        if (fromInt.lengthSq() < 0.01) fromInt.copy(side).multiplyScalar(state.lastJinkSign);
        fromInt.normalize();
        // Mix in corkscrew lift so missile doesn't dive below deck
        if (missileMesh.position.y < 3.5 && fromInt.y < 0) fromInt.y = Math.abs(fromInt.y) * 0.5 + 0.25;
        state.burstDirWorld.copy(fromInt).normalize();
        options.onLog?.(
          `P-105 SIDESTEP RCS EVASIVE BURST #${state.totalBursts} / ${cfg.lateralAccelG}G LATERAL DIVERT vs SAM (${nearestIntDist.toFixed(0)}u)`,
        );
      } else {
        // Alternating high-G terminal sidestep + slight vertical snap
        const vert = Math.sin(state.totalBursts * 1.9) * 0.28;
        state.burstDirWorld
          .copy(side)
          .multiplyScalar(state.lastJinkSign)
          .addScaledVector(_up, missileMesh.position.y < 4.5 ? Math.max(0.18, vert) : vert)
          .normalize();
        if (state.totalBursts <= 3 || state.totalBursts % 3 === 0) {
          options.onLog?.(
            `P-105 SIDESTEP TERMINAL RCS JINK #${state.totalBursts} / ${cfg.lateralAccelG}G SIDESTEP`,
          );
        }
      }
    }

    const active = elapsed < state.burstUntil;
    state.jinkActive = active;
    state.jinkIntensity = active ? 1.0 : THREE.MathUtils.lerp(state.jinkIntensity, 0, Math.min(1, dt * 6));
    if (active) {
      out.copy(state.burstDirWorld).multiplyScalar(cfg.lateralAccelG * 0.52);
    }

    const rig = missileMesh.userData.rcsRig as RcsMissileRig | undefined;
    applyRcsPlumes(missileMesh, rig, out, state.jinkIntensity, elapsed, dt, false);
    missileMesh.userData.rcsJinkActive = active;
    missileMesh.userData.rcsJinkIntensity = state.jinkIntensity;
    return { lateralAccel: out, jinkActive: active, jinkIntensity: state.jinkIntensity };
  }

  /**
   * Drives RIM-165 Sidethrust's forward 4-way PIF-PAF lateral RCS thrusters
   * for both rapid 90° post-VLS pitch-over and extreme terminal divert
   * corrections against high-G maneuvering targets like P-105 Sidestep.
   */
  function updateRim165Rcs(
    interceptorMesh: THREE.Group,
    desiredDir: THREE.Vector3,
    currentDir: THREE.Vector3,
    age: number,
    targetJinking: boolean,
    elapsed: number,
    dt: number,
  ): { lateralDivert: THREE.Vector3; rcsActive: boolean } {
    const angle = currentDir.angleTo(desiredDir);
    const pitchOver = age < 0.85 && angle > 0.08;
    const terminalCorrect = angle > 0.055 || targetJinking;
    const out = new THREE.Vector3();
    let strength = 0;

    if (pitchOver || terminalCorrect) {
      // Pure orthogonal component of desiredDir relative to currentDir
      out.copy(desiredDir).addScaledVector(currentDir, -desiredDir.dot(currentDir));
      if (out.lengthSq() > 1e-4) {
        out.normalize();
        strength = pitchOver
          ? THREE.MathUtils.clamp(angle * 2.2, 0.55, 1.35)
          : THREE.MathUtils.clamp(angle * 3.8 + (targetJinking ? 0.55 : 0), 0.35, 1.35);
        out.multiplyScalar(strength * 14.5);
        const nowBurst = interceptorMesh.userData.lastRcsBurstCountedAt as number | undefined;
        if (nowBurst === undefined || elapsed - nowBurst > 0.55) {
          interceptorMesh.userData.lastRcsBurstCountedAt = elapsed;
          rim165RcsBursts++;
        }
      }
    }

    const rig = interceptorMesh.userData.rcsRig as RcsMissileRig | undefined;
    applyRcsPlumes(interceptorMesh, rig, out, strength, elapsed, dt, true);
    return { lateralDivert: out, rcsActive: strength > 0.15 };
  }

  function recordRim165Intercept() {
    rim165Intercepts++;
  }

  function isCiwsBlinded(elapsed: number): boolean {
    return elapsed < ciwsBlindUntil;
  }

  function radarDegradationFor(worldPos: THREE.Vector3, elapsed: number): number {
    if (elapsed >= radarVeilUntil) return 0;
    const remain = THREE.MathUtils.clamp((radarVeilUntil - elapsed) / 18, 0, 1);
    const dist = worldPos.distanceTo(radarVeilCenter);
    // Broad sector veil around the metallic dust curtain
    const spatial = dist < 130 ? 1 : dist < 240 ? THREE.MathUtils.lerp(1, 0.35, (dist - 130) / 110) : 0.18;
    return radarVeilPenalty * remain * spatial;
  }

  function updateEffects(dt: number, cameraPos: THREE.Vector3) {
    // Decay optical screen dazzle quickly so it feels sharp, not washed out
    dazzleIntensity = Math.max(0, dazzleIntensity - dt * 1.15);

    // Update capped RCS lights
    for (const slot of rcsLights) {
      if (slot.life > 0) {
        slot.life -= dt;
        slot.light.intensity *= Math.max(0, 1 - dt * 10);
        if (slot.life <= 0) {
          slot.light.visible = false;
          slot.light.intensity = 0;
        }
      }
    }

    // Update Flashveil airburst cores & shock rings
    for (let i = flashBursts.length - 1; i >= 0; i--) {
      const fx = flashBursts[i];
      fx.age += dt;
      const t = fx.age / fx.maxAge;
      if (t >= 1) {
        scene.remove(fx.core, fx.ring, fx.light);
        (fx.core.material as THREE.Material).dispose();
        (fx.ring.material as THREE.Material).dispose();
        flashBursts.splice(i, 1);
        continue;
      }
      const ease = 1 - Math.pow(1 - t, 3);
      fx.core.scale.setScalar(2.4 + ease * fx.maxRadius * 0.65);
      (fx.core.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.62 * Math.pow(1 - t, 2.2));
      fx.ring.scale.setScalar(2.2 + ease * fx.maxRadius * 3.1);
      (fx.ring.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.72 * (1 - t));
      fx.light.intensity = 88 * Math.pow(1 - t, 2.6);
    }

    // Update billowing metallic dust puffs (always billboarded + subtle glitter shimmer)
    for (let i = dustPuffs.length - 1; i >= 0; i--) {
      const p = dustPuffs[i];
      p.age += dt;
      if (p.age >= p.maxAge) {
        scene.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        dustPuffs.splice(i, 1);
        continue;
      }
      const t = p.age / p.maxAge;
      p.velocity.multiplyScalar(Math.max(0.2, 1 - dt * 1.15));
      p.velocity.y -= 0.08 * dt;
      p.mesh.position.addScaledVector(p.velocity, dt);
      if (p.mesh.position.y < 1.8) p.mesh.position.y = 1.8;
      p.mesh.lookAt(cameraPos);
      const grow = THREE.MathUtils.smoothstep(p.age, 0, 1.3);
      const scale = p.baseScale * (0.45 + grow * 0.75 + t * 0.35);
      p.mesh.scale.setScalar(scale);
      const fadeIn = THREE.MathUtils.clamp(p.age / 0.25, 0, 1);
      const fadeOut = 1 - THREE.MathUtils.smoothstep(t, 0.62, 1.0);
      const shimmer = 0.88 + Math.sin(p.age * 9.5 + p.phase) * 0.12;
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = fadeIn * fadeOut * 0.42 * shimmer;
    }
  }

  function getTelemetry(elapsed: number): SpeculativeTelemetry {
    return {
      flashveilFlashes,
      flashveilStage,
      flashveilDustClouds: dustPuffs.length,
      flashveilCiwsBlinded: isCiwsBlinded(elapsed),
      flashveilRadarVeilActive: elapsed < radarVeilUntil,
      p105RcsBursts,
      rim165RcsBursts,
      rim165Intercepts,
      dazzleIntensity,
    };
  }

  function reset() {
    for (const fx of flashBursts) {
      scene.remove(fx.core, fx.ring, fx.light);
      (fx.core.material as THREE.Material).dispose();
      (fx.ring.material as THREE.Material).dispose();
    }
    flashBursts.length = 0;
    for (const p of dustPuffs) {
      scene.remove(p.mesh);
      (p.mesh.material as THREE.Material).dispose();
    }
    dustPuffs.length = 0;
    for (const slot of rcsLights) {
      slot.life = 0;
      slot.light.visible = false;
      slot.light.intensity = 0;
    }
    flashveilFlashes = 0;
    flashveilStage = "idle";
    p105RcsBursts = 0;
    rim165RcsBursts = 0;
    rim165Intercepts = 0;
    ciwsBlindUntil = -1;
    radarVeilUntil = -1;
    radarVeilPenalty = 0;
    dazzleIntensity = 0;
  }

  function dispose() {
    reset();
    for (const slot of rcsLights) scene.remove(slot.light);
    flashSphereGeom.dispose();
    shockRingGeom.dispose();
    dustPlaneGeom.dispose();
    dustTexture?.dispose();
  }

  return {
    setAutoFollowUp,
    updateFlashveil,
    updateP105Rcs,
    updateRim165Rcs,
    recordRim165Intercept,
    isCiwsBlinded,
    radarDegradationFor,
    getDazzleIntensity: () => dazzleIntensity,
    updateEffects,
    getTelemetry,
    reset,
    dispose,
  };
}
