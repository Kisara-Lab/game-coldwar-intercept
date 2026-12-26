import type {
  ScenarioDocument,
  ScenarioForceDefinition,
  ScenarioRouteDefinition,
  ScenarioSide,
  ScenarioThreatWaveDefinition,
  ScenarioVec3,
  ScenarioZoneDefinition,
} from "../scenario-system/types.js";
import { resolveWorldUnitsPerKm } from "../scenario-system/world-scale.js";

export type EditorTool =
  | "select"
  | "place-ship"
  | "place-air"
  | "place-threat"
  | "draw-route"
  | "draw-zone"
  | "ruler";

export type EditorSelection =
  | { kind: "force"; id: string }
  | { kind: "threat"; id: string }
  | { kind: "route"; id: string; pointIndex?: number }
  | { kind: "zone"; id: string }
  | { kind: "group"; side: "blue" | "red"; forceId: string }
  | null;

export interface EditorMultiItem {
  kind: "force" | "threat" | "zone";
  id: string;
}

export interface TacticalCanvasCallbacks {
  getDocument: () => ScenarioDocument;
  getSelection: () => EditorSelection;
  getMultiSelection: () => readonly EditorMultiItem[];
  getTool: () => EditorTool;
  getPlacePreviewLabel?: () => string;
  getActiveRouteId?: () => string | null;
  getOptions: () => {
    snapToGrid: boolean;
    gridSizeUnits: number;
    showRadarRings: boolean;
    translateGroupRoutes: boolean;
  };
  onSelect: (selection: EditorSelection, additive: boolean) => void;
  onBoxSelect: (items: EditorMultiItem[]) => void;
  onPlaceAt: (tool: Exclude<EditorTool, "select" | "ruler" | "draw-route" | "draw-zone">, pos: ScenarioVec3) => void;
  onMoveDelta: (items: readonly EditorMultiItem[], dx: number, dz: number, commit: boolean) => void;
  onMoveGroup: (side: "blue" | "red", forceId: string, dx: number, dz: number, translateRoutes: boolean, commit: boolean) => void;
  onMoveRoutePoint: (routeId: string, pointIndex: number, pos: ScenarioVec3, commit: boolean) => void;
  onInsertRoutePoint: (routeId: string, afterIndex: number, pos: ScenarioVec3) => void;
  onAppendRoutePoint: (routeId: string, pos: ScenarioVec3) => void;
  onCreateRoute: (points: ScenarioVec3[]) => void;
  onCreateZone: (center: ScenarioVec3, radius: number) => void;
  onCursorMove?: (pos: ScenarioVec3, kmX: number, kmZ: number) => void;
}

const SIDE_COLORS: Record<ScenarioSide, string> = {
  blue: "#38bdf8",
  red: "#f87171",
  neutral: "#cbd5e1",
};

const ZONE_COLORS: Record<ScenarioZoneDefinition["kind"], string> = {
  rendezvous: "#22d3ee",
  "launch-corridor": "#f97316",
  "weather-front": "#94a3b8",
  "magnetic-disturbance": "#a78bfa",
  "comms-window": "#34d399",
  exclusion: "#ef4444",
  "threat-estimate": "#fb7185",
  "deployment-zone": "#60a5fa",
};

function approxRadarRadiusUnits(force: ScenarioForceDefinition, unitsPerKm: number): number {
  if (force.kind === "ship") {
    if (force.platformId === "ticonderoga") return 320 * unitsPerKm * 0.2;
    if (force.platformId === "long-beach") return 280 * unitsPerKm * 0.2;
    return 240 * unitsPerKm * 0.2;
  }
  if (force.platformId === "E-2C" || force.platformId === "TU-126") return 420 * unitsPerKm * 0.2;
  return 160 * unitsPerKm * 0.2;
}

export class TacticalCanvasController {
  private readonly ctx: CanvasRenderingContext2D;
  private centerX = 0;
  private centerZ = -220;
  private scale = 0.55;
  private width = 800;
  private height = 600;
  private rafId: number | null = null;
  private dirty = true;

  private draggingPan = false;
  private panStartX = 0;
  private panStartY = 0;
  private panStartCenterX = 0;
  private panStartCenterZ = 0;

  private marqueeStart: [number, number] | null = null;
  private marqueeEnd: [number, number] | null = null;

  private draggingMove:
    | { mode: "multi"; items: EditorMultiItem[]; lastWorld: ScenarioVec3; moved: boolean }
    | { mode: "group"; side: "blue" | "red"; forceId: string; lastWorld: ScenarioVec3; moved: boolean }
    | { mode: "route-point"; id: string; pointIndex: number; moved: boolean }
    | null = null;

  private draftRoutePoints: ScenarioVec3[] = [];
  private draftZoneCenter: ScenarioVec3 | null = null;
  private draftZoneEdge: ScenarioVec3 | null = null;
  private rulerStart: ScenarioVec3 | null = null;
  private rulerEnd: ScenarioVec3 | null = null;
  private cursorWorld: ScenarioVec3 = [0, 0, 0];
  private cursorScreen: [number, number] = [0, 0];
  private cursorInside = false;
  private spaceDown = false;
  private readonly resizeObserver: ResizeObserver;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly cb: TacticalCanvasCallbacks,
  ) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not acquire 2D canvas context");
    this.ctx = ctx;

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement ?? canvas);
    this.resize();
    this.bindEvents();
    this.startLoop();
  }

  public requestRender(): void {
    this.dirty = true;
  }

  public fitToScenario(): void {
    const doc = this.cb.getDocument();
    const xs: number[] = [];
    const zs: number[] = [];
    for (const f of doc.forces) {
      xs.push(f.position[0]);
      zs.push(f.position[2]);
    }
    for (const t of doc.threatWaves ?? []) {
      xs.push(t.origin[0]);
      zs.push(t.origin[2]);
    }
    for (const z of doc.zones) {
      xs.push(z.center[0] - z.radius, z.center[0] + z.radius);
      zs.push(z.center[2] - z.radius, z.center[2] + z.radius);
    }
    for (const r of doc.routes) {
      for (const p of r.points) {
        xs.push(p.position[0]);
        zs.push(p.position[2]);
      }
    }
    if (xs.length === 0) {
      this.centerX = 0;
      this.centerZ = 0;
      this.scale = 0.55;
      this.dirty = true;
      return;
    }
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minZ = Math.min(...zs);
    const maxZ = Math.max(...zs);
    this.centerX = (minX + maxX) * 0.5;
    this.centerZ = (minZ + maxZ) * 0.5;
    const spanX = Math.max(240, maxX - minX);
    const spanZ = Math.max(240, maxZ - minZ);
    const pad = 0.56;
    this.scale = Math.max(0.04, Math.min(8, Math.min((this.width * pad) / spanX, (this.height * pad) / spanZ)));
    this.dirty = true;
  }

  public cancelDraft(): void {
    this.draftRoutePoints = [];
    this.draftZoneCenter = null;
    this.draftZoneEdge = null;
    this.rulerStart = null;
    this.rulerEnd = null;
    this.marqueeStart = null;
    this.marqueeEnd = null;
    this.dirty = true;
  }

  public commitDraftRoute(): void {
    if (this.draftRoutePoints.length >= 2) {
      this.cb.onCreateRoute([...this.draftRoutePoints]);
    }
    this.draftRoutePoints = [];
    this.dirty = true;
  }

  public hasDraftRoute(): boolean {
    return this.draftRoutePoints.length > 0;
  }

  public destroy(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
  }

  private resize(): void {
    const parent = this.canvas.parentElement ?? this.canvas;
    const rect = parent.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(100, Math.floor(rect.width));
    this.height = Math.max(100, Math.floor(rect.height));
    this.canvas.width = Math.floor(this.width * dpr);
    this.canvas.height = Math.floor(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.dirty = true;
  }

  private worldToScreen(wx: number, wz: number): [number, number] {
    return [
      this.width * 0.5 + (wx - this.centerX) * this.scale,
      this.height * 0.5 + (wz - this.centerZ) * this.scale,
    ];
  }

  private screenToWorld(sx: number, sy: number, applySnap = false): ScenarioVec3 {
    let wx = this.centerX + (sx - this.width * 0.5) / this.scale;
    let wz = this.centerZ + (sy - this.height * 0.5) / this.scale;
    if (applySnap) {
      const opts = this.cb.getOptions();
      if (opts.snapToGrid && opts.gridSizeUnits > 0) {
        wx = Math.round(wx / opts.gridSizeUnits) * opts.gridSizeUnits;
        wz = Math.round(wz / opts.gridSizeUnits) * opts.gridSizeUnits;
      }
    }
    return [Math.round(wx * 10) / 10, 0, Math.round(wz * 10) / 10];
  }

  private hitTestMidpoint(sx: number, sy: number): { routeId: string; afterIndex: number; pos: ScenarioVec3 } | null {
    const doc = this.cb.getDocument();
    const sel = this.cb.getSelection();
    const activeRoute = sel?.kind === "route"
      ? sel.id
      : sel?.kind === "force"
        ? doc.forces.find((f) => f.id === sel.id)?.routeId
        : undefined;
    if (!activeRoute) return null;
    const route = doc.routes.find((r) => r.id === activeRoute);
    if (!route || route.points.length < 2) return null;
    const count = route.loop ? route.points.length : route.points.length - 1;
    for (let i = 0; i < count; i++) {
      const a = route.points[i].position;
      const b = route.points[(i + 1) % route.points.length].position;
      const mx = (a[0] + b[0]) * 0.5;
      const mz = (a[2] + b[2]) * 0.5;
      const [px, py] = this.worldToScreen(mx, mz);
      if (Math.hypot(sx - px, sy - py) <= 10) {
        return { routeId: route.id, afterIndex: i, pos: [Math.round(mx), 0, Math.round(mz)] };
      }
    }
    return null;
  }

  private hitTest(sx: number, sy: number): EditorSelection {
    const doc = this.cb.getDocument();
    // 1. Forces
    for (let i = doc.forces.length - 1; i >= 0; i--) {
      const f = doc.forces[i];
      const [fx, fy] = this.worldToScreen(f.position[0], f.position[2]);
      if (Math.hypot(sx - fx, sy - fy) <= 16) return { kind: "force", id: f.id };
    }
    // 2. Threat waves
    for (const t of doc.threatWaves ?? []) {
      const [tx, ty] = this.worldToScreen(t.origin[0], t.origin[2]);
      if (Math.hypot(sx - tx, sy - ty) <= 14) return { kind: "threat", id: t.id };
    }
    // 3. Route points
    for (const r of doc.routes) {
      for (let i = 0; i < r.points.length; i++) {
        const [px, py] = this.worldToScreen(r.points[i].position[0], r.points[i].position[2]);
        if (Math.hypot(sx - px, sy - py) <= 11) return { kind: "route", id: r.id, pointIndex: i };
      }
    }
    // 4. Zones
    for (let i = doc.zones.length - 1; i >= 0; i--) {
      const z = doc.zones[i];
      const [zx, zy] = this.worldToScreen(z.center[0], z.center[2]);
      const rPx = z.radius * this.scale;
      const dist = Math.hypot(sx - zx, sy - zy);
      if (dist <= 16 || Math.abs(dist - rPx) <= 8) return { kind: "zone", id: z.id };
    }
    return null;
  }

  private readonly onKeyDown = (e: KeyboardEvent) => {
    if (e.code === "Space" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement)) {
      this.spaceDown = true;
    }
    if (e.code === "Escape") {
      this.cancelDraft();
    }
    if (e.code === "Enter" && this.cb.getTool() === "draw-route" && this.draftRoutePoints.length >= 2) {
      this.commitDraftRoute();
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent) => {
    if (e.code === "Space") this.spaceDown = false;
  };

  private isMultiSelected(kind: "force" | "threat" | "zone", id: string): boolean {
    return this.cb.getMultiSelection().some((m) => m.kind === kind && m.id === id);
  }

  private bindEvents(): void {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);

    this.canvas.addEventListener("mouseenter", () => { this.cursorInside = true; this.dirty = true; });
    this.canvas.addEventListener("mouseleave", () => { this.cursorInside = false; this.dirty = true; });

    this.canvas.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      if (this.cb.getTool() === "draw-route" && this.draftRoutePoints.length >= 2) {
        this.commitDraftRoute();
      }
    });

    this.canvas.addEventListener("mousedown", (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const world = this.screenToWorld(sx, sy, true);
      const tool = this.cb.getTool();

      if (e.button === 1 || e.button === 2 || (this.spaceDown && e.button === 0)) {
        this.draggingPan = true;
        this.panStartX = sx;
        this.panStartY = sy;
        this.panStartCenterX = this.centerX;
        this.panStartCenterZ = this.centerZ;
        return;
      }

      if (tool === "place-ship" || tool === "place-air" || tool === "place-threat") {
        this.cb.onPlaceAt(tool, world);
        this.dirty = true;
        return;
      }

      if (tool === "draw-route") {
        const activeRouteId = this.cb.getActiveRouteId?.() ?? null;
        if (activeRouteId) {
          this.cb.onAppendRoutePoint(activeRouteId, world);
        } else {
          this.draftRoutePoints.push(world);
        }
        this.dirty = true;
        return;
      }

      if (tool === "draw-zone") {
        this.draftZoneCenter = world;
        this.draftZoneEdge = world;
        this.dirty = true;
        return;
      }

      if (tool === "ruler") {
        this.rulerStart = world;
        this.rulerEnd = world;
        this.dirty = true;
        return;
      }

      // Check route midpoint `+` insert handle first
      const midHit = this.hitTestMidpoint(sx, sy);
      if (midHit) {
        this.cb.onInsertRoutePoint(midHit.routeId, midHit.afterIndex, midHit.pos);
        this.dirty = true;
        return;
      }

      const hit = this.hitTest(sx, sy);
      if (hit) {
        const additive = e.shiftKey;
        const sel = this.cb.getSelection();
        // Keep Task Group selection when dragging a ship inside the selected group
        if (
          !additive
          && sel?.kind === "group"
          && hit.kind === "force"
        ) {
          const force = this.cb.getDocument().forces.find((f) => f.id === hit.id);
          if (force && force.kind === "ship" && force.side === sel.side && force.forceId === sel.forceId) {
            this.draggingMove = { mode: "group", side: sel.side, forceId: sel.forceId, lastWorld: world, moved: false };
            this.dirty = true;
            return;
          }
        }
        const alreadyInMulti =
          hit.kind !== "route" && hit.kind !== "group" && this.isMultiSelected(hit.kind, hit.id);
        if (!alreadyInMulti || additive) {
          this.cb.onSelect(hit, additive);
        }
        if (hit.kind === "route" && hit.pointIndex !== undefined) {
          this.draggingMove = { mode: "route-point", id: hit.id, pointIndex: hit.pointIndex, moved: false };
        } else if (hit.kind === "force" || hit.kind === "threat" || hit.kind === "zone") {
          const multi = this.cb.getMultiSelection();
          const items = alreadyInMulti && multi.length > 1
            ? [...multi]
            : [{ kind: hit.kind, id: hit.id }];
          this.draggingMove = { mode: "multi", items, lastWorld: world, moved: false };
        }
      } else if (e.shiftKey) {
        this.marqueeStart = [sx, sy];
        this.marqueeEnd = [sx, sy];
      } else {
        this.cb.onSelect(null, false);
        this.draggingPan = true;
        this.panStartX = sx;
        this.panStartY = sy;
        this.panStartCenterX = this.centerX;
        this.panStartCenterZ = this.centerZ;
      }
      this.dirty = true;
    });

    this.canvas.addEventListener("dblclick", () => {
      if (this.cb.getTool() === "draw-route" && this.draftRoutePoints.length >= 2) {
        this.commitDraftRoute();
      }
    });

    this.canvas.addEventListener("mousemove", (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      this.cursorScreen = [sx, sy];
      const world = this.screenToWorld(sx, sy, true);
      this.cursorWorld = world;
      const unitsPerKm = resolveWorldUnitsPerKm(this.cb.getDocument().simulation.worldUnitsPerKm);
      this.cb.onCursorMove?.(world, world[0] / unitsPerKm, world[2] / unitsPerKm);

      if (this.draggingPan) {
        this.centerX = this.panStartCenterX - (sx - this.panStartX) / this.scale;
        this.centerZ = this.panStartCenterZ - (sy - this.panStartY) / this.scale;
        this.dirty = true;
        return;
      }

      if (this.marqueeStart) {
        this.marqueeEnd = [sx, sy];
        this.dirty = true;
        return;
      }

      if (this.draggingMove) {
        const d = this.draggingMove;
        if (d.mode === "route-point") {
          d.moved = true;
          this.cb.onMoveRoutePoint(d.id, d.pointIndex, world, false);
          this.dirty = true;
          return;
        }
        const dx = world[0] - d.lastWorld[0];
        const dz = world[2] - d.lastWorld[2];
        if (dx !== 0 || dz !== 0) {
          d.moved = true;
          d.lastWorld = world;
          if (d.mode === "multi") {
            this.cb.onMoveDelta(d.items, dx, dz, false);
          } else if (d.mode === "group") {
            this.cb.onMoveGroup(d.side, d.forceId, dx, dz, this.cb.getOptions().translateGroupRoutes, false);
          }
          this.dirty = true;
        }
        return;
      }

      if (this.draftZoneCenter) {
        this.draftZoneEdge = world;
        this.dirty = true;
      }
      if (this.rulerStart && this.cb.getTool() === "ruler" && e.buttons === 1) {
        this.rulerEnd = world;
        this.dirty = true;
      }
      const tool = this.cb.getTool();
      if (this.draftRoutePoints.length > 0 || tool === "draw-route" || tool === "place-ship" || tool === "place-air" || tool === "place-threat") {
        this.dirty = true;
      }
    });

    const endDrag = () => {
      if (this.draggingPan) this.draggingPan = false;
      if (this.marqueeStart && this.marqueeEnd) {
        const x1 = Math.min(this.marqueeStart[0], this.marqueeEnd[0]);
        const x2 = Math.max(this.marqueeStart[0], this.marqueeEnd[0]);
        const y1 = Math.min(this.marqueeStart[1], this.marqueeEnd[1]);
        const y2 = Math.max(this.marqueeStart[1], this.marqueeEnd[1]);
        if (x2 - x1 > 6 || y2 - y1 > 6) {
          const doc = this.cb.getDocument();
          const hits: EditorMultiItem[] = [];
          for (const f of doc.forces) {
            const [fx, fy] = this.worldToScreen(f.position[0], f.position[2]);
            if (fx >= x1 && fx <= x2 && fy >= y1 && fy <= y2) hits.push({ kind: "force", id: f.id });
          }
          for (const t of doc.threatWaves ?? []) {
            const [tx, ty] = this.worldToScreen(t.origin[0], t.origin[2]);
            if (tx >= x1 && tx <= x2 && ty >= y1 && ty <= y2) hits.push({ kind: "threat", id: t.id });
          }
          for (const z of doc.zones) {
            const [zx, zy] = this.worldToScreen(z.center[0], z.center[2]);
            if (zx >= x1 && zx <= x2 && zy >= y1 && zy <= y2) hits.push({ kind: "zone", id: z.id });
          }
          this.cb.onBoxSelect(hits);
        }
        this.marqueeStart = null;
        this.marqueeEnd = null;
        this.dirty = true;
      }
      if (this.draggingMove) {
        const d = this.draggingMove;
        this.draggingMove = null;
        if (d.moved) {
          if (d.mode === "multi") this.cb.onMoveDelta(d.items, 0, 0, true);
          else if (d.mode === "group") this.cb.onMoveGroup(d.side, d.forceId, 0, 0, this.cb.getOptions().translateGroupRoutes, true);
          else if (d.mode === "route-point") this.cb.onMoveRoutePoint(d.id, d.pointIndex, this.cursorWorld, true);
        }
      }
      if (this.draftZoneCenter && this.draftZoneEdge) {
        const radius = Math.hypot(
          this.draftZoneEdge[0] - this.draftZoneCenter[0],
          this.draftZoneEdge[2] - this.draftZoneCenter[2],
        );
        if (radius >= 10) {
          this.cb.onCreateZone(this.draftZoneCenter, Math.round(radius));
        }
        this.draftZoneCenter = null;
        this.draftZoneEdge = null;
        this.dirty = true;
      }
    };
    window.addEventListener("mouseup", endDrag);

    this.canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const before = this.screenToWorld(sx, sy, false);
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      this.scale = Math.max(0.04, Math.min(10, this.scale * factor));
      const after = this.screenToWorld(sx, sy, false);
      this.centerX += before[0] - after[0];
      this.centerZ += before[2] - after[2];
      this.dirty = true;
    }, { passive: false });
  }

  private startLoop(): void {
    const tick = () => {
      if (this.dirty) {
        this.dirty = false;
        this.render();
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private drawEdgeAwareLabel(ctx: CanvasRenderingContext2D, sx: number, sy: number, primary: string, secondary: string, color: string, secondaryColor: string, offsetX = 18, preferLeft = false): void {
    ctx.font = "600 10px Consolas, monospace";
    const w1 = ctx.measureText(primary).width;
    ctx.font = "9px Consolas, monospace";
    const w2 = ctx.measureText(secondary).width;
    const maxW = Math.max(w1, w2);
    const placeLeft = preferLeft ? sx - offsetX - maxW >= 8 : sx + offsetX + maxW > this.width - 12;
    const lx = placeLeft ? sx - offsetX - maxW : sx + offsetX;
    let ly = sy + 2;
    if (ly < 46) ly = sy + 26;
    if (ly + 16 > this.height - 20) ly = sy - 20;
    ctx.fillStyle = color;
    ctx.font = "600 10px Consolas, monospace";
    ctx.fillText(primary, lx, ly);
    ctx.fillStyle = secondaryColor;
    ctx.font = "9px Consolas, monospace";
    ctx.fillText(secondary, lx, ly + 11);
  }

  private render(): void {
    const ctx = this.ctx;
    const doc = this.cb.getDocument();
    const sel = this.cb.getSelection();
    const opts = this.cb.getOptions();
    const unitsPerKm = resolveWorldUnitsPerKm(doc.simulation.worldUnitsPerKm);

    ctx.fillStyle = "#060e14";
    ctx.fillRect(0, 0, this.width, this.height);

    // Subtle radar radial background
    const [ox, oy] = this.worldToScreen(0, 0);
    const bgGrad = ctx.createRadialGradient(ox, oy, 20, ox, oy, Math.max(this.width, this.height) * 0.75);
    bgGrad.addColorStop(0, "rgba(18, 48, 60, 0.28)");
    bgGrad.addColorStop(1, "rgba(4, 10, 14, 0)");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, this.width, this.height);

    // Grid
    const gridWorld = opts.gridSizeUnits || 50;
    const gridStep = gridWorld * this.scale < 28 ? gridWorld * 4 : gridWorld;
    const minW = this.screenToWorld(0, 0);
    const maxW = this.screenToWorld(this.width, this.height);
    const startX = Math.floor(minW[0] / gridStep) * gridStep;
    const startZ = Math.floor(minW[2] / gridStep) * gridStep;

    ctx.strokeStyle = "rgba(94, 234, 212, 0.08)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = startX; x <= maxW[0]; x += gridStep) {
      const [sx] = this.worldToScreen(x, 0);
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, this.height);
    }
    for (let z = startZ; z <= maxW[2]; z += gridStep) {
      const [, sy] = this.worldToScreen(0, z);
      ctx.moveTo(0, sy);
      ctx.lineTo(this.width, sy);
    }
    ctx.stroke();

    // Range rings around origin
    ctx.strokeStyle = "rgba(94, 234, 212, 0.14)";
    ctx.setLineDash([4, 6]);
    ctx.font = "10px Consolas, monospace";
    ctx.fillStyle = "rgba(148, 210, 206, 0.5)";
    for (const km of [20, 50, 100, 150, 200]) {
      const rPx = km * unitsPerKm * this.scale;
      if (rPx < 24 || rPx > 4000) continue;
      ctx.beginPath();
      ctx.arc(ox, oy, rPx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillText(`${km} km`, ox + 6, oy - rPx + 12);
    }
    ctx.setLineDash([]);

    // Origin crosshair
    ctx.strokeStyle = "rgba(94, 234, 212, 0.25)";
    ctx.beginPath();
    ctx.moveTo(ox - 12, oy);
    ctx.lineTo(ox + 12, oy);
    ctx.moveTo(ox, oy - 12);
    ctx.lineTo(ox, oy + 12);
    ctx.stroke();

    // Task Group perimeter outlines
    this.drawTaskGroupHulls(ctx, doc, sel);

    // Zones
    for (const zone of doc.zones) {
      const [zx, zy] = this.worldToScreen(zone.center[0], zone.center[2]);
      const rPx = zone.radius * this.scale;
      const color = ZONE_COLORS[zone.kind] ?? "#38bdf8";
      const selected = (sel?.kind === "zone" && sel.id === zone.id) || this.isMultiSelected("zone", zone.id);
      ctx.save();
      ctx.fillStyle = `${color}${selected ? "2e" : "18"}`;
      ctx.strokeStyle = selected ? "#fde047" : color;
      ctx.lineWidth = selected ? 2 : 1.25;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.arc(zx, zy, rPx, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = color;
      ctx.font = "600 10px Consolas, monospace";
      const isStorm = zone.kind === "weather-front" && (zone.weather?.turbulence ?? 0) >= 0.55;
      const zoneLabel = isStorm ? `${zone.id} (weather-front · STORM)` : `${zone.id} (${zone.kind})`;
      ctx.textAlign = "center";
      const labelY = rPx >= 36 ? zy + rPx - 10 : Math.min(this.height - 8, zy + rPx + 13);
      ctx.fillText(zoneLabel, Math.max(72, Math.min(this.width - 72, zx)), Math.max(52, labelY));
      ctx.textAlign = "left";
      ctx.beginPath();
      ctx.arc(zx, zy, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Radar coverage previews
    if (opts.showRadarRings) {
      for (const force of doc.forces) {
        if (force.radarState === "silent") continue;
        const [fx, fy] = this.worldToScreen(force.position[0], force.position[2]);
        const rPx = approxRadarRadiusUnits(force, unitsPerKm) * this.scale;
        ctx.save();
        ctx.strokeStyle = force.side === "blue" ? "rgba(56, 189, 248, 0.22)" : "rgba(248, 113, 113, 0.22)";
        ctx.setLineDash([3, 5]);
        ctx.beginPath();
        ctx.arc(fx, fy, rPx, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Relationship lines (unit→route, escort, launch/exit zones, wave→source ship)
    this.drawRelations(ctx, doc, sel);

    // Routes
    const activeRouteId = this.cb.getActiveRouteId?.() ?? (
      sel?.kind === "route"
        ? sel.id
        : sel?.kind === "force"
          ? doc.forces.find((f) => f.id === sel.id)?.routeId ?? null
          : null
    );
    for (const route of doc.routes) {
      this.drawRoute(ctx, route, sel, activeRouteId === route.id);
    }

    // Forces
    for (const force of doc.forces) {
      const inSelectedGroup =
        sel?.kind === "group" && force.kind === "ship" && force.side === sel.side && force.forceId === sel.forceId;
      const selected =
        (sel?.kind === "force" && sel.id === force.id)
        || this.isMultiSelected("force", force.id)
        || inSelectedGroup;
      this.drawForce(ctx, force, selected);
    }

    // Threat waves
    for (const wave of doc.threatWaves ?? []) {
      const selected = (sel?.kind === "threat" && sel.id === wave.id) || this.isMultiSelected("threat", wave.id);
      this.drawThreat(ctx, wave, selected);
    }

    // Active route rubber-band when appending
    const tool = this.cb.getTool();
    if (tool === "draw-route" && this.cursorInside) {
      const activeId = this.cb.getActiveRouteId?.();
      if (activeId) {
        const route = doc.routes.find((r) => r.id === activeId);
        const last = route?.points[route.points.length - 1];
        if (last) {
          const [lx, ly] = this.worldToScreen(last.position[0], last.position[2]);
          const [cx, cy] = this.worldToScreen(this.cursorWorld[0], this.cursorWorld[2]);
          ctx.save();
          ctx.strokeStyle = "#fde047";
          ctx.lineWidth = 1.6;
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ctx.moveTo(lx, ly);
          ctx.lineTo(cx, cy);
          ctx.stroke();
          ctx.restore();
        }
      } else if (this.draftRoutePoints.length > 0) {
        ctx.save();
        ctx.strokeStyle = "#fde047";
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        this.draftRoutePoints.forEach((p, idx) => {
          const [px, py] = this.worldToScreen(p[0], p[2]);
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        const [cx, cy] = this.worldToScreen(this.cursorWorld[0], this.cursorWorld[2]);
        ctx.lineTo(cx, cy);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Placement ghost cursor
    if (this.cursorInside && (tool === "place-ship" || tool === "place-air" || tool === "place-threat")) {
      const [gx, gy] = this.worldToScreen(this.cursorWorld[0], this.cursorWorld[2]);
      ctx.save();
      ctx.strokeStyle = "rgba(94, 234, 212, 0.7)";
      ctx.lineWidth = 1.3;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(gx, gy, 12, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      const lbl = this.cb.getPlacePreviewLabel?.() ?? tool;
      ctx.fillStyle = "rgba(5, 11, 16, 0.85)";
      const tw = ctx.measureText(lbl).width + 10;
      ctx.fillRect(gx + 14, gy - 10, tw, 17);
      ctx.fillStyle = "#5eead4";
      ctx.font = "600 10px Consolas, monospace";
      ctx.fillText(lbl, gx + 19, gy + 2);
      ctx.restore();
    }

    // Draft zone preview
    if (this.draftZoneCenter && this.draftZoneEdge) {
      const [zx, zy] = this.worldToScreen(this.draftZoneCenter[0], this.draftZoneCenter[2]);
      const radius = Math.hypot(
        this.draftZoneEdge[0] - this.draftZoneCenter[0],
        this.draftZoneEdge[2] - this.draftZoneCenter[2],
      );
      ctx.save();
      ctx.strokeStyle = "#fde047";
      ctx.fillStyle = "rgba(253, 224, 71, 0.12)";
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.arc(zx, zy, radius * this.scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#fde047";
      ctx.font = "11px Consolas, monospace";
      ctx.fillText(`R = ${(radius / unitsPerKm).toFixed(1)} km`, zx + 8, zy - 8);
      ctx.restore();
    }

    // Marquee selection box
    if (this.marqueeStart && this.marqueeEnd) {
      const x = Math.min(this.marqueeStart[0], this.marqueeEnd[0]);
      const y = Math.min(this.marqueeStart[1], this.marqueeEnd[1]);
      const w = Math.abs(this.marqueeEnd[0] - this.marqueeStart[0]);
      const h = Math.abs(this.marqueeEnd[1] - this.marqueeStart[1]);
      ctx.save();
      ctx.fillStyle = "rgba(94, 234, 212, 0.12)";
      ctx.strokeStyle = "#5eead4";
      ctx.setLineDash([4, 3]);
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
      ctx.restore();
    }

    // Ruler preview
    if (this.rulerStart && this.rulerEnd) {
      const [x1, y1] = this.worldToScreen(this.rulerStart[0], this.rulerStart[2]);
      const [x2, y2] = this.worldToScreen(this.rulerEnd[0], this.rulerEnd[2]);
      const dx = this.rulerEnd[0] - this.rulerStart[0];
      const dz = this.rulerEnd[2] - this.rulerStart[2];
      const distUnits = Math.hypot(dx, dz);
      const distKm = distUnits / unitsPerKm;
      const distNm = distKm / 1.852;
      const brg = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
      ctx.save();
      ctx.strokeStyle = "#5eead4";
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "#06151c";
      const label = `${brg.toFixed(0)}° / ${distKm.toFixed(1)} km (${distNm.toFixed(1)} nm)`;
      ctx.font = "600 11px Consolas, monospace";
      ctx.fillRect((x1 + x2) * 0.5 - 4, (y1 + y2) * 0.5 - 16, ctx.measureText(label).width + 12, 18);
      ctx.fillStyle = "#5eead4";
      ctx.fillText(label, (x1 + x2) * 0.5 + 2, (y1 + y2) * 0.5 - 3);
      ctx.restore();
    }

    // Scale bar bottom-left
    const scaleKm = [1, 2, 5, 10, 20, 50, 100].find((k) => k * unitsPerKm * this.scale >= 60) ?? 100;
    const barPx = scaleKm * unitsPerKm * this.scale;
    ctx.strokeStyle = "rgba(226, 232, 240, 0.7)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(18, this.height - 22);
    ctx.lineTo(18, this.height - 16);
    ctx.lineTo(18 + barPx, this.height - 16);
    ctx.lineTo(18 + barPx, this.height - 22);
    ctx.stroke();
    ctx.fillStyle = "rgba(226, 232, 240, 0.85)";
    ctx.font = "10px Consolas, monospace";
    ctx.fillText(`${scaleKm} km`, 18 + barPx * 0.5 - 14, this.height - 24);
  }

  private drawTaskGroupHulls(ctx: CanvasRenderingContext2D, doc: ScenarioDocument, sel: EditorSelection): void {
    const groups = new Map<string, { side: "blue" | "red"; forceId: string; pts: [number, number][] }>();
    for (const f of doc.forces) {
      if (f.kind !== "ship" || f.side === "neutral") continue;
      const key = `${f.side}:${f.forceId}`;
      let g = groups.get(key);
      if (!g) {
        g = { side: f.side, forceId: f.forceId, pts: [] };
        groups.set(key, g);
      }
      g.pts.push(this.worldToScreen(f.position[0], f.position[2]));
    }
    for (const g of groups.values()) {
      if (g.pts.length < 2) continue;
      const minX = Math.min(...g.pts.map((p) => p[0])) - 26;
      const maxX = Math.max(...g.pts.map((p) => p[0])) + 26;
      const minY = Math.min(...g.pts.map((p) => p[1])) - 26;
      const maxY = Math.max(...g.pts.map((p) => p[1])) + 26;
      const isSelected = sel?.kind === "group" && sel.side === g.side && sel.forceId === g.forceId;
      ctx.save();
      ctx.strokeStyle = isSelected ? "#fde047" : (g.side === "blue" ? "rgba(56,189,248,0.28)" : "rgba(248,113,113,0.28)");
      ctx.fillStyle = isSelected ? "rgba(253,224,71,0.06)" : (g.side === "blue" ? "rgba(56,189,248,0.04)" : "rgba(248,113,113,0.04)");
      ctx.lineWidth = isSelected ? 1.8 : 1;
      ctx.setLineDash([5, 4]);
      ctx.fillRect(minX, minY, maxX - minX, maxY - minY);
      ctx.strokeRect(minX, minY, maxX - minX, maxY - minY);
      ctx.setLineDash([]);
      ctx.fillStyle = isSelected ? "#fde047" : (g.side === "blue" ? "#7dd3fc" : "#fca5a5");
      ctx.font = "600 9px Consolas, monospace";
      ctx.fillText(`TG: ${g.forceId} (${g.pts.length})`, minX + 4, Math.max(48, minY - 4));
      ctx.restore();
    }
  }

  private drawRelations(ctx: CanvasRenderingContext2D, doc: ScenarioDocument, sel: EditorSelection): void {
    const drawLink = (a: ScenarioVec3, b: ScenarioVec3, color: string, highlighted: boolean) => {
      const [ax, ay] = this.worldToScreen(a[0], a[2]);
      const [bx, by] = this.worldToScreen(b[0], b[2]);
      ctx.save();
      ctx.strokeStyle = highlighted ? "#fde047" : color;
      ctx.lineWidth = highlighted ? 1.8 : 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.restore();
    };

    for (const f of doc.forces) {
      const hi = sel?.kind === "force" && sel.id === f.id;
      if (f.routeId) {
        const route = doc.routes.find((r) => r.id === f.routeId);
        if (route?.points[0]) drawLink(f.position, route.points[0].position, "rgba(251,191,36,0.45)", hi);
      }
      if (f.kind === "air-formation") {
        if (f.protectedFormationId) {
          const target = doc.forces.find((t) => t.id === f.protectedFormationId);
          if (target) drawLink(f.position, target.position, "rgba(56,189,248,0.35)", hi);
        }
        if (f.launchZoneId) {
          const z = doc.zones.find((z) => z.id === f.launchZoneId);
          if (z) drawLink(f.position, z.center, "rgba(249,115,22,0.4)", hi);
        }
        if (f.exitZoneId) {
          const z = doc.zones.find((z) => z.id === f.exitZoneId);
          if (z) drawLink(f.position, z.center, "rgba(34,211,238,0.4)", hi);
        }
      }
    }
    for (const w of doc.threatWaves ?? []) {
      if (w.source === "surface-platform" && w.sourcePlatformId) {
        const ship = doc.forces.find((f) => f.id === w.sourcePlatformId);
        if (ship) {
          const hi = (sel?.kind === "threat" && sel.id === w.id) || (sel?.kind === "force" && sel.id === ship.id);
          drawLink(ship.position, w.origin, "rgba(251,113,133,0.45)", hi);
        }
      }
    }
  }

  private drawRoute(ctx: CanvasRenderingContext2D, route: ScenarioRouteDefinition, sel: EditorSelection, showMidpoints: boolean): void {
    if (route.points.length === 0) return;
    const isRouteSelected = (sel?.kind === "route" && sel.id === route.id) || showMidpoints;
    ctx.save();
    ctx.strokeStyle = isRouteSelected ? "#fde047" : "#fbbf24aa";
    ctx.lineWidth = isRouteSelected ? 2.1 : 1.4;
    ctx.beginPath();
    route.points.forEach((p, idx) => {
      const [px, py] = this.worldToScreen(p.position[0], p.position[2]);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    if (route.loop && route.points.length > 2) ctx.closePath();
    ctx.stroke();

    // Directional arrows & midpoint '+' insert handles
    const segCount = route.loop && route.points.length > 2 ? route.points.length : route.points.length - 1;
    for (let i = 0; i < segCount; i++) {
      const a = route.points[i].position;
      const b = route.points[(i + 1) % route.points.length].position;
      const [ax, ay] = this.worldToScreen(a[0], a[2]);
      const [bx, by] = this.worldToScreen(b[0], b[2]);
      const len = Math.hypot(bx - ax, by - ay);
      if (len >= 28) {
        const ang = Math.atan2(by - ay, bx - ax);
        const mx = (ax + bx) * 0.5;
        const my = (ay + by) * 0.5;
        if (showMidpoints) {
          ctx.fillStyle = "#0a141c";
          ctx.strokeStyle = "#fde047";
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(mx, my, 7, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = "#fde047";
          ctx.font = "bold 11px Consolas, monospace";
          ctx.fillText("+", mx - 3.3, my + 3.8);
        } else {
          ctx.fillStyle = isRouteSelected ? "#fde047" : "#fbbf24";
          ctx.beginPath();
          ctx.moveTo(mx + Math.cos(ang) * 5, my + Math.sin(ang) * 5);
          ctx.lineTo(mx + Math.cos(ang + 2.5) * 5, my + Math.sin(ang + 2.5) * 5);
          ctx.lineTo(mx + Math.cos(ang - 2.5) * 5, my + Math.sin(ang - 2.5) * 5);
          ctx.closePath();
          ctx.fill();
        }
      }
    }

    route.points.forEach((p, idx) => {
      const [px, py] = this.worldToScreen(p.position[0], p.position[2]);
      const isPointSel = sel?.kind === "route" && sel.id === route.id && sel.pointIndex === idx;
      ctx.fillStyle = isPointSel ? "#fef08a" : "#f59e0b";
      ctx.beginPath();
      ctx.arc(px, py, isPointSel ? 6 : 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fde68a";
      ctx.font = "10px Consolas, monospace";
      ctx.fillText(`${idx + 1}`, px + 6, py - 4);
    });
    ctx.restore();
  }

  private drawForce(ctx: CanvasRenderingContext2D, force: ScenarioForceDefinition, selected: boolean, preferLeft = false): void {
    const [fx, fy] = this.worldToScreen(force.position[0], force.position[2]);
    const color = SIDE_COLORS[force.side];
    const rad = (force.headingDeg * Math.PI) / 180;
    const dx = Math.sin(rad);
    const dy = -Math.cos(rad);

    ctx.save();
    ctx.strokeStyle = selected ? "#fde047" : color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.lineTo(fx + dx * 22, fy + dy * 22);
    ctx.stroke();

    if (selected) {
      ctx.strokeStyle = "#fde047";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(fx, fy, 15, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.save();
    ctx.translate(fx, fy);
    ctx.fillStyle = `${color}33`;
    ctx.strokeStyle = selected ? "#fde047" : color;
    ctx.lineWidth = 1.8;

    if (force.kind === "ship") {
      ctx.beginPath();
      ctx.moveTo(0, -8);
      ctx.lineTo(8, 0);
      ctx.lineTo(0, 8);
      ctx.lineTo(-8, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.rotate(rad);
      ctx.beginPath();
      ctx.moveTo(0, -9);
      ctx.lineTo(8, 7);
      ctx.lineTo(0, 3);
      ctx.lineTo(-8, 7);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    const extra = force.kind === "air-formation" ? ` ×${force.count}` : "";
    const roleTag = force.kind === "ship" && force.commandRoles.includes("otc") ? " ★" : "";
    this.drawEdgeAwareLabel(
      ctx,
      fx,
      fy,
      `${force.id}${extra}${roleTag}`,
      force.platformId,
      selected ? "#fef08a" : "#e2e8f0",
      "rgba(148, 163, 184, 0.85)",
      19,
      preferLeft,
    );
    ctx.restore();
  }

  private drawThreat(ctx: CanvasRenderingContext2D, wave: ScenarioThreatWaveDefinition, selected: boolean): void {
    const [tx, ty] = this.worldToScreen(wave.origin[0], wave.origin[2]);
    const color = wave.side === "blue" ? "#38bdf8" : "#fb7185";
    ctx.save();
    if (selected) {
      ctx.strokeStyle = "#fde047";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(tx, ty, 13, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = `${color}33`;
    ctx.strokeStyle = selected ? "#fde047" : color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(tx, ty, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    this.drawEdgeAwareLabel(
      ctx,
      tx,
      ty,
      `⚡ ${wave.id} ×${wave.count}${wave.deferred ? " [DEF]" : ""}`,
      `${wave.threatId}${wave.source === "surface-platform" ? " (ship)" : ""}`,
      selected ? "#fef08a" : color,
      "rgba(251, 113, 133, 0.82)",
      15,
    );
    ctx.restore();
  }
}
