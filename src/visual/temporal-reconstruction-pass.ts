import * as THREE from "three";
import { FullScreenQuad, Pass } from "three/examples/jsm/postprocessing/Pass.js";

export class TemporalReconstructionPass extends Pass {
  private readonly historyTarget = new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.HalfFloatType,
    depthBuffer: false,
  });
  private readonly resolvedTarget = new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.HalfFloatType,
    depthBuffer: false,
  });
  private readonly velocityTarget = new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    format: THREE.RGBAFormat,
    type: THREE.HalfFloatType,
    depthBuffer: true,
  });
  private readonly reactiveTarget = new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: false,
  });
  private reactiveHistoryTarget = new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: false,
  });
  private reactiveHistoryScratch = this.reactiveHistoryTarget.clone();
  private readonly resolveMaterial: THREE.ShaderMaterial;
  private readonly velocityMaterial: THREE.ShaderMaterial;
  private readonly reactiveMaterial: THREE.MeshBasicMaterial;
  private readonly reactiveDecayMaterial: THREE.ShaderMaterial;
  private readonly copyMaterial: THREE.ShaderMaterial;
  private readonly displayMaterial: THREE.ShaderMaterial;
  private readonly resolveQuad: FullScreenQuad;
  private readonly copyQuad: FullScreenQuad;
  private readonly displayQuad: FullScreenQuad;
  private readonly reactiveDecayQuad: FullScreenQuad;
  private readonly previousModelMatrices = new WeakMap<THREE.Object3D, THREE.Matrix4>();
  private readonly previousViewProjection = new THREE.Matrix4();
  private readonly inverseViewProjection = new THREE.Matrix4();
  private readonly previousCameraPosition = new THREE.Vector3();
  private readonly previousCameraQuaternion = new THREE.Quaternion();
  private requested = false;
  private valid = false;
  private resetCount = 0;
  private historyFrames = 0;
  private trackedObjects = 0;
  private jitterIndex = 0;
  private readonly unjitteredProjection = new THREE.Matrix4();
  private jitterApplied = false;
  private readonly scratchCameraPosition = new THREE.Vector3();
  private readonly scratchCameraQuaternion = new THREE.Quaternion();
  private readonly scratchViewProjection = new THREE.Matrix4();
  private readonly scratchClearColor = new THREE.Color();
  private readonly velocityClearColor = new THREE.Color(0.5, 0.5, 0);

  constructor(
    private readonly scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    depthTexture: THREE.DepthTexture,
  ) {
    super();
    this.velocityMaterial = new THREE.ShaderMaterial({
      uniforms: {
        previousModelMatrix: { value: new THREE.Matrix4() },
        previousViewProjection: { value: this.previousViewProjection },
      },
      vertexShader: `
        uniform mat4 previousModelMatrix;uniform mat4 previousViewProjection;varying vec4 vCurrentClip;varying vec4 vPreviousClip;
        void main(){vec4 local=vec4(position,1.);vCurrentClip=projectionMatrix*modelViewMatrix*local;vPreviousClip=previousViewProjection*previousModelMatrix*local;gl_Position=vCurrentClip;}
      `,
      fragmentShader: `
        precision highp float;varying vec4 vCurrentClip;varying vec4 vPreviousClip;
        void main(){vec2 current=vCurrentClip.xy/max(vCurrentClip.w,.0001)*.5+.5;vec2 previous=vPreviousClip.xy/max(vPreviousClip.w,.0001)*.5+.5;vec2 velocity=current-previous;gl_FragColor=vec4(velocity*.5+.5,0.,1.);}
      `,
      depthTest: true,
      depthWrite: true,
      side: THREE.DoubleSide,
    });
    this.reactiveMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, depthTest: false, depthWrite: false });
    this.reactiveDecayMaterial = new THREE.ShaderMaterial({
      uniforms: { currentMask: { value: this.reactiveTarget.texture }, historyMask: { value: this.reactiveHistoryTarget.texture } },
      vertexShader: `varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`,
      fragmentShader: `varying vec2 vUv;uniform sampler2D currentMask;uniform sampler2D historyMask;void main(){float mask=max(texture2D(currentMask,vUv).r,texture2D(historyMask,vUv).r*.82);gl_FragColor=vec4(mask,mask,mask,1.);}`,
      depthTest: false,
      depthWrite: false,
    });
    this.velocityMaterial.onBeforeRender = (_renderer, _scene, _camera, _geometry, object) => {
      const previous = this.previousModelMatrices.get(object) ?? object.matrixWorld;
      this.velocityMaterial.uniforms.previousModelMatrix.value.copy(previous);
    };
    this.resolveMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tHistory: { value: this.historyTarget.texture },
        tVelocity: { value: this.velocityTarget.texture },
        tDepth: { value: depthTexture },
        tReactive: { value: this.reactiveTarget.texture },
        tReactiveHistory: { value: this.reactiveHistoryTarget.texture },
        inverseViewProjection: { value: this.inverseViewProjection },
        previousViewProjection: { value: this.previousViewProjection },
        cameraPositionWorld: { value: new THREE.Vector3() },
        resolution: { value: new THREE.Vector2(1, 1) },
        inputResolution: { value: new THREE.Vector2(1, 1) },
        historyValid: { value: 0 },
        historyWeight: { value: 0.68 },
        skyDistance: { value: 520 },
        cameraNear: { value: camera.near },
        cameraFar: { value: camera.far },
      },
      vertexShader: `varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`,
      fragmentShader: `
        precision highp float;varying vec2 vUv;uniform sampler2D tDiffuse;uniform sampler2D tHistory;uniform sampler2D tVelocity;uniform sampler2D tDepth;uniform sampler2D tReactive;uniform sampler2D tReactiveHistory;uniform mat4 inverseViewProjection;uniform mat4 previousViewProjection;uniform vec3 cameraPositionWorld;uniform vec2 resolution;uniform vec2 inputResolution;uniform float historyValid;uniform float historyWeight;uniform float skyDistance;uniform float cameraNear;uniform float cameraFar;
        vec4 sampleCurrent(vec2 uv){vec2 samplePosition=uv*inputResolution-.5;vec2 base=floor(samplePosition);vec2 f=fract(samplePosition);vec2 f2=f*f;vec2 f3=f2*f;vec2 w0=-.5*f3+f2-.5*f;vec2 w1=1.5*f3-2.5*f2+1.;vec2 w2=-1.5*f3+2.*f2+.5*f;vec2 w3=.5*f3-.5*f2;vec2 g0=w0+w1;vec2 g1=w2+w3;vec2 h0=(base-1.+w1/max(g0,vec2(.0001))+.5)/inputResolution;vec2 h1=(base+1.+w3/max(g1,vec2(.0001))+.5)/inputResolution;return texture2D(tDiffuse,vec2(h0.x,h0.y))*g0.x*g0.y+texture2D(tDiffuse,vec2(h1.x,h0.y))*g1.x*g0.y+texture2D(tDiffuse,vec2(h0.x,h1.y))*g0.x*g1.y+texture2D(tDiffuse,vec2(h1.x,h1.y))*g1.x*g1.y;}
        float linearDepth(float depth){float z=depth*2.-1.;return (2.*cameraNear*cameraFar)/max(cameraFar+cameraNear-z*(cameraFar-cameraNear),.0001);}
        void main(){
          vec4 current=sampleCurrent(vUv);float depth=texture2D(tDepth,vUv).r;float skyMask=smoothstep(.9985,.99995,depth);
          vec2 velocity=(texture2D(tVelocity,vUv).xy-.5)*2.;vec2 historyUv=vUv-velocity;
          vec4 farWorld=inverseViewProjection*vec4(vUv*2.-1.,1.,1.);vec3 rayOffset=farWorld.xyz/max(farWorld.w,.0001)-cameraPositionWorld;float rayLen=length(rayOffset);vec3 ray=rayLen>1e-5?rayOffset/rayLen:vec3(0.,0.,1.);vec3 skyWorld=cameraPositionWorld+ray*skyDistance;vec4 previousSky=previousViewProjection*vec4(skyWorld,1.);vec2 skyHistoryUv=previousSky.xy/max(previousSky.w,.0001)*.5+.5;historyUv=mix(historyUv,skyHistoryUv,skyMask);
          float inBounds=step(0.,historyUv.x)*step(historyUv.x,1.)*step(0.,historyUv.y)*step(historyUv.y,1.);vec4 history=texture2D(tHistory,clamp(historyUv,0.,1.));vec3 rawHistoryColor=history.rgb;
          vec2 texel=1./resolution;vec3 lo=current.rgb,hi=current.rgb;float mean=0.;float mean2=0.;
          for(int x=-1;x<=1;x++){for(int y=-1;y<=1;y++){vec3 sampleColor=sampleCurrent(vUv+vec2(float(x),float(y))*texel).rgb;lo=min(lo,sampleColor);hi=max(hi,sampleColor);float luma=dot(sampleColor,vec3(.2126,.7152,.0722));mean+=luma;mean2+=luma*luma;}}
          mean/=9.;mean2/=9.;float sigma=sqrt(max(0.,mean2-mean*mean));history.rgb=clamp(history.rgb,lo-vec3(.012+sigma*.35),hi+vec3(.012+sigma*.35));
          float currentDistance=linearDepth(depth);float historyDistance=linearDepth(history.a);float relativeDepthDelta=abs(currentDistance-historyDistance)/max(currentDistance,1.);float depthReject=1.-smoothstep(.0015,.012+length(velocity)*.08,relativeDepthDelta);float motionWeight=mix(1.,.38,smoothstep(.0015,.028,length(velocity)));
          float colorDelta=length(current.rgb-rawHistoryColor);float currentLuma=dot(current.rgb,vec3(.2126,.7152,.0722));float historyLuma=dot(rawHistoryColor,vec3(.2126,.7152,.0722));float lumaDelta=abs(currentLuma-historyLuma);float reactiveReject=1.-smoothstep(.018,.11,max(lumaDelta,colorDelta*.42));
          float neighborDepth=max(max(abs(linearDepth(texture2D(tDepth,vUv+vec2(texel.x,0.)).r)-currentDistance),abs(linearDepth(texture2D(tDepth,vUv-vec2(texel.x,0.)).r)-currentDistance)),max(abs(linearDepth(texture2D(tDepth,vUv+vec2(0.,texel.y)).r)-currentDistance),abs(linearDepth(texture2D(tDepth,vUv-vec2(0.,texel.y)).r)-currentDistance)))/max(currentDistance,1.);float silhouetteReject=1.-smoothstep(.004,.035,neighborDepth);
          float reactiveMask=max(texture2D(tReactive,vUv).r,texture2D(tReactiveHistory,historyUv).r);reactiveMask=smoothstep(.08,.22,reactiveMask);float weight=historyWeight*historyValid*inBounds*depthReject*motionWeight*reactiveReject*mix(.22,1.,silhouetteReject)*(1.-reactiveMask);
          vec3 resolved=mix(current.rgb,history.rgb,weight);gl_FragColor=vec4(resolved,depth);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });
    this.copyMaterial = new THREE.ShaderMaterial({
      uniforms: { source: { value: null } },
      vertexShader: `varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`,
      fragmentShader: `varying vec2 vUv;uniform sampler2D source;void main(){gl_FragColor=texture2D(source,vUv);}`,
      depthTest: false,
      depthWrite: false,
    });
    this.displayMaterial = new THREE.ShaderMaterial({
      uniforms: { source: { value: this.resolvedTarget.texture }, toneMappingExposure: { value: 1 }, resolution: { value: new THREE.Vector2(1, 1) } },
      vertexShader: `varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`,
      fragmentShader: `
        precision highp float;varying vec2 vUv;uniform sampler2D source;uniform float toneMappingExposure;uniform vec2 resolution;
        vec3 taaAces(vec3 color){color*=toneMappingExposure/0.6;const mat3 inputMat=mat3(vec3(.59719,.07600,.02840),vec3(.35458,.90834,.13383),vec3(.04823,.01566,.83777));const mat3 outputMat=mat3(vec3(1.60475,-.10208,-.00327),vec3(-.53108,1.10813,-.07276),vec3(-.07367,-.00605,1.07602));color=inputMat*color;vec3 a=color*(color+.0245786)-.000090537;vec3 b=color*(.983729*color+.4329510)+.238081;color=outputMat*(a/b);return clamp(color,0.,1.);}
        vec3 taaSrgb(vec3 color){return mix(pow(color,vec3(1./2.4))*1.055-.055,color*12.92,lessThanEqual(color,vec3(.0031308)));}
        void main(){vec2 texel=1./resolution;vec3 center=texture2D(source,vUv).rgb;vec3 north=texture2D(source,vUv+vec2(0.,texel.y)).rgb;vec3 south=texture2D(source,vUv-vec2(0.,texel.y)).rgb;vec3 east=texture2D(source,vUv+vec2(texel.x,0.)).rgb;vec3 west=texture2D(source,vUv-vec2(texel.x,0.)).rgb;vec3 lo=min(center,min(min(north,south),min(east,west)));vec3 hi=max(center,max(max(north,south),max(east,west)));vec3 sharpened=clamp(center+(center-(north+south+east+west)*.25)*.68,lo,hi);gl_FragColor=vec4(taaSrgb(taaAces(sharpened)),1.);}
      `,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.resolveQuad = new FullScreenQuad(this.resolveMaterial);
    this.copyQuad = new FullScreenQuad(this.copyMaterial);
    this.displayQuad = new FullScreenQuad(this.displayMaterial);
    this.reactiveDecayQuad = new FullScreenQuad(this.reactiveDecayMaterial);
    this.enabled = false;
  }

  setRequested(requested: boolean) {
    this.requested = requested;
    this.enabled = requested;
    if (!requested) this.invalidate();
  }

  setCamera(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
    this.resolveMaterial.uniforms.cameraNear.value = camera.near;
    this.resolveMaterial.uniforms.cameraFar.value = camera.far;
  }

  beginFrame() {
    if (!this.requested || this.jitterApplied) return;
    const width = Math.max(1, this.resolveMaterial.uniforms.resolution.value.x);
    const height = Math.max(1, this.resolveMaterial.uniforms.resolution.value.y);
    const halton = (index: number, base: number) => {
      let fraction = 1;
      let result = 0;
      for (let value = index; value > 0; value = Math.floor(value / base)) {
        fraction /= base;
        result += fraction * (value % base);
      }
      return result;
    };
    this.unjitteredProjection.copy(this.camera.projectionMatrix);
    const sample = (this.jitterIndex++ % 8) + 1;
    this.camera.projectionMatrix.elements[8] += (halton(sample, 2) - 0.5) * 2 / width;
    this.camera.projectionMatrix.elements[9] += (halton(sample, 3) - 0.5) * 2 / height;
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    this.jitterApplied = true;
  }

  endFrame() {
    if (!this.jitterApplied) return;
    this.camera.projectionMatrix.copy(this.unjitteredProjection);
    this.camera.projectionMatrixInverse.copy(this.unjitteredProjection).invert();
    this.jitterApplied = false;
  }

  invalidate() {
    if (this.valid) this.resetCount++;
    this.valid = false;
    this.historyFrames = 0;
  }

  setSize(width: number, height: number) {
    this.velocityTarget.setSize(width, height);
    this.reactiveTarget.setSize(width, height);
    this.reactiveHistoryTarget.setSize(width, height);
    this.reactiveHistoryScratch.setSize(width, height);
    this.resolveMaterial.uniforms.inputResolution.value.set(width, height);
    this.invalidate();
  }

  setOutputSize(width: number, height: number) {
    this.historyTarget.setSize(width, height);
    this.resolvedTarget.setSize(width, height);
    this.resolveMaterial.uniforms.resolution.value.set(width, height);
    this.displayMaterial.uniforms.resolution.value.set(width, height);
    this.invalidate();
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    if (!this.requested) return;
    const cameraPosition = this.camera.getWorldPosition(this.scratchCameraPosition);
    const cameraQuaternion = this.camera.getWorldQuaternion(this.scratchCameraQuaternion);
    const cameraTranslation = cameraPosition.distanceTo(this.previousCameraPosition);
    const cameraRotation = cameraQuaternion.angleTo(this.previousCameraQuaternion);
    if (this.valid && (cameraTranslation > 24 || cameraRotation > THREE.MathUtils.degToRad(7))) this.invalidate();
    const motionFactor = THREE.MathUtils.clamp(
      Math.max(cameraTranslation / 1.5, cameraRotation / THREE.MathUtils.degToRad(0.7)),
      0,
      1,
    );
    this.resolveMaterial.uniforms.historyWeight.value = THREE.MathUtils.lerp(0.68, 0.38, motionFactor);

    const currentViewProjection = this.scratchViewProjection.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.inverseViewProjection.copy(currentViewProjection).invert();
    if (!this.valid) this.previousViewProjection.copy(currentViewProjection);

    const previousOverride = this.scene.overrideMaterial;
    const previousClearColor = renderer.getClearColor(this.scratchClearColor);
    const previousClearAlpha = renderer.getClearAlpha();
    try {
      const velocityExcluded: THREE.Object3D[] = [];
      this.scene.traverseVisible((object) => {
        if (!(object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points)) return;
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        const excludesVelocity = object instanceof THREE.Line || object instanceof THREE.Points || materials.some((material) =>
          material.transparent || material.opacity < 0.999 || material.depthWrite === false
        );
        if (!excludesVelocity) return;
        velocityExcluded.push(object);
        object.visible = false;
      });
      try {
        this.scene.overrideMaterial = this.velocityMaterial;
        renderer.setRenderTarget(this.velocityTarget);
        renderer.setClearColor(this.velocityClearColor, 1);
        renderer.clear();
        renderer.render(this.scene, this.camera);
      } finally {
        this.scene.overrideMaterial = previousOverride;
        velocityExcluded.forEach((object) => { object.visible = true; });
      }

      const reactiveHidden: THREE.Object3D[] = [];
      this.scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points)) return;
        if (object.userData.temporalReactive) return;
        if (object.visible) {
          reactiveHidden.push(object);
          object.visible = false;
        }
      });
      try {
        this.scene.overrideMaterial = this.reactiveMaterial;
        renderer.setRenderTarget(this.reactiveTarget);
        renderer.setClearColor(0x000000, 1);
        renderer.clear(true, false, false);
        renderer.render(this.scene, this.camera);
      } finally {
        this.scene.overrideMaterial = previousOverride;
        reactiveHidden.forEach((object) => { object.visible = true; });
      }
    } finally {
      renderer.setClearColor(previousClearColor, previousClearAlpha);
    }

    this.resolveMaterial.uniforms.tDiffuse.value = readBuffer.texture;
    this.resolveMaterial.uniforms.tHistory.value = this.historyTarget.texture;
    this.resolveMaterial.uniforms.tVelocity.value = this.velocityTarget.texture;
    this.resolveMaterial.uniforms.cameraPositionWorld.value.copy(cameraPosition);
    this.resolveMaterial.uniforms.historyValid.value = this.valid ? 1 : 0;
    renderer.setRenderTarget(this.resolvedTarget);
    renderer.clear();
    this.resolveQuad.render(renderer);

    this.copyMaterial.uniforms.source.value = this.resolvedTarget.texture;
    renderer.setRenderTarget(this.historyTarget);
    renderer.clear();
    this.copyQuad.render(renderer);
    this.reactiveDecayMaterial.uniforms.currentMask.value = this.reactiveTarget.texture;
    this.reactiveDecayMaterial.uniforms.historyMask.value = this.reactiveHistoryTarget.texture;
    renderer.setRenderTarget(this.reactiveHistoryScratch);
    renderer.clear(true, false, false);
    this.reactiveDecayQuad.render(renderer);
    [this.reactiveHistoryTarget, this.reactiveHistoryScratch] = [this.reactiveHistoryScratch, this.reactiveHistoryTarget];
    this.resolveMaterial.uniforms.tReactiveHistory.value = this.reactiveHistoryTarget.texture;
    this.displayMaterial.uniforms.source.value = this.resolvedTarget.texture;
    this.displayMaterial.uniforms.toneMappingExposure.value = renderer.toneMappingExposure;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (this.clear) renderer.clear();
    this.displayQuad.render(renderer);

    this.trackedObjects = 0;
    this.scene.traverseVisible((object) => {
      if (!(object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points)) return;
      const stored = this.previousModelMatrices.get(object);
      if (stored) stored.copy(object.matrixWorld);
      else this.previousModelMatrices.set(object, object.matrixWorld.clone());
      this.trackedObjects++;
    });
    this.previousViewProjection.copy(currentViewProjection);
    this.previousCameraPosition.copy(cameraPosition);
    this.previousCameraQuaternion.copy(cameraQuaternion);
    this.valid = true;
    this.historyFrames++;
  }

  get diagnostics() {
    return { valid: this.valid, frames: this.historyFrames, resets: this.resetCount, trackedObjects: this.trackedObjects, jitterIndex: this.jitterIndex };
  }

  dispose() {
    this.historyTarget.dispose();
    this.resolvedTarget.dispose();
    this.velocityTarget.dispose();
    this.reactiveTarget.dispose();
    this.reactiveHistoryTarget.dispose();
    this.reactiveHistoryScratch.dispose();
    this.resolveMaterial.dispose();
    this.velocityMaterial.dispose();
    this.reactiveMaterial.dispose();
    this.reactiveDecayMaterial.dispose();
    this.copyMaterial.dispose();
    this.displayMaterial.dispose();
    this.resolveQuad.dispose();
    this.copyQuad.dispose();
    this.displayQuad.dispose();
    this.reactiveDecayQuad.dispose();
  }
}
