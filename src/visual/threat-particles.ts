import * as THREE from "three";
import { PointsNodeMaterial } from "three/webgpu";
import {
  attribute,
  clamp,
  cos,
  float,
  fract,
  mix,
  modelViewMatrix,
  pow,
  sin,
  smoothstep,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import { softParticles } from "three/addons/tsl/utils/SoftParticles.js";

export interface ThreatParticleOptions {
  nozzleZ: number;
  trailLength: number;
  radius: number;
  color: number;
  count?: number;
}

export type ThreatParticleTrail = THREE.Points<
  THREE.BufferGeometry,
  THREE.ShaderMaterial | PointsNodeMaterial
>;

let useNativeWebGpuBackend = false;

export function setThreatParticleBackend(mode: "webgl2" | "webgpu") {
  useNativeWebGpuBackend = mode === "webgpu";
}

const vertexShader = /* glsl */ `
  attribute float aPhase;
  attribute vec2 aSeed;
  uniform float uTime;
  uniform float uIntensity;
  uniform float uPixelRatio;
  uniform float uNozzleZ;
  uniform float uTrailLength;
  uniform float uRadius;
  varying float vLife;
  varying float vHeat;
  varying float vSeed;

  void main() {
    float life = fract(aPhase + uTime * mix(0.58, 0.92, aSeed.x));
    float spread = uRadius * (0.12 + life * life * 1.2);
    float angle = aSeed.y * 6.2831853 + life * 5.0;
    vec3 transformed = vec3(
      cos(angle) * spread * (0.45 + aSeed.x),
      sin(angle) * spread * 0.7 + life * life * uRadius * 0.5,
      uNozzleZ + life * uTrailLength
    );
    vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
    float perspective = clamp(115.0 / max(1.0, -mvPosition.z), 0.25, 4.0);
    float sizeCurve = mix(8.0, 22.0, smoothstep(0.08, 0.9, life));
    gl_PointSize = sizeCurve * perspective * uPixelRatio * uIntensity;
    gl_Position = projectionMatrix * mvPosition;
    vLife = life;
    vHeat = 1.0 - smoothstep(0.0, 0.38, life);
    vSeed = aSeed.x;
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uFlameColor;
  uniform float uSeaMist;
  varying float vLife;
  varying float vHeat;
  varying float vSeed;

  void main() {
    vec2 centered = gl_PointCoord - vec2(0.5);
    float distanceToCenter = length(centered) * 2.0;
    if (distanceToCenter > 1.0) discard;
    float softDisc = pow(1.0 - distanceToCenter, 1.7);
    vec3 hot = mix(uFlameColor, vec3(1.0, 0.94, 0.68), vHeat);
    vec3 smoke = mix(vec3(0.20, 0.24, 0.25), vec3(0.52, 0.57, 0.57), vSeed);
    vec3 mist = vec3(0.58, 0.80, 0.82);
    float smokeMix = smoothstep(0.22, 0.68, vLife);
    vec3 color = mix(hot, smoke, smokeMix);
    color = mix(color, mist, uSeaMist * smoothstep(0.35, 0.9, vLife));
    float fadeIn = smoothstep(0.0, 0.06, vLife);
    float fadeOut = 1.0 - smoothstep(0.68, 1.0, vLife);
    float alpha = softDisc * fadeIn * fadeOut * mix(0.82, 0.28, smokeMix);
    gl_FragColor = vec4(color, alpha);
  }
`;

function createTslTrailMaterial(options: ThreatParticleOptions) {
  const uTime = uniform(0);
  const uIntensity = uniform(1);
  const uPixelRatio = uniform(Math.min(window.devicePixelRatio || 1, 2));
  const uSeaMist = uniform(0);
  const uNozzleZ = uniform(options.nozzleZ);
  const uTrailLength = uniform(options.trailLength);
  const uRadius = uniform(options.radius);
  const uFlameColor = uniform(new THREE.Color(options.color));

  const aPhase = attribute("aPhase", "float");
  const aSeed = attribute("aSeed", "vec2");

  const life = fract(aPhase.add(uTime.mul(mix(float(0.58), float(0.92), aSeed.x))));
  const spread = uRadius.mul(float(0.12).add(life.mul(life).mul(1.2)));
  const angle = aSeed.y.mul(6.2831853).add(life.mul(5.0));
  const localPos = vec3(
    cos(angle).mul(spread).mul(float(0.45).add(aSeed.x)),
    sin(angle).mul(spread).mul(0.7).add(life.mul(life).mul(uRadius).mul(0.5)),
    uNozzleZ.add(life.mul(uTrailLength)),
  );
  const mvPos = modelViewMatrix.mul(vec4(localPos, 1.0));
  const perspective = clamp(float(115.0).div(mvPos.z.negate().max(1.0)), 0.25, 4.0);
  const sizeCurve = mix(float(8.0), float(22.0), smoothstep(0.08, 0.9, life));

  const heat = float(1.0).sub(smoothstep(0.0, 0.38, life));
  // WGSL Points primitives do not expose gl_PointCoord; shape falloff along trail life.
  const softDisc = float(1.0).sub(pow(life, 1.5).mul(0.35));
  const hot = mix(uFlameColor, vec3(1.0, 0.94, 0.68), heat);
  const smoke = mix(vec3(0.2, 0.24, 0.25), vec3(0.52, 0.57, 0.57), aSeed.x);
  const mist = vec3(0.58, 0.8, 0.82);
  const smokeMix = smoothstep(0.22, 0.68, life);
  let col = mix(hot, smoke, smokeMix);
  col = mix(col, mist, uSeaMist.mul(smoothstep(0.35, 0.9, life)));
  const fadeIn = smoothstep(0.0, 0.06, life);
  const fadeOut = float(1.0).sub(smoothstep(0.68, 1.0, life));
  const alpha = softDisc.mul(fadeIn).mul(fadeOut).mul(mix(float(0.82), float(0.28), smokeMix));

  const material = new PointsNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    sizeAttenuation: false,
  });
  material.positionNode = localPos;
  material.sizeNode = sizeCurve.mul(perspective).mul(uPixelRatio).mul(uIntensity);
  material.colorNode = vec4(col, 1.0);
  material.opacityNode = softParticles({
    opacity: alpha,
    distance: 3.2,
    contrast: 1.6,
  });
  material.userData.tslTrailUniforms = { uTime, uIntensity, uSeaMist };
  return material;
}

export function createThreatParticleTrail(options: ThreatParticleOptions): ThreatParticleTrail {
  const count = options.count ?? 72;
  const positions = new Float32Array(count * 3);
  const phases = new Float32Array(count);
  const seeds = new Float32Array(count * 2);
  for (let index = 0; index < count; index++) {
    phases[index] = index / count;
    seeds[index * 2] = Math.abs((Math.sin((index + 1) * 12.9898) * 43758.5453) % 1);
    seeds[index * 2 + 1] = Math.abs((Math.sin((index + 1) * 78.233) * 12345.6789) % 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 2));
  geometry.boundingSphere = new THREE.Sphere(
    new THREE.Vector3(0, 0, options.nozzleZ + options.trailLength * 0.5),
    options.trailLength,
  );

  const material = useNativeWebGpuBackend
    ? createTslTrailMaterial(options)
    : new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uIntensity: { value: 1 },
          uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
          uNozzleZ: { value: options.nozzleZ },
          uTrailLength: { value: options.trailLength },
          uRadius: { value: options.radius },
          uFlameColor: { value: new THREE.Color(options.color) },
          uSeaMist: { value: 0 },
        },
        vertexShader,
        fragmentShader,
        transparent: true,
        depthWrite: false,
        blending: THREE.NormalBlending,
      });

  const trail = new THREE.Points(geometry, material) as ThreatParticleTrail;
  trail.name = "threat-particle-trail";
  trail.frustumCulled = false;
  return trail;
}

export function updateThreatParticleTrail(
  trail: ThreatParticleTrail,
  time: number,
  intensity: number,
  seaMist: boolean,
) {
  const mat = trail.material;
  const tslUniforms = mat.userData?.tslTrailUniforms as
    | { uTime: { value: number }; uIntensity: { value: number }; uSeaMist: { value: number } }
    | undefined;
  if (tslUniforms) {
    tslUniforms.uTime.value = time;
    tslUniforms.uIntensity.value = intensity;
    tslUniforms.uSeaMist.value = seaMist ? 1 : 0;
    return;
  }
  const glMat = mat as THREE.ShaderMaterial;
  glMat.uniforms.uTime.value = time;
  glMat.uniforms.uIntensity.value = intensity;
  glMat.uniforms.uSeaMist.value = seaMist ? 1 : 0;
}
