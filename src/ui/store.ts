import type { EmconMode, SubsystemStatusBadge } from "./contracts";

export interface HudMastheadSnapshot {
  phaseText: string;
  paused: boolean;
  clockText: string;
  timeScale: number;
  cecActive: boolean;
  aewActiveCount: number;
}

export interface HudShipCardSnapshot {
  badge: string;
  name: string;
  role: string;
  hullIntegrity: number;
  speedKnots: number;
  headingDeg: number;
  activeChannels: number;
  maxChannels: number;
  activeIlluminators: number;
  effectiveIlluminators: number;
  srbocRounds: number;
  ciwsRounds: number;
  illuminationQueue: string;
  shipStateText: string;
}

export interface HudRaidCardSnapshot {
  indexLabel: "AIR" | "SFC";
  title: string;
  targetCountText: string;
  targetStateText: string;
  opforFireState: string;
}

export interface HudThreatInspectorSnapshot {
  hasTarget: boolean;
  selectedTargetId: number;
  threatNameText: string;
  rangeKmText: string;
  altitudeText: string;
  trackQualityText: string;
  ttiText: string;
  solutionQualityPct: number;
  seekerStateText: string;
  seekerClass: "" | "ew-warning";
  ewStateText: string;
  ewClass: "" | "ew-active" | "ew-warning";
}

export interface HudFireControlReadiness {
  selectedWeapon: "RIM-67" | "SM-2MR" | "SM-2ER" | "RIM-165";
  ammoRim67: number;
  ammoSm2Mr: number;
  ammoSm2Er: number;
  ammoText: string;
  envelopeText: string;
  inEnvelope: boolean;
  ready: boolean;
  inhibitReason: string | null;
  pkPercent: number | null;
  ttiSeconds: number | null;
  launcherKind: "mk10" | "vls";
  launcherStatusText: string;
  illuminatorPips: {
    active: number;
    effective: number;
    total: number;
  };
}

export interface HudSubsystemEntry {
  id: string;
  health: number;
  badge: SubsystemStatusBadge;
}

export interface HudAirPictureRow {
  id: string;
  label: string;
}

export interface HudAirPictureSnapshot {
  enabled: boolean;
  blueLive: number;
  redLive: number;
  activeMissiles: number;
  chaff: number;
  flares: number;
  smoking: number;
  burning: number;
  rows: readonly HudAirPictureRow[];
}

export interface HudEmconPlatformOption {
  key: string;
  label: string;
}

export interface HudEmconSnapshot {
  rosterKey: string;
  platforms: readonly HudEmconPlatformOption[];
  selectedKey: string;
  stateText: string;
  detailText: string;
  mode: EmconMode | null;
}

export interface HudTargetMarkerSnapshot {
  visible: boolean;
  x: number;
  y: number;
  bearingRad: number;
  offscreen: boolean;
  rightEdge: boolean;
  label: string;
}

export interface HudSnapshot {
  masthead: HudMastheadSnapshot;
  shipCard: HudShipCardSnapshot;
  raidCard: HudRaidCardSnapshot;
  threat: HudThreatInspectorSnapshot;
  fireControl: HudFireControlReadiness;
  subsystems: readonly HudSubsystemEntry[];
  airPicture: HudAirPictureSnapshot;
  emcon: HudEmconSnapshot;
}

export type HudStoreListener = (snapshot: HudSnapshot, prev: HudSnapshot) => void;
export type HudMarkerListener = (
  marker: HudTargetMarkerSnapshot,
  prev: HudTargetMarkerSnapshot,
) => void;

export function shallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || a === null || typeof b !== "object" || b === null) {
    return false;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a as Record<string, unknown>);
  const keysB = Object.keys(b as Record<string, unknown>);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (
      !Object.prototype.hasOwnProperty.call(b, key) ||
      !Object.is(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key],
      )
    ) {
      return false;
    }
  }
  return true;
}

export class HudStore {
  private snapshot: HudSnapshot;
  private markerSnapshot: HudTargetMarkerSnapshot = {
    visible: false,
    x: 0,
    y: 0,
    bearingRad: 0,
    offscreen: false,
    rightEdge: false,
    label: "",
  };
  private readonly listeners = new Set<HudStoreListener>();
  private readonly markerListeners = new Set<HudMarkerListener>();

  constructor(initialSnapshot: HudSnapshot) {
    this.snapshot = initialSnapshot;
  }

  getSnapshot(): HudSnapshot {
    return this.snapshot;
  }

  getMarkerSnapshot(): HudTargetMarkerSnapshot {
    return this.markerSnapshot;
  }

  setSnapshot(next: HudSnapshot): void {
    const prev = this.snapshot;
    if (Object.is(prev, next)) return;
    this.snapshot = next;
    for (const listener of [...this.listeners]) {
      listener(next, prev);
    }
  }

  patch(partial: Partial<HudSnapshot>): void {
    this.setSnapshot({
      ...this.snapshot,
      ...partial,
    });
  }

  setMarkerSnapshot(next: HudTargetMarkerSnapshot): void {
    const prev = this.markerSnapshot;
    const quantizedNext: HudTargetMarkerSnapshot = {
      visible: next.visible,
      x: Math.round(next.x * 2) / 2,
      y: Math.round(next.y * 2) / 2,
      bearingRad: Math.round(next.bearingRad * 1000) / 1000,
      offscreen: next.offscreen,
      rightEdge: next.rightEdge,
      label: next.label,
    };
    if (shallowEqual(prev, quantizedNext)) return;
    this.markerSnapshot = quantizedNext;
    for (const listener of [...this.markerListeners]) {
      listener(quantizedNext, prev);
    }
  }

  subscribe(listener: HudStoreListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  select<T>(
    selector: (snapshot: HudSnapshot) => T,
    listener: (value: T, prev: T) => void,
    isEqual: (a: T, b: T) => boolean = shallowEqual,
  ): () => void {
    let current = selector(this.snapshot);
    return this.subscribe((nextSnapshot) => {
      const nextValue = selector(nextSnapshot);
      if (!isEqual(current, nextValue)) {
        const prev = current;
        current = nextValue;
        listener(nextValue, prev);
      }
    });
  }

  subscribeMarker(listener: HudMarkerListener): () => void {
    this.markerListeners.add(listener);
    return () => {
      this.markerListeners.delete(listener);
    };
  }
}
