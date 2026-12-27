import * as THREE from "three";

export interface ShipNocturnalLightingController {
  readonly group: THREE.Group;
  readonly activeFactor: () => number;
  setSearchlightEnabled(enabled: boolean): void;
  isSearchlightEnabled(): boolean;
  update(factor: number, elapsedSeconds: number): void;
  dispose(): void;
}

/**
 * Attaches realistic naval nocturnal illumination to a warship hull:
 *  - Warm amber bridge window glow strips & deck worklights
 *  - Stern helipad / flight-deck landing floodlights & perimeter beacons
 *  - Bow articulated sweeping volumetric searchlight (beam cone + dynamic PointLight)
 *
 * Fully dormant during daylight (`factor <= 0.01`, zero GPU cost) and smoothly
 * ramps up through dusk -> blue hour -> midnight, feeding directly into
 * WebGPU ClusteredLighting and Froxel volumetric fog.
 */
export function attachShipNocturnalLighting(
  ship: THREE.Group,
  options?: { isLongBeach?: boolean; searchlightEnabled?: boolean },
): ShipNocturnalLightingController {
  const isLongBeach = Boolean(options?.isLongBeach);
  let searchlightEnabled = Boolean(options?.searchlightEnabled);
  const group = new THREE.Group();
  group.name = "ship-nocturnal-rig";
  ship.add(group);

  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  // ==================== BRIDGE & SUPERSTRUCTURE WARM AMBER LIGHTS ====================
  const anchors = ship.userData.nocturnalAnchors as
    | {
        bridgeLight?: [number, number, number];
        midDeckLight?: [number, number, number];
        fwdStrip?: [number, number, number];
        fwdStripWidth?: number;
        sideStrip?: [number, number, number];
        cabinStrip?: [number, number, number];
        helipadLight?: [number, number, number];
        padMarkerXs?: [number, number];
        padMarkerZ?: number;
        padMarkerY?: number;
        searchlightPivot?: [number, number, number];
      }
    | undefined;

  const bridgeLight = new THREE.PointLight(0xffb45a, 0, 56, 1.5);
  bridgeLight.name = "nocturnal-bridge-amber";
  if (anchors?.bridgeLight) bridgeLight.position.set(...anchors.bridgeLight);
  else bridgeLight.position.set(isLongBeach ? 8 : 6, isLongBeach ? 13.5 : 12.2, 0);
  bridgeLight.visible = false;
  group.add(bridgeLight);

  const midDeckLight = new THREE.PointLight(0xffc97a, 0, 44, 1.6);
  midDeckLight.name = "nocturnal-middeck-worklight";
  if (anchors?.midDeckLight) midDeckLight.position.set(...anchors.midDeckLight);
  else midDeckLight.position.set(isLongBeach ? -3 : -4, isLongBeach ? 9.5 : 9.0, 2.8);
  midDeckLight.visible = false;
  group.add(midDeckLight);

  // Subtle emissive warm-amber bridge window glow strips (port, starboard, forward)
  const windowMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xffc66e,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  const fwdStripGeom = track(new THREE.BoxGeometry(0.18, 0.42, anchors?.fwdStripWidth ?? (isLongBeach ? 4.4 : 4.8)));
  const fwdStrip = new THREE.Mesh(fwdStripGeom, windowMat);
  if (anchors?.fwdStrip) fwdStrip.position.set(...anchors.fwdStrip);
  else fwdStrip.position.set(isLongBeach ? 9.6 : 10.6, isLongBeach ? 14.0 : 12.3, 0);
  group.add(fwdStrip);

  const sideStripGeom = track(new THREE.BoxGeometry(3.2, 0.36, 0.16));
  const [sx, sy, sz] = anchors?.sideStrip ?? [isLongBeach ? 7.6 : 8.4, isLongBeach ? 14.0 : 12.3, isLongBeach ? 2.55 : 2.75];
  const [cx, cy, cz] = anchors?.cabinStrip ?? [isLongBeach ? -2.0 : -1.5, isLongBeach ? 10.2 : 9.6, isLongBeach ? 3.1 : 3.25];
  for (const sideZ of [-1, 1]) {
    const strip = new THREE.Mesh(sideStripGeom, windowMat);
    strip.position.set(sx, sy, sideZ * sz);
    group.add(strip);
    const cabinStrip = new THREE.Mesh(sideStripGeom, windowMat);
    cabinStrip.scale.set(1.6, 0.85, 1);
    cabinStrip.position.set(cx, cy, sideZ * cz);
    group.add(cabinStrip);
  }

  // ==================== STERN HELIPAD FLOODLIGHTS ====================
  const helipadLight = new THREE.PointLight(0xffe1a8, 0, 48, 1.55);
  helipadLight.name = "nocturnal-helipad-flood";
  if (anchors?.helipadLight) helipadLight.position.set(...anchors.helipadLight);
  else helipadLight.position.set(isLongBeach ? -21 : -24, 7.6, 0);
  helipadLight.visible = false;
  group.add(helipadLight);

  const padMarkerMat = track(
    new THREE.MeshBasicMaterial({
      color: 0x62ffab,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  const padMarkerGeom = track(new THREE.SphereGeometry(0.18, 8, 8));
  const padXs = anchors?.padMarkerXs ?? [isLongBeach ? -18.5 : -20.5, isLongBeach ? -25.5 : -28.0];
  const padZ = anchors?.padMarkerZ ?? 2.8;
  const padY = anchors?.padMarkerY ?? 5.2;
  for (const px of padXs) {
    for (const pz of [-padZ, padZ]) {
      const m = new THREE.Mesh(padMarkerGeom, padMarkerMat);
      m.position.set(px, padY, pz);
      group.add(m);
    }
  }

  // ==================== BOW SWEEPING VOLUMETRIC SEARCHLIGHT ====================
  const searchlightPivot = new THREE.Group();
  searchlightPivot.name = "nocturnal-searchlight-pivot";
  if (anchors?.searchlightPivot) searchlightPivot.position.set(...anchors.searchlightPivot);
  else searchlightPivot.position.set(isLongBeach ? 10.2 : 11.4, isLongBeach ? 11.8 : 11.2, 0);
  group.add(searchlightPivot);

  const housingMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xe6f4ff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  const emitterOrb = new THREE.Mesh(track(new THREE.SphereGeometry(0.32, 10, 10)), housingMat);
  searchlightPivot.add(emitterOrb);

  // Feathered dual-layer volumetric beam cone using grayscale RGB alphaMap
  // (WebGPU alphaMap reads luminance/green channel cleanly so far end fades to zero with zero hard edges!)
  const beamCanvas = document.createElement("canvas");
  beamCanvas.width = 4;
  beamCanvas.height = 128;
  const beamCtx = beamCanvas.getContext("2d");
  if (beamCtx) {
    beamCtx.fillStyle = "rgb(0,0,0)";
    beamCtx.fillRect(0, 0, 4, 128);
    const grad = beamCtx.createLinearGradient(0, 0, 0, 128);
    // In ConeGeometry UV, v=1 (y=0) is emitter apex, v=0 (y=128) is wide open far end
    grad.addColorStop(0.0, "rgb(20,20,20)");
    grad.addColorStop(0.06, "rgb(220,220,220)");
    grad.addColorStop(0.28, "rgb(145,145,145)");
    grad.addColorStop(0.62, "rgb(52,52,52)");
    grad.addColorStop(0.88, "rgb(12,12,12)");
    grad.addColorStop(1.0, "rgb(0,0,0)");
    beamCtx.fillStyle = grad;
    beamCtx.fillRect(0, 0, 4, 128);
  }
  const beamAlphaMap = track(new THREE.CanvasTexture(beamCanvas));
  const beamLen = 58;
  const beamGeom = track(new THREE.ConeGeometry(6.6, beamLen, 24, 1, true));
  beamGeom.rotateZ(Math.PI * 0.5);
  beamGeom.translate(beamLen * 0.5, 0, 0);
  const beamMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xcce8ff,
      alphaMap: beamAlphaMap,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    }),
  );
  const beamMesh = new THREE.Mesh(beamGeom, beamMat);
  beamMesh.rotation.z = -0.17; // dip slightly down onto the bow ocean
  beamMesh.visible = false;
  searchlightPivot.add(beamMesh);

  const coreBeamGeom = track(new THREE.ConeGeometry(2.6, beamLen * 0.88, 20, 1, true));
  coreBeamGeom.rotateZ(Math.PI * 0.5);
  coreBeamGeom.translate(beamLen * 0.44, 0, 0);
  const coreBeamMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xe6f4ff,
      alphaMap: beamAlphaMap,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    }),
  );
  const coreBeamMesh = new THREE.Mesh(coreBeamGeom, coreBeamMat);
  coreBeamMesh.rotation.z = -0.17;
  coreBeamMesh.visible = false;
  searchlightPivot.add(coreBeamMesh);

  // Projected light pool sliding across the ocean ahead of the bow
  const searchPoolLight = new THREE.PointLight(0xd8eeff, 0, 96, 1.35);
  searchPoolLight.name = "nocturnal-searchlight-pool";
  searchPoolLight.position.set(36, -4.5, 0);
  searchPoolLight.visible = false;
  searchlightPivot.add(searchPoolLight);

  let currentFactor = 0;

  function update(factor: number, elapsedSeconds: number) {
    currentFactor = THREE.MathUtils.clamp(factor, 0, 1);
    const active = currentFactor > 0.015;
    group.visible = active;
    if (!active) {
      bridgeLight.visible = false;
      midDeckLight.visible = false;
      helipadLight.visible = false;
      searchPoolLight.visible = false;
      beamMesh.visible = false;
      coreBeamMesh.visible = false;
      bridgeLight.intensity = 0;
      midDeckLight.intensity = 0;
      helipadLight.intensity = 0;
      searchPoolLight.intensity = 0;
      return;
    }

    const pulse = 0.94 + Math.sin(elapsedSeconds * 1.9) * 0.06;
    bridgeLight.visible = true;
    midDeckLight.visible = true;
    helipadLight.visible = true;

    bridgeLight.intensity = 2.4 * currentFactor * pulse;
    midDeckLight.intensity = 1.6 * currentFactor * pulse;
    helipadLight.intensity = 2.0 * currentFactor;

    windowMat.opacity = 0.85 * currentFactor;
    padMarkerMat.opacity = 0.9 * currentFactor;

    if (searchlightEnabled) {
      emitterOrb.visible = true;
      searchPoolLight.visible = true;
      beamMesh.visible = true;
      coreBeamMesh.visible = true;
      searchPoolLight.intensity = 3.8 * currentFactor;
      housingMat.opacity = 0.95 * currentFactor;
      beamMat.opacity = 0.11 * currentFactor;
      coreBeamMat.opacity = 0.17 * currentFactor;
      // Gentle naval sweep across the bow sector (±32°)
      searchlightPivot.rotation.y = Math.sin(elapsedSeconds * 0.38) * 0.56;
    } else {
      emitterOrb.visible = false;
      searchPoolLight.visible = false;
      beamMesh.visible = false;
      coreBeamMesh.visible = false;
      searchPoolLight.intensity = 0;
    }
  }

  return {
    group,
    activeFactor: () => currentFactor,
    setSearchlightEnabled(enabled: boolean) {
      searchlightEnabled = enabled;
    },
    isSearchlightEnabled: () => searchlightEnabled,
    update,
    dispose() {
      group.removeFromParent();
      for (const item of disposables) item.dispose();
    },
  };
}
