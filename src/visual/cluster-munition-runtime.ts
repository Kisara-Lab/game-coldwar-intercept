import * as THREE from "three";
import type { ClusterCarrierRig } from "../threats/p95-hailstorm.js";

export type ClusterStage =
  | "idle"
  | "approach-rcs"
  | "fairing-jettison"
  | "submunition-spread"
  | "jet-barrage"
  | "complete";

export interface ClusterDispenseConfig {
  dispenseRange: number;
  submunitionCount: number;
  efpCount: number;
  antiRadarCount: number;
  waves: number;
  waveIntervalSeconds: number;
  jetTriggerAltitude: number;
  hullDamagePerDirectCluster: number;
}

export interface ClusterSubmunitionImpact {
  worldPoint: THREE.Vector3;
  localPoint: THREE.Vector3;
  kind: "efp" | "anti-radar";
  hitShip: boolean;
  hullDamage: number;
}

export interface ClusterMunitionRuntimeOptions {
  scene: THREE.Scene;
  getTargetShip: () => THREE.Group;
  getEcmOffsetFactor: () => number;
  canCiwsFire: () => boolean;
  onCiwsFire: (targetPos: THREE.Vector3) => void;
  onCiwsAirburst: (pos: THREE.Vector3) => void;
  onOceanSplash: (pos: THREE.Vector3, energy: number) => void;
  onExplosion: (pos: THREE.Vector3) => void;
  onSubmunitionImpact: (event: ClusterSubmunitionImpact) => void;
  onEmitGpuParticles?: (
    worldPos: THREE.Vector3,
    kind: "debris" | "spray" | "flare",
    count: number,
    energy: number,
  ) => void;
  onLog?: (message: string) => void;
}

interface TumblingPetal {
  mesh: THREE.Object3D;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  age: number;
  maxAge: number;
}

interface FlyingSubmunition {
  group: THREE.Group;
  fins: THREE.Mesh[];
  kind: "efp" | "anti-radar";
  age: number;
  flightDuration: number;
  startPos: THREE.Vector3;
  ejectVel: THREE.Vector3;
  targetLocal: THREE.Vector3;
  hitShip: boolean;
  triggerAlt: number;
  intercepted: boolean;
  detonated: boolean;
  ciwsAssignedAt: number;
  trailLine: THREE.Line;
  trailPoints: THREE.Vector3[];
}

interface ActiveJetBeam {
  group: THREE.Group;
  core: THREE.Mesh;
  sheath: THREE.Mesh;
  flash: THREE.Mesh;
  light: THREE.PointLight | null;
  age: number;
  maxAge: number;
}

interface ActiveEmpRing {
  ring: THREE.Mesh;
  age: number;
  maxAge: number;
}

interface ActiveFlashRing {
  mesh: THREE.Mesh;
  age: number;
  maxAge: number;
  expandRate: number;
}

interface ActiveBusEngagement {
  carrier: THREE.Group;
  rig: ClusterCarrierRig | undefined;
  config: ClusterDispenseConfig;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
  wavesEmitted: number;
  nextWaveAt: number;
  busCrashed: boolean;
  ecmOffset: THREE.Vector3;
  hullDamageRemaining: number;
  ciwsKills: number;
  ciwsCap: number;
  ciwsCooldown: number;
  submunitions: FlyingSubmunition[];
}

function hash1(n: number) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

export class ClusterMunitionRuntime {
  private readonly engagements: ActiveBusEngagement[] = [];
  private readonly petals: TumblingPetal[] = [];
  private readonly jets: ActiveJetBeam[] = [];
  private readonly empRings: ActiveEmpRing[] = [];
  private readonly flashRings: ActiveFlashRing[] = [];

  private stage: ClusterStage = "idle";
  private totalCiwsKills = 0;
  private totalSubmunitionsImpacted = 0;
  private totalJetsFired = 0;
  private activeShowcasePos = new THREE.Vector3();
  private hasShowcase = false;
  private activeJetLights = 0;

  private readonly subBodyGeo = new THREE.CylinderGeometry(0.18, 0.2, 1.05, 8);
  private readonly subCapGeo = new THREE.ConeGeometry(0.18, 0.34, 8);
  private readonly subFinGeo = new THREE.BoxGeometry(0.05, 0.42, 0.38);
  private readonly efpMat = new THREE.MeshBasicMaterial({ color: 0xd08344 });
  private readonly radarMat = new THREE.MeshBasicMaterial({ color: 0xd93c30 });
  private readonly subBodyMat = new THREE.MeshStandardMaterial({ color: 0x3b4245, metalness: 0.6, roughness: 0.4 });

  constructor(private readonly opts: ClusterMunitionRuntimeOptions) {
    this.subBodyGeo.rotateX(Math.PI / 2);
    this.subCapGeo.rotateX(-Math.PI / 2);
    this.subFinGeo.translate(0, 0.21, 0);
  }

  getStage(): ClusterStage {
    return this.stage;
  }

  getActiveSubmunitionCount(): number {
    return this.engagements.reduce(
      (sum, e) => sum + e.submunitions.filter((s) => !s.detonated && !s.intercepted).length,
      0,
    );
  }

  getActiveJetCount(): number {
    return this.jets.length;
  }

  getCiwsKills(): number {
    return this.totalCiwsKills;
  }

  getTotalImpacts(): number {
    return this.totalSubmunitionsImpacted;
  }

  getTotalJetsFired(): number {
    return this.totalJetsFired;
  }

  getActiveShowcaseFocus(): THREE.Vector3 | null {
    if (!this.hasShowcase) return null;
    return this.activeShowcasePos.clone();
  }

  /**
   * Drives RCS cold-gas attitude micro-thruster puffs on the carrier nose during pop-up climb.
   */
  updateCarrierApproach(carrier: THREE.Group, popUpActive: boolean, time: number) {
    const rig = carrier.userData.clusterRig as ClusterCarrierRig | undefined;
    if (!rig) return;
    if (popUpActive && this.stage === "idle") {
      this.stage = "approach-rcs";
    }
    rig.rcsPuffs.forEach((puff, idx) => {
      if (!popUpActive) {
        puff.visible = false;
        return;
      }
      const pulse = Math.sin(time * 22 + idx * 1.7);
      puff.visible = pulse > -0.15;
      if (puff.visible) {
        const s = 0.8 + (pulse + 0.15) * 0.7;
        puff.scale.set(s * 0.8, 0.85 + Math.abs(pulse) * 0.8, s * 0.8);
      }
    });
  }

  /**
   * Triggers Stage 3: explosive-bolt 4-petal fairing jettison exposing the 3-tier honeycomb bay.
   * Subsequent waves dispense over the next ~0.5s.
   */
  triggerDispense(
    carrier: THREE.Group,
    worldPos: THREE.Vector3,
    worldVel: THREE.Vector3,
    config: ClusterDispenseConfig,
  ) {
    const rig = carrier.userData.clusterRig as ClusterCarrierRig | undefined;
    this.stage = "fairing-jettison";
    this.hasShowcase = true;
    this.activeShowcasePos.copy(worldPos);

    // Silence nose RCS puffs once fairing pops.
    if (rig) {
      for (const p of rig.rcsPuffs) p.visible = false;
    }

    // Explosive-bolt separation flash & radial smoke ring.
    const boltRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.4, 0.32, 8, 28),
      new THREE.MeshBasicMaterial({
        color: 0xffe49e,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    boltRing.position.copy(worldPos);
    boltRing.quaternion.copy(carrier.quaternion);
    this.opts.scene.add(boltRing);
    this.flashRings.push({ mesh: boltRing, age: 0, maxAge: 0.55, expandRate: 14 });
    this.opts.onEmitGpuParticles?.(worldPos.clone(), "flare", 140, 2.8);

    // Detach & tumble all 4 fairing petals outward into world space!
    if (rig) {
      carrier.updateMatrixWorld(true);
      rig.fairingPetals.forEach((pRig, idx) => {
        const petalWorldPos = new THREE.Vector3();
        const petalWorldQuat = new THREE.Quaternion();
        pRig.object.getWorldPosition(petalWorldPos);
        pRig.object.getWorldQuaternion(petalWorldQuat);

        // Clone into world space so the original missile model can reset cleanly if reused.
        const clone = pRig.object.clone(true);
        clone.position.copy(petalWorldPos);
        clone.quaternion.copy(petalWorldQuat);
        pRig.object.visible = false;
        this.opts.scene.add(clone);

        const ejectWorld = pRig.ejectDir.clone().applyQuaternion(carrier.quaternion).normalize();
        const vel = worldVel.clone().multiplyScalar(0.55).addScaledVector(ejectWorld, 11.5 + idx * 0.9);
        vel.y += 2.2;
        this.petals.push({
          mesh: clone,
          vel,
          angVel: new THREE.Vector3(
            (idx % 2 ? 1 : -1) * 4.2,
            (idx < 2 ? -1 : 1) * 3.1,
            (idx % 2 ? -1 : 1) * 5.0,
          ),
          age: 0,
          maxAge: 3.8,
        });
      });
    }

    // Soft-kill offset from ECM / SRBOC chaff decoys.
    const ecmStrength = THREE.MathUtils.clamp(this.opts.getEcmOffsetFactor(), 0, 1);
    const ecmOffset = new THREE.Vector3(
      ecmStrength * 14 * (hash1(worldPos.x * 0.13) > 0.5 ? 1 : -1),
      0,
      ecmStrength * 9 * (hash1(worldPos.z * 0.17) > 0.5 ? 1 : -1),
    );

    const eng: ActiveBusEngagement = {
      carrier,
      rig,
      config,
      position: worldPos.clone(),
      velocity: worldVel.clone(),
      age: 0,
      wavesEmitted: 0,
      nextWaveAt: 0.32, // clear beat after fairing jettison so players SEE the exposed 42-cell honeycomb bay!
      busCrashed: false,
      ecmOffset,
      hullDamageRemaining: config.hullDamagePerDirectCluster,
      ciwsKills: 0,
      ciwsCap: 4 + Math.floor(hash1(worldPos.x + worldPos.z) * 5), // 4–8 CIWS kills!
      ciwsCooldown: 0.08,
      submunitions: [],
    };
    this.engagements.push(eng);

    this.opts.onLog?.(
      `P-95 HAILSTORM FAIRING JETTISON / ${config.submunitionCount} SUBMUNITIONS ARMED${ecmStrength > 0.15 ? " / ECM DISPERSION" : ""}`,
    );
  }

  private spawnWave(eng: ActiveBusEngagement, waveIndex: number) {
    const ship = this.opts.getTargetShip();
    const hullLen = Number(ship.userData.hullLength ?? 60);
    const hullBeam = Number(ship.userData.hullBeam ?? 8);
    const perWave = Math.ceil(eng.config.submunitionCount / eng.config.waves);
    const startIdx = waveIndex * perWave;
    const endIdx = Math.min(eng.config.submunitionCount, startIdx + perWave);

    this.stage = "submunition-spread";

    // Radial ejection smoke burst around carrier bay.
    const burst = new THREE.Mesh(
      new THREE.TorusGeometry(0.9, 0.24, 6, 20),
      new THREE.MeshBasicMaterial({
        color: 0xdce6eb,
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
      }),
    );
    burst.position.copy(eng.position);
    burst.quaternion.copy(eng.carrier.quaternion);
    this.opts.scene.add(burst);
    this.flashRings.push({ mesh: burst, age: 0, maxAge: 0.45, expandRate: 11 });

    for (let i = startIdx; i < endIdx; i++) {
      const baySub = eng.rig?.baySubmunitions[i];
      if (baySub) baySub.object.visible = false;

      const kind: "efp" | "anti-radar" = baySub?.kind ?? (i % 3 === 0 ? "anti-radar" : "efp");
      const angle = (i / Math.max(1, endIdx - startIdx)) * Math.PI * 2 + waveIndex * 0.45;
      const radialLocal = baySub?.radialDir?.clone() ?? new THREE.Vector3(Math.cos(angle), Math.sin(angle), 0);
      const radialWorld = radialLocal.clone().applyQuaternion(eng.carrier.quaternion).normalize();

      // Build 3D submunition with 4 unfolding stabilizer fins.
      const subGroup = new THREE.Group();
      const body = new THREE.Mesh(this.subBodyGeo, this.subBodyMat);
      const cap = new THREE.Mesh(this.subCapGeo, kind === "efp" ? this.efpMat : this.radarMat);
      cap.position.z = -0.6;
      subGroup.add(body, cap);

      const fins: THREE.Mesh[] = [];
      for (let f = 0; f < 4; f++) {
        const fin = new THREE.Mesh(this.subFinGeo, this.subBodyMat);
        fin.position.z = 0.42;
        fin.rotation.z = f * Math.PI * 0.5;
        fin.rotation.x = 0; // folded flat along body at launch, unfolds to ~72°!
        subGroup.add(fin);
        fins.push(fin);
      }

      subGroup.position.copy(eng.position).addScaledVector(radialWorld, 0.9);
      this.opts.scene.add(subGroup);

      // Assign dispersion target along warship deck/superstructure (with ~22% dramatic water near-misses!).
      const hitShip = hash1(i * 4.71 + waveIndex * 2.13) > 0.22;
      let tx = (hash1(i * 7.13 + 1.3) - 0.5) * hullLen * 0.94;
      let tz = (hash1(i * 3.89 + 5.7) - 0.5) * hullBeam * 1.1;
      let ty = kind === "anti-radar" ? 11.5 + hash1(i * 2.3) * 10 : 6.4 + hash1(i * 6.1) * 7.5;
      if (!hitShip) {
        tx = (hash1(i * 9.3) - 0.5) * hullLen * 1.35;
        tz = (i % 2 === 0 ? 1 : -1) * (hullBeam * 0.9 + 5 + hash1(i * 5.2) * 14);
        ty = 0.35;
      }
      const targetLocal = new THREE.Vector3(tx, ty, tz).add(eng.ecmOffset);

      const ejectVel = radialWorld.clone().multiplyScalar(8.5 + hash1(i * 2.7) * 5.5);
      ejectVel.y += 3.0 + (hash1(i * 5.1) - 0.3) * 4.0;
      ejectVel.addScaledVector(eng.velocity, 0.32);

      const trailPoints = [subGroup.position.clone()];
      const trailLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(trailPoints),
        new THREE.LineBasicMaterial({
          color: kind === "efp" ? 0xffa652 : 0xff6e6e,
          transparent: true,
          opacity: 0.42,
        }),
      );
      this.opts.scene.add(trailLine);

      eng.submunitions.push({
        group: subGroup,
        fins,
        kind,
        age: 0,
        flightDuration: 1.55 + waveIndex * 0.28 + hash1(i * 8.4) * 0.45,
        startPos: subGroup.position.clone(),
        ejectVel,
        targetLocal,
        hitShip,
        triggerAlt: kind === "anti-radar" ? 18 + hash1(i * 3.1) * 7 : eng.config.jetTriggerAltitude + hash1(i * 4.3) * 6,
        intercepted: false,
        detonated: false,
        ciwsAssignedAt: -1,
        trailLine,
        trailPoints,
      });
    }
  }

  private spawnEfpJet(burstPos: THREE.Vector3, impactPos: THREE.Vector3, hitShip: boolean) {
    this.stage = "jet-barrage";
    this.totalJetsFired++;

    const delta = impactPos.clone().sub(burstPos);
    const len = Math.max(2, delta.length());
    const dir = delta.clone().normalize();
    const mid = burstPos.clone().add(impactPos).multiplyScalar(0.5);

    const g = new THREE.Group();
    g.position.copy(mid);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);

    const core = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.06, len, 6),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const sheath = new THREE.Mesh(
      new THREE.CylinderGeometry(0.36, 0.18, len, 8),
      new THREE.MeshBasicMaterial({
        color: 0xff8228,
        transparent: true,
        opacity: 0.68,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const flash = new THREE.Mesh(
      new THREE.SphereGeometry(0.55, 8, 6),
      new THREE.MeshBasicMaterial({
        color: 0xffd284,
        transparent: true,
        opacity: 0.58,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    flash.position.y = -len * 0.5;

    let light: THREE.PointLight | null = null;
    if (this.activeJetLights < 2) {
      this.activeJetLights++;
      light = new THREE.PointLight(0xff842c, 6.5, 32, 1.5);
      light.position.y = -len * 0.45;
      g.add(light);
    }
    g.add(core, sheath, flash);
    this.opts.scene.add(g);
    this.jets.push({ group: g, core, sheath, flash, light, age: 0, maxAge: 0.72 });

    if (hitShip) {
      this.opts.onEmitGpuParticles?.(impactPos.clone(), "debris", 70, 3.6);
      this.opts.onEmitGpuParticles?.(impactPos.clone(), "flare", 45, 2.4);
    } else {
      this.opts.onOceanSplash(impactPos.clone(), 0.75);
    }
  }

  private spawnEmpBurst(pos: THREE.Vector3) {
    this.stage = "jet-barrage";
    this.totalJetsFired++;
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.2, 0.24, 6, 20),
      new THREE.MeshBasicMaterial({
        color: 0x7ceeff,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    ring.position.copy(pos);
    ring.rotation.x = Math.PI / 2;
    this.opts.scene.add(ring);
    this.empRings.push({ ring, age: 0, maxAge: 0.5 });
    this.opts.onEmitGpuParticles?.(pos.clone(), "flare", 55, 2.6);
  }

  update(dt: number) {
    const safeDt = Math.max(0, Math.min(0.08, dt));
    if (safeDt <= 0) return;

    const ship = this.opts.getTargetShip();
    ship.updateMatrixWorld(true);

    // 1. Update jettisoned tumbling fairing petals
    for (let i = this.petals.length - 1; i >= 0; i--) {
      const p = this.petals[i];
      p.age += safeDt;
      p.vel.y -= 9.8 * safeDt;
      p.mesh.position.addScaledVector(p.vel, safeDt);
      p.mesh.rotation.x += p.angVel.x * safeDt;
      p.mesh.rotation.y += p.angVel.y * safeDt;
      p.mesh.rotation.z += p.angVel.z * safeDt;
      if (p.mesh.position.y <= 0.1 || p.age >= p.maxAge) {
        if (p.mesh.position.y <= 0.1) this.opts.onOceanSplash(p.mesh.position.clone().setY(0.1), 0.6);
        this.opts.scene.remove(p.mesh);
        this.petals.splice(i, 1);
      }
    }

    // 2. Update active carrier buses & their 42 submunitions
    for (let ei = this.engagements.length - 1; ei >= 0; ei--) {
      const eng = this.engagements[ei];
      eng.age += safeDt;

      // Empty carrier bus continues flying forward then tumbles into the ocean!
      if (!eng.busCrashed) {
        eng.velocity.y -= 7.5 * safeDt;
        eng.position.addScaledVector(eng.velocity, safeDt);
        eng.carrier.position.copy(eng.position);
        if (eng.wavesEmitted >= eng.config.waves) {
          eng.carrier.rotation.x += 1.9 * safeDt;
          eng.carrier.rotation.z += 2.6 * safeDt;
        }
        if (eng.position.y <= 0.2) {
          eng.busCrashed = true;
          eng.carrier.visible = false;
          this.opts.onOceanSplash(eng.position.clone().setY(0.2), 2.1);
        }
      }

      // Emit the 3 waves from the honeycomb bay
      if (eng.wavesEmitted < eng.config.waves && eng.age >= eng.nextWaveAt) {
        this.spawnWave(eng, eng.wavesEmitted);
        eng.wavesEmitted++;
        eng.nextWaveAt = eng.age + eng.config.waveIntervalSeconds;
      }

      // CIWS rapid-fire swarm interception against incoming submunitions
      eng.ciwsCooldown -= safeDt;
      if (eng.ciwsKills < eng.ciwsCap && eng.ciwsCooldown <= 0 && this.opts.canCiwsFire()) {
        const candidate = eng.submunitions.find(
          (s) => !s.detonated && !s.intercepted && s.age > 0.28 && s.hitShip,
        );
        if (candidate) {
          candidate.intercepted = true;
          candidate.group.visible = false;
          candidate.trailLine.visible = false;
          eng.ciwsKills++;
          this.totalCiwsKills++;
          eng.ciwsCooldown = 0.095;
          this.opts.onCiwsFire(candidate.group.position.clone());
          this.opts.onCiwsAirburst(candidate.group.position.clone());
        }
      }

      // Update each flying submunition
      let activeCount = 0;
      const cloudCenter = new THREE.Vector3();
      for (const s of eng.submunitions) {
        if (s.detonated || s.intercepted) continue;
        activeCount++;
        s.age += safeDt;

        // Spring-unfold the 4 stabilizer fins over first 0.35s
        const finFrac = THREE.MathUtils.clamp(s.age / 0.35, 0, 1);
        const finAngle = finFrac * THREE.MathUtils.degToRad(74);
        for (const f of s.fins) f.rotation.x = finAngle;

        const targetWorld = ship.localToWorld(s.targetLocal.clone());
        const burstWorld = targetWorld.clone().add(new THREE.Vector3(0, s.hitShip ? s.triggerAlt * 0.55 : 5.5, 0));
        const t = THREE.MathUtils.clamp(s.age / s.flightDuration, 0, 1);
        // Smooth radial flare out of the honeycomb followed by steep terminal dive onto the ship!
        const eased = t * t * (3 - 2 * t);
        const arcPos = s.startPos.clone().addScaledVector(s.ejectVel, Math.min(s.age, 0.48) * (1 - t * 0.65));
        const nextPos = arcPos.lerp(burstWorld, Math.pow(eased, 1.35));
        const dir = nextPos.clone().sub(s.group.position);
        s.group.position.copy(nextPos);
        if (dir.lengthSq() > 1e-5) {
          // Submunition nose cap points along -Z, so aim -Z toward travel direction.
          s.group.lookAt(nextPos.clone().sub(dir));
        }

        s.trailPoints.push(nextPos.clone());
        if (s.trailPoints.length > 10) s.trailPoints.shift();
        s.trailLine.geometry.dispose();
        s.trailLine.geometry = new THREE.BufferGeometry().setFromPoints(s.trailPoints);

        cloudCenter.add(nextPos);

        if (t >= 1) {
          s.detonated = true;
          s.group.visible = false;
          s.trailLine.visible = false;
          this.opts.scene.remove(s.group, s.trailLine);
          s.trailLine.geometry.dispose();

          if (s.kind === "efp") {
            this.spawnEfpJet(burstWorld, targetWorld, s.hitShip);
          } else {
            this.spawnEmpBurst(burstWorld);
            if (!s.hitShip) this.opts.onOceanSplash(targetWorld.clone().setY(0.15), 0.45);
          }

          if (s.hitShip) {
            this.totalSubmunitionsImpacted++;
            const rawHullDmg = s.kind === "efp" ? 0.52 : 0.28;
            const hullDmg = Math.min(eng.hullDamageRemaining, rawHullDmg);
            eng.hullDamageRemaining = Math.max(0, eng.hullDamageRemaining - hullDmg);
            this.opts.onSubmunitionImpact({
              worldPoint: targetWorld.clone(),
              localPoint: s.targetLocal.clone(),
              kind: s.kind,
              hitShip: true,
              hullDamage: hullDmg,
            });
          }
        }
      }

      if (activeCount > 0) {
        cloudCenter.divideScalar(activeCount);
        this.activeShowcasePos.copy(cloudCenter).lerp(ship.position.clone().add(new THREE.Vector3(0, 8, 0)), 0.48);
        this.hasShowcase = true;
      } else if (eng.wavesEmitted >= eng.config.waves && eng.busCrashed) {
        this.engagements.splice(ei, 1);
      }
    }

    // 3. Animate hypersonic EFP metal-jet beams
    for (let i = this.jets.length - 1; i >= 0; i--) {
      const j = this.jets[i];
      j.age += safeDt;
      const frac = THREE.MathUtils.clamp(1 - j.age / j.maxAge, 0, 1);
      (j.core.material as THREE.MeshBasicMaterial).opacity = frac;
      (j.sheath.material as THREE.MeshBasicMaterial).opacity = frac * 0.8;
      (j.flash.material as THREE.MeshBasicMaterial).opacity = frac;
      j.core.scale.set(0.55 + frac * 0.75, 1, 0.55 + frac * 0.75);
      j.sheath.scale.set(0.8 + (1 - frac) * 0.9, 1, 0.8 + (1 - frac) * 0.9);
      j.flash.scale.setScalar(0.75 + (1 - frac) * 1.4);
      if (j.light) j.light.intensity = 6.5 * frac;
      if (j.age >= j.maxAge) {
        if (j.light) this.activeJetLights = Math.max(0, this.activeJetLights - 1);
        this.opts.scene.remove(j.group);
        this.jets.splice(i, 1);
      }
    }

    // 4. Animate anti-radar EMP rings & separation flash rings
    for (let i = this.empRings.length - 1; i >= 0; i--) {
      const r = this.empRings[i];
      r.age += safeDt;
      const f = r.age / r.maxAge;
      r.ring.scale.setScalar(1 + f * 6.5);
      (r.ring.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - f);
      if (r.age >= r.maxAge) {
        this.opts.scene.remove(r.ring);
        this.empRings.splice(i, 1);
      }
    }
    for (let i = this.flashRings.length - 1; i >= 0; i--) {
      const r = this.flashRings[i];
      r.age += safeDt;
      const f = r.age / r.maxAge;
      r.mesh.scale.setScalar(1 + f * r.expandRate);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - f);
      if (r.age >= r.maxAge) {
        this.opts.scene.remove(r.mesh);
        this.flashRings.splice(i, 1);
      }
    }

    if (this.engagements.length === 0 && this.jets.length === 0 && this.empRings.length === 0) {
      this.hasShowcase = false;
      if (this.stage !== "idle") this.stage = "complete";
    }
  }

  reset() {
    for (const e of this.engagements) {
      for (const s of e.submunitions) {
        this.opts.scene.remove(s.group, s.trailLine);
        s.trailLine.geometry.dispose();
      }
    }
    for (const p of this.petals) this.opts.scene.remove(p.mesh);
    for (const j of this.jets) this.opts.scene.remove(j.group);
    for (const r of this.empRings) this.opts.scene.remove(r.ring);
    for (const r of this.flashRings) this.opts.scene.remove(r.mesh);

    this.engagements.length = 0;
    this.petals.length = 0;
    this.jets.length = 0;
    this.empRings.length = 0;
    this.flashRings.length = 0;
    this.stage = "idle";
    this.totalCiwsKills = 0;
    this.totalSubmunitionsImpacted = 0;
    this.totalJetsFired = 0;
    this.hasShowcase = false;
    this.activeJetLights = 0;
  }
}
