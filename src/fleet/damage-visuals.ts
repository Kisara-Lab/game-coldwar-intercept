import * as THREE from "three";
import type { ShipCombatantInstance } from "../ships/types.js";
import { attachShipDamageController, type ShipDamageController } from "../visual/ship-damage-system.js";

type DamageVisualModel = THREE.Group & {
  userData: {
    smokePuffs?: THREE.Mesh[];
    hullMat?: THREE.MeshStandardMaterial;
    damageRig?: unknown;
  };
};

interface RiggedEntry {
  controller: ShipDamageController;
  lastCasualtyCount: number;
}

export class FleetDamageVisuals {
  private readonly baseHullColors = new Map<string, THREE.Color>();
  private readonly rigged = new Map<string, RiggedEntry>();

  update(ships: readonly ShipCombatantInstance[], time: number, dt = 0.016) {
    for (const ship of ships) {
      const model = ship.model as DamageVisualModel;
      const fireVal = ship.damageControl?.fireIntensity ?? 0;
      const floodVal = ship.damageControl?.flooding ?? 0;

      // Full 3-layer dynamic damage rig when available on upgraded warships.
      if (model.userData.damageRig) {
        let entry = this.rigged.get(ship.id);
        if (!entry) {
          entry = {
            controller: attachShipDamageController(model, {
              scene: model.parent instanceof THREE.Scene ? model.parent : null,
              maxBreaches: 6,
              maxFireLights: 2,
            }),
            lastCasualtyCount: 0,
          };
          this.rigged.set(ship.id, entry);
        }
        const casualties = ship.damageControl?.casualtyCount ?? 0;
        if (casualties > entry.lastCasualtyCount) {
          const added = Math.min(3, casualties - entry.lastCasualtyCount);
          for (let i = 0; i < added; i++) {
            const side = ((casualties + i) % 2 === 0 ? 1 : -1) * 3.8;
            const x = Math.sin((casualties + i) * 2.17) * 18;
            entry.controller.recordImpact(new THREE.Vector3(x, 4.8 + ((i % 2) * 1.8), side), 42, {
              isLocal: true,
              spawnParticles: false,
            });
          }
          entry.lastCasualtyCount = casualties;
        }
        entry.controller.syncDamageState({
          hullIntegrity: ship.hullIntegrity ?? 100,
          fireIntensity: fireVal,
          flooding: floodVal,
          destroyed: ship.alive === false || (ship.hullIntegrity ?? 100) <= 0,
          subsystemHealth: ship.subsystemHealth,
        });
        entry.controller.update(time, dt, {
          speedKnots: ship.speedKnots ?? 0,
          headingRad: ship.heading ?? 0,
          baseY: 0,
        });
        continue;
      }

      // Legacy lightweight fallback (keeps minimal mock ships compatible).
      const puffs = model.userData.smokePuffs ?? [];
      const fire = THREE.MathUtils.clamp(fireVal / 55, 0, 1);
      const flooding = THREE.MathUtils.clamp(floodVal / 70, 0, 1);
      puffs.forEach((puff, index) => {
        const material = puff.material as THREE.MeshBasicMaterial;
        const phase = (time * (0.2 + fire * 0.3) + index / Math.max(1, puffs.length)) % 1;
        puff.visible = fire > 0.03;
        puff.scale.setScalar((0.55 + phase * 1.8) * (0.45 + fire * 0.8));
        material.opacity = 0.13 * fire * (1 - phase * 0.65);
      });
      const hullMat = model.userData.hullMat;
      if (!hullMat) continue;
      let base = this.baseHullColors.get(ship.id);
      if (!base) {
        base = hullMat.color.clone();
        this.baseHullColors.set(ship.id, base);
      }
      hullMat.color.copy(base).lerp(new THREE.Color(0x352d2a), Math.max(fire * 0.42, flooding * 0.18));
    }
  }

  reset(ships: readonly ShipCombatantInstance[]) {
    for (const ship of ships) {
      const entry = this.rigged.get(ship.id);
      if (entry) {
        entry.controller.reset();
        entry.lastCasualtyCount = 0;
      }
      const model = ship.model as DamageVisualModel;
      for (const puff of model.userData.smokePuffs ?? []) {
        puff.visible = false;
        (puff.material as THREE.MeshBasicMaterial).opacity = 0;
      }
      const hullMat = model.userData.hullMat;
      const base = this.baseHullColors.get(ship.id);
      if (hullMat && base) hullMat.color.copy(base);
    }
  }

  dispose() {
    for (const entry of this.rigged.values()) entry.controller.dispose();
    this.rigged.clear();
    this.baseHullColors.clear();
  }
}
