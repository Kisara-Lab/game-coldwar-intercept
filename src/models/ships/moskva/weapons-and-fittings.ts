import * as THREE from "three";
import { addPointDefenseMount, addSensorAnchor, addWeaponHardpoint } from "../../../platforms/model-slots";
import type { EnemyPlatformModelSlots } from "../../../platforms/types";
import type { VlsDamageDrumRef } from "../../naval-detail-kit";
import { buildCantedDeckhouseGeometry, buildStrutBatch } from "../shared-cad-math";
import type { ShipDetailProfile } from "../../ship-detail-config";
import type { MoskvaMaterials } from "./hull-and-textures";

export interface BazaltCradleInfo {
  id: string;
  object: THREE.Group;
  position: THREE.Vector3;
  side: number;
  covers: THREE.Mesh[];
}

export interface MoskvaWeaponsResult {
  group: THREE.Group;
  gunTurret: THREE.Group;
  bazaltCradleGroups: BazaltCradleInfo[];
  s300Drums: VlsDamageDrumRef[];
  ak630Mounts: THREE.Group[];
  bassTiltRadars: THREE.Group[];
}

/** Authentic MR-123 Bass Tilt drum fire-control radar for AK-630 CIWS. */
function buildBassTiltRadar(mats: MoskvaMaterials, segs: number): THREE.Group {
  const g = new THREE.Group();
  const s = Math.max(10, Math.round(segs * 0.5));
  const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 0.65, s), mats.superMat);
  ped.position.y = 0.32;
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.52, s), mats.superMat);
  drum.rotation.z = Math.PI * 0.5;
  drum.position.set(0.06, 0.85, 0);
  const dish = new THREE.Mesh(new THREE.CircleGeometry(0.42, s), mats.radarMat);
  dish.rotation.y = Math.PI * 0.5;
  dish.position.set(0.34, 0.85, 0);
  g.add(ped, drum, dish);
  return g;
}

export function buildMoskvaWeaponsAndFittings(
  mats: MoskvaMaterials,
  profile: ShipDetailProfile,
  slots: EnemyPlatformModelSlots,
): MoskvaWeaponsResult {
  const group = new THREE.Group();
  const segs = profile.radialSegments;

  // ==================== 1. MASSIVE FORWARD TWIN-BARREL AK-130 130MM GUN TURRET ====================
  const gunBase = new THREE.Mesh(new THREE.CylinderGeometry(1.62, 1.98, 0.56, segs), mats.darkMat);
  gunBase.position.set(32.8, 3.98, 0);
  // Group turret + cupola + twin barrels so the entire gun house slumps cleanly with zero detached barrels!
  const gunTurret = new THREE.Group();
  gunTurret.position.set(33.0, 5.02, 0);
  const gunShield = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: 3.65, height: 1.7, width: 3.1, foreSlope: 0.82, aftSlope: 0.3, bevel: 0.08 }),
    mats.superMat,
  );
  const gunCupola = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: 2.2, height: 0.4, width: 2.3, foreSlope: 0.4, aftSlope: 0.18, bevel: 0.06 }),
    mats.superMat,
  );
  gunCupola.position.set(-0.3, 0.96, 0);
  gunTurret.add(gunShield, gunCupola);
  for (const z of [-0.34, 0.34]) {
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.16, 4.9, segs), mats.darkMat);
    barrel.rotation.z = Math.PI * 0.5;
    barrel.position.set(3.2, 0.32, z);
    const jacket = new THREE.Mesh(new THREE.CylinderGeometry(0.185, 0.2, 1.45, segs), mats.steelMat);
    jacket.rotation.z = Math.PI * 0.5;
    jacket.position.set(1.7, 0.32, z);
    const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.115, 0.24, segs), mats.steelMat);
    muzzle.rotation.z = Math.PI * 0.5;
    muzzle.position.set(5.62, 0.32, z);
    gunTurret.add(barrel, jacket, muzzle);
  }
  group.add(gunBase, gunTurret);

  // ==================== 2. BOLD OVERHANGING 16x P-500 BAZALT / P-1000 VULKAN LAUNCH CANISTERS ====================
  const bazaltElev = THREE.MathUtils.degToRad(10.5);
  const bazaltYaw = THREE.MathUtils.degToRad(4.5);
  const bazaltCradleGroups: BazaltCradleInfo[] = [];
  const ribCount = profile.latticeDetailLevel >= 3 ? 7 : profile.latticeDetailLevel >= 2 ? 5 : 2;
  const ringGeo = new THREE.TorusGeometry(0.77, 0.056, profile.latticeDetailLevel >= 3 ? 8 : 6, segs);

  for (const side of [-1, 1]) {
    for (let bank = 0; bank < 4; bank++) {
      const bankX = 12.6 - bank * 5.25;
      const pairCradle = new THREE.Group();
      pairCradle.position.set(bankX - 0.25, 3.68, side * 4.45);
      pairCradle.rotation.z = bazaltElev;
      pairCradle.rotation.y = -side * bazaltYaw;

      const cradleBed = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.4, 2.45), mats.darkMat);
      const aftBulk = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.22, 2.48), mats.superMat);
      aftBulk.position.x = -2.55;
      const fwdBrace = new THREE.Mesh(new THREE.BoxGeometry(0.36, 1.12, 2.35), mats.darkMat);
      fwdBrace.position.x = 2.0;
      // Dark under-tube blast deflector shield
      const flameShield = new THREE.Mesh(new THREE.BoxGeometry(5.4, 0.14, 2.4), mats.darkMat);
      flameShield.position.y = -0.35;
      pairCradle.add(cradleBed, aftBulk, fwdBrace, flameShield);

      // Heavy steel A-frame under-cradle hydraulic struts
      if (profile.latticeDetailLevel >= 2) {
        const strutPairs: Array<readonly [THREE.Vector3, THREE.Vector3]> = [
          [new THREE.Vector3(-1.6, -0.9, -1.0), new THREE.Vector3(-0.6, 0.0, -1.0)],
          [new THREE.Vector3(-1.6, -0.9, 1.0), new THREE.Vector3(-0.6, 0.0, 1.0)],
          [new THREE.Vector3(1.4, -0.9, -1.0), new THREE.Vector3(0.5, 0.0, -1.0)],
          [new THREE.Vector3(1.4, -0.9, 1.0), new THREE.Vector3(0.5, 0.0, 1.0)],
        ];
        pairCradle.add(buildStrutBatch(strutPairs, 0.072, mats.steelMat, 8));
      }

      const pairCovers: THREE.Mesh[] = [];
      for (let tier = 0; tier < 2; tier++) {
        // Parent each P-500 Bazalt tube directly inside its pairCradle so damage slumps cradle + BOTH tubes together!
        const launcher = new THREE.Group();
        const worldOffset = new THREE.Vector3(
          0.25,
          0.37 + tier * 0.56,
          side * (-0.3 + tier * 0.78),
        );
        // Convert ship-axis offset into cradle local space (undo cradle YXZ/XYZ rotation!)
        const invQ = new THREE.Quaternion().setFromEuler(pairCradle.rotation).invert();
        worldOffset.applyQuaternion(invQ);
        launcher.position.copy(worldOffset);

        const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.78, 6.65, segs), mats.missileMat);
        tube.rotation.z = Math.PI * 0.5;
        const rear = new THREE.Mesh(new THREE.CircleGeometry(0.7, segs), mats.darkMat);
        rear.rotation.y = -Math.PI * 0.5;
        rear.position.x = -3.34;
        const seal = new THREE.Mesh(new THREE.TorusGeometry(0.69, 0.055, 8, segs), mats.darkMat);
        seal.rotation.y = Math.PI * 0.5;
        seal.position.x = 3.31;
        const cover = new THREE.Mesh(new THREE.CircleGeometry(0.66, segs), mats.capMat);
        cover.rotation.y = Math.PI * 0.5;
        cover.position.x = 3.34;
        pairCovers.push(cover);
        const hardpoint = new THREE.Object3D();
        hardpoint.position.x = 3.6;

        for (let r = 0; r < ribCount; r++) {
          const rx = -2.65 + (r / Math.max(1, ribCount - 1)) * 5.3;
          const ring = new THREE.Mesh(ringGeo, mats.darkMat);
          ring.rotation.y = Math.PI * 0.5;
          ring.position.x = rx;
          launcher.add(ring);
        }
        if (profile.latticeDetailLevel >= 1) {
          const spine = new THREE.Mesh(new THREE.BoxGeometry(6.15, 0.14, 0.24), mats.darkMat);
          spine.position.y = 0.74;
          const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.28, 0.28), mats.steelMat);
          hinge.position.set(3.24, 0.74, 0);
          launcher.add(spine, hinge);
        }

        launcher.add(tube, rear, seal, cover, hardpoint);
        pairCradle.add(launcher);
        const index = (side > 0 ? 8 : 0) + bank * 2 + tier;
        addWeaponHardpoint(
          slots,
          hardpoint,
          `bazalt-${String(index + 1).padStart(2, "0")}`,
          "bazalt-canisters",
          new THREE.Vector3(1, 0, 0),
          cover,
          "blow-off",
          side < 0 ? "starboard" : "port",
        );
      }

      bazaltCradleGroups.push({
        id: `bazalt-${side > 0 ? "port" : "stbd"}-${bank + 1}`,
        object: pairCradle,
        position: pairCradle.position.clone(),
        side,
        covers: pairCovers,
      });
      group.add(pairCradle);
    }
  }

  // ==================== 3. SUNKEN 8x8 S-300F (SA-N-6) ROTARY DRUM VLS WELLS ====================
  const drumRingGeo = new THREE.TorusGeometry(0.95, 0.08, 8, segs);
  const s300Drums: VlsDamageDrumRef[] = [];
  for (let row = 0; row < 4; row++) {
    for (const z of [-1.22, 1.22]) {
      const dx = -14.2 - row * 2.25;
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.94, 0.94, 0.16, segs), mats.superMat);
      cap.position.set(dx, 2.98, z);
      const collar = new THREE.Mesh(drumRingGeo, mats.darkMat);
      collar.rotation.x = Math.PI * 0.5;
      collar.position.set(dx, 3.04, z);
      group.add(cap, collar);
      s300Drums.push({ cap, localPos: new THREE.Vector3(dx, 3.05, z), radius: 0.94 });
    }
  }

  // ==================== 4. 2x RBU-6000 12-TUBE HORSESHOE ASW LAUNCHERS ====================
  for (const side of [-1, 1]) {
    const rbuBase = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.68, 0.48, segs), mats.darkMat);
    rbuBase.position.set(25.6, 3.68, side * 2.25);
    const rbuPod = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.2, 8, Math.max(12, Math.round(segs * 0.6)), Math.PI), mats.superMat);
    rbuPod.position.set(25.7, 4.18, side * 2.25);
    rbuPod.rotation.set(0.35, Math.PI * 0.5, 0);
    group.add(rbuBase, rbuPod);
  }

  // ==================== 5. 6x AK-630 CIWS + 3x MR-123 BASS TILT RADARS ====================
  const ciwsSpots: Array<[number, number, number, string, "port" | "starboard"]> = [
    [21.8, 3.35, 2.75, "ak630-fwd-port", "port"],
    [21.8, 3.35, -2.75, "ak630-fwd-stbd", "starboard"],
    [-12.0, 3.02, 3.85, "ak630-mid-port", "port"],
    [-12.0, 3.02, -3.85, "ak630-mid-stbd", "starboard"],
    [-21.5, 2.98, 3.7, "ak630-aft-port", "port"],
    [-21.5, 2.98, -3.7, "ak630-aft-stbd", "starboard"],
  ];
  const ak630Mounts: THREE.Group[] = [];
  for (const [x, y, z, id, side] of ciwsSpots) {
    const mount = new THREE.Group();
    mount.position.set(x, y, z);
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.56, 0.56, Math.max(10, Math.round(segs * 0.5))), mats.darkMat);
    ped.position.y = 0.28;
    const traverse = new THREE.Group();
    traverse.position.y = 0.6;
    const dome = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.5, 0.5, Math.max(10, Math.round(segs * 0.5))),
      mats.superMat,
    );
    const elevation = new THREE.Group();
    elevation.position.set(0.24, 0.08, 0);
    const gun = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.07, 1.28, 8), mats.darkMat);
    gun.rotation.z = Math.PI * 0.5;
    gun.position.x = 0.64;
    const muzzle = new THREE.Object3D();
    muzzle.position.set(1.3, 0, 0);
    elevation.add(gun, muzzle);
    traverse.add(dome, elevation);
    mount.add(ped, traverse);
    group.add(mount);
    ak630Mounts.push(mount);
    const sectorCenter = side === "port" ? Math.PI * 0.5 : -Math.PI * 0.5;
    addPointDefenseMount(slots, id, traverse, muzzle, sectorCenter, Math.PI * 0.58, THREE.MathUtils.degToRad(120), THREE.MathUtils.degToRad(12));
  }

  // 3x MR-123 Bass Tilt drum fire-control radars
  const btFwd = buildBassTiltRadar(mats, segs);
  btFwd.position.set(18.2, 8.2, 0);
  const btPort = buildBassTiltRadar(mats, segs);
  btPort.position.set(-15.6, 5.4, 3.2);
  btPort.rotation.y = Math.PI * 0.5;
  const btStbd = buildBassTiltRadar(mats, segs);
  btStbd.position.set(-15.6, 5.4, -3.2);
  btStbd.rotation.y = -Math.PI * 0.5;
  const bassTiltRadars = [btFwd, btPort, btStbd];
  group.add(btFwd, btPort, btStbd);

  // Register sensor anchors expected by MOSKVA combat definition
  const aSteer = new THREE.Object3D(); aSteer.position.set(6.8, 18.0, 0);
  const aPair = new THREE.Object3D(); aPair.position.set(-10.8, 17.5, 0);
  const aArg = new THREE.Object3D(); aArg.position.set(16.8, 11.9, 0);
  group.add(aSteer, aPair, aArg);
  addSensorAnchor(slots, "top-steer", aSteer);
  addSensorAnchor(slots, "top-pair", aPair);
  addSensorAnchor(slots, "argument", aArg);

  // Compact Soviet ship's boats in davits
  if (profile.latticeDetailLevel >= 1) {
    const boatMat = new THREE.MeshStandardMaterial({ color: 0xbac0c4, roughness: 0.55 });
    for (const side of [-1, 1]) {
      const hull = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 2.1, 6, profile.microSegments), boatMat);
      hull.rotation.z = Math.PI * 0.5;
      hull.scale.set(0.62, 1, 1);
      hull.position.set(-19.2, 3.55, side * 3.7);
      group.add(hull);
    }
  }

  return { group, gunTurret, bazaltCradleGroups, s300Drums, ak630Mounts, bassTiltRadars };
}
