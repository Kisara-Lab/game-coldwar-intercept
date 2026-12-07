import type { AirPlatformInstance, AirTrack } from "../air/types.js";
import type { ArmEmitterRuntime } from "../arm/emitter-runtime.js";
import type { SovietCommandEra } from "./era.js";
import { sovietSeadCapability } from "./era.js";
import { armEmitterTrackIsAdmissible } from "../arm/mission-integration.js";

export interface SovietSeadAssignment { shooterId: string; role: "primary" | "backup"; emitterId: string; cueQuality: number; createdAt: number; expiresAt: number; }

export class SovietSeadRuntime {
  private assignments = new Map<string, SovietSeadAssignment>();
  reset() { this.assignments.clear(); }
  update(era: SovietCommandEra, time: number, aircraft: readonly AirPlatformInstance[], emitters: ArmEmitterRuntime) {
    const capability = sovietSeadCapability(era);
    if (!capability.available) { this.assignments.clear(); return; }
    const group = aircraft.filter(a => a.alive && a.definition.id === "MIG-29A-SEAD" && a.mission === "sead");
    const cues = group.flatMap(a => [...a.passiveTracks.values()].filter(t => t.passive?.emitterId && armEmitterTrackIsAdmissible(t, time)).map(t => ({ a, t: t as AirTrack, emitterId: t.passive!.emitterId! })));
    const byEmitter = new Map<string, typeof cues[number]>();
    for (const cue of cues) if (!byEmitter.has(cue.emitterId) || cue.t.quality > byEmitter.get(cue.emitterId)!.t.quality) byEmitter.set(cue.emitterId, cue);
    const sortedEmitters = [...byEmitter.entries()]
      .filter(([emitterId]) => emitters.emitters.has(emitterId))
      .sort((a, b) => b[1].t.quality - a[1].t.quality);
    const shooters = group.slice().sort((l, r) => l.id.localeCompare(r.id));
    const assignedInTick = new Set<string>();
    const primaryAssignments: Array<{ emitterId: string; cue: typeof cues[number]; primary: AirPlatformInstance }> = [];
    for (const [emitterId, cue] of sortedEmitters) {
      const available = shooters.filter(s => !assignedInTick.has(s.id));
      const primary = available.find(a => a.id === cue.a.id) ?? available[0];
      if (!primary) break;
      assignedInTick.add(primary.id);
      primaryAssignments.push({ emitterId, cue, primary });
      const previousPrimary = this.assignments.get(primary.id);
      const createdAt = previousPrimary && previousPrimary.role === "primary" && previousPrimary.emitterId === emitterId
        ? previousPrimary.createdAt : time;
      this.assignments.set(primary.id, { shooterId: primary.id, role: "primary", emitterId, cueQuality: cue.t.quality, createdAt, expiresAt: time + 12 });
    }
    if (capability.coordinatedPairAttack) {
      for (const { emitterId, cue } of primaryAssignments) {
        const backup = shooters.find(s => !assignedInTick.has(s.id));
        if (!backup) break;
        assignedInTick.add(backup.id);
        const previousBackup = this.assignments.get(backup.id);
        const createdAt = previousBackup && previousBackup.role === "backup" && previousBackup.emitterId === emitterId
          ? previousBackup.createdAt : time;
        this.assignments.set(backup.id, { shooterId: backup.id, role: "backup", emitterId, cueQuality: cue.t.quality * .9, createdAt, expiresAt: time + 12 });
      }
    }
    for (const [id, assignment] of this.assignments) if (assignment.expiresAt < time || !group.some(a => a.id === id)) this.assignments.delete(id);
  }
  assignmentFor(id: string, time: number) { const a = this.assignments.get(id); return a && a.expiresAt >= time ? a : undefined; }
  snapshot(time: number) { return [...this.assignments.values()].filter(a => a.expiresAt >= time); }
}
