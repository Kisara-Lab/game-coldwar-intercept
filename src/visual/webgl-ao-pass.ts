import * as THREE from "three";
import { FullScreenQuad, Pass } from "three/examples/jsm/postprocessing/Pass.js";

export type WebglAoMode = "ssao" | "gtao-denoised";

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const AO_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tNormal;
uniform sampler2D tDepth;
uniform vec2 uResolution;
uniform float uNear;
uniform float uFar;
uniform float uRadius;
uniform float uBias;
uniform float uIntensity;
uniform int uMode;

float linearizeDepth(float depth) {
  float viewZ = (uNear * uFar) / ((uFar - uNear) * depth - uFar);
  return -viewZ;
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  float rawDepth = texture2D(tDepth, vUv).r;
  if (rawDepth >= 0.9995) {
    gl_FragColor = vec4(1.0);
    return;
  }
  vec3 normal = normalize(texture2D(tNormal, vUv).xyz * 2.0 - 1.0);
  float centerDist = linearizeDepth(rawDepth);
  vec2 texel = 1.0 / max(uResolution, vec2(1.0));
  float pixelRadius = clamp(uRadius * (140.0 / max(centerDist, 4.0)), 2.5, 22.0);
  float jitter = hash12(gl_FragCoord.xy) * 6.2831853;

  float occlusion = 0.0;
  float totalWeight = 0.0;
  int sampleCount = uMode == 1 ? 12 : 8;
  for (int i = 0; i < 12; i++) {
    if (i >= sampleCount) break;
    float fi = float(i);
    float angle = jitter + fi * (6.2831853 / float(sampleCount));
    float ring = (fi + 0.5) / float(sampleCount);
    vec2 offset = vec2(cos(angle), sin(angle)) * texel * pixelRadius * (0.35 + ring * 0.85);
    vec2 sampleUv = clamp(vUv + offset, vec2(0.0), vec2(1.0));
    float sampleRaw = texture2D(tDepth, sampleUv).r;
    if (sampleRaw >= 0.9995) continue;
    float sampleDist = linearizeDepth(sampleRaw);
    vec3 sampleNormal = normalize(texture2D(tNormal, sampleUv).xyz * 2.0 - 1.0);
    float delta = centerDist - sampleDist;
    float rangeCheck = smoothstep(0.0, 1.0, uRadius / max(abs(delta), 0.001));
    float angleFactor = 1.0 - max(0.0, dot(normal, sampleNormal));
    float occluder = smoothstep(uBias, uBias + uRadius * 0.45, delta) * (0.55 + 0.45 * angleFactor);
    if (uMode == 1) {
      float horizon = clamp(delta / max(length(offset * uResolution) * 0.08 + uRadius * 0.15, 0.05), 0.0, 1.0);
      occluder = max(occluder * 0.75, horizon * (0.45 + 0.55 * angleFactor));
    }
    occlusion += occluder * rangeCheck;
    totalWeight += 1.0;
  }
  float ao = totalWeight > 0.0 ? 1.0 - clamp((occlusion / totalWeight) * uIntensity, 0.0, 0.68) : 1.0;
  gl_FragColor = vec4(vec3(ao), 1.0);
}
`;

const BLUR_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tAo;
uniform sampler2D tDepth;
uniform vec2 uTexel;
uniform vec2 uDirection;
uniform float uNear;
uniform float uFar;

float linearizeDepth(float depth) {
  float viewZ = (uNear * uFar) / ((uFar - uNear) * depth - uFar);
  return -viewZ;
}

void main() {
  float centerDepth = linearizeDepth(texture2D(tDepth, vUv).r);
  float centerAo = texture2D(tAo, vUv).r;
  float sum = centerAo * 0.25;
  float weightSum = 0.25;
  for (int i = -2; i <= 2; i++) {
    if (i == 0) continue;
    vec2 uv = clamp(vUv + uDirection * uTexel * float(i) * 1.5, vec2(0.0), vec2(1.0));
    float sampleDepth = linearizeDepth(texture2D(tDepth, uv).r);
    float sampleAo = texture2D(tAo, uv).r;
    float wDepth = exp(-abs(sampleDepth - centerDepth) * 0.35);
    float wSpatial = i == -1 || i == 1 ? 0.22 : 0.09;
    float w = wDepth * wSpatial;
    sum += sampleAo * w;
    weightSum += w;
  }
  gl_FragColor = vec4(vec3(sum / max(weightSum, 0.001)), 1.0);
}
`;

const COMPOSITE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform sampler2D tAo;
uniform float uStrength;
void main() {
  vec4 base = texture2D(tDiffuse, vUv);
  float ao = mix(1.0, texture2D(tAo, vUv).r, uStrength);
  gl_FragColor = vec4(base.rgb * ao, base.a);
}
`;

export class WebglScreenSpaceAoPass extends Pass {
  readonly depthTexture: THREE.DepthTexture;
  private readonly normalTarget: THREE.WebGLRenderTarget;
  private readonly aoTarget: THREE.WebGLRenderTarget;
  private readonly blurTarget: THREE.WebGLRenderTarget;
  private readonly normalMaterial = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide });
  private readonly aoMaterial: THREE.ShaderMaterial;
  private readonly blurMaterial: THREE.ShaderMaterial;
  private readonly compositeMaterial: THREE.ShaderMaterial;
  private readonly aoQuad: FullScreenQuad;
  private readonly blurQuad: FullScreenQuad;
  private readonly compositeQuad: FullScreenQuad;
  private readonly clearColor = new THREE.Color();
  private mode: WebglAoMode = "ssao";

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
  ) {
    super();
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    this.depthTexture = new THREE.DepthTexture(w, h);
    this.depthTexture.type = THREE.UnsignedIntType;
    this.depthTexture.minFilter = THREE.NearestFilter;
    this.depthTexture.magFilter = THREE.NearestFilter;

    this.normalTarget = new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
      depthTexture: this.depthTexture,
    });
    const halfW = Math.max(1, Math.floor(w * 0.5));
    const halfH = Math.max(1, Math.floor(h * 0.5));
    this.aoTarget = new THREE.WebGLRenderTarget(halfW, halfH, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: false,
    });
    this.blurTarget = this.aoTarget.clone();

    this.aoMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tNormal: { value: this.normalTarget.texture },
        tDepth: { value: this.depthTexture },
        uResolution: { value: new THREE.Vector2(w, h) },
        uNear: { value: camera.near },
        uFar: { value: camera.far },
        uRadius: { value: 1.6 },
        uBias: { value: 0.08 },
        uIntensity: { value: 1.15 },
        uMode: { value: 0 },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: AO_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.blurMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tAo: { value: this.aoTarget.texture },
        tDepth: { value: this.depthTexture },
        uTexel: { value: new THREE.Vector2(1 / halfW, 1 / halfH) },
        uDirection: { value: new THREE.Vector2(1, 0) },
        uNear: { value: camera.near },
        uFar: { value: camera.far },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BLUR_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.compositeMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tAo: { value: this.aoTarget.texture },
        uStrength: { value: 0.72 },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: COMPOSITE_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.aoQuad = new FullScreenQuad(this.aoMaterial);
    this.blurQuad = new FullScreenQuad(this.blurMaterial);
    this.compositeQuad = new FullScreenQuad(this.compositeMaterial);
  }

  get aoMode(): WebglAoMode {
    return this.mode;
  }

  setMode(mode: WebglAoMode) {
    this.mode = mode;
    this.aoMaterial.uniforms.uMode.value = mode === "gtao-denoised" ? 1 : 0;
    this.aoMaterial.uniforms.uRadius.value = mode === "gtao-denoised" ? 2.4 : 1.5;
    this.aoMaterial.uniforms.uIntensity.value = mode === "gtao-denoised" ? 1.35 : 0.95;
    this.compositeMaterial.uniforms.uStrength.value = mode === "gtao-denoised" ? 0.78 : 0.58;
  }

  override setSize(width: number, height: number) {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    const halfW = Math.max(1, Math.floor(w * 0.5));
    const halfH = Math.max(1, Math.floor(h * 0.5));
    this.normalTarget.setSize(w, h);
    this.aoTarget.setSize(halfW, halfH);
    this.blurTarget.setSize(halfW, halfH);
    this.aoMaterial.uniforms.uResolution.value.set(w, h);
    this.blurMaterial.uniforms.uTexel.value.set(1 / halfW, 1 / halfH);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ) {
    const prevOverride = this.scene.overrideMaterial;
    const prevTarget = renderer.getRenderTarget();
    const prevClearAlpha = renderer.getClearAlpha();
    const prevBackground = this.scene.background;
    renderer.getClearColor(this.clearColor);

    this.scene.background = null;
    this.scene.overrideMaterial = this.normalMaterial;
    renderer.setRenderTarget(this.normalTarget);
    renderer.setClearColor(0x8080ff, 0);
    renderer.clear(true, true, false);
    renderer.render(this.scene, this.camera);
    this.scene.overrideMaterial = prevOverride;
    this.scene.background = prevBackground;
    renderer.setClearColor(this.clearColor, prevClearAlpha);

    this.aoMaterial.uniforms.uNear.value = this.camera.near;
    this.aoMaterial.uniforms.uFar.value = this.camera.far;
    renderer.setRenderTarget(this.aoTarget);
    this.aoQuad.render(renderer);

    let activeAoTexture = this.aoTarget.texture;
    if (this.mode === "gtao-denoised") {
      this.blurMaterial.uniforms.uNear.value = this.camera.near;
      this.blurMaterial.uniforms.uFar.value = this.camera.far;
      this.blurMaterial.uniforms.tAo.value = this.aoTarget.texture;
      this.blurMaterial.uniforms.uDirection.value.set(1, 0);
      renderer.setRenderTarget(this.blurTarget);
      this.blurQuad.render(renderer);

      this.blurMaterial.uniforms.tAo.value = this.blurTarget.texture;
      this.blurMaterial.uniforms.uDirection.value.set(0, 1);
      renderer.setRenderTarget(this.aoTarget);
      this.blurQuad.render(renderer);
      activeAoTexture = this.aoTarget.texture;
    }

    this.compositeMaterial.uniforms.tDiffuse.value = readBuffer.texture;
    this.compositeMaterial.uniforms.tAo.value = activeAoTexture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.compositeQuad.render(renderer);

    renderer.setRenderTarget(prevTarget);
  }

  override dispose() {
    this.normalTarget.dispose();
    this.depthTexture.dispose();
    this.aoTarget.dispose();
    this.blurTarget.dispose();
    this.normalMaterial.dispose();
    this.aoMaterial.dispose();
    this.blurMaterial.dispose();
    this.compositeMaterial.dispose();
    this.aoQuad.dispose();
    this.blurQuad.dispose();
    this.compositeQuad.dispose();
  }
}
