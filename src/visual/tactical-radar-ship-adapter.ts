import { uncertaintyMetersToWorld } from "../radar/model.js";
import type { NavalForceRuntime } from "../fleet/types";
import type { DefenseTarget } from "../combat-types";
import type {
  TacticalRadarAewCoverage,
  TacticalRadarClassification,
  TacticalRadarEsmCue,
  TacticalRadarFrame,
  TacticalRadarInterceptor,
  TacticalRadarSearchSector,
  TacticalRadarSource,
  TacticalRadarTrack,
  TacticalRadarWeaponRing,
} from "./tactical-radar.js";

function radarSource(source: string): TacticalRadarSource {
  if (source === "local-radar") return "organic";
  if (source === "esm") return "esm";
  if (source === "passive-fusion") return "passive-fusion";
  return source as TacticalRadarSource;
}

export interface TacticalRadarFrameExtras {
  selectedTrackId?: string | null;
  weaponRings?: TacticalRadarWeaponRing[];
  interceptors?: TacticalRadarInterceptor[];
  aewCoverages?: TacticalRadarAewCoverage[];
  searchSector?: TacticalRadarSearchSector;
  esmCues?: TacticalRadarEsmCue[];
}

export function tacticalRadarFrameForShip(
  force: NavalForceRuntime,
  ownerId: string,
  time: number,
  scanBearingRad?: number,
  extras?: TacticalRadarFrameExtras,
): TacticalRadarFrame | undefined {
  const owner = force.ships.get(ownerId);
  if (!owner?.alive) return undefined;
  const comms = force.shipComms.get(owner.id);
  return {
    time,
    ownerId: owner.id,
    ownerLabel: owner.definition.name,
    sensorLabel: owner.definition.subsystemLabels.primaryRadar,
    ownerX: owner.position.x,
    ownerZ: owner.position.z,
    ownerHeadingRad: owner.heading,
    networkState:
      comms?.connected === false
        ? "LOST COMMS / LOCAL ONLY"
        : `${force.datalinkEra.toUpperCase()} ONLINE`,
    scanBearingRad,
    selectedTrackId: extras?.selectedTrackId,
    weaponRings: extras?.weaponRings,
    interceptors: extras?.interceptors,
    aewCoverages: extras?.aewCoverages,
    searchSector: extras?.searchSector,
    esmCues: extras?.esmCues,
    tracks: [...owner.localTracks.values(), ...owner.networkTracks.values()].map((track) => ({
      id: track.targetId,
      x: track.position.x,
      z: track.position.z,
      vx: track.velocity.x,
      vz: track.velocity.z,
      quality: track.quality,
      uncertaintyWorld: uncertaintyMetersToWorld(track.uncertainty, force.worldUnitsPerKm),
      classification: track.classification,
      source: radarSource(track.source),
      updatedAt: track.updatedAt,
      weaponQuality: track.weaponQuality,
    })),
    friendlies: [...force.ships.values()]
      .filter((ship) => ship.alive && ship.id !== owner.id)
      .map((ship) => ({
        id: ship.id,
        x: ship.position.x,
        z: ship.position.z,
        headingRad: ship.heading,
      })),
  };
}

export interface SingleShipTrackLike {
  id: number;
  sourceId: number | string;
  position: { x: number; z: number };
  velocity: { x: number; z: number };
  quality: number;
  solutionQuality: number;
  uncertainty: number;
  altitudeKnown: boolean;
  age?: number;
  lastUpdate?: number;
}

export interface SingleShipRadarFrameInput {
  time: number;
  ownerId: string;
  ownerLabel: string;
  sensorLabel: string;
  ownerX: number;
  ownerZ: number;
  ownerHeadingRad: number;
  networkState: string;
  worldUnitsPerKm: number;
  scanBearingRad?: number;
  airTracks: Iterable<SingleShipTrackLike>;
  resolveDefenseTarget: (sourceId: number | string) => DefenseTarget | undefined;
  surfaceTrack?: SingleShipTrackLike | null;
  hasEnemyPlatform?: boolean;
  surfaceEsmCue?: { valid: boolean; position: { x: number; z: number } };
  searchState?: { focused: boolean; bearing: number; width: number };
  selectedTrackId?: string | null;
  weaponRings?: TacticalRadarWeaponRing[];
  interceptors?: TacticalRadarInterceptor[];
  aewCoverages?: TacticalRadarAewCoverage[];
}

export function tacticalRadarFrameForSingleShip(
  input: SingleShipRadarFrameInput,
): TacticalRadarFrame {
  const tracks: TacticalRadarTrack[] = [];

  for (const track of input.airTracks) {
    const target = input.resolveDefenseTarget(track.sourceId);
    if (!target || target.phase === "destroyed") continue;
    const classification: TacticalRadarClassification =
      target.entity?.kind === "aircraft" ? "aircraft" : "missile";
    tracks.push({
      id: String(track.id),
      x: track.position.x,
      z: track.position.z,
      vx: track.velocity.x,
      vz: track.velocity.z,
      quality: track.quality,
      uncertaintyWorld: uncertaintyMetersToWorld(track.uncertainty, input.worldUnitsPerKm),
      classification,
      source: "organic",
      updatedAt: track.lastUpdate ?? Math.max(0, input.time - (track.age ?? 0)),
      weaponQuality: track.altitudeKnown && track.solutionQuality >= 0.45,
      altitudeKnown: track.altitudeKnown,
    });
  }

  const esmCues: TacticalRadarEsmCue[] = [];
  if (input.hasEnemyPlatform && input.surfaceTrack) {
    tracks.push({
      id: "surface-1",
      x: input.surfaceTrack.position.x,
      z: input.surfaceTrack.position.z,
      vx: input.surfaceTrack.velocity.x,
      vz: input.surfaceTrack.velocity.z,
      quality: input.surfaceTrack.quality,
      uncertaintyWorld: uncertaintyMetersToWorld(
        input.surfaceTrack.uncertainty,
        input.worldUnitsPerKm,
      ),
      classification: "ship",
      source: "organic",
      updatedAt:
        input.surfaceTrack.lastUpdate ??
        Math.max(0, input.time - (input.surfaceTrack.age ?? 0)),
      weaponQuality: input.surfaceTrack.quality > 0.62,
      altitudeKnown: true,
    });
  } else if (input.hasEnemyPlatform && input.surfaceEsmCue?.valid) {
    esmCues.push({
      id: "esm-surface-1",
      x: input.surfaceEsmCue.position.x,
      z: input.surfaceEsmCue.position.z,
      label: "ESM",
    });
  }

  return {
    time: input.time,
    ownerId: input.ownerId,
    ownerLabel: input.ownerLabel,
    sensorLabel: input.sensorLabel,
    ownerX: input.ownerX,
    ownerZ: input.ownerZ,
    ownerHeadingRad: input.ownerHeadingRad,
    networkState: input.networkState,
    scanBearingRad: input.scanBearingRad,
    tracks,
    friendlies: [],
    selectedTrackId: input.selectedTrackId,
    weaponRings: input.weaponRings,
    interceptors: input.interceptors,
    aewCoverages: input.aewCoverages,
    searchSector: input.searchState
      ? {
          bearingRad: input.searchState.bearing,
          widthDeg: input.searchState.width,
          focused: input.searchState.focused,
        }
      : undefined,
    esmCues,
  };
}
