import * as THREE from "three";
import { applySurfaceDetail } from "../visual/material-textures.js";
import { registerAssetDetailLod } from "../visual/asset-detail-lod.js";
import { addThreatSurfaceDetail, attachThreatEffects } from "./model-helpers.js";
import { createRcsThrusterPlume, type RcsMissileRig, type RcsThrusterPlume } from "../models/rcs-plume.js";
import type { ThreatDefinition } from "./types.js";

function makeMat(
  color: number,
  metalness: number,
  roughness: number,
  finish: "missile-skin" | "dark-metal" = "missile-skin",
) {
  return applySurfaceDetail(
    new THREE.MeshStandardMaterial({ color, metalness, roughness }),
    finish,
    0.22,
  );
}

/**
 * Speculative Cold War aerospace-RCS high-agility anti-ship missile:
 * P-105 "SIDESTEP" (Вихрь-М) — forward axis -Z.
 *
 * Features a mid-body CoM-ringed 8-nozzle bipropellant DACS lateral divert
 * thruster collar capable of 25G+ terminal sidestep jinks & barrel rolls.
 *
 * Quality-tiered LOD (qualityAware: true):
 *  - low:   8-sided fuselage + simple flat delta fins + boxy thruster stub ring (~180 tris)
 *  - high:  24-sided fuselage + swept beveled fins + CoM RCS collar + 8 thruster bells + fuel fairings (~1,350 tris)
 *  - ultra: sculpted bell DACS nozzles with thermal shields, 4 exposed titanium spherical propellant tanks,
 *           curved feed-line manifolds, bolted structural bulkheads, recessed chin seeker ports,
 *           tail TVC gimbal actuators & pitot micro-probes (~3,900+ tris)
 */
export function createP105SidestepModel() {
  const group = new THREE.Group();
  group.name = "P-105 Sidestep missile";
  group.userData.weaponVisualId = "P-105 Sidestep";
  group.userData.forwardAxis = "-Z";

  const hullMat = makeMat(0x46515a, 0.56, 0.34, "missile-skin");
  const accentMat = makeMat(0xc85528, 0.32, 0.42, "missile-skin");
  const noseMat = makeMat(0x1f262c, 0.44, 0.28, "dark-metal");
  const titaniumMat = makeMat(0xa5b1bc, 0.82, 0.24, "dark-metal");
  const darkMat = makeMat(0x23292e, 0.68, 0.36, "dark-metal");
  const copperLineMat = makeMat(0xb8864b, 0.78, 0.3, "dark-metal");
  const nozzleGlowMat = new THREE.MeshStandardMaterial({
    color: 0x1e2a36,
    metalness: 0.72,
    roughness: 0.28,
    emissive: 0x16557a,
    emissiveIntensity: 0.32,
  });

  const radius = 0.5;
  const bodyLen = 6.8;
  const noseLen = 2.45;
  const totalLen = bodyLen + noseLen;
  const rcsZ = -0.35; // CoM-ringed divert collar position

  // Always-animated RCS thruster plume group (visible at every quality tier so combat VFX stays consistent!)
  const thrusters: RcsThrusterPlume[] = [];
  const plumeHolder = new THREE.Group();
  plumeHolder.name = "P-105 RCS plumes";
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const dirLocal = new THREE.Vector3(Math.cos(angle), Math.sin(angle), 0);
    const nozzlePosLocal = new THREE.Vector3(
      Math.cos(angle) * (radius + 0.34),
      Math.sin(angle) * (radius + 0.34),
      rcsZ,
    );
    const plume = createRcsThrusterPlume(`dacs-${i + 1}`, nozzlePosLocal, dirLocal, 1.15, 0x4ae0ff);
    plumeHolder.add(plume.plumeGroup);
    thrusters.push(plume);
  }
  group.add(plumeHolder);

  // ==================== TIER 1: LOW-POLY REDUCED AIRFRAME ====================
  const lowGroup = new THREE.Group();
  lowGroup.name = "P-105 Sidestep Low";
  lowGroup.visible = false;
  const lowBody = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.9, radius, bodyLen, 8), hullMat);
  lowBody.rotation.x = Math.PI * 0.5;
  lowGroup.add(lowBody);
  const lowNose = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.9, noseLen, 8), noseMat);
  lowNose.rotation.x = -Math.PI * 0.5;
  lowNose.position.z = -(bodyLen * 0.5 + noseLen * 0.5);
  lowGroup.add(lowNose);
  const lowCollar = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.24, radius * 1.24, 0.95, 8), titaniumMat);
  lowCollar.rotation.x = Math.PI * 0.5;
  lowCollar.position.z = rcsZ;
  lowGroup.add(lowCollar);
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI * 0.5 + Math.PI * 0.25;
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.15, 1.25), accentMat);
    fin.position.set(Math.cos(a) * (radius + 0.42), Math.sin(a) * (radius + 0.42), 2.55);
    fin.rotation.z = a + Math.PI * 0.5;
    lowGroup.add(fin);
  }
  group.add(lowGroup);

  // ==================== TIER 2: HIGH-RES AIRFRAME (High + Ultra) ====================
  const hiGroup = new THREE.Group();
  hiGroup.name = "P-105 Sidestep High";

  const fwdBody = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.88, radius * 0.98, 2.75, 24),
    hullMat,
  );
  fwdBody.rotation.x = Math.PI * 0.5;
  fwdBody.position.z = -2.02;
  fwdBody.castShadow = true;
  hiGroup.add(fwdBody);

  const aftBody = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.99, radius * 0.95, 3.05, 24),
    hullMat,
  );
  aftBody.rotation.x = Math.PI * 0.5;
  aftBody.position.z = 1.65;
  aftBody.castShadow = true;
  hiGroup.add(aftBody);

  // Low-drag sharp ogive aerospace nose
  const nose = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.88, noseLen, 24), noseMat);
  nose.rotation.x = -Math.PI * 0.5;
  nose.position.z = -(bodyLen * 0.5 + noseLen * 0.5);
  nose.castShadow = true;
  hiGroup.add(nose);

  // Prominent CoM-ringed 8-nozzle DACS divert thruster collar
  const collarCore = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 1.16, radius * 1.16, 1.08, 24),
    darkMat,
  );
  collarCore.rotation.x = Math.PI * 0.5;
  collarCore.position.z = rcsZ;
  collarCore.castShadow = true;
  hiGroup.add(collarCore);

  // Tapered collar shrouds fore/aft
  const collarFore = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.98, radius * 1.16, 0.34, 24),
    titaniumMat,
  );
  collarFore.rotation.x = Math.PI * 0.5;
  collarFore.position.z = rcsZ - 0.71;
  hiGroup.add(collarFore);
  const collarAft = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 1.16, radius * 0.99, 0.34, 24),
    titaniumMat,
  );
  collarAft.rotation.x = Math.PI * 0.5;
  collarAft.position.z = rcsZ + 0.71;
  hiGroup.add(collarAft);

  // 8 primary radial DACS thruster bells
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const bell = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.19, 0.34, 16),
      nozzleGlowMat,
    );
    bell.position.set(
      Math.cos(a) * (radius + 0.2),
      Math.sin(a) * (radius + 0.2),
      rcsZ,
    );
    bell.rotation.z = a - Math.PI * 0.5;
    bell.castShadow = true;
    hiGroup.add(bell);
  }

  // Tactical orange aerospace bands
  for (const z of [-2.9, 0.78, 2.35]) {
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.995, radius * 0.995, 0.2, 24),
      accentMat,
    );
    band.rotation.x = Math.PI * 0.5;
    band.position.z = z;
    hiGroup.add(band);
  }

  // Beveled swept delta tail fins mounted cleanly in cruciform radial planes
  const tailFinShape = new THREE.Shape();
  tailFinShape.moveTo(0, -0.78);
  tailFinShape.lineTo(1.22, -0.18);
  tailFinShape.lineTo(1.22, 0.52);
  tailFinShape.lineTo(0, 0.72);
  tailFinShape.closePath();
  const tailFinGeom = new THREE.ExtrudeGeometry(tailFinShape, {
    depth: 0.048,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 2,
  });
  tailFinGeom.translate(0, 0, -0.024);

  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI * 0.5 + Math.PI * 0.25;
    const finMount = new THREE.Group();
    finMount.rotation.z = a;
    finMount.position.z = 2.55;
    const fin = new THREE.Mesh(tailFinGeom, accentMat);
    // Shape X = radial outward, Shape Y = chord along Z; rotateX(PI/2) puts Shape X -> +X outward, Shape Y -> +Z aft
    fin.position.set(radius * 0.88, 0, 0);
    fin.rotation.x = Math.PI * 0.5;
    fin.castShadow = true;
    finMount.add(fin);
    hiGroup.add(finMount);
  }

  // Tail TVC (thrust vectoring) gimbal nozzle
  const tvcNozzle = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.44, radius * 0.74, 0.85, 22),
    titaniumMat,
  );
  tvcNozzle.rotation.x = Math.PI * 0.5;
  tvcNozzle.position.z = bodyLen * 0.5 + 0.16;
  hiGroup.add(tvcNozzle);

  // Medium detail (high + ultra)
  const medGroup = new THREE.Group();
  medGroup.name = "P-105 Sidestep Medium Detail";
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI * 0.5 + Math.PI * 0.25;
    const canard = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.42, 0.62), titaniumMat);
    canard.position.set(Math.cos(a) * (radius + 0.14), Math.sin(a) * (radius + 0.14), -2.55);
    canard.rotation.z = a + Math.PI * 0.5;
    medGroup.add(canard);
    const conduit = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 2.25), darkMat);
    conduit.position.set(Math.cos(a) * (radius + 0.03), Math.sin(a) * (radius + 0.03), 1.05);
    conduit.rotation.z = a;
    medGroup.add(conduit);
  }
  hiGroup.add(medGroup);

  group.add(hiGroup);

  // ==================== TIER 3: ULTRA MICRO-DETAIL (Ultra Only) ====================
  const ultraGroup = new THREE.Group();
  ultraGroup.name = "P-105 Sidestep Ultra Detail";

  // 4 exposed spherical titanium helium/hydrazine propellant tanks + curved copper feed lines
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI * 0.5 + Math.PI * 0.25;
    const tank = new THREE.Mesh(new THREE.SphereGeometry(0.24, 18, 14), titaniumMat);
    tank.position.set(Math.cos(a) * (radius + 0.09), Math.sin(a) * (radius + 0.09), rcsZ + 0.96);
    ultraGroup.add(tank);
    // Tank equatorial weld ring
    const weld = new THREE.Mesh(new THREE.TorusGeometry(0.242, 0.014, 8, 20), darkMat);
    weld.position.copy(tank.position);
    weld.rotation.z = a;
    ultraGroup.add(weld);
    // Braided feed pipe connecting tank to RCS collar
    const pipeCurve = new THREE.CatmullRomCurve3([
      tank.position.clone().add(new THREE.Vector3(0, 0, -0.18)),
      new THREE.Vector3(Math.cos(a) * (radius + 0.24), Math.sin(a) * (radius + 0.24), rcsZ + 0.56),
      new THREE.Vector3(Math.cos(a) * (radius + 0.22), Math.sin(a) * (radius + 0.22), rcsZ + 0.22),
    ]);
    const pipe = new THREE.Mesh(new THREE.TubeGeometry(pipeCurve, 12, 0.028, 8, false), copperLineMat);
    ultraGroup.add(pipe);
  }

  // Thermal-shield collar rings & micro-bolt crowns around all 8 DACS nozzles
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const lip = new THREE.Mesh(new THREE.TorusGeometry(0.192, 0.022, 8, 18), titaniumMat);
    lip.position.set(
      Math.cos(a) * (radius + 0.35),
      Math.sin(a) * (radius + 0.35),
      rcsZ,
    );
    lip.lookAt(
      Math.cos(a) * (radius + 1.5),
      Math.sin(a) * (radius + 1.5),
      rcsZ,
    );
    ultraGroup.add(lip);
    // Recessed igniter housing behind bell
    const shield = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.14, 12), darkMat);
    shield.position.set(
      Math.cos(a) * (radius + 0.06),
      Math.sin(a) * (radius + 0.06),
      rcsZ,
    );
    shield.rotation.z = a - Math.PI * 0.5;
    ultraGroup.add(shield);
  }

  // Bolted structural bulkheads
  for (const z of [-3.35, -1.25, 0.55, 2.05, 3.08]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(radius * 1.005, 0.024, 8, 28), darkMat);
    ring.position.z = z;
    ultraGroup.add(ring);
    for (let b = 0; b < 10; b++) {
      const a = (b / 10) * Math.PI * 2;
      const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.045, 6), titaniumMat);
      bolt.position.set(Math.cos(a) * (radius * 1.022), Math.sin(a) * (radius * 1.022), z);
      bolt.rotation.z = a - Math.PI * 0.5;
      ultraGroup.add(bolt);
    }
  }

  // TVC tail-nozzle gimbal actuator pistons
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI * 0.5;
    const actuator = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.044, 0.8, 10), copperLineMat);
    actuator.position.set(Math.cos(a) * (radius * 0.72), Math.sin(a) * (radius * 0.72), bodyLen * 0.5 - 0.1);
    actuator.rotation.x = Math.PI * 0.5;
    ultraGroup.add(actuator);
  }

  // Nose pitot / angle-of-attack micro-probes
  const pitot = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.024, 0.82, 8), titaniumMat);
  pitot.rotation.x = Math.PI * 0.5;
  pitot.position.z = -(bodyLen * 0.5 + noseLen + 0.36);
  ultraGroup.add(pitot);

  group.add(ultraGroup);

  // Required threat effects & surface detail contract (verify-threat-models.mjs)
  attachThreatEffects(group, {
    length: totalLen,
    radius,
    exhaustLength: 6.2,
    exhaustColor: 0x62caff,
    exhaustOpacity: 0.68,
    mistRadius: 1.4,
    mistLength: 9.8,
    mistOpacity: 0.09,
    seekerRadius: 11,
    seekerLength: 42,
    shockCone: true,
    glow: { intensity: 7.5, distance: 26 },
  });
  addThreatSurfaceDetail(group, totalLen * 0.85, radius, "P-105 Sidestep", darkMat);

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

  group.userData.rcsRig = {
    thrusters,
    plumeColor: 0x4ae0ff,
  } satisfies RcsMissileRig;

  return group;
}

export const P105_SIDESTEP = {
  id: "P-105 Sidestep",
  profile: {
    cruiseAltitude: 2.2,
    terminalAltitude: 1.6,
    terminalAt: 195,
    seekerFieldOfViewDeg: 70,
    seekerAcquisitionRangeFactor: 1.3,
    cruiseSpeed: 12.2,
    terminalSpeed: 13.8,
    turnRate: 26,
    damage: 36,
    defaultRange: 520,
    burnThroughRange: 34,
    radarCrossSection: 0.52,
    modelScale: 1.05,
    selectionRadius: 4.5,
    pathColor: 0x4ae0ff,
    threatPriority: 5,
    trajectory: "sea-skimmer",
    ciwsPenalty: 0.35,
    ciwsPkCap: 0.38,
    rcsManeuver: {
      terminalTriggerRange: 185,
      evadeInterceptorRange: 55,
      lateralAccelG: 28,
      burstDurationSeconds: 0.55,
      cooldownSeconds: 0.45,
      pkPenaltyVsAeroSam: 0.38,
      plumeColor: 0x4ae0ff,
    },
    weave: {
      lateral: 2.2,
      longitudinal: 0.8,
      lateralRate: 3.2,
      longitudinalRate: 2.4,
    },
  },
  preset: {
    label: "AEROSPACE RCS / 25G+ EVASIVE",
    count: 2,
    interval: 2.5,
    altitude: 2.2,
    spread: 110,
    range: 520,
  },
  createModel: createP105SidestepModel,
} as const satisfies ThreatDefinition;
