import * as THREE from "three";

export interface CiwsTracerOptions {
  /** Number of tracer streaks in the burst stream. */
  streaks?: number;
  /** Tracer color (default Phalanx warm orange-white). */
  color?: number;
  /** Angular/spatial dispersion radius at the target end. */
  spread?: number;
  /** Show muzzle flash and gun smoke puff at origin. */
  muzzleFx?: boolean;
  /** Spawn sea-surface splash if burst passes near waterline. */
  waterSplash?: boolean;
}

function disposeSoon(scene: THREE.Scene, obj: THREE.Object3D, lifetimeMs: number): void {
  setTimeout(() => {
    scene.remove(obj);
    obj.traverse((child) => {
      if (child instanceof THREE.Mesh || child instanceof THREE.Line || child instanceof THREE.LineSegments || child instanceof THREE.Points) {
        child.geometry.dispose();
        const mat = child.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat.dispose();
      }
    });
  }, lifetimeMs);
}

/**
 * High-impact CIWS rotary cannon burst visuals:
 * multi-streak glowing tracer cone, muzzle flash glow, smoke puff,
 * and optional waterline splash plume for low sea-skimmer engagements.
 */
export function createCiwsTracer(
  scene: THREE.Scene,
  target: THREE.Vector3,
  origin: THREE.Vector3,
  lifetimeMs = 150,
  options: CiwsTracerOptions = {},
): void {
  const streaks = options.streaks ?? 6;
  const color = options.color ?? 0xffe48a;
  const spread = options.spread ?? 1.4;
  const group = new THREE.Group();

  const positions = new Float32Array(streaks * 6);
  const dir = target.clone().sub(origin);
  const len = dir.length() || 1;
  dir.divideScalar(len);

  for (let i = 0; i < streaks; i++) {
    const startFrac = (i / streaks) * 0.28;
    const endFrac = 0.68 + ((i * 0.17) % 0.32);
    const sx = origin.x + dir.x * len * startFrac;
    const sy = origin.y + dir.y * len * startFrac;
    const sz = origin.z + dir.z * len * startFrac;
    const jitterX = (Math.random() - 0.5) * spread * 2;
    const jitterY = (Math.random() - 0.5) * spread * 1.4;
    const jitterZ = (Math.random() - 0.5) * spread * 2;
    const ex = origin.x + dir.x * len * endFrac + jitterX;
    const ey = Math.max(0.05, origin.y + dir.y * len * endFrac + jitterY);
    const ez = origin.z + dir.z * len * endFrac + jitterZ;

    const idx = i * 6;
    positions[idx] = sx;
    positions[idx + 1] = sy;
    positions[idx + 2] = sz;
    positions[idx + 3] = ex;
    positions[idx + 4] = ey;
    positions[idx + 5] = ez;
  }

  const tracerGeo = new THREE.BufferGeometry();
  tracerGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const tracerMat = new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  group.add(new THREE.LineSegments(tracerGeo, tracerMat));

  if (options.muzzleFx !== false) {
    // Glowing muzzle flash sphere
    const flash = new THREE.Mesh(
      new THREE.SphereGeometry(0.42 + Math.random() * 0.25, 8, 8),
      new THREE.MeshBasicMaterial({
        color: 0xfff6c8,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    flash.position.copy(origin).addScaledVector(dir, 0.35);
    group.add(flash);

    // Gunpowder smoke puff
    const smoke = new THREE.Mesh(
      new THREE.SphereGeometry(0.75, 7, 7),
      new THREE.MeshBasicMaterial({
        color: 0x9aa4ab,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
      }),
    );
    smoke.position.copy(origin).addScaledVector(dir, 0.9);
    group.add(smoke);
  }

  scene.add(group);
  disposeSoon(scene, group, lifetimeMs);

  if (options.waterSplash !== false && target.y <= 3.5) {
    createCiwsWaterSplash(scene, new THREE.Vector3(target.x + (Math.random() - 0.5) * 3, 0.1, target.z + (Math.random() - 0.5) * 3));
  }
}

/** Airburst sparks/fireball when CIWS rounds intercept an incoming missile. */
export function createCiwsAirburst(scene: THREE.Scene, position: THREE.Vector3, lifetimeMs = 380): void {
  const group = new THREE.Group();
  const core = new THREE.Mesh(
    new THREE.SphereGeometry(1.1, 10, 10),
    new THREE.MeshBasicMaterial({
      color: 0xffb347,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  core.position.copy(position);
  group.add(core);

  const sparkCount = 14;
  const sparkPos = new Float32Array(sparkCount * 6);
  for (let i = 0; i < sparkCount; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.random() * Math.PI;
    const r = 1.8 + Math.random() * 2.8;
    const dx = Math.sin(phi) * Math.cos(theta) * r;
    const dy = Math.cos(phi) * r;
    const dz = Math.sin(phi) * Math.sin(theta) * r;
    const idx = i * 6;
    sparkPos[idx] = position.x;
    sparkPos[idx + 1] = position.y;
    sparkPos[idx + 2] = position.z;
    sparkPos[idx + 3] = position.x + dx;
    sparkPos[idx + 4] = position.y + dy;
    sparkPos[idx + 5] = position.z + dz;
  }
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute("position", new THREE.BufferAttribute(sparkPos, 3));
  group.add(new THREE.LineSegments(sparkGeo, new THREE.LineBasicMaterial({
    color: 0xffe8a3,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })));

  scene.add(group);
  disposeSoon(scene, group, lifetimeMs);
}

/** White spray plume on the sea surface from grazing CIWS rounds. */
export function createCiwsWaterSplash(scene: THREE.Scene, position: THREE.Vector3, lifetimeMs = 420): void {
  const plume = new THREE.Mesh(
    new THREE.ConeGeometry(0.65, 2.2 + Math.random() * 1.4, 7),
    new THREE.MeshBasicMaterial({
      color: 0xe6f3fa,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    }),
  );
  plume.position.set(position.x, 1.0, position.z);
  scene.add(plume);
  disposeSoon(scene, plume, lifetimeMs);
}
