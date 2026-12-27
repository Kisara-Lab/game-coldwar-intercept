import * as THREE from "three";
import { buildCantedDeckhouseGeometry, buildStrutBatch } from "../shared-cad-math";
import type { ModelWeaponHardpoint } from "../../model-primitives";
import type { ShipDetailProfile } from "../../ship-detail-config";
import type { LongBeachMaterials } from "./hull-and-textures";

/** True-scale twin-arm Mk 10 guided-missile launcher loaded with SM-2ER rounds (~45% smaller than Pass 1!). */
function buildLongBeachMk10(mats: LongBeachMaterials, profile: ShipDetailProfile): THREE.Group {
  const segs = profile.radialSegments;
  const g = new THREE.Group();
  const arms: THREE.Group[] = [];
  g.userData.arms = arms;

  const base = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.55, 0.36, segs), mats.darkMat);
  base.position.y = 0.18;
  const race = new THREE.Mesh(new THREE.TorusGeometry(1.26, 0.065, 8, segs), mats.steelMat);
  race.rotation.x = Math.PI * 0.5;
  race.position.y = 0.37;
  const housing = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: 2.1, height: 0.85, width: 2.0, foreSlope: 0.25, aftSlope: 0.12, bevel: 0.06 }),
    mats.superMat,
  );
  housing.position.set(-0.1, 0.78, 0);
  const trunnionShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 2.25, segs), mats.darkMat);
  trunnionShaft.rotation.x = Math.PI * 0.5;
  trunnionShaft.position.set(-0.05, 1.24, 0);
  g.add(base, race, housing, trunnionShaft);

  for (const z of [-0.82, 0.82]) {
    const trunnion = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.26, segs), mats.darkMat);
    trunnion.rotation.x = Math.PI * 0.5;
    trunnion.position.set(-0.05, 1.24, z);
    g.add(trunnion);

    const arm = new THREE.Group();
    arm.name = "launcherArm";
    arm.position.set(-0.05, 1.24, z);
    arms.push(arm);
    const spine = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.18, 0.22), mats.superMat);
    spine.position.set(1.15, 0, 0);
    const railTop = new THREE.Mesh(new THREE.BoxGeometry(3.35, 0.08, 0.28), mats.darkMat);
    railTop.position.set(1.18, 0.12, 0);
    const readyRound = new THREE.Group();
    readyRound.name = "readyRound";
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 2.7, Math.max(10, Math.round(segs * 0.6))), mats.roundMat);
    body.rotation.z = Math.PI * 0.5;
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.42, Math.max(10, Math.round(segs * 0.6))), mats.roundMat);
    nose.rotation.z = -Math.PI * 0.5;
    nose.position.x = 1.56;
    readyRound.add(body, nose);
    for (let f = 0; f < 4; f++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.032, 0.2), mats.darkMat);
      fin.position.set(-1.05, 0, 0);
      fin.rotation.x = (f * Math.PI) / 2;
      readyRound.add(fin);
    }
    readyRound.position.set(1.22, 0.26, 0);
    arm.add(spine, railTop, readyRound);
    g.add(arm);

    if (profile.latticeDetailLevel >= 2) {
      const ram = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.068, 0.9, 10), mats.steelMat);
      ram.position.set(0.45, 0.88, z * 0.85);
      ram.rotation.z = -0.42;
      g.add(ram);
    }
  }
  return g;
}

/** Mk 30 5"/38 single enclosed naval turret (signature midships armament of CGN-9). */
function buildMk30Gun(mats: LongBeachMaterials, profile: ShipDetailProfile): THREE.Group {
  const segs = profile.radialSegments;
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.08, 0.45, segs), mats.darkMat);
  base.position.y = 0.22;
  const turret = new THREE.Mesh(
    buildCantedDeckhouseGeometry({ length: 1.9, height: 1.15, width: 1.55, foreSlope: 0.34, aftSlope: 0.14, bevel: 0.06 }),
    mats.superMat,
  );
  turret.position.y = 0.88;
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.125, 3.0, segs), mats.darkMat);
  barrel.rotation.z = Math.PI * 0.5;
  barrel.position.set(2.05, 1.06, 0);
  const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.095, 0.2, segs), mats.steelMat);
  muzzle.rotation.z = Math.PI * 0.5;
  muzzle.position.set(3.5, 1.06, 0);
  g.add(base, turret, barrel, muzzle);
  return g;
}

/** Tall white-gray cylindrical-pedestal AN/SPG-55B missile fire-control director (4x on CGN-9). */
function buildSpg55Director(mats: LongBeachMaterials, profile: ShipDetailProfile, position: THREE.Vector3, heading: number): THREE.Group {
  const segs = profile.radialSegments;
  const g = new THREE.Group();
  g.position.copy(position);
  g.rotation.y = heading;
  g.userData.stowHeading = heading;
  const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.64, 1.65, segs), mats.superMat);
  ped.position.y = 0.82;
  const pivot = new THREE.Group();
  pivot.position.y = 1.85;
  const dish = new THREE.Mesh(
    new THREE.SphereGeometry(0.95, segs, Math.max(8, Math.round(segs * 0.4)), 0, Math.PI * 2, 0, Math.PI * 0.45),
    mats.roundMat,
  );
  dish.rotation.z = -Math.PI * 0.5;
  dish.position.x = 0.4;
  const back = new THREE.Mesh(new THREE.CylinderGeometry(0.74, 0.6, 0.3, segs), mats.superMat);
  back.rotation.z = Math.PI * 0.5;
  back.position.x = 0.22;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.94, 0.036, 8, segs), mats.darkMat);
  rim.rotation.y = Math.PI * 0.5;
  rim.position.x = 0.4;
  const feedTip = new THREE.Object3D();
  feedTip.position.x = 1.56;
  pivot.add(back, dish, rim, feedTip);
  if (profile.latticeDetailLevel >= 1) {
    const tripod: Array<readonly [THREE.Vector3, THREE.Vector3]> = [0, 1, 2].map((i) => {
      const a = (i / 3) * Math.PI * 2;
      return [new THREE.Vector3(0.45, Math.sin(a) * 0.74, Math.cos(a) * 0.74), feedTip.position.clone()];
    });
    pivot.add(buildStrutBatch(tripod, 0.02, mats.darkMat, 6));
  }
  g.add(ped, pivot);
  g.userData.elevationPivot = pivot;
  g.userData.feedTip = feedTip;
  return g;
}

/** R2-D2 Phalanx CIWS with smooth LatheGeometry ogive dome & 6-barrel Gatling cluster. */
function buildPhalanx(mats: LongBeachMaterials, profile: ShipDetailProfile, name: string): THREE.Group {
  const segs = profile.radialSegments;
  const g = new THREE.Group();
  g.name = name;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.72, 0.55, segs), mats.darkMat);
  base.position.y = 0.28;
  const housing = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.82, 0.72), mats.roundMat);
  housing.position.y = 0.72;
  const domePts = [
    new THREE.Vector2(0, 0.78),
    new THREE.Vector2(0.15, 0.72),
    new THREE.Vector2(0.26, 0.58),
    new THREE.Vector2(0.32, 0.36),
    new THREE.Vector2(0.32, 0),
  ];
  const dome = new THREE.Mesh(new THREE.LatheGeometry(domePts, segs), mats.roundMat);
  dome.position.set(-0.16, 1.1, 0);
  const pivot = new THREE.Group();
  pivot.position.set(0.08, 0.9, 0);
  const bc = segs >= 24 ? 6 : 3;
  for (let i = 0; i < bc; i++) {
    const a = (i / bc) * Math.PI * 2;
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.026, 1.8, 8), mats.darkMat);
    b.rotation.z = Math.PI * 0.5;
    b.position.set(1.02, Math.sin(a) * 0.06, Math.cos(a) * 0.06);
    pivot.add(b);
  }
  g.add(base, housing, dome, pivot);
  g.userData.elevationPivot = pivot;
  return g;
}

/** Compact quad Mk 141 Harpoon canister launcher (preserves exact surfaceStrikeHardpoints contract). */
function buildMk141(mats: LongBeachMaterials, profile: ShipDetailProfile, prefix: string): THREE.Group {
  const segs = profile.radialSegments;
  const g = new THREE.Group();
  const hardpoints: ModelWeaponHardpoint[] = [];
  const cradle = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.2, 1.55), mats.darkMat);
  cradle.position.y = 0.12;
  g.add(cradle);
  let idx = 0;
  for (const y of [0.44, 0.9]) {
    for (const z of [-0.38, 0.38]) {
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.3, 2.5, segs), mats.superMat);
      tube.rotation.z = Math.PI * 0.5;
      tube.position.set(0, y, z);
      const cover = new THREE.Mesh(new THREE.CircleGeometry(0.24, segs), mats.darkMat);
      cover.rotation.y = Math.PI * 0.5;
      cover.position.set(1.26, y, z);
      const mount = new THREE.Object3D();
      mount.position.set(1.42, y, z);
      g.add(tube, cover, mount);
      if (profile.latticeDetailLevel >= 2) {
        for (const rx of [-0.75, 0, 0.75]) {
          const ring = new THREE.Mesh(new THREE.TorusGeometry(0.295, 0.024, 6, segs), mats.darkMat);
          ring.rotation.y = Math.PI * 0.5;
          ring.position.set(rx, y, z);
          g.add(ring);
        }
      }
      hardpoints.push({ id: `${prefix}-${++idx}`, mount, localDirection: new THREE.Vector3(1, 0.08, 0).normalize(), cover });
    }
  }
  g.userData.weaponHardpoints = hardpoints;
  return g;
}

export interface LongBeachWeaponsResult {
  group: THREE.Group;
  launcher: THREE.Group;
  forwardLauncher: THREE.Group;
  directors: THREE.Group[];
  mk30Guns: THREE.Group[];
  ablLaunchers: THREE.Mesh[];
  ciwsFore: THREE.Group;
  ciwsAft: THREE.Group;
  surfaceStrikeHardpoints: ModelWeaponHardpoint[];
}

export function buildLongBeachWeaponsAndFittings(
  mats: LongBeachMaterials,
  profile: ShipDetailProfile,
): LongBeachWeaponsResult {
  const group = new THREE.Group();
  const surfaceStrikeHardpoints: ModelWeaponHardpoint[] = [];

  // Twin true-scale superfiring Mk 10 launchers forward (CGN-9 signature!)
  const aftBarbet = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.0, 2.8), mats.superMat);
  aftBarbet.position.set(16.4, 4.35, 0);
  const forwardLauncher = buildLongBeachMk10(mats, profile);
  forwardLauncher.position.set(22.0, 4.18, 0);
  const launcher = buildLongBeachMk10(mats, profile);
  launcher.position.set(16.4, 4.88, 0);
  group.add(aftBarbet, forwardLauncher, launcher);

  // Twin midships Mk 30 5"/38 turrets (port & starboard sponsons)
  const mk30Guns: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const gun = buildMk30Gun(mats, profile);
    gun.position.set(-1.8, 6.02, side * 2.45);
    gun.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    mk30Guns.push(gun);
    group.add(gun);
  }

  // 4x towering white-gray SPG-55B fire-control directors (2 fwd atop cube, 2 aft)
  const dirFwd = buildSpg55Director(mats, profile, new THREE.Vector3(10.6, 15.3, 0), 0);
  const dirMid = buildSpg55Director(mats, profile, new THREE.Vector3(5.2, 15.3, 0), 0);
  const dirAft1 = buildSpg55Director(mats, profile, new THREE.Vector3(-14.2, 5.42, 0), Math.PI);
  const aftBarbette = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.05, 1.4, profile.radialSegments), mats.superMat);
  aftBarbette.position.set(-17.4, 4.15, 0);
  const dirAft2 = buildSpg55Director(mats, profile, new THREE.Vector3(-17.4, 4.85, 0), Math.PI);
  group.add(dirFwd, dirMid, dirAft1, aftBarbette, dirAft2);
  const directors = [dirFwd, dirAft1, dirMid, dirAft2];

  // Armored Mk 143 ABL quad Tomahawk box launchers aft
  const ablLaunchers: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const abl = new THREE.Mesh(
      buildCantedDeckhouseGeometry({ length: 3.6, height: 1.35, width: 1.3, foreSlope: 0.22, aftSlope: 0.1, bevel: 0.06 }),
      mats.superMat,
    );
    abl.position.set(-19.8, 4.06, side * 1.45);
    ablLaunchers.push(abl);
    group.add(abl);
  }

  // 2x compact quad Mk 141 Harpoon launchers
  for (const [side, id] of [[-1, "stbd"], [1, "port"]] as const) {
    const harp = buildMk141(mats, profile, `lb-harpoon-${id}`);
    harp.position.set(-6.2, 6.02, side * 1.55);
    harp.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    group.add(harp);
    surfaceStrikeHardpoints.push(...(harp.userData.weaponHardpoints as ModelWeaponHardpoint[]));
  }

  // 2x Phalanx CIWS
  const ciwsFore = buildPhalanx(mats, profile, "ciwsFore");
  ciwsFore.position.set(12.2, 6.04, 2.15);
  const ciwsAft = buildPhalanx(mats, profile, "ciwsAft");
  ciwsAft.position.set(-11.4, 5.44, -2.1);
  group.add(ciwsFore, ciwsAft);

  // Proportionally-scaled RHIBs tucked neatly on midships davits
  if (profile.latticeDetailLevel >= 1) {
    const boatMat = new THREE.MeshStandardMaterial({ color: 0xbcc4ca, roughness: 0.55 });
    for (const side of [-1, 1]) {
      const hull = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 1.9, 6, profile.microSegments), boatMat);
      hull.rotation.z = Math.PI * 0.5;
      hull.scale.set(0.62, 1, 1);
      hull.position.set(-8.6, 3.98, side * 2.55);
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.84, 0.07, 6, Math.max(12, profile.microSegments)), mats.darkMat);
      collar.rotation.x = Math.PI * 0.5;
      collar.scale.set(1.22, 0.36, 1);
      collar.position.set(-8.6, 4.1, side * 2.55);
      group.add(hull, collar);
    }
  }

  return { group, launcher, forwardLauncher, directors, mk30Guns, ablLaunchers, ciwsFore, ciwsAft, surfaceStrikeHardpoints };
}
