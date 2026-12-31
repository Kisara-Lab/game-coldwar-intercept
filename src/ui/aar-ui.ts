export interface AarPoint {
  x: number;
  z: number;
}

export interface AarEntityPoint extends AarPoint {
  id: number | string;
  phase?: string;
}

export interface AarSnapshotLike {
  time: number;
  ship: { x: number; z: number; heading: number; hull: number };
  missiles: ReadonlyArray<{ id: number; x: number; z: number; phase: string }>;
  interceptors: ReadonlyArray<{ id: number; x: number; z: number }>;
  surfaceStrikes: ReadonlyArray<{ id: number; x: number; z: number; phase: string }>;
  enemyPlatform?: { x: number; z: number; name: string; hull: number; destroyed: boolean } | null;
  chaff: ReadonlyArray<{ x: number; z: number; side: string }>;
  datalink?: {
    era: string;
    enabled: boolean;
    nodes: ReadonlyArray<{ x: number; z: number; network: string; role: string }>;
    tracks: ReadonlyArray<{
      x: number;
      z: number;
      network: string;
      uncertainty: number;
      quality: number;
      age: number;
    }>;
  };
  sovietC2?: {
    maritimeAreas: ReadonlyArray<{
      x: number;
      z: number;
      uncertaintyBearing: number;
      uncertaintyMajor: number;
      uncertaintyMinor: number;
      source: string;
      reportTrackId: string;
    }>;
    gciCommands: ReadonlyArray<{ x: number; z: number }>;
    fleetOrders: ReadonlyArray<{ id: string; x: number; z: number }>;
    salvoAssignments: ReadonlyArray<{ x: number; z: number; releaseAt: number }>;
  };
  aircraft?: ReadonlyArray<{
    id: string;
    side: "blue" | "red";
    x: number;
    z: number;
    alive: boolean;
  }>;
  airWeapons?: ReadonlyArray<{ id: string; side: "blue" | "red"; x: number; z: number }>;
  airDecoys?: ReadonlyArray<{ x: number; z: number; kind: string }>;
  fleet?: {
    members: ReadonlyArray<{
      id: string;
      name: string;
      x: number;
      z: number;
      hull: number;
      alive: boolean;
    }>;
  };
}

export interface AarEventLike {
  time: number;
  category: string;
  text: string;
}

export interface PrecomputedAarBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  spanX: number;
  spanZ: number;
  centerX: number;
  centerZ: number;
}

export interface PrecomputedAarData {
  bounds: PrecomputedAarBounds;
  missileTracks: Map<number, Array<{ snapIdx: number; x: number; z: number }>>;
  interceptorTracks: Map<number, Array<{ snapIdx: number; x: number; z: number }>>;
  surfaceTracks: Map<number, Array<{ snapIdx: number; x: number; z: number }>>;
  aircraftTracks: Map<string, Array<{ snapIdx: number; x: number; z: number; side: "blue" | "red" }>>;
}

export interface AarBdaEntry {
  time: number;
  weapon: string;
  outcome: "HIT" | "MISS" | "SOFT KILL" | "LAUNCH" | "DAMAGE";
  reason: string;
  raw: string;
}

export function precomputeAarReplayData(
  snapshots: ReadonlyArray<AarSnapshotLike>,
): PrecomputedAarData {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  const expand = (x: number, z: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  };

  const missileTracks = new Map<number, Array<{ snapIdx: number; x: number; z: number }>>();
  const interceptorTracks = new Map<number, Array<{ snapIdx: number; x: number; z: number }>>();
  const surfaceTracks = new Map<number, Array<{ snapIdx: number; x: number; z: number }>>();
  const aircraftTracks = new Map<
    string,
    Array<{ snapIdx: number; x: number; z: number; side: "blue" | "red" }>
  >();

  for (let s = 0; s < snapshots.length; s++) {
    const snap = snapshots[s];
    expand(snap.ship.x, snap.ship.z);
    if (snap.enemyPlatform) expand(snap.enemyPlatform.x, snap.enemyPlatform.z);
    for (const m of snap.missiles) {
      expand(m.x, m.z);
      let arr = missileTracks.get(m.id);
      if (!arr) {
        arr = [];
        missileTracks.set(m.id, arr);
      }
      arr.push({ snapIdx: s, x: m.x, z: m.z });
    }
    for (const i of snap.interceptors) {
      expand(i.x, i.z);
      let arr = interceptorTracks.get(i.id);
      if (!arr) {
        arr = [];
        interceptorTracks.set(i.id, arr);
      }
      arr.push({ snapIdx: s, x: i.x, z: i.z });
    }
    for (const st of snap.surfaceStrikes) {
      expand(st.x, st.z);
      let arr = surfaceTracks.get(st.id);
      if (!arr) {
        arr = [];
        surfaceTracks.set(st.id, arr);
      }
      arr.push({ snapIdx: s, x: st.x, z: st.z });
    }
    for (const n of snap.datalink?.nodes ?? []) expand(n.x, n.z);
    for (const t of snap.datalink?.tracks ?? []) expand(t.x, t.z);
    for (const ac of snap.aircraft ?? []) {
      expand(ac.x, ac.z);
      let arr = aircraftTracks.get(ac.id);
      if (!arr) {
        arr = [];
        aircraftTracks.set(ac.id, arr);
      }
      arr.push({ snapIdx: s, x: ac.x, z: ac.z, side: ac.side });
    }
    for (const aw of snap.airWeapons ?? []) expand(aw.x, aw.z);
    for (const fm of snap.fleet?.members ?? []) expand(fm.x, fm.z);
  }

  if (!Number.isFinite(minX)) {
    minX = -40;
    maxX = 40;
    minZ = -40;
    maxZ = 40;
  }

  return {
    bounds: {
      minX,
      maxX,
      minZ,
      maxZ,
      spanX: Math.max(80, maxX - minX),
      spanZ: Math.max(80, maxZ - minZ),
      centerX: (minX + maxX) / 2,
      centerZ: (minZ + maxZ) / 2,
    },
    missileTracks,
    interceptorTracks,
    surfaceTracks,
    aircraftTracks,
  };
}

export function extractAarBdaEntries(
  events: ReadonlyArray<AarEventLike>,
): AarBdaEntry[] {
  const entries: AarBdaEntry[] = [];
  for (const event of events) {
    const t = event.text;
    if (/INTERCEPT|CIWS KILL/i.test(t)) {
      entries.push({
        time: event.time,
        weapon: t.match(/^(RIM-67|SM-2MR|SM-2ER|CIWS|AIM-\d+[A-Z]?|R-\d+)/i)?.[1] ?? "INTERCEPTOR",
        outcome: "HIT",
        reason: /CIWS/i.test(t)
          ? "Terminal point-defense CIWS kinetic kill"
          : "Proximity fuse detonation within lethal radius",
        raw: t,
      });
    } else if (/SOFT KILL/i.test(t)) {
      entries.push({
        time: event.time,
        weapon: "EW / CHAFF",
        outcome: "SOFT KILL",
        reason: "Seeker seduced by chaff/decoy or active ECM jamming",
        raw: t,
      });
    } else if (
      event.category !== "system" &&
      !/^TRIGGER\b/i.test(t) &&
      /\bIMPACT\s*\/\s*\d+%\s*DAMAGE\b/i.test(t)
    ) {
      entries.push({
        time: event.time,
        weapon: "THREAT",
        outcome: "DAMAGE",
        reason: "Leaker penetrated outer & point defenses",
        raw: t,
      });
    } else if (/\bMISS\b|DECOY|JAMMED|LOST/i.test(t) && /SAM|RIM|SM-2|HARPOON|AIM|MISSILE/i.test(t)) {
      entries.push({
        time: event.time,
        weapon: t.match(/^(RIM-67|SM-2MR|SM-2ER|RGM-84|AIM-\d+[A-Z]?)/i)?.[1] ?? "MISSILE",
        outcome: "MISS",
        reason: /JAM|ECM/i.test(t)
          ? "Guidance degraded by electronic countermeasures"
          : /CHAFF|DECOY/i.test(t)
            ? "Terminal seeker captured by countermeasures"
            : "Kinematic/illumination envelope lost before intercept",
        raw: t,
      });
    }
  }
  return entries;
}

export function exportAarAsJson(
  title: string,
  outcome: string,
  score: number,
  events: ReadonlyArray<AarEventLike>,
  bda: ReadonlyArray<AarBdaEntry>,
): string {
  return JSON.stringify(
    {
      title,
      outcome,
      score,
      exportedAt: new Date().toISOString(),
      eventCount: events.length,
      bdaSummary: bda,
      events,
    },
    null,
    2,
  );
}

export function exportAarAsCsv(events: ReadonlyArray<AarEventLike>): string {
  const escape = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const lines = ["time_s,category,event"];
  for (const e of events) {
    lines.push(`${e.time.toFixed(2)},${escape(e.category)},${escape(e.text)}`);
  }
  return lines.join("\n");
}

export function exportAarAsMarkdown(
  title: string,
  outcome: string,
  score: number,
  bda: ReadonlyArray<AarBdaEntry>,
  events: ReadonlyArray<AarEventLike>,
): string {
  const lines = [
    `# After Action Review — ${title}`,
    "",
    `- **Outcome**: ${outcome}`,
    `- **Score**: ${score}`,
    `- **Events**: ${events.length}`,
    "",
    "## Engagements & BDA",
    "",
    "| Time (s) | Weapon | Outcome | Assessment |",
    "|---:|---|---|---|",
    ...bda.map(
      (b) =>
        `| ${b.time.toFixed(1)} | ${b.weapon} | ${b.outcome} | ${b.reason} |`,
    ),
    "",
    "## Event Log",
    "",
    ...events.slice(0, 200).map((e) => `- \`T+${e.time.toFixed(1)}s\` [${e.category}] ${e.text}`),
  ];
  return lines.join("\n");
}
