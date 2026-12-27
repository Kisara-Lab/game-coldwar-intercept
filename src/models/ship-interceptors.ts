import * as THREE from "three";
import type { WeaponType } from "../combat-types.js";
import { registerAssetDetailLod } from "../visual/asset-detail-lod.js";
import { applySurfaceDetail } from "../visual/material-textures.js";
import { createRcsThrusterPlume, type RcsMissileRig, type RcsThrusterPlume } from "./rcs-plume.js";

interface InterceptorProfile {
  bodyLength: number;
  bodyRadius: number;
  noseLength: number;
  boosterLength: number;
  boosterRadius: number;
  forwardFin: number;
  aftFin: number;
  bandColor: number;
  scale: THREE.Vector3;
}

const PROFILES: Record<WeaponType, InterceptorProfile> = {
  "RIM-67": { bodyLength:6.4, bodyRadius:.55, noseLength:2.1, boosterLength:2.8, boosterRadius:.7, forwardFin:1.05, aftFin:1.35, bandColor:0xc6a24a, scale:new THREE.Vector3(.58,.58,.58) },
  "SM-2MR": { bodyLength:5.6, bodyRadius:.42, noseLength:1.7, boosterLength:2.2, boosterRadius:.55, forwardFin:.72, aftFin:.92, bandColor:0x82512f, scale:new THREE.Vector3(.58,.58,.58) },
  "SM-2ER": { bodyLength:5.8, bodyRadius:.42, noseLength:1.75, boosterLength:2.85, boosterRadius:.62, forwardFin:.74, aftFin:1.02, bandColor:0xd39a43, scale:new THREE.Vector3(.63,.72,.63) },
  "RIM-165": { bodyLength:6.2, bodyRadius:.38, noseLength:2.05, boosterLength:2.45, boosterRadius:.54, forwardFin:.46, aftFin:.86, bandColor:0x3fc8ff, scale:new THREE.Vector3(.62,.68,.62) },
};

function finGeometry(radius: number, span: number, chord: number, swept: boolean) {
  const shape = new THREE.Shape();
  shape.moveTo(radius * .72, -chord * .5);
  shape.lineTo(radius + span, swept ? -chord * .02 : -chord * .2);
  shape.lineTo(radius + span, chord * .32);
  shape.lineTo(radius * .72, chord * .5);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, { depth:.035, bevelEnabled:false, curveSegments:1 });
  geometry.translate(0, 0, -.0175);
  return geometry;
}

function addFinSet(parent: THREE.Group, y: number, radius: number, span: number, chord: number, material: THREE.Material, swept: boolean) {
  const geometry = finGeometry(radius, span, chord, swept);
  for (let index=0; index<4; index++) {
    const fin = new THREE.Mesh(geometry, material);
    fin.position.y = y;
    fin.rotation.y = index * Math.PI * .5;
    fin.castShadow = true;
    parent.add(fin);
  }
}

function buildRim165Model(profile: InterceptorProfile) {
  const root = new THREE.Group();
  root.name = "RIM-165 interceptor visual";
  root.userData.weaponVisualId = "RIM-165";
  root.userData.forwardAxis = "+Y";

  const skin = applySurfaceDetail(new THREE.MeshStandardMaterial({ color: 0xeef3f6, metalness: 0.36, roughness: 0.36 }), "missile-skin", 0.18);
  const dark = applySurfaceDetail(new THREE.MeshStandardMaterial({ color: 0x263138, metalness: 0.62, roughness: 0.34 }), "dark-metal", 0.18);
  const titanium = applySurfaceDetail(new THREE.MeshStandardMaterial({ color: 0x9aa8b4, metalness: 0.78, roughness: 0.25 }), "dark-metal", 0.16);
  const boosterSkin = applySurfaceDetail(new THREE.MeshStandardMaterial({ color: 0xb4bbc0, metalness: 0.42, roughness: 0.44 }), "missile-skin", 0.16);
  const blueBandMat = new THREE.MeshStandardMaterial({ color: profile.bandColor, metalness: 0.32, roughness: 0.35, emissive: 0x165e85, emissiveIntensity: 0.25 });
  const radomeMat = applySurfaceDetail(new THREE.MeshStandardMaterial({ color: 0x202c36, metalness: 0.28, roughness: 0.28 }), "dark-metal", 0.14);

  const pifPafY = profile.bodyLength * 0.28;

  // Always-animated 4-way forward PIF-PAF lateral RCS thruster plumes
  const thrusters: RcsThrusterPlume[] = [];
  const plumeHolder = new THREE.Group();
  plumeHolder.name = "RIM-165 RCS plumes";
  const rcsDirs: Array<[string, THREE.Vector3]> = [
    ["+X", new THREE.Vector3(1, 0, 0)],
    ["-X", new THREE.Vector3(-1, 0, 0)],
    ["+Z", new THREE.Vector3(0, 0, 1)],
    ["-Z", new THREE.Vector3(0, 0, -1)],
  ];
  for (const [label, dirLocal] of rcsDirs) {
    const nozzlePosLocal = dirLocal.clone().multiplyScalar(profile.bodyRadius + 0.16);
    nozzlePosLocal.y = pifPafY;
    const plume = createRcsThrusterPlume(label, nozzlePosLocal, dirLocal, 1.05, 0x62e8ff);
    plumeHolder.add(plume.plumeGroup);
    thrusters.push(plume);
  }
  root.add(plumeHolder);

  // Detachable booster (shared contract: root.userData.booster)
  const booster = new THREE.Group();
  booster.name = "RIM-165 detachable booster";
  booster.position.y = -profile.bodyLength * 0.5 - profile.boosterLength * 0.5;
  const boosterBody = new THREE.Mesh(
    new THREE.CylinderGeometry(profile.boosterRadius * 0.86, profile.boosterRadius, profile.boosterLength, 18),
    boosterSkin,
  );
  boosterBody.castShadow = true;
  booster.add(boosterBody);
  addFinSet(booster, -profile.boosterLength * 0.26, profile.boosterRadius, profile.aftFin * 0.96, 1.12, boosterSkin, true);
  const nozzle = new THREE.Mesh(
    new THREE.CylinderGeometry(profile.boosterRadius * 0.52, profile.boosterRadius * 0.72, 0.36, 16),
    dark,
  );
  nozzle.position.y = -profile.boosterLength * 0.5 - 0.18;
  booster.add(nozzle);
  root.add(booster);
  root.userData.booster = booster;

  // ==================== TIER 1: LOW-POLY REDUCED AIRFRAME ====================
  const lowFlatMat = new THREE.MeshStandardMaterial({ color: 0x3a4650, metalness: 0.15, roughness: 0.78 });
  const lowGroup = new THREE.Group();
  lowGroup.name = "RIM-165 Low";
  lowGroup.visible = false;
  const lowBody = new THREE.Mesh(new THREE.CylinderGeometry(profile.bodyRadius * 0.92, profile.bodyRadius, profile.bodyLength, 8), skin);
  lowGroup.add(lowBody);
  const lowNose = new THREE.Mesh(new THREE.ConeGeometry(profile.bodyRadius * 0.92, profile.noseLength, 8), lowFlatMat);
  lowNose.position.y = profile.bodyLength * 0.5 + profile.noseLength * 0.5;
  lowGroup.add(lowNose);
  const lowRing = new THREE.Mesh(new THREE.CylinderGeometry(profile.bodyRadius * 1.16, profile.bodyRadius * 1.16, 0.72, 8), blueBandMat);
  lowRing.position.y = pifPafY;
  lowGroup.add(lowRing);
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI * 0.5;
    const fin = new THREE.Mesh(new THREE.BoxGeometry(profile.aftFin, 1.1, 0.06), lowFlatMat);
    fin.position.set(Math.cos(a) * (profile.bodyRadius + profile.aftFin * 0.45), -profile.bodyLength * 0.34, Math.sin(a) * (profile.bodyRadius + profile.aftFin * 0.45));
    fin.rotation.y = -a;
    lowGroup.add(fin);
  }
  root.add(lowGroup);

  // ==================== TIER 2: HIGH-RES AIRFRAME (High + Ultra) ====================
  const hiGroup = new THREE.Group();
  hiGroup.name = "RIM-165 High";
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(profile.bodyRadius * 0.92, profile.bodyRadius, profile.bodyLength, 24),
    skin,
  );
  body.castShadow = true;
  hiGroup.add(body);
  const nose = new THREE.Mesh(
    new THREE.ConeGeometry(profile.bodyRadius * 0.92, profile.noseLength, 24),
    radomeMat,
  );
  nose.position.y = profile.bodyLength * 0.5 + profile.noseLength * 0.5;
  nose.castShadow = true;
  hiGroup.add(nose);

  // Forward kinetic kill vehicle band & blue-silver tactical warning rings
  const fwdBand = new THREE.Mesh(
    new THREE.CylinderGeometry(profile.bodyRadius * 1.015, profile.bodyRadius * 1.015, 0.28, 24),
    blueBandMat,
  );
  fwdBand.position.y = profile.bodyLength * 0.08;
  hiGroup.add(fwdBand);
  const aftBand = new THREE.Mesh(
    new THREE.CylinderGeometry(profile.bodyRadius * 1.012, profile.bodyRadius * 1.012, 0.2, 24),
    blueBandMat,
  );
  aftBand.position.y = -profile.bodyLength * 0.16;
  hiGroup.add(aftBand);

  // Prominent forward 4-way PIF-PAF lateral thruster collar
  const pifCollar = new THREE.Mesh(
    new THREE.CylinderGeometry(profile.bodyRadius * 1.24, profile.bodyRadius * 1.24, 0.88, 24),
    dark,
  );
  pifCollar.position.y = pifPafY;
  pifCollar.castShadow = true;
  hiGroup.add(pifCollar);
  const pifFore = new THREE.Mesh(
    new THREE.CylinderGeometry(profile.bodyRadius * 0.96, profile.bodyRadius * 1.24, 0.28, 24),
    titanium,
  );
  pifFore.position.y = pifPafY + 0.58;
  hiGroup.add(pifFore);
  const pifAft = new THREE.Mesh(
    new THREE.CylinderGeometry(profile.bodyRadius * 1.24, profile.bodyRadius * 0.96, 0.28, 24),
    titanium,
  );
  pifAft.position.y = pifPafY - 0.58;
  hiGroup.add(pifAft);

  // 4 sculpted primary PIF-PAF nozzle pods
  for (const [, dirLocal] of rcsDirs) {
    const pod = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.62, 0.18), titanium);
    pod.position.set(dirLocal.x * (profile.bodyRadius + 0.12), pifPafY, dirLocal.z * (profile.bodyRadius + 0.12));
    hiGroup.add(pod);
  }

  // Slender cropped control fins & high-authority aft steering fins
  addFinSet(hiGroup, -profile.bodyLength * 0.34, profile.bodyRadius, profile.aftFin, 1.38, dark, true);

  // Medium detail (high + ultra)
  const medGroup = new THREE.Group();
  medGroup.name = "RIM-165 Medium Detail";
  addFinSet(medGroup, profile.bodyLength * 0.04, profile.bodyRadius, profile.forwardFin, 0.92, skin, true);
  for (const fraction of [-0.24, 0.02, 0.42]) {
    const seam = new THREE.Mesh(new THREE.TorusGeometry(profile.bodyRadius * 0.99, 0.018, 6, 24), dark);
    seam.rotation.x = Math.PI * 0.5;
    seam.position.y = fraction * profile.bodyLength;
    medGroup.add(seam);
  }
  const conduit = new THREE.Mesh(new THREE.BoxGeometry(0.08, 3.2, 0.08), dark);
  conduit.position.set(0, -0.3, profile.bodyRadius + 0.02);
  medGroup.add(conduit);
  hiGroup.add(medGroup);
  root.add(hiGroup);

  // ==================== TIER 3: ULTRA MICRO-DETAIL (Ultra Only) ====================
  const ultraGroup = new THREE.Group();
  ultraGroup.name = "RIM-165 Ultra Detail";

  // 4x4 (16) recessed attitude-control impulse motor tubes + blast deflectors on PIF-PAF collar
  for (const [, dirLocal] of rcsDirs) {
    const isX = Math.abs(dirLocal.x) > 0.5;
    for (const row of [-0.2, 0.2]) {
      for (const col of [-0.08, 0.08]) {
        const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.056, 0.16, 10), titanium);
        if (isX) {
          tube.position.set(dirLocal.x * (profile.bodyRadius + 0.17), pifPafY + row, col);
          tube.rotation.z = dirLocal.x > 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
        } else {
          tube.position.set(col, pifPafY + row, dirLocal.z * (profile.bodyRadius + 0.17));
          tube.rotation.x = dirLocal.z > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
        }
        ultraGroup.add(tube);
      }
    }
    // Blast deflector plate above/below each 4-tube cluster
    const deflector = new THREE.Mesh(
      new THREE.BoxGeometry(isX ? 0.08 : 0.28, 0.04, isX ? 0.28 : 0.08),
      dark,
    );
    deflector.position.set(
      dirLocal.x * (profile.bodyRadius + 0.14),
      pifPafY + 0.4,
      dirLocal.z * (profile.bodyRadius + 0.14),
    );
    ultraGroup.add(deflector);
  }

  // Forward radome dielectric seam + pitot-static ring
  const radomeRing = new THREE.Mesh(new THREE.TorusGeometry(profile.bodyRadius * 0.93, 0.022, 8, 28), titanium);
  radomeRing.rotation.x = Math.PI * 0.5;
  radomeRing.position.y = profile.bodyLength * 0.5 + 0.02;
  ultraGroup.add(radomeRing);
  const seekerTip = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.048, 0.34, 10), titanium);
  seekerTip.position.y = profile.bodyLength * 0.5 + profile.noseLength + 0.15;
  ultraGroup.add(seekerTip);

  // Interstage booster separation clamp ring & 8 latch hooks
  const sepRing = new THREE.Mesh(new THREE.TorusGeometry(profile.boosterRadius * 0.89, 0.032, 8, 28), dark);
  sepRing.rotation.x = Math.PI * 0.5;
  sepRing.position.y = -profile.bodyLength * 0.5;
  ultraGroup.add(sepRing);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const hook = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.22, 0.065), titanium);
    hook.position.set(Math.cos(a) * (profile.boosterRadius * 0.89), -profile.bodyLength * 0.5 + 0.06, Math.sin(a) * (profile.boosterRadius * 0.89));
    hook.rotation.y = -a;
    ultraGroup.add(hook);
  }

  // Actuator fairings on all 4 tail fins
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI * 0.5;
    const actuator = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, 0.72, 10), titanium);
    actuator.position.set(Math.cos(a) * (profile.bodyRadius + 0.08), -profile.bodyLength * 0.34, Math.sin(a) * (profile.bodyRadius + 0.08));
    ultraGroup.add(actuator);
  }

  root.add(ultraGroup);
  root.scale.copy(profile.scale);

  registerAssetDetailLod(root, {
    nearDistance: 85,
    mediumDistance: 210,
    high: [ultraGroup],
    medium: [medGroup],
    low: [lowGroup],
    persistentUntilMedium: [hiGroup],
    exclusiveTiers: false,
    qualityAware: true,
  });

  root.userData.rcsRig = {
    thrusters,
    plumeColor: 0x62e8ff,
  } satisfies RcsMissileRig;
  root.userData.visualLength = (profile.bodyLength + profile.noseLength + profile.boosterLength) * profile.scale.y;
  root.userData.visualProfile = "rcs-divert";
  return root;
}

export function createShipInterceptorModel(weapon: WeaponType) {
  const profile = PROFILES[weapon];
  if (weapon === "RIM-165") return buildRim165Model(profile);
  const root = new THREE.Group();
  root.name = `${weapon} interceptor visual`;
  root.userData.weaponVisualId = weapon;
  root.userData.forwardAxis = "+Y";
  const skin = applySurfaceDetail(new THREE.MeshStandardMaterial({ color: weapon === "RIM-67" ? 0xd9d7c7 : 0xf0eee4, metalness:.34, roughness:.43 }), "missile-skin", .18);
  const dark = applySurfaceDetail(new THREE.MeshStandardMaterial({ color:0x303735, metalness:.5, roughness:.38 }), "dark-metal", .16);
  const boosterSkin = applySurfaceDetail(new THREE.MeshStandardMaterial({ color:0xb9bcb4, metalness:.38, roughness:.47 }), "missile-skin", .16);
  const body = new THREE.Mesh(new THREE.CylinderGeometry(profile.bodyRadius*.9, profile.bodyRadius, profile.bodyLength, 18), skin);
  body.castShadow = true;
  root.add(body);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(profile.bodyRadius*.91, profile.noseLength, 18), skin);
  nose.position.y = profile.bodyLength*.5 + profile.noseLength*.5;
  nose.castShadow = true;
  root.add(nose);
  addFinSet(root, profile.bodyLength*.22, profile.bodyRadius, profile.forwardFin, 1.28, skin, true);
  addFinSet(root, -profile.bodyLength*.34, profile.bodyRadius, profile.aftFin, 1.42, skin, false);
  const booster = new THREE.Group();
  booster.name = `${weapon} detachable booster`;
  booster.position.y = -profile.bodyLength*.5 - profile.boosterLength*.5;
  const boosterBody = new THREE.Mesh(new THREE.CylinderGeometry(profile.boosterRadius*.86, profile.boosterRadius, profile.boosterLength, 16), boosterSkin);
  boosterBody.castShadow = true;
  booster.add(boosterBody);
  addFinSet(booster, -profile.boosterLength*.24, profile.boosterRadius, profile.aftFin*1.08, 1.18, boosterSkin, true);
  const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(profile.boosterRadius*.55, profile.boosterRadius*.72, .32, 14), dark);
  nozzle.position.y = -profile.boosterLength*.5 - .16;
  booster.add(nozzle);
  root.add(booster);
  root.userData.booster = booster;
  const high = new THREE.Group();
  high.name = "interceptor-high-surface-detail";
  for (const fraction of [-.28,.04,.34]) {
    const seam = new THREE.Mesh(new THREE.TorusGeometry(profile.bodyRadius*.985,.018,5,24),dark);
    seam.rotation.x = Math.PI*.5;
    seam.position.y = fraction*profile.bodyLength;
    high.add(seam);
  }
  const band = new THREE.Mesh(new THREE.CylinderGeometry(profile.bodyRadius*1.008,profile.bodyRadius*1.008,.24,18),new THREE.MeshStandardMaterial({color:profile.bandColor,metalness:.22,roughness:.48}));
  band.position.y = profile.bodyLength*.12;
  high.add(band);
  root.add(high);
  root.scale.copy(profile.scale);
  registerAssetDetailLod(root,{nearDistance:70,mediumDistance:180,high:[high]});
  root.userData.visualLength = (profile.bodyLength+profile.noseLength+profile.boosterLength)*profile.scale.y;
  root.userData.visualProfile = weapon === "SM-2ER" ? "extended-range" : weapon === "SM-2MR" ? "medium-range" : "rim-67";
  return root;
}

export function shipInterceptorVisualProfiles() { return PROFILES; }
