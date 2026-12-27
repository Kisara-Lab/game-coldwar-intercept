import * as THREE from "three";
import { MeshBasicNodeMaterial } from "three/webgpu";
import {
  Fn,
  abs,
  asin,
  atan,
  clamp,
  dot,
  exp,
  float,
  floor,
  fract,
  max,
  mix,
  normalize,
  positionLocal,
  pow,
  sin,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";

export interface AuroraEnvironment {
  readonly object: THREE.Group;
  readonly layerCount: number;
  setEnabled(enabled: boolean): void;
  setIntensity(intensity: number): void;
  update(time: number, cameraPosition: THREE.Vector3): void;
  dispose(): void;
}

export interface AuroraEnvironmentOptions {
  nativeWebGpu?: boolean;
}

function buildTslAuroraMaterial(layer: number) {
  const uTime = uniform(0);
  const uPhase = uniform(layer * 2.17);
  const uIntensity = uniform(0.72 - layer * 0.12);

  const hash21: (p: any) => any = (p: any) => {
    const q: any = fract(p.mul(vec2(123.34, 456.21)));
    const q2: any = q.add(dot(q, q.add(45.32)));
    return fract(q2.x.mul(q2.y));
  };

  const noise: (p: any) => any = (p: any) => {
    const i: any = floor(p);
    const f: any = fract(p);
    const u: any = f.mul(f).mul(float(3).sub(f.mul(2)));
    const a: any = hash21(i);
    const b: any = hash21(i.add(vec2(1, 0)));
    const c: any = hash21(i.add(vec2(0, 1)));
    const d: any = hash21(i.add(vec2(1, 1)));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  };

  const fbm = (p0: any) => {
    let n: any = float(0);
    let a = 0.55;
    let p: any = p0;
    for (let i = 0; i < 5; i++) {
      n = n.add(noise(p).mul(a));
      p = p.mul(2.03).add(vec2(7.1, 3.7));
      a *= 0.48;
    }
    return n;
  };

  const evalAurora = Fn(() => {
    const d = normalize(positionLocal);
    const az = atan(d.x, d.z);
    const alt = asin(clamp(d.y, -1, 1));
    const primary = float(1).sub(smoothstep(0.85, 2.55, abs(az)));
    const opposite = smoothstep(1.55, 2.75, abs(az));
    const oval = float(0.42).add(max(primary, opposite.mul(0.68)).mul(0.58));
    const horizon = smoothstep(-0.012, 0.018, alt).mul(float(1).sub(smoothstep(0.78, 1.34, alt)));
    const drift = uTime.mul(0.018).add(uPhase);
    const warp = fbm(vec2(az.mul(1.55).add(drift), uPhase.mul(0.31))).mul(1.15).sub(0.52);
    const center = float(0.092)
      .add(sin(az.mul(2.15).add(drift.mul(0.7)).add(warp.mul(2.4))).mul(0.045))
      .add(sin(az.mul(5.7).sub(drift.mul(0.43))).mul(0.017));
    const ribbonDenom = float(0.102).add(noise(vec2(az.mul(5), drift)).mul(0.052));
    const ribbonArg = alt.sub(center).div(ribbonDenom);
    const ribbon = exp(ribbonArg.mul(ribbonArg).negate());
    const foldWave = sin(az.mul(83).add(fbm(vec2(az.mul(12), drift)).mul(13)).add(uPhase.mul(4)));
    const folds = float(0.35).add(pow(foldWave.mul(0.5).add(0.5), 3).mul(0.65));
    const rays = pow(clamp(float(1).sub(abs(alt.sub(center)).div(0.38)), 0, 1), 1.7).mul(folds);
    const breakup = smoothstep(0.2, 0.78, fbm(vec2(az.mul(8).sub(drift.mul(0.35)), alt.mul(12).add(uPhase))));
    const alpha = ribbon.mul(0.72).add(rays.mul(0.3)).mul(oval).mul(horizon).mul(float(0.55).add(breakup.mul(0.45))).mul(uIntensity);
    const green = vec3(0.055, 0.58, 0.24);
    const cyan = vec3(0.035, 0.34, 0.58);
    const violet = vec3(0.3, 0.065, 0.52);
    const colorShift = sin(az.mul(5.2).add(uPhase).add(uTime.mul(0.011))).mul(0.5).add(0.5);
    let col: any = mix(green, cyan, colorShift.mul(0.55));
    col = mix(col, violet, smoothstep(0.72, 1, alt).mul(float(0.38).add(sin(az.mul(7)).mul(0.25))));
    col = col.mul(alpha.mul(float(0.78).add(ribbon.mul(0.42))));
    return vec4(col, clamp(alpha, 0, 0.46));
  })();

  const material = new MeshBasicNodeMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    toneMapped: true,
  });
  material.colorNode = evalAurora.rgb;
  material.opacityNode = evalAurora.a;
  return { material, uTime, uIntensity };
}

export function createAuroraEnvironment(options?: AuroraEnvironmentOptions): AuroraEnvironment {
  const nativeWebGpu = Boolean(options?.nativeWebGpu);
  const object = new THREE.Group();
  object.name = "ultra-aurora-easter-egg";
  const geometry = new THREE.SphereGeometry(1180, 64, 40);
  const glMaterials: THREE.ShaderMaterial[] = [];
  const tslUniforms: Array<{ uTime: any; uIntensity: any }> = [];
  const materials: THREE.Material[] = [];
  const layers: THREE.Mesh[] = [];

  for (let layer = 0; layer < 3; layer++) {
    let material: THREE.Material;
    if (nativeWebGpu) {
      const built = buildTslAuroraMaterial(layer);
      material = built.material;
      tslUniforms.push({ uTime: built.uTime, uIntensity: built.uIntensity });
    } else {
      const glMat = new THREE.ShaderMaterial({
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
        toneMapped: true,
        uniforms: {
          time: { value: 0 },
          phase: { value: layer * 2.17 },
          intensity: { value: 0.72 - layer * 0.12 },
        },
        vertexShader: `varying vec3 vDirection;void main(){vDirection=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader: `
          precision highp float;varying vec3 vDirection;uniform float time;uniform float phase;uniform float intensity;
          float hash21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
          float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x),mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),f.x),f.y);}
          float fbm(vec2 p){float n=0.,a=.55;for(int i=0;i<5;i++){n+=noise(p)*a;p=p*2.03+vec2(7.1,3.7);a*=.48;}return n;}
          void main(){
            vec3 d=normalize(vDirection);float az=atan(d.x,d.z);float alt=asin(clamp(d.y,-1.,1.));
            float primary=1.-smoothstep(.85,2.55,abs(az));
            float opposite=smoothstep(1.55,2.75,abs(az));
            float oval=.42+.58*max(primary,opposite*.68);
            float horizon=smoothstep(-.012,.018,alt)*(1.-smoothstep(.78,1.34,alt));
            float drift=time*.018+phase;float warp=fbm(vec2(az*1.55+drift,phase*.31))*1.15-.52;
            float center=.092+sin(az*2.15+drift*.7+warp*2.4)*.045+sin(az*5.7-drift*.43)*.017;
            float ribbon=exp(-pow((alt-center)/(.102+noise(vec2(az*5.,drift))*.052),2.));
            float folds=.35+.65*pow(.5+.5*sin(az*83.+fbm(vec2(az*12.,drift))*13.+phase*4.),3.);
            float rays=pow(clamp(1.-abs(alt-center)/.38,0.,1.),1.7)*folds;
            float breakup=smoothstep(.2,.78,fbm(vec2(az*8.-drift*.35,alt*12.+phase)));
            float alpha=(ribbon*.72+rays*.30)*oval*horizon*(.55+.45*breakup)*intensity;
            vec3 green=vec3(.055,.58,.24),cyan=vec3(.035,.34,.58),violet=vec3(.30,.065,.52);
            float colorShift=.5+.5*sin(az*5.2+phase+time*.011);
            vec3 color=mix(green,cyan,colorShift*.55);color=mix(color,violet,smoothstep(.72,1.,alt)*(.38+.25*sin(az*7.)));
            color*=alpha*(.78+ribbon*.42);if(alpha<.004)discard;gl_FragColor=vec4(color,clamp(alpha,0.,.46));
          }`,
      });
      glMaterials.push(glMat);
      material = glMat;
    }

    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = -8 + layer;
    mesh.rotation.y = layer * 0.17;
    mesh.scale.setScalar(1 - layer * 0.018);
    materials.push(material);
    layers.push(mesh);
    object.add(mesh);
  }
  object.visible = false;
  return {
    object,
    layerCount: layers.length,
    setEnabled(enabled) { object.visible = enabled; },
    setIntensity(intensity) {
      const value = THREE.MathUtils.clamp(intensity, 0, 1.35) * 0.42;
      glMaterials.forEach((material, index) => {
        material.uniforms.intensity.value = value * (0.72 - index * 0.12);
      });
      tslUniforms.forEach((u, index) => {
        u.uIntensity.value = value * (0.72 - index * 0.12);
      });
    },
    update(time, cameraPosition) {
      if (!object.visible) return;
      object.position.copy(cameraPosition);
      glMaterials.forEach((material, index) => {
        material.uniforms.time.value = time * (1 + index * 0.08);
      });
      tslUniforms.forEach((u, index) => {
        u.uTime.value = time * (1 + index * 0.08);
      });
    },
    dispose() {
      geometry.dispose();
      materials.forEach((material) => material.dispose());
    },
  };
}
