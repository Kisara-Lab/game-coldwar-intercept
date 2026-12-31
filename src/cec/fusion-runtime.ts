import * as THREE from "three";
import type { CecCompositeTrack, CecMeasurement, CecEngagementQuality } from "./types.js";
import { covarianceFuse, covarianceInflate, covarianceQuality, covarianceTrace } from "./covariance.js";

function pickClassification(current: string | undefined, next: string | undefined): string {
  const rank = (value: string | undefined) =>
    value === "missile" ? 4 : value === "aircraft" ? 3 : value === "ship" ? 2 : value === "suspect" ? 1 : 0;
  return rank(next) >= rank(current) ? (next ?? current ?? "unknown") : (current ?? "unknown");
}

export interface FusionOptions { gateDistance?:number; maxAge?:number; weaponTraceLimit?:number; }
export interface FusionConflict { targetId:string; accepted:string[]; rejected:string[]; residual:number; time:number; }
export class CecFusionRuntime {
  readonly tracks=new Map<string,CecCompositeTrack>(); readonly conflicts:FusionConflict[]=[];
  constructor(private readonly options:FusionOptions={}) {}
  reset(){this.tracks.clear();this.conflicts.length=0;}
  private pushConflict(conflict: FusionConflict) {
    this.conflicts.push(conflict);
    if (this.conflicts.length > 256) this.conflicts.splice(0, this.conflicts.length - 256);
  }
  ingest(measurements:readonly CecMeasurement[], now:number):CecCompositeTrack[] {
    const maxAge = this.options.maxAge ?? 15;
    const gateDistance = this.options.gateDistance ?? 180;
    const grouped=new Map<string,CecMeasurement[]>();
    const seen=new Set<string>();
    for(const m of measurements){
      // A transport retry or replay must not be treated as an independent
      // sensor observation. Measurement IDs are immutable event identities.
      if(seen.has(m.id)) continue;
      seen.add(m.id);
      if(now-m.observedAt<0 || now-m.observedAt>maxAge)continue;
      const a=grouped.get(m.targetId)??[];a.push(m);grouped.set(m.targetId,a);
    }
    for(const [targetId,ms] of grouped){
      ms.sort((a,b)=>b.quality-a.quality);
      const existing = this.tracks.get(targetId);
      const canMergeExisting = existing && Math.max(0, now - existing.lastMeasurementAt) <= maxAge;
      if (canMergeExisting) {
        const dtExisting = Math.max(0, now - existing.lastMeasurementAt);
        let pos = existing.position.clone().addScaledVector(existing.velocity, dtExisting);
        let vel = existing.velocity.clone();
        let cov = existing.covariance;
        const priorWeight = Math.max(.01, existing.quality);
        let total = priorWeight;
        let weightedQualitySum = existing.quality * priorWeight;
        let lastMeasurementAt = existing.lastMeasurementAt;
        let classification = existing.classification;
        const contributors = new Set(existing.contributors);
        const accepted: string[] = [];
        const rejected: string[] = [];
        for (const m of ms) {
          const dtMeas = Math.max(0, now - m.observedAt);
          const mPos = dtMeas > 0 ? m.position.clone().addScaledVector(m.velocity, dtMeas) : m.position;
          const d = pos.distanceTo(mPos);
          if (d > gateDistance) { rejected.push(m.id); continue; }
          const w = Math.max(.01, m.quality * m.timeSyncQuality);
          pos.lerp(mPos, w / (total + w));
          vel.lerp(m.velocity, w / (total + w));
          cov = covarianceFuse(cov, m.covariance, total, w);
          total += w;
          weightedQualitySum += m.quality * w;
          accepted.push(m.id);
          contributors.add(m.sourcePlatformId);
          if (m.observedAt > lastMeasurementAt) lastMeasurementAt = m.observedAt;
          classification = pickClassification(classification, m.classification);
        }
        if (rejected.length) {
          const rejectedM = ms.find(m => m.id === rejected[0])!;
          const dtRej = Math.max(0, now - rejectedM.observedAt);
          const rejPos = dtRej > 0 ? rejectedM.position.clone().addScaledVector(rejectedM.velocity, dtRej) : rejectedM.position;
          this.pushConflict({ targetId, accepted, rejected, residual: pos.distanceTo(rejPos), time: now });
        }
        if (accepted.length) {
          const contributorList = [...contributors];
          const q = Math.min(1, Math.max(.01, weightedQualitySum / Math.max(.01, total)));
          const age = Math.max(0, now - lastMeasurementAt);
          const trace = covarianceTrace(cov);
          const quality: CecEngagementQuality = trace <= (this.options.weaponTraceLimit ?? 9000) && contributorList.length >= 1 ? "weapon" : contributorList.length > 1 ? "composite" : "cue";
          this.tracks.set(targetId, {
            id: `CEC-${targetId}`, targetId, classification, contributors: contributorList,
            position: pos, velocity: vel, altitude: pos.y, covariance: cov, quality: q,
            lastMeasurementAt, fusionAge: age, engagementQuality: quality,
            weaponSupport: {
              allowed: quality === "weapon",
              supportingPlatforms: contributorList,
              requiredLocalChecks: ["local-fire-control", "weapon-channel", "launcher-available"],
              rejectionReason: quality === "weapon" ? undefined : "local confirmation or covariance required",
            },
          });
        }
        continue;
      }
      const anchor=ms[0]; const accepted:string[]=[anchor.id], rejected:string[]=[];
      const w0=Math.max(.01,anchor.quality*anchor.timeSyncQuality);
      let pos=anchor.position.clone(), vel=anchor.velocity.clone(), cov=anchor.covariance, total=w0, weightedQualitySum=anchor.quality*w0;
      let classification = anchor.classification;
      let lastMeasurementAt = anchor.observedAt;
      for(const m of ms.slice(1)){
        const d=pos.distanceTo(m.position);
        if(d>gateDistance){rejected.push(m.id);continue;}
        const w=Math.max(.01,m.quality*m.timeSyncQuality);
        pos.lerp(m.position,w/(total+w)); vel.lerp(m.velocity,w/(total+w));
        cov=covarianceFuse(cov,m.covariance,total,w); total+=w; weightedQualitySum+=m.quality*w; accepted.push(m.id);
        if (m.observedAt > lastMeasurementAt) lastMeasurementAt = m.observedAt;
        classification = pickClassification(classification, m.classification);
      }
      if(rejected.length)this.pushConflict({targetId,accepted,rejected,residual:anchor.position.distanceTo(ms.find(m=>m.id===rejected[0])!.position),time:now});
      const contributorList = [...new Set(ms.filter(m=>accepted.includes(m.id)).map(m=>m.sourcePlatformId))];
      const q=Math.min(1,Math.max(.01,weightedQualitySum/Math.max(.01,total))); const age=Math.max(0,now-lastMeasurementAt); const trace=covarianceTrace(cov); const quality: CecEngagementQuality = trace <= (this.options.weaponTraceLimit??900) && accepted.length>=1 ? "weapon" : accepted.length>1 ? "composite" : "cue";
      this.tracks.set(targetId,{id:`CEC-${targetId}`,targetId,classification,contributors:contributorList,position:pos,velocity:vel,altitude:pos.y,covariance:cov,quality:q,lastMeasurementAt,fusionAge:age,engagementQuality:quality,weaponSupport:{allowed:quality==="weapon",supportingPlatforms:contributorList,requiredLocalChecks:["local-fire-control","weapon-channel","launcher-available"],rejectionReason:quality==="weapon"?undefined:"local confirmation or covariance required"}});
    }
    return [...this.tracks.values()];
  }
  tick(now:number){
    const maxAge = this.options.maxAge ?? 15;
    for(const [id,t] of this.tracks){
      t.fusionAge=Math.max(0,now-t.lastMeasurementAt);
      if(t.fusionAge>maxAge){
        this.tracks.delete(id);
      } else if(t.fusionAge>4){
        t.engagementQuality="cue";
        t.weaponSupport.allowed=false;
        t.covariance=covarianceInflate(t.covariance,1.15);
      }
    }
  }
}
