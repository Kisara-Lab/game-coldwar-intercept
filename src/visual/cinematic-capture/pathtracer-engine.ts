import * as THREE from "three";
import { WebGPUPathTracer } from "three-gpu-pathtracer/webgpu";
import { buildPhysicalSkyEnvTexture } from "./physical-sky-env";
import type {
  CaptureProgress,
  CaptureResolutionPreset,
  CaptureResult,
  CaptureSettings,
} from "./types";

function resolveCaptureDimensions(
  preset: CaptureResolutionPreset,
  viewportW: number,
  viewportH: number,
  maxTextureSize: number,
): { width: number; height: number } {
  const aspect = Math.max(0.5, viewportW / Math.max(1, viewportH));
  let targetW = Math.round(viewportW);
  if (preset === "2k") targetW = Math.max(targetW, 2560);
  if (preset === "4k") targetW = Math.max(targetW, 3840);
  const clampedW = Math.min(targetW, Math.max(512, maxTextureSize));
  const clampedH = Math.min(Math.round(clampedW / aspect), Math.max(512, maxTextureSize));
  return { width: clampedW, height: clampedH };
}

function isObjectEffectivelyVisible(obj: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (!cur.visible) return false;
    cur = cur.parent;
  }
  return true;
}

function shouldSkipMeshForBvh(mesh: THREE.Mesh): boolean {
  if (!isObjectEffectivelyVisible(mesh)) return true;
  if (!mesh.geometry || !mesh.geometry.attributes?.position) return true;
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  if (!mat) return true;

  const n = (mesh.name || "").toLowerCase();
  let pName = "";
  let cur: THREE.Object3D | null = mesh.parent;
  while (cur) {
    if (cur.name) pName += " " + cur.name.toLowerCase();
    cur = cur.parent;
  }
  const combined = `${n} ${pName}`;
  if (/ocean|sea|water|sky|cloud|fog|aurora|storm|rain|bolt|radar|cone|ring|grid|wake|foam|smoke|plume|trail|flare|chaff|flame|exhaust|flash|spark|tracer|glow|atmosphere|backdrop/.test(combined)) {
    return true;
  }
  if (mat instanceof THREE.ShaderMaterial) return true;
  if ((mat as { isNodeMaterial?: boolean }).isNodeMaterial && mat.transparent) return true;
  if (mat.blending === THREE.AdditiveBlending) return true;
  if (mat.transparent && (mat.opacity ?? 1) < 0.72) return true;
  const box = mesh.geometry.boundingBox ?? (mesh.geometry.computeBoundingBox(), mesh.geometry.boundingBox);
  if (box) {
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    if (Math.max(size.x, size.z) > 650 && size.y < 12) return true;
    if (maxDim > 650) return true;
    if (mat.side === THREE.BackSide && maxDim > 120) return true;
  }
  return false;
}

function toSafeStandardMaterial(src: THREE.Material): THREE.MeshStandardMaterial {
  if (src instanceof THREE.MeshStandardMaterial || src instanceof THREE.MeshPhysicalMaterial) {
    const m = src.clone();
    m.envMapIntensity = 1.0;
    return m;
  }
  const anyMat = src as THREE.MeshLambertMaterial & {
    color?: THREE.Color;
    map?: THREE.Texture;
    emissive?: THREE.Color;
    emissiveIntensity?: number;
  };
  return new THREE.MeshStandardMaterial({
    color: anyMat.color ? anyMat.color.clone() : new THREE.Color(0x9aa4ad),
    map: anyMat.map ?? null,
    roughness: 0.48,
    metalness: 0.32,
    emissive: anyMat.emissive ? anyMat.emissive.clone() : new THREE.Color(0x000000),
    emissiveIntensity: anyMat.emissiveIntensity ?? 0,
    side: src.side,
  });
}

function extractBvhScene(sourceScene: THREE.Scene): {
  ptScene: THREE.Scene;
  meshCount: number;
  triangleCount: number;
  dispose: () => void;
} {
  sourceScene.updateMatrixWorld(true);
  const ptScene = new THREE.Scene();
  const disposables: Array<{ dispose: () => void }> = [];
  let meshCount = 0;
  let triangleCount = 0;

  sourceScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj instanceof THREE.InstancedMesh) return;
    if (shouldSkipMeshForBvh(obj)) return;

    const srcGeo = obj.geometry;
    const pos = srcGeo.attributes.position;
    if (!pos || pos.count < 3) return;

    const geo = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
    if (!geo.attributes.normal) geo.computeVertexNormals();
    for (const key of Object.keys(geo.attributes)) {
      if (key !== "position" && key !== "normal" && key !== "uv") {
        geo.deleteAttribute(key);
      }
    }
    disposables.push(geo);

    const srcMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const mat = toSafeStandardMaterial(srcMat);
    disposables.push(mat);

    const cloned = new THREE.Mesh(geo, mat);
    cloned.matrixAutoUpdate = false;
    cloned.matrix.copy(obj.matrixWorld);
    cloned.matrixWorld.copy(obj.matrixWorld);
    ptScene.add(cloned);

    meshCount++;
    triangleCount += Math.floor(geo.attributes.position.count / 3);
  });

  ptScene.updateMatrixWorld(true);
  return {
    ptScene,
    meshCount,
    triangleCount,
    dispose: () => {
      for (const d of disposables) {
        try { d.dispose(); } catch { /* ignore */ }
      }
    },
  };
}

export class BvhPathTracerEngine {
  async detectBackend(): Promise<"bvh-pathtracer"> {
    return "bvh-pathtracer";
  }

  async capture(params: {
    renderer: any;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    settings: CaptureSettings;
    signal?: AbortSignal;
    onProgress?: (p: CaptureProgress) => void;
    onPreview?: (dataUrl: string) => void;
  }): Promise<CaptureResult | null> {
    const { renderer, scene, camera, settings, signal, onProgress, onPreview } = params;
    const t0 = performance.now();
    const canvas = renderer.domElement as HTMLCanvasElement;
    const viewport = renderer.getSize(new THREE.Vector2());
    const { width, height } = resolveCaptureDimensions(
      settings.resolution,
      viewport.x || canvas.width,
      viewport.y || canvas.height,
      4096,
    );

    onProgress?.({
      phase: "preparing",
      sample: 0,
      totalSamples: settings.samples,
      progress: 0.03,
      backend: "bvh-pathtracer",
      elapsedMs: performance.now() - t0,
    });

    const mime = settings.format === "webp" ? "image/webp" : "image/png";
    const beforeDataUrl = canvas.toDataURL(mime, 0.94);

    const prevToneMapping = renderer.toneMapping;
    const prevExposure = renderer.toneMappingExposure;
    const prevSize = renderer.getSize(new THREE.Vector2());
    const prevPixelRatio = renderer.getPixelRatio();

    const mood = settings.skyMood ?? "auto";
    const envTex = buildPhysicalSkyEnvTexture({
      sunElevationDeg: settings.sunElevationDeg,
      sunAzimuthDeg: settings.sunAzimuthDeg,
      sunIntensity: settings.sunIntensity,
      isNightOrTwilight: settings.sunElevationDeg < 4,
      mood,
      cloudDensity: settings.cloudDensity,
    });
    const extracted = extractBvhScene(scene);
    extracted.ptScene.environment = envTex;
    extracted.ptScene.background = envTex;

    const ptCamera = camera.clone();
    ptCamera.aspect = width / height;
    ptCamera.updateProjectionMatrix();
    ptCamera.updateMatrixWorld(true);

    let pathTracer: WebGPUPathTracer | null = null;
    try {
      onProgress?.({
        phase: "building-bvh",
        sample: 0,
        totalSamples: settings.samples,
        progress: 0.08,
        backend: "bvh-pathtracer",
        elapsedMs: performance.now() - t0,
        meshCount: extracted.meshCount,
        triangleCount: extracted.triangleCount,
      });
      await new Promise((r) => requestAnimationFrame(() => r(undefined)));

      renderer.setPixelRatio(1);
      renderer.setSize(width, height, false);
      renderer.toneMapping = settings.toneMapping === "agx"
        ? THREE.AgXToneMapping
        : THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = settings.exposure;

      pathTracer = new WebGPUPathTracer(renderer);
      const total = Math.max(4, Math.min(128, Math.round(settings.samples)));
      pathTracer.maxBounces = Math.max(1, Math.min(8, Math.round(settings.bounces)));
      pathTracer.maxSamples = total;
      pathTracer.multipleImportanceSampling = true;
      pathTracer.filterGlossyFactor = 0.5;
      pathTracer.renderScale = 1;
      pathTracer.dynamicLowRes = false;
      pathTracer.renderDelay = 0;
      pathTracer.fadeDuration = 0;
      pathTracer.renderToCanvas = true;
      await pathTracer.setScene(extracted.ptScene, ptCamera);

      let completed = 0;
      for (let i = 0; i < total; i++) {
        if (signal?.aborted) {
          onProgress?.({
            phase: "cancelled",
            sample: i,
            totalSamples: total,
            progress: i / total,
            backend: "bvh-pathtracer",
            elapsedMs: performance.now() - t0,
          });
          if (i < 2) return null;
          break;
        }
        pathTracer.renderSample();
        completed = i + 1;
        if (onPreview && (i === 0 || completed % 4 === 0 || completed === total)) {
          onPreview(canvas.toDataURL("image/webp", 0.92));
        }
        onProgress?.({
          phase: "tracing",
          sample: completed,
          totalSamples: total,
          progress: 0.12 + (completed / total) * 0.82,
          backend: "bvh-pathtracer",
          elapsedMs: performance.now() - t0,
          meshCount: extracted.meshCount,
          triangleCount: extracted.triangleCount,
        });
        await new Promise((r) => requestAnimationFrame(() => r(undefined)));
      }

      const ptRawDataUrl = canvas.toDataURL(mime, 0.94);
      const elapsedMs = performance.now() - t0;
      onProgress?.({
        phase: "done",
        sample: completed,
        totalSamples: total,
        progress: 1,
        backend: "bvh-pathtracer",
        elapsedMs,
        meshCount: extracted.meshCount,
        triangleCount: extracted.triangleCount,
      });

      return {
        beforeDataUrl,
        afterDataUrl: ptRawDataUrl,
        ptRawDataUrl,
        compositeDataUrl: ptRawDataUrl,
        width,
        height,
        backend: "bvh-pathtracer",
        samples: completed,
        elapsedMs,
        format: settings.format,
        meshCount: extracted.meshCount,
        triangleCount: extracted.triangleCount,
      };
    } finally {
      try { pathTracer?.dispose(); } catch { /* ignore */ }
      extracted.dispose();
      envTex.dispose();
      renderer.setPixelRatio(prevPixelRatio);
      renderer.setSize(prevSize.x, prevSize.y, false);
      renderer.toneMapping = prevToneMapping;
      renderer.toneMappingExposure = prevExposure;
    }
  }

  dispose(): void {
    /* nothing retained */
  }
}
