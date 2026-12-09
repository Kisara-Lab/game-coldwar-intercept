import * as THREE from "three";
import type { ArmSeekerState, ArmWeaponProfile, EmitterInstance } from "./types.js";
export function updateArmSeeker(input:{state:ArmSeekerState; profile:ArmWeaponProfile; missilePosition:THREE.Vector3; missileForward?:THREE.Vector3; emitters:readonly EmitterInstance[]; time:number; dt:number; sample?:number}):ArmSeekerState {
  const s=input.state, target=s.targetEmitterId ? input.emitters.find(e=>e.id===s.targetEmitterId) : undefined;
  if (s.mode === "impact" || s.mode === "miss" || s.mode === "lost") return s;
  const maxHalfAngleRad = THREE.MathUtils.degToRad((input.profile.seekerFovDeg ?? 360) * 0.5);
  const candidates=input.emitters.filter(e=>{
    if (!e.active || e.health<=.1) return false;
    if (!input.profile.seekerBands.includes((e as EmitterInstance & {band?:string}).band ?? "")) return false;
    if (e.mode === "jam" && !input.profile.homeOnJam) return false;
    const dist = e.position.distanceTo(input.missilePosition);
    if (dist > input.profile.seekerRange) return false;
    if (input.missileForward && dist > 1e-4) {
      const dir = e.position.clone().sub(input.missilePosition).normalize();
      if (input.missileForward.angleTo(dir) > maxHalfAngleRad) return false;
    }
    return true;
  });
  const targetAllowed = target ? candidates.some(e=>e.id===target.id) : false;
  if (targetAllowed && target) { s.mode="terminal-home"; s.lastSignalAt=input.time; s.lastKnownPosition=target.position.clone(); return s; }
  if (target && !targetAllowed && s.mode !== "memory-track" && s.mode !== "reacquisition") {
    s.mode="memory-track"; s.memoryExpiresAt=input.time+input.profile.memoryDuration; s.lastKnownPosition=target.position.clone();
  }
  if (s.mode === "memory-track") {
    if ((s.memoryExpiresAt??0) <= input.time) { s.mode=input.profile.reacquisitionWindow>0 ? "reacquisition" : "lost"; s.reacquisitionUntil=input.time+input.profile.reacquisitionWindow; }
    else return s;
  }
  if (s.mode === "reacquisition") {
    const reacquired=candidates.find(e=>e.id===s.targetEmitterId) ?? candidates[0];
    if (reacquired && (input.sample??0)<.75) { s.targetEmitterId=reacquired.id; s.mode="terminal-home"; s.lastKnownPosition=reacquired.position.clone(); s.lastSignalAt=input.time; return s; }
    if ((s.reacquisitionUntil??0)<=input.time) s.mode="lost";
    return s;
  }
  if (!s.targetEmitterId) {
    s.mode="emitter-search";
    const found=candidates.find(e=>e.position.distanceTo(input.missilePosition)<=input.profile.seekerRange);
    if (found) { s.targetEmitterId=found.id; s.mode="emitter-acquired"; s.lastKnownPosition=found.position.clone(); s.lastSignalAt=input.time; }
  }
  return s;
}
