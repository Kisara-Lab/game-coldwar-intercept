import * as THREE from "three";
import { applySurfaceDetail } from "../visual/material-textures.js";
import { registerAssetDetailLod } from "../visual/asset-detail-lod.js";
import { addThreatSurfaceDetail, attachThreatEffects } from "./model-helpers.js";
import type { ThreatDefinition } from "./types.js";

export interface FlashveilRig {
  airbrakePivots: THREE.Group[];
  flashRings: THREE.Mesh[];
  dustPorts: THREE.Object3D[];
  coreGroup: THREE.Group;
}

function makeMat(
  color: number,
  metalness: number,
  roughness: number,
  finish: "missile-skin" | "dark-metal" = "missile-skin",
  emissive = 0x000000,
  emissiveIntensity = 0,
) {
  return applySurfaceDetail(
    new THREE.MeshStandardMaterial({
      color,
      metalness,
      roughness,
      emissive,
      emissiveIntensity,
    }),
    finish,
    0.22,
  );
}

/**
 * Speculative Cold War anti-ship precursor dazzling & metallic-dust weapon:
 * P-98 "FLASHVEIL" (Заря-М) — forward axis -Z.
 *
 * Quality-tiered LOD (qualityAware: true):
 *  - low:    8-sided reduced fuselage + flat quad airbrakes + minimal flash band (~160 tris)
 *  - high:   24-sided fuselage + beveled decelerator petals + 3 magnesium charge rings + metallic louvers (~1,200 tris)
 *  - ultra:  micro-detail quartz flash cages, protective struts, 24 centrifugal dust ports, hydraulic hinge linkages,
 *            bolted circumferential flange clamps, dorsal telemetry blades & umbilical raceways (~3,600+ tris)
 */
export function createP98FlashveilModel() {
  const group = new THREE.Group();
  group.name = "P-98 Flashveil missile";
  group.userData.weaponVisualId = "P-98 Flashveil";
  group.userData.forwardAxis = "-Z";

  const bodyMat = makeMat(0xbcc3c7, 0.42, 0.38, "missile-skin");
  const noseMat = makeMat(0x283238, 0.35, 0.32, "dark-metal");
  const darkMat = makeMat(0x2a3136, 0.62, 0.36, "dark-metal");
  const titaniumMat = makeMat(0x88939a, 0.72, 0.28, "dark-metal");
  const chaffBandMat = makeMat(0xc8d2dc, 0.82, 0.22, "missile-skin");
  const warningMat = makeMat(0xd99b26, 0.28, 0.46, "missile-skin");
  const flashRingMat = makeMat(0xf4f9ff, 0.15, 0.18, "missile-skin", 0xdbeeff, 0.42);
  const lensGlassMat = new THREE.MeshStandardMaterial({
    color: 0xeaf6ff,
    metalness: 0.1,
    roughness: 0.08,
    emissive: 0xaadfff,
    emissiveIntensity: 0.35,
    transparent: true,
    opacity: 0.82,
  });

  const radius = 0.62;
  const bodyLen = 6.9;
  const noseLen = 1.65;
  const totalLen = bodyLen + noseLen;

  // --- Shared animated core holder (always visible across high/ultra; mirrors simple brakes on low) ---
  const coreGroup = new THREE.Group();
  coreGroup.name = "flashveil-core";
  group.add(coreGroup);

  const airbrakePivots: THREE.Group[] = [];
  const flashRings: THREE.Mesh[] = [];
  const dustPorts: THREE.Object3D[] = [];

  // ==================== TIER 1: LOW-POLY REDUCED AIRFRAME ====================
  const lowGroup = new THREE.Group();
  lowGroup.name = "P-98 Flashveil Low";
  lowGroup.visible = false;
  const lowBody = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.94, radius, bodyLen, 8), bodyMat);
  lowBody.rotation.x = Math.PI * 0.5;
  lowGroup.add(lowBody);
  const lowNose = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.94, noseLen, 8), noseMat);
  lowNose.rotation.x = -Math.PI * 0.5;
  lowNose.position.z = -(bodyLen * 0.5 + noseLen * 0.5);
  lowGroup.add(lowNose);
  const lowFlashBand = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.01, radius * 1.01, 1.4, 8), flashRingMat);
  lowFlashBand.rotation.x = Math.PI * 0.5;
  lowFlashBand.position.z = -1.1;
  lowGroup.add(lowFlashBand);
  for (let i = 0; i < 4; i++) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.15, 1.3), darkMat);
    const angle = i * Math.PI * 0.5 + Math.PI * 0.25;
    fin.position.set(Math.cos(angle) * (radius + 0.45), Math.sin(angle) * (radius + 0.45), 2.5);
    fin.rotation.z = angle + Math.PI * 0.5;
    lowGroup.add(fin);
  }
  const lowNozzle = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.55, radius * 0.78, 0.7, 8), darkMat);
  lowNozzle.rotation.x = Math.PI * 0.5;
  lowNozzle.position.z = bodyLen * 0.5 + 0.35;
  lowGroup.add(lowNozzle);
  group.add(lowGroup);

  // ==================== TIER 2: HIGH-RES AIRFRAME (High + Ultra) ====================
  const hiGroup = new THREE.Group();
  hiGroup.name = "P-98 Flashveil High";

  const mainBody = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.97, radius, bodyLen * 0.62, 24),
    bodyMat,
  );
  mainBody.rotation.x = Math.PI * 0.5;
  mainBody.position.z = 1.25;
  mainBody.castShadow = true;
  hiGroup.add(mainBody);

  // Forward metallic-dust dispenser canister (distinct silver matte ribbed hull)
  const dustBay = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 1.01, radius * 1.01, 2.55, 24),
    chaffBandMat,
  );
  dustBay.rotation.x = Math.PI * 0.5;
  dustBay.position.z = -1.65;
  dustBay.castShadow = true;
  hiGroup.add(dustBay);

  // Blunt faceted optical flash nosecap (not a sleek anti-armor cone!)
  const noseCollar = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.86, radius * 1.01, 0.65, 20),
    darkMat,
  );
  noseCollar.rotation.x = Math.PI * 0.5;
  noseCollar.position.z = -3.22;
  hiGroup.add(noseCollar);
  const noseDome = new THREE.Mesh(
    new THREE.SphereGeometry(radius * 0.86, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.5),
    noseMat,
  );
  noseDome.rotation.x = -Math.PI * 0.5;
  noseDome.scale.set(1, 1.35, 1);
  noseDome.position.z = -3.5;
  hiGroup.add(noseDome);

  // Warning stripes
  for (const z of [-2.95, -0.35, 1.95]) {
    const stripe = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 1.022, radius * 1.022, 0.22, 24),
      warningMat,
    );
    stripe.rotation.x = Math.PI * 0.5;
    stripe.position.z = z;
    hiGroup.add(stripe);
  }

  // 3 Magnesium-flash airburst charge rings (glow brightly on each flash!)
  for (const [idx, z] of ([-2.35, -1.65, -0.95] as const).entries()) {
    const ringMat = flashRingMat.clone();
    const ring = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 1.032, radius * 1.032, 0.28, 24),
      ringMat,
    );
    ring.rotation.x = Math.PI * 0.5;
    ring.position.z = z;
    ring.name = `flash-charge-ring-${idx + 1}`;
    hiGroup.add(ring);
    flashRings.push(ring);
  }

  // 4 Articulated aerobraking decelerator wings/petals (fold out during slow descent!)
  const brakeShape = new THREE.Shape();
  brakeShape.moveTo(-0.26, 0);
  brakeShape.lineTo(0.26, 0);
  brakeShape.lineTo(0.46, 1.55);
  brakeShape.lineTo(0.24, 1.95);
  brakeShape.lineTo(-0.24, 1.95);
  brakeShape.lineTo(-0.46, 1.55);
  brakeShape.closePath();
  const brakeGeom = new THREE.ExtrudeGeometry(brakeShape, {
    depth: 0.06,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.015,
    bevelSegments: 2,
  });
  brakeGeom.translate(0, 0, -0.03);

  for (let i = 0; i < 4; i++) {
    const angle = i * Math.PI * 0.5 + Math.PI * 0.25;
    const mount = new THREE.Group();
    mount.rotation.z = angle;
    mount.position.z = 2.05;
    const pivot = new THREE.Group();
    pivot.name = `airbrake-pivot-${i + 1}`;
    pivot.position.set(0, radius * 0.98, 0);
    // Resting folded flat along +Z aft fuselage (x rotation = -PI/2 puts +Y along -Z? Wait: rotateX(PI/2) puts +Y along +Z)
    pivot.rotation.x = Math.PI * 0.5 - 0.08;
    const petal = new THREE.Mesh(brakeGeom, titaniumMat);
    petal.castShadow = true;
    pivot.add(petal);
    const orangeTip = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.24, 0.085), warningMat);
    orangeTip.position.set(0, 1.72, 0);
    pivot.add(orangeTip);
    mount.add(pivot);
    hiGroup.add(mount);
    airbrakePivots.push(pivot);
  }

  // Tail parachute drogue cap + main sustainer nozzle
  const tailShroud = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.88, radius * 1.0, 0.72, 24),
    darkMat,
  );
  tailShroud.rotation.x = Math.PI * 0.5;
  tailShroud.position.z = bodyLen * 0.5 + 0.1;
  hiGroup.add(tailShroud);
  const nozzle = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.46, radius * 0.72, 0.65, 22),
    titaniumMat,
  );
  nozzle.rotation.x = Math.PI * 0.5;
  nozzle.position.z = bodyLen * 0.5 + 0.58;
  hiGroup.add(nozzle);

  // Small dorsal telemetry fairing
  const raceway = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 4.9), darkMat);
  raceway.position.set(0, radius * 1.02, 0.85);
  hiGroup.add(raceway);

  // Centrifugal metallic-dust ejection port markers (also referenced by runtime)
  for (let ringIdx = 0; ringIdx < 2; ringIdx++) {
    const z = ringIdx === 0 ? -2.0 : -1.3;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + ringIdx * 0.52;
      const port = new THREE.Object3D();
      port.position.set(Math.cos(a) * (radius * 1.05), Math.sin(a) * (radius * 1.05), z);
      hiGroup.add(port);
      dustPorts.push(port);
    }
  }

  // Medium detail sub-group (shown on high + ultra, hidden on low)
  const medGroup = new THREE.Group();
  medGroup.name = "P-98 Flashveil Medium Detail";
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI * 0.5;
    const strake = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.095, 2.35), bodyMat);
    strake.position.set(Math.cos(a) * (radius + 0.03), Math.sin(a) * (radius + 0.03), 0.75);
    strake.rotation.z = a + Math.PI * 0.5;
    medGroup.add(strake);
  }
  const radomeSeam = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.99, 0.026, 8, 24), darkMat);
  radomeSeam.position.z = -3.05;
  medGroup.add(radomeSeam);
  hiGroup.add(medGroup);

  group.add(hiGroup);

  // ==================== TIER 3: ULTRA MICRO-DETAIL (Ultra Only) ====================
  const ultraGroup = new THREE.Group();
  ultraGroup.name = "P-98 Flashveil Ultra Detail";

  // Recessed ribbed quartz flash-lens cages & protective axial struts around each charge ring
  for (const z of [-2.35, -1.65, -0.95]) {
    const quartzBand = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 1.052, radius * 1.052, 0.14, 32),
      lensGlassMat,
    );
    quartzBand.rotation.x = Math.PI * 0.5;
    quartzBand.position.z = z;
    ultraGroup.add(quartzBand);

    for (const edge of [-0.14, 0.14]) {
      const cage = new THREE.Mesh(new THREE.TorusGeometry(radius * 1.055, 0.022, 8, 32), darkMat);
      cage.position.z = z + edge;
      ultraGroup.add(cage);
    }

    for (let s = 0; s < 12; s++) {
      const a = (s / 12) * Math.PI * 2;
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.032, 0.34), darkMat);
      strut.position.set(Math.cos(a) * (radius * 1.058), Math.sin(a) * (radius * 1.058), z);
      strut.rotation.z = a;
      ultraGroup.add(strut);
    }
  }

  // 24 centrifugal metallic-dust ejection louvers + nozzle lips
  for (let ringIdx = 0; ringIdx < 3; ringIdx++) {
    const z = -2.0 + ringIdx * 0.35;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + ringIdx * 0.39;
      const louver = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.072, 0.11, 10), titaniumMat);
      louver.position.set(Math.cos(a) * (radius * 1.02), Math.sin(a) * (radius * 1.02), z);
      louver.rotation.z = a - Math.PI * 0.5;
      ultraGroup.add(louver);
    }
  }

  // Hydraulic hinge linkages on the 4 decelerator wings
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI * 0.5 + Math.PI * 0.25;
    const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.052, 0.92, 10), titaniumMat);
    piston.position.set(Math.cos(a) * (radius + 0.13), Math.sin(a) * (radius + 0.13), 1.6);
    piston.rotation.x = Math.PI * 0.5;
    ultraGroup.add(piston);
    const yoke = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 0.22), darkMat);
    yoke.position.set(Math.cos(a) * (radius + 0.05), Math.sin(a) * (radius + 0.05), 2.08);
    yoke.rotation.z = a;
    ultraGroup.add(yoke);
  }

  // Circumferential bolted flange clamps & bolt heads
  for (const z of [-2.82, -0.45, 0.85, 2.25, 3.15]) {
    const clamp = new THREE.Mesh(new THREE.TorusGeometry(radius * 1.015, 0.025, 8, 32), darkMat);
    clamp.position.z = z;
    ultraGroup.add(clamp);
    for (let b = 0; b < 12; b++) {
      const a = (b / 12) * Math.PI * 2;
      const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.05, 6), titaniumMat);
      bolt.position.set(Math.cos(a) * (radius * 1.032), Math.sin(a) * (radius * 1.032), z);
      bolt.rotation.z = a - Math.PI * 0.5;
      ultraGroup.add(bolt);
    }
  }

  // Dorsal telemetry blade antennas & optical dazzle nose bezel rivets
  for (const z of [0.15, 1.35]) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.34, 0.18), titaniumMat);
    blade.position.set(0, radius + 0.24, z);
    ultraGroup.add(blade);
  }
  const opticalWindow = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.42, 24), lensGlassMat);
  opticalWindow.rotation.y = Math.PI;
  opticalWindow.position.z = -(bodyLen * 0.5 + noseLen * 0.54);
  ultraGroup.add(opticalWindow);

  group.add(ultraGroup);

  // Required threat effects & surface detail contract (verify-threat-models.mjs)
  attachThreatEffects(group, {
    length: totalLen,
    radius,
    exhaustLength: 5.2,
    exhaustColor: 0xffe6b0,
    exhaustOpacity: 0.54,
    mistRadius: 1.55,
    mistLength: 9.2,
    mistOpacity: 0.1,
    seekerRadius: 10,
    seekerLength: 36,
    shockCone: false,
    glow: { intensity: 6, distance: 22 },
  });
  addThreatSurfaceDetail(group, totalLen * 0.85, radius, "P-98 Flashveil", darkMat);

  registerAssetDetailLod(group, {
    nearDistance: 105,
    mediumDistance: 260,
    high: [ultraGroup],
    medium: [medGroup],
    low: [lowGroup],
    persistentUntilMedium: [hiGroup],
    exclusiveTiers: false,
    qualityAware: true,
  });

  group.userData.flashveilRig = {
    airbrakePivots,
    flashRings,
    dustPorts,
    coreGroup,
  } satisfies FlashveilRig;

  return group;
}

export const P98_FLASHVEIL = {
  id: "P-98 Flashveil",
  profile: {
    cruiseAltitude: 4.5,
    terminalAltitude: 3.2,
    terminalAt: 195,
    seekerFieldOfViewDeg: 68,
    seekerAcquisitionRangeFactor: 1.25,
    cruiseSpeed: 10.6,
    terminalSpeed: 9.2,
    turnRate: 10,
    damage: 0, // Precursor does not directly strike the hull
    defaultRange: 480,
    burnThroughRange: 28,
    radarCrossSection: 0.78,
    modelScale: 1.05,
    selectionRadius: 4.6,
    pathColor: 0xeef6ff,
    threatPriority: 4,
    trajectory: "high-altitude",
    ciwsPenalty: 0.25,
    flashChaffPrecursor: {
      triggerRange: 76,
      ascentAltitude: 32,
      standoffRange: 64,
      descentSpeed: 4.8,
      flashTimes: [0.45, 1.45, 2.45],
      flashRadius: 12.5,
      dustPuffsPerFlash: 15,
      dustDurationSeconds: 20,
      dustRcs: 24,
      ciwsBlindSeconds: 6.5,
      radarPenalty: 0.45,
      followUpCount: 2,
      followUpType: "P-105 Sidestep",
    },
    weave: {
      lateral: 1.2,
      longitudinal: 0.6,
      lateralRate: 2.0,
      longitudinalRate: 1.6,
    },
  },
  preset: {
    label: "PRECURSOR / 3× FLASH + METALLIC DUST",
    count: 1,
    interval: 3,
    altitude: 4.5,
    spread: 60,
    range: 480,
  },
  createModel: createP98FlashveilModel,
} as const satisfies ThreatDefinition;
