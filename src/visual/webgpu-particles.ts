import * as THREE from "three";
import {
  AdditiveBlending,
  BufferGeometry,
  IndirectStorageBufferAttribute,
  Points,
  PointsNodeMaterial,
  StorageBufferAttribute,
  type WebGPURenderer,
} from "three/webgpu";
import {
  Fn,
  If,
  clamp,
  dot,
  float,
  fract,
  instanceIndex,
  mix,
  positionLocal,
  pow,
  sin,
  smoothstep,
  storage,
  uniform,
  vec3,
  vec4,
  vertexIndex,
} from "three/tsl";
import { softParticles } from "three/addons/tsl/utils/SoftParticles.js";
import type { GpuTimestampPassHook } from "./webgpu-profiler";

export type GpuParticleKind = "spray" | "debris" | "chaff" | "flare";

export interface GpuParticleBurst {
  kind: GpuParticleKind;
  position: THREE.Vector3;
  velocity?: THREE.Vector3;
  count: number;
  energy: number;
  seed: number;
}

export interface NativeWebGpuParticleRuntime {
  readonly object: Points;
  readonly capacity: number;
  readonly usesSubgroups: boolean;
  readonly usesIndirectDraw: boolean;
  emit(burst: GpuParticleBurst): void;
  update(
    renderer: WebGPURenderer,
    deltaSeconds: number,
    elapsedSeconds: number,
    compactPassTimer?: GpuTimestampPassHook | null,
  ): void;
  diagnostics(): {
    active: number;
    emitted: number;
    updates: number;
    indirect: boolean;
    subgroups: boolean;
    path: "COMPUTE_TO_POINTS_ZERO_READBACK";
  };
  dispose(): void;
}

function kindId(kind: GpuParticleKind) {
  return kind === "spray" ? 0 : kind === "debris" ? 1 : kind === "chaff" ? 2 : 3;
}

function particleRandom(index: number, seed: number, salt: number) {
  const value = Math.sin(index * 127.1 + seed * 311.7 + salt * 74.7) * 43758.5453123;
  return value - Math.floor(value);
}

export function createNativeWebGpuParticleRuntime(
  renderer: WebGPURenderer,
  capacity = 131072,
  options?: { enableSubgroups?: boolean },
): NativeWebGpuParticleRuntime {
  const backend = renderer.backend as unknown as {
    device?: any;
    get: (resource: any) => { buffer?: any };
  };
  const device = backend.device;
  const usesSubgroups = Boolean(options?.enableSubgroups && device?.features?.has?.("subgroups"));

  const posArray = new Float32Array(capacity * 4);
  const velArray = new Float32Array(capacity * 4);
  const lifeArray = new Float32Array(capacity * 4);
  for (let i = 0; i < capacity; i++) {
    posArray[i * 4 + 1] = -9999;
    lifeArray[i * 4] = 999;
    lifeArray[i * 4 + 1] = 0;
  }

  const positionAttr = new StorageBufferAttribute(posArray, 4);
  const velocityAttr = new StorageBufferAttribute(velArray, 4);
  const lifecycleAttr = new StorageBufferAttribute(lifeArray, 4);

  // Compact alive particle indices + IndirectStorageBufferAttribute [vertexCount, instanceCount, firstVertex, firstInstance]
  const compactIndicesAttr = new StorageBufferAttribute(new Uint32Array(capacity), 1);
  const indirectDrawAttr = new IndirectStorageBufferAttribute(new Uint32Array([0, 1, 0, 0]), 4);

  // Separate read-write nodes for compute and read-only nodes for material (r188 mutates access in place).
  const positions = storage(positionAttr, "vec4");
  const velocities = storage(velocityAttr, "vec4");
  const lifecycles = storage(lifecycleAttr, "vec4");

  const readPositions = storage(positionAttr, "vec4").toReadOnly();
  const readLifecycles = storage(lifecycleAttr, "vec4").toReadOnly();
  const readCompactIndices = storage(compactIndicesAttr, "uint").toReadOnly();

  const uDt = uniform(1 / 60);
  const uElapsed = uniform(0);

  const hash31 = (p: any) =>
    fract(sin(dot(p, vec3(127.1, 311.7, 74.7))).mul(43758.5453));

  const updateCompute = Fn(() => {
    const pos = positions.element(instanceIndex);
    const vel = velocities.element(instanceIndex);
    const life = lifecycles.element(instanceIndex);
    const active = life.y.greaterThan(0).and(life.x.lessThan(life.y));

    If(active, () => {
      const kind = life.z;
      const dt = uDt;
      const fi = float(instanceIndex);
      const turbX = hash31(pos.xyz.add(vec3(uElapsed, fi, 0))).sub(0.5);
      const turbZ = hash31(pos.zyx.add(vec3(0, uElapsed, fi))).sub(0.5);

      const isSpray = kind.lessThan(0.5);
      const isDebris = kind.greaterThanEqual(0.5).and(kind.lessThan(1.5));
      const isChaff = kind.greaterThanEqual(1.5).and(kind.lessThan(2.5));

      If(isSpray, () => {
        vel.y.subAssign(dt.mul(9.81));
        vel.x.addAssign(turbX.mul(1.4).mul(dt));
        vel.z.addAssign(turbZ.mul(1.4).mul(dt));
        If(pos.y.lessThanEqual(0.12).and(vel.y.lessThan(0)), () => {
          vel.x.mulAssign(0.62);
          vel.y.mulAssign(-0.18);
          vel.z.mulAssign(0.62);
        });
      }).ElseIf(isDebris, () => {
        vel.y.subAssign(dt.mul(7.2));
        vel.x.addAssign(turbX.mul(0.55).mul(dt));
        vel.z.addAssign(turbZ.mul(0.55).mul(dt));
        If(pos.y.lessThanEqual(0.16).and(vel.y.lessThan(0)), () => {
          vel.x.mulAssign(0.72);
          vel.y.mulAssign(-0.32);
          vel.z.mulAssign(0.72);
        });
      }).ElseIf(isChaff, () => {
        vel.y.addAssign(float(-0.34).sub(vel.y).mul(dt.mul(1.7).min(1)));
        vel.x.addAssign(turbX.mul(1.8).mul(dt));
        vel.z.addAssign(turbZ.mul(1.8).mul(dt));
        vel.xyz.mulAssign(float(1).sub(dt.mul(0.08).min(0.22)));
      }).Else(() => {
        vel.y.subAssign(dt.mul(2.8));
        vel.x.addAssign(turbX.mul(0.7).mul(dt));
        vel.z.addAssign(turbZ.mul(0.7).mul(dt));
        vel.xyz.mulAssign(float(1).sub(dt.mul(0.11).min(0.18)));
      });

      pos.xyz.addAssign(vel.xyz.mul(dt));
      life.x.addAssign(dt);
      If(life.x.greaterThanEqual(life.y), () => {
        pos.y.assign(-9999);
        life.y.assign(0);
      });
    });
  })().compute(capacity);

  // WGSL stream-compaction compute pipeline (with optional subgroup warp aggregation)
  const compactWgsl = `
    ${usesSubgroups ? "enable subgroups;" : ""}
    struct IndirectArgs {
      vertexCount: atomic<u32>,
      instanceCount: u32,
      firstVertex: u32,
      firstInstance: u32,
    };
    @group(0) @binding(0) var<storage, read> lifecycles: array<vec4<f32>>;
    @group(0) @binding(1) var<storage, read_write> compactIndices: array<u32>;
    @group(0) @binding(2) var<storage, read_write> indirect: IndirectArgs;

    @compute @workgroup_size(128)
    fn main(@builtin(global_invocation_id) id: vec3<u32>) {
      let inBounds = id.x < ${capacity}u;
      var alive = 0u;
      if (inBounds) {
        let life = lifecycles[id.x];
        if (life.y > 0.0 && life.x < life.y) {
          alive = 1u;
        }
      }
      ${usesSubgroups ? `
      let sgOffset = subgroupExclusiveAdd(alive);
      let sgCount = subgroupAdd(alive);
      var sgBase = 0u;
      if (subgroupElect() && sgCount > 0u) {
        sgBase = atomicAdd(&indirect.vertexCount, sgCount);
      }
      sgBase = subgroupBroadcastFirst(sgBase);
      if (alive == 1u) {
        compactIndices[sgBase + sgOffset] = id.x;
      }
      ` : `
      if (alive == 1u) {
        let slot = atomicAdd(&indirect.vertexCount, 1u);
        compactIndices[slot] = id.x;
      }
      `}
    }
  `;

  let compactPipeline: any = null;
  let compactBindGroup: any = null;
  let compactInitFailed = false;
  const resetIndirectBytes = new Uint32Array([0, 1, 0, 0]);

  const ensureCompactionPipeline = () => {
    if (compactPipeline || compactInitFailed || !device) return;
    const lifeGpu = backend.get(lifecycleAttr)?.buffer;
    const compactGpu = backend.get(compactIndicesAttr)?.buffer;
    const indirectGpu = backend.get(indirectDrawAttr)?.buffer;
    if (!lifeGpu || !compactGpu || !indirectGpu) return;
    try {
      const module = device.createShaderModule({ code: compactWgsl });
      compactPipeline = device.createComputePipeline({
        layout: "auto",
        compute: { module, entryPoint: "main" },
      });
      compactBindGroup = device.createBindGroup({
        layout: compactPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: lifeGpu } },
          { binding: 1, resource: { buffer: compactGpu } },
          { binding: 2, resource: { buffer: indirectGpu } },
        ],
      });
    } catch (error) {
      console.warn("GPU particle compaction pipeline unavailable, using direct draw fallback:", error);
      compactInitFailed = true;
    }
  };

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", positionAttr);
  geometry.setDrawRange(0, capacity);

  let usesIndirectDraw = false;
  const tryEnableIndirectDraw = () => {
    if (usesIndirectDraw || compactInitFailed || !device) return;
    geometry.setIndirect(indirectDrawAttr, 0);
    usesIndirectDraw = true;
  };
  // Attach indirect buffer immediately so Three.js allocates its GPU INDIRECT|STORAGE buffer on first draw.
  tryEnableIndirectDraw();

  const material = new PointsNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    sizeAttenuation: true,
  });

  // Read compacted alive index first when indirect draw is active; direct vertexIndex fallback before first frame.
  const particleSlot = readCompactIndices.element(vertexIndex);
  const particlePos = readPositions.element(particleSlot);
  const particleLife = readLifecycles.element(particleSlot);

  material.positionNode = particlePos.xyz.add(positionLocal.mul(0));
  material.sizeNode = clamp(particleLife.w.mul(18), 1.5, 14);

  const lifeRatio = clamp(particleLife.x.div(particleLife.y.max(0.001)), 0, 1);
  const aliveAlpha = particleLife.y.greaterThan(0).select(
    float(1).sub(smoothstep(0.65, 1, lifeRatio)),
    float(0),
  );
  // WGSL Points primitives do not expose gl_PointCoord; use energy/life-shaped soft alpha.
  const softDisc = float(1).sub(pow(lifeRatio, 2.0).mul(0.55));

  const kindVal = particleLife.z;
  const sprayCol = vec3(0.74, 0.9, 0.96);
  const debrisCol = vec3(1.0, 0.56, 0.22);
  const chaffCol = vec3(0.76, 0.84, 0.9);
  const flareCol = vec3(1.0, 0.92, 0.52);

  const colA = mix(sprayCol, debrisCol, smoothstep(0.2, 0.8, kindVal));
  const colB = mix(chaffCol, flareCol, smoothstep(2.2, 2.8, kindVal));
  const finalCol = mix(colA, colB, smoothstep(1.2, 1.8, kindVal));

  material.colorNode = vec4(finalCol, 1);
  material.opacityNode = softParticles({
    opacity: softDisc.mul(aliveAlpha).mul(0.82),
    distance: 2.8,
    contrast: 1.8,
  });

  const object = new Points(geometry, material);
  object.name = "native-webgpu-storage-particles";
  object.frustumCulled = false;

  let writeCursor = 0;
  let emittedCount = 0;
  let updateCount = 0;
  let dirty = false;
  const liveBursts: Array<{ expiresAt: number; count: number }> = [];
  let lastElapsed = 0;

  return {
    object,
    capacity,
    usesSubgroups,
    get usesIndirectDraw() {
      return usesIndirectDraw;
    },
    emit(burst) {
      const count = Math.max(1, Math.min(Math.floor(burst.count), 4096));
      const id = kindId(burst.kind);
      const baseVx = burst.velocity?.x ?? 0;
      const baseVy = burst.velocity?.y ?? 0;
      const baseVz = burst.velocity?.z ?? 0;
      let maxLife = 0;

      for (let i = 0; i < count; i++) {
        const slot = (writeCursor + i) % capacity;
        const p4 = slot * 4;
        const r0 = particleRandom(i, burst.seed, 1);
        const r1 = particleRandom(i, burst.seed, 2);
        const r2 = particleRandom(i, burst.seed, 3);
        const r3 = particleRandom(i, burst.seed, 4);
        const angle = r0 * Math.PI * 2;
        const spread = burst.kind === "spray"
          ? (0.4 + r1 * 1.4) * burst.energy
          : burst.kind === "debris"
            ? (1.2 + r1 * 3.8) * burst.energy
            : burst.kind === "chaff"
              ? (0.8 + r1 * 2.4) * Math.max(0.5, burst.energy)
              : (0.6 + r1 * 1.6) * Math.max(0.6, burst.energy);
        const lift = burst.kind === "spray"
          ? (2.2 + r2 * 4.6) * burst.energy
          : burst.kind === "debris"
            ? (1.5 + r2 * 4.2) * burst.energy
            : burst.kind === "chaff"
              ? (r2 - 0.5) * 1.4
              : (r2 - 0.35) * 1.8;
        const life = burst.kind === "spray"
          ? 0.9 + r3 * 1.3
          : burst.kind === "debris"
            ? 1.4 + r3 * 2.1
            : burst.kind === "chaff"
              ? 6.5 + r3 * 5.0
              : 3.0 + r3 * 2.8;
        const size = burst.kind === "spray"
          ? 0.18 + r3 * 0.24
          : burst.kind === "debris"
            ? 0.14 + r3 * 0.2
            : burst.kind === "chaff"
              ? 0.12 + r3 * 0.14
              : 0.22 + r3 * 0.22;

        posArray[p4] = burst.position.x + (r0 - 0.5) * 0.6;
        posArray[p4 + 1] = burst.position.y + (r2 - 0.5) * 0.35;
        posArray[p4 + 2] = burst.position.z + (r1 - 0.5) * 0.6;
        posArray[p4 + 3] = 1;

        velArray[p4] = baseVx + Math.cos(angle) * spread;
        velArray[p4 + 1] = baseVy + lift;
        velArray[p4 + 2] = baseVz + Math.sin(angle) * spread;
        velArray[p4 + 3] = 0;

        lifeArray[p4] = 0;
        lifeArray[p4 + 1] = life;
        lifeArray[p4 + 2] = id;
        lifeArray[p4 + 3] = size;

        if (life > maxLife) maxLife = life;
      }

      const start = writeCursor;
      const end = start + count;
      if (end <= capacity) {
        positionAttr.addUpdateRange(start * 4, count * 4);
        velocityAttr.addUpdateRange(start * 4, count * 4);
        lifecycleAttr.addUpdateRange(start * 4, count * 4);
      } else {
        const first = capacity - start;
        const second = end - capacity;
        positionAttr.addUpdateRange(start * 4, first * 4);
        positionAttr.addUpdateRange(0, second * 4);
        velocityAttr.addUpdateRange(start * 4, first * 4);
        velocityAttr.addUpdateRange(0, second * 4);
        lifecycleAttr.addUpdateRange(start * 4, first * 4);
        lifecycleAttr.addUpdateRange(0, second * 4);
      }
      positionAttr.needsUpdate = true;
      velocityAttr.needsUpdate = true;
      lifecycleAttr.needsUpdate = true;

      writeCursor = end % capacity;
      emittedCount += count;
      dirty = true;
      liveBursts.push({ expiresAt: lastElapsed + maxLife, count });
    },
    update(activeRenderer, deltaSeconds, elapsedSeconds, compactPassTimer) {
      lastElapsed = elapsedSeconds;
      const dt = Math.min(Math.max(deltaSeconds, 0), 0.05);
      while (liveBursts.length && liveBursts[0].expiresAt <= elapsedSeconds) {
        liveBursts.shift();
      }
      ensureCompactionPipeline();
      tryEnableIndirectDraw();

      const hasWork = dirty || liveBursts.length > 0;
      if (!hasWork) {
        const indirectGpu = backend.get(indirectDrawAttr)?.buffer;
        if (indirectGpu && device) {
          device.queue.writeBuffer(indirectGpu, 0, resetIndirectBytes);
        }
        return;
      }

      uDt.value = dt;
      uElapsed.value = elapsedSeconds;
      activeRenderer.compute(updateCompute);

      // Compact alive particle slots into compactIndices and write indirectDraw[0] on GPU.
      if (compactPipeline && compactBindGroup && device) {
        const indirectGpu = backend.get(indirectDrawAttr)?.buffer;
        if (indirectGpu) {
          device.queue.writeBuffer(indirectGpu, 0, resetIndirectBytes);
          const encoder = device.createCommandEncoder();
          const pass = encoder.beginComputePass(compactPassTimer ? {
            timestampWrites: {
              querySet: compactPassTimer.querySet,
              beginningOfPassWriteIndex: compactPassTimer.beginIndex,
              endOfPassWriteIndex: compactPassTimer.endIndex,
            },
          } : undefined);
          pass.setPipeline(compactPipeline);
          pass.setBindGroup(0, compactBindGroup);
          pass.dispatchWorkgroups(Math.ceil(capacity / 128));
          pass.end();
          if (compactPassTimer) compactPassTimer.commit(encoder);
          device.queue.submit([encoder.finish()]);
        }
      }

      updateCount++;
      dirty = false;
    },
    diagnostics() {
      let active = 0;
      for (const b of liveBursts) {
        if (b.expiresAt > lastElapsed) active += b.count;
      }
      return {
        active: Math.min(active, capacity),
        emitted: emittedCount,
        updates: updateCount,
        indirect: usesIndirectDraw,
        subgroups: usesSubgroups,
        path: "COMPUTE_TO_POINTS_ZERO_READBACK",
      };
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
