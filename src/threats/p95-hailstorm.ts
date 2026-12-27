import * as THREE from "three";
import { applySurfaceDetail } from "../visual/material-textures.js";
import { registerAssetDetailLod } from "../visual/asset-detail-lod.js";
import { addThreatSurfaceDetail, attachThreatEffects } from "./model-helpers.js";
import type { ThreatDefinition } from "./types.js";

export interface ClusterFairingPetalRig {
  object: THREE.Group;
  ejectDir: THREE.Vector3;
}

export interface ClusterBaySubmunitionRig {
  object: THREE.Group;
  wave: number;
  kind: "efp" | "anti-radar";
  radialDir: THREE.Vector3;
}

export interface ClusterCarrierRig {
  fairingPetals: ClusterFairingPetalRig[];
  baySubmunitions: ClusterBaySubmunitionRig[];
  rcsPuffs: THREE.Mesh[];
  honeycombBay: THREE.Group;
  coreGroup: THREE.Group;
}

function makeMat(color: number, metalness: number, roughness: number, finish: "missile-skin" | "dark-metal" = "missile-skin") {
  return applySurfaceDetail(
    new THREE.MeshStandardMaterial({ color, metalness, roughness }),
    finish,
    0.24,
  );
}

/**
 * Speculative Cold War heavy supersonic anti-ship cluster dispenser:
 * P-95 "HAILSTORM" (Град-М) — forward axis -Z.
 * Houses a 3-tier × 14-cell (42 total) metallic honeycomb magazine behind
 * 4 explosive-bolt jettisonable curved fairing petals.
 */
export function createP95HailstormModel() {
  const group = new THREE.Group();
  const radius = 0.98;
  const totalLen = 11.4;

  const hullMat = makeMat(0x8e9692, 0.44, 0.44, "missile-skin");
  const noseMat = makeMat(0x3a4042, 0.36, 0.38, "dark-metal");
  const bandMat = makeMat(0xc84a28, 0.28, 0.46, "missile-skin");
  const hazardMat = makeMat(0xe0b23c, 0.2, 0.48, "missile-skin");
  const darkMat = makeMat(0x283033, 0.62, 0.46, "dark-metal");
  const thermalLinerMat = makeMat(0x26211e, 0.28, 0.78, "dark-metal");
  const bayMetalMat = makeMat(0x6e7573, 0.72, 0.38, "dark-metal");
  const copperMat = makeMat(0xc87d44, 0.78, 0.3, "missile-skin");
  const radarCapMat = makeMat(0xc4362c, 0.35, 0.42, "missile-skin");
  const sensorMat = new THREE.MeshStandardMaterial({
    color: 0x16262e,
    emissive: 0x185c75,
    emissiveIntensity: 0.75,
    metalness: 0.65,
    roughness: 0.2,
  });

  const coreGroup = new THREE.Group();
  coreGroup.name = "airframe-core";
  group.add(coreGroup);

  // 1. Stepped ogive radome + EO/MMW seeker aperture + pitot probe (z: -5.7 to -2.4)
  const radomePoints = [
    new THREE.Vector2(0.02, 0),
    new THREE.Vector2(0.18, -0.35),
    new THREE.Vector2(0.46, -1.1),
    new THREE.Vector2(0.76, -2.05),
    new THREE.Vector2(0.94, -2.85),
    new THREE.Vector2(radius, -3.3),
  ];
  const noseGeo = new THREE.LatheGeometry(radomePoints, 28);
  noseGeo.rotateX(Math.PI / 2);
  const nose = new THREE.Mesh(noseGeo, noseMat);
  nose.name = "radar-radome";
  nose.position.z = -5.7;
  nose.castShadow = true;
  coreGroup.add(nose);

  const noseBand = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.99, radius * 0.99, 0.34, 24), bandMat);
  noseBand.rotation.x = Math.PI / 2;
  noseBand.position.z = -2.65;
  coreGroup.add(noseBand);

  const seekerWindow = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 0.22, 16), sensorMat);
  seekerWindow.rotation.x = Math.PI / 2;
  seekerWindow.position.set(0, -0.18, -5.02);
  coreGroup.add(seekerWindow);

  const pitot = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.045, 0.85, 8), darkMat);
  pitot.rotation.x = Math.PI / 2;
  pitot.position.z = -6.05;
  coreGroup.add(pitot);

  // 4-way RCS attitude thruster pods + toggleable cold-gas plumes
  const rcsPuffs: THREE.Mesh[] = [];
  const rcsPuffMat = new THREE.MeshBasicMaterial({
    color: 0xeaf6ff,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const pod = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.65), darkMat);
    pod.position.set(Math.cos(a) * (radius * 0.84), Math.sin(a) * (radius * 0.84), -3.25);
    pod.rotation.z = a;
    coreGroup.add(pod);

    const puff = new THREE.Mesh(new THREE.ConeGeometry(0.32, 2.35, 8, 1, true), rcsPuffMat.clone());
    puff.position.set(Math.cos(a) * (radius * 1.95), Math.sin(a) * (radius * 1.95), -3.25);
    puff.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(Math.cos(a), Math.sin(a), 0).normalize(),
    );
    puff.visible = false;
    coreGroup.add(puff);
    rcsPuffs.push(puff);
  }

  // 2. Payload bay structural bulkheads + 3-tier × 14-cell (42) metallic honeycomb launcher core (z: -2.4 to +1.8)
  const bayFrontBulkhead = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 0.22, 28), darkMat);
  bayFrontBulkhead.rotation.x = Math.PI / 2;
  bayFrontBulkhead.position.z = -2.42;
  const bayAftBulkhead = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 0.22, 28), darkMat);
  bayAftBulkhead.rotation.x = Math.PI / 2;
  bayAftBulkhead.position.z = 1.82;
  coreGroup.add(bayFrontBulkhead, bayAftBulkhead);

  const honeycombBay = new THREE.Group();
  honeycombBay.name = "honeycomb-submunition-bay";
  const spine = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 4.28, 14), bayMetalMat);
  spine.rotation.x = Math.PI / 2;
  spine.position.z = -0.3;
  honeycombBay.add(spine);

  const baySubmunitions: ClusterBaySubmunitionRig[] = [];
  const tierZs = [-1.62, -0.3, 1.02];
  const cellsPerTier = 14;
  const tubeGeo = new THREE.CylinderGeometry(0.165, 0.165, 1.18, 10, 1, true);
  tubeGeo.rotateX(Math.PI / 2);
  const subBodyGeo = new THREE.CylinderGeometry(0.135, 0.135, 0.96, 10);
  subBodyGeo.rotateX(Math.PI / 2);
  const subCapGeo = new THREE.ConeGeometry(0.135, 0.26, 10);
  subCapGeo.rotateX(-Math.PI / 2);

  for (let tier = 0; tier < tierZs.length; tier++) {
    const tz = tierZs[tier];
    const ringPlate = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.9, radius * 0.9, 0.08, 20), bayMetalMat);
    ringPlate.rotation.x = Math.PI / 2;
    ringPlate.position.z = tz - 0.6;
    honeycombBay.add(ringPlate);

    for (let slot = 0; slot < cellsPerTier; slot++) {
      // 14 cells packed into outer ring (10) + inner staggered ring (4) for genuine honeycomb density.
      const isOuter = slot < 10;
      const ringAngle = isOuter
        ? (slot / 10) * Math.PI * 2 + tier * 0.22
        : ((slot - 10) / 4) * Math.PI * 2 + tier * 0.4;
      const radial = isOuter ? 0.66 : 0.42;
      const sx = Math.cos(ringAngle) * radial;
      const sy = Math.sin(ringAngle) * radial;

      const cellTube = new THREE.Mesh(tubeGeo, bayMetalMat);
      cellTube.position.set(sx, sy, tz);
      honeycombBay.add(cellTube);

      // Exactly 28 EFP (slots 0..9 minus 1? No: 3 tiers × 14 = 42 → tier 0 & 1 & 2 mix 28 EFP + 14 anti-radar!)
      const globalIdx = tier * cellsPerTier + slot;
      const kind: "efp" | "anti-radar" = globalIdx % 3 === 0 ? "anti-radar" : "efp";
      const sub = new THREE.Group();
      sub.position.set(sx, sy, tz);
      const body = new THREE.Mesh(subBodyGeo, darkMat);
      const cap = new THREE.Mesh(subCapGeo, kind === "efp" ? copperMat : radarCapMat);
      cap.position.z = -0.52;
      sub.add(body, cap);
      honeycombBay.add(sub);

      baySubmunitions.push({
        object: sub,
        wave: tier,
        kind,
        radialDir: new THREE.Vector3(Math.cos(ringAngle), Math.sin(ringAngle), 0).normalize(),
      });
    }
  }
  coreGroup.add(honeycombBay);

  // 3. 4 curved explosive-bolt jettisonable fairing petals covering the honeycomb bay (z: -2.4 to +1.8)
  const fairingPetals: ClusterFairingPetalRig[] = [];
  const petalLen = 4.22;
  const petalArc = Math.PI * 0.485;
  const outerShellGeo = new THREE.CylinderGeometry(radius, radius, petalLen, 10, 1, true, 0, petalArc);
  outerShellGeo.rotateX(Math.PI / 2);
  const innerLinerGeo = new THREE.CylinderGeometry(radius * 0.96, radius * 0.96, petalLen * 0.99, 10, 1, true, 0, petalArc);
  innerLinerGeo.rotateX(Math.PI / 2);
  const petalOuterMat = applySurfaceDetail(
    new THREE.MeshStandardMaterial({ color: 0x9aa29c, metalness: 0.42, roughness: 0.42, side: THREE.DoubleSide }),
    "missile-skin",
    0.26,
  );
  const petalInnerMat = applySurfaceDetail(
    new THREE.MeshStandardMaterial({ color: 0x2a2421, metalness: 0.25, roughness: 0.78, side: THREE.DoubleSide }),
    "dark-metal",
    0.3,
  );

  for (let p = 0; p < 4; p++) {
    const startAngle = p * (Math.PI * 0.5) + 0.025;
    const midAngle = startAngle + petalArc * 0.5;
    const petal = new THREE.Group();
    petal.name = `fairing-petal-${p}`;
    petal.position.z = -0.3;

    const shell = new THREE.Mesh(outerShellGeo, petalOuterMat);
    shell.rotation.z = startAngle;
    shell.castShadow = true;
    const liner = new THREE.Mesh(innerLinerGeo, petalInnerMat);
    liner.rotation.z = startAngle;
    petal.add(shell, liner);

    // Hazard stripe & explosive-bolt latches along each petal seam
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, petalLen * 0.92), hazardMat);
    stripe.position.set(Math.sin(midAngle) * (radius + 0.02), Math.cos(midAngle) * (radius + 0.02), 0);
    stripe.rotation.z = -midAngle;
    petal.add(stripe);

    for (const bz of [-1.85, 0, 1.85]) {
      const bolt = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.24), bandMat);
      bolt.position.set(Math.sin(midAngle) * (radius + 0.03), Math.cos(midAngle) * (radius + 0.03), bz);
      bolt.rotation.z = -midAngle;
      petal.add(bolt);
    }

    // Match CylinderGeometry theta angle convention: (sin(a), cos(a)) after rotateX(PI/2)!
    const ejectDir = new THREE.Vector3(Math.sin(midAngle), Math.cos(midAngle), 0).normalize();
    group.add(petal);
    fairingPetals.push({ object: petal, ejectDir });
  }

  // 4. Aft ramjet propulsion section (z: +1.8 to +5.7)
  const aftBody = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 0.94, 3.15, 28), hullMat);
  aftBody.name = "airframe-body";
  aftBody.rotation.x = Math.PI / 2;
  aftBody.position.z = 3.4;
  aftBody.castShadow = true;
  coreGroup.add(aftBody);

  const aftBand = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.99, radius * 0.99, 0.36, 24), bandMat);
  aftBand.rotation.x = Math.PI / 2;
  aftBand.position.z = 2.08;
  coreGroup.add(aftBand);

  const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.68, radius * 0.94, 0.9, 24), darkMat);
  nozzle.name = "engine-nozzle";
  nozzle.rotation.x = Math.PI / 2;
  nozzle.position.z = 5.38;
  const nozzleLip = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.67, 0.075, 8, 24), thermalLinerMat);
  nozzleLip.position.z = 5.82;
  coreGroup.add(nozzle, nozzleLip);

  // Twin lateral supersonic ramjet air inlets with shock cones
  for (const side of [-1, 1]) {
    const duct = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.42, 3.15), hullMat);
    duct.position.set(side * (radius + 0.16), -0.1, 3.35);
    const lip = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.46, 0.22), darkMat);
    lip.position.set(side * (radius + 0.16), -0.1, 1.78);
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.55, 10), darkMat);
    spike.rotation.x = -Math.PI / 2;
    spike.position.set(side * (radius + 0.16), -0.1, 1.6);
    coreGroup.add(duct, lip, spike);
  }

  // Swept main wings with folding hinge fairings & wingtip EW/telemetry pods
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0.85, -0.55);
  wingShape.lineTo(2.95, 0.85);
  wingShape.lineTo(2.75, 1.65);
  wingShape.lineTo(0.85, 1.85);
  wingShape.closePath();
  const wingGeo = new THREE.ExtrudeGeometry(wingShape, { depth: 0.09, bevelEnabled: false, curveSegments: 1 });
  wingGeo.translate(0, 0, -0.045);
  wingGeo.rotateX(Math.PI / 2);
  const wings = new THREE.Group();
  wings.name = "main-wings";
  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(wingGeo, hullMat);
    if (side < 0) wing.scale.x = -1;
    wing.position.set(0, 0.08, 3.15);
    wing.castShadow = true;
    const tipPod = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.72, 4, 8), darkMat);
    tipPod.rotation.x = Math.PI / 2;
    tipPod.position.set(side * 2.9, 0.08, 4.35);
    wings.add(wing, tipPod);
  }
  coreGroup.add(wings);

  // 4 cruciform tail control fins
  const finShape = new THREE.Shape();
  finShape.moveTo(0.75, -0.35);
  finShape.lineTo(1.78, 0.35);
  finShape.lineTo(1.65, 0.92);
  finShape.lineTo(0.75, 0.92);
  finShape.closePath();
  const finGeo = new THREE.ExtrudeGeometry(finShape, { depth: 0.065, bevelEnabled: false, curveSegments: 1 });
  finGeo.translate(0, 0, -0.0325);
  finGeo.rotateX(Math.PI / 2);
  const controls = new THREE.Group();
  controls.name = "control-fins";
  for (let i = 0; i < 4; i++) {
    const fin = new THREE.Mesh(finGeo, darkMat);
    fin.position.z = 4.65;
    fin.rotation.z = Math.PI * 0.25 + i * Math.PI * 0.5;
    controls.add(fin);
  }
  coreGroup.add(controls);

  // Effects & LOD contracts matching verify-threat-models.mjs
  attachThreatEffects(group, {
    length: totalLen,
    radius,
    exhaustLength: 6.4,
    exhaustColor: 0xff8a24,
    exhaustOpacity: 0.62,
    mistRadius: 1.75,
    mistLength: 10.5,
    mistOpacity: 0.11,
    seekerRadius: 11,
    seekerLength: 40,
    shockCone: true,
    glow: { intensity: 7, distance: 26 },
  });
  addThreatSurfaceDetail(group, totalLen * 0.85, radius, "P-95 Hailstorm", darkMat);

  const highDetail = new THREE.Group();
  highDetail.name = "P-95 Hailstorm Ultra detail";
  for (const z of [-2.4, 1.8, 3.6]) {
    const clamp = new THREE.Mesh(new THREE.TorusGeometry(radius * 1.01, 0.028, 6, 28), darkMat);
    clamp.position.z = z;
    highDetail.add(clamp);
  }
  group.add(highDetail);
  registerAssetDetailLod(group, { nearDistance: 95, mediumDistance: 240, high: [highDetail] });

  group.userData.clusterRig = {
    fairingPetals,
    baySubmunitions,
    rcsPuffs,
    honeycombBay,
    coreGroup,
  } satisfies ClusterCarrierRig;

  return group;
}

export const P95_HAILSTORM = {
  id: "P-95 Hailstorm",
  profile: {
    cruiseAltitude: 1.4,
    terminalAltitude: 1.1,
    terminalAt: 185,
    seekerFieldOfViewDeg: 62,
    seekerAcquisitionRangeFactor: 1.2,
    cruiseSpeed: 9.4,
    terminalSpeed: 10.2,
    turnRate: 9.5,
    damage: 16,
    defaultRange: 520,
    burnThroughRange: 38,
    radarCrossSection: 0.68,
    modelScale: 1.05,
    selectionRadius: 4.8,
    pathColor: 0xff8c2b,
    threatPriority: 3,
    trajectory: "sea-skimmer",
    ciwsPenalty: 0.2,
    terminalAttackModes: ["pop-up"],
    popUp: {
      startRange: 132,
      peakAltitude: 30,
    },
    clusterDispenser: {
      dispenseRange: 84,
      submunitionCount: 42,
      efpCount: 28,
      antiRadarCount: 14,
      waves: 3,
      waveIntervalSeconds: 0.42,
      jetTriggerAltitude: 18,
      hullDamagePerDirectCluster: 16,
    },
    weave: {
      lateral: 1.5,
      longitudinal: 0.8,
      lateralRate: 2.6,
      longitudinalRate: 2.1,
    },
  },
  preset: {
    label: "CLUSTER / TOPSIDE KILLER",
    count: 2,
    interval: 4,
    altitude: 1.4,
    spread: 90,
    range: 520,
  },
  createModel: createP95HailstormModel,
} as const satisfies ThreatDefinition;
