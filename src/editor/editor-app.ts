import "./editor.css";
import { BUILT_IN_SCENARIOS, copyBuiltInScenario } from "../scenario-system/catalog.js";
import { exportScenarioJson, importScenarioJson } from "../scenario-system/import-export.js";
import {
  SCENARIO_AIR_PLATFORM_IDS,
  SCENARIO_AIR_WEAPON_IDS,
  SCENARIO_COAST_BACKDROP_IDS,
  SCENARIO_ENVIRONMENT_PRESET_IDS,
  SCENARIO_IN_FLIGHT_ONLY_THREAT_IDS,
  SCENARIO_SHIP_LOADOUT_IDS,
  SCENARIO_SHIP_PLATFORM_IDS,
  SCENARIO_THREAT_IDS,
  SCENARIO_TIME_FLOW_RATES,
  SCENARIO_TIME_OF_DAY_IDS,
} from "../scenario-system/reference-catalogs.js";
import { resolveWorldUnitsPerKm } from "../scenario-system/world-scale.js";
import type {
  GuidanceTrigger,
  ScenarioAirFormationDefinition,
  ScenarioCommandMessageDefinition,
  ScenarioDocument,
  ScenarioForceDefinition,
  ScenarioGuidanceCue,
  ScenarioObjectiveDefinition,
  ScenarioRouteDefinition,
  ScenarioShipDefinition,
  ScenarioSide,
  ScenarioStrikeWaveDefinition,
  ScenarioThreatWaveDefinition,
  ScenarioTimelineEvent,
  ScenarioTriggerAction,
  ScenarioTriggerCondition,
  ScenarioTriggerDefinition,
  ScenarioTriggerKind,
  ScenarioVec3,
  ScenarioZoneDefinition,
} from "../scenario-system/types.js";
import { validateScenarioDocument } from "../scenario-system/validator.js";
import { DATALINK_ERAS } from "../datalink/era.js";
import { SOVIET_COMMAND_ERAS } from "../soviet-c2/era.js";
import { SPACE_WEATHER_PRESETS } from "../space-weather/catalog.js";
import { LOST_COMMS_DOCTRINES } from "../lost-comms/doctrine-catalog.js";
import { FLEET_FORMATION_OPTIONS, defaultFormationStation } from "../fleet/formation-presets.js";
import type { FleetFormation } from "../fleet/types.js";
import { getLanguage, setLanguage } from "../i18n/index.js";
import { EditorHistory } from "./history.js";
import type { HeadlessComparisonSummary } from "../sim/battle-metrics.js";
import type { QuickSimWorkerRequest, QuickSimWorkerResponse } from "./quick-sim-worker.js";
import {
  createBlankScenarioDocument,
  createDraftSlotId,
  deleteDraft,
  duplicateDraft,
  getActiveSlotId,
  getEditorLaunchUrl,
  listDraftSlots,
  loadDraft,
  saveDraft,
  setActiveSlotId,
  trySaveDraft,
} from "./storage.js";
import {
  TacticalCanvasController,
  type EditorMultiItem,
  type EditorSelection,
  type EditorTool,
} from "./tactical-canvas.js";

type DrawerTab =
  | "triggers"
  | "objectives"
  | "strikeWaves"
  | "timeline"
  | "guidance"
  | "commands"
  | "briefing"
  | "validation"
  | "quickSim"
  | "json";
type MutableDoc = { -readonly [K in keyof ScenarioDocument]: ScenarioDocument[K] };

const LABELS = {
  en: {
    brand: "NTU SCENARIO EDITOR",
    newBlank: "New",
    clone: "Template...",
    dup: "Clone",
    del: "Del",
    undo: "Undo",
    redo: "Redo",
    importJson: "Import",
    exportJson: "Export",
    play: "▶ Play in Sim",
    valid: "VALID",
    issues: "ISSUES",
    tools: "Tools",
    select: "Select / Move",
    placeShip: "Place Ship",
    placeAir: "Place Air",
    placeThreat: "Place Threat",
    drawRoute: "Draw Route",
    drawZone: "Draw Zone",
    ruler: "Ruler",
    options: "Display",
    snapGrid: "Snap Grid",
    radarRings: "Radar Rings",
    moveGroupRoutes: "Move Group Routes",
    fitView: "Fit View",
    commitRoute: "Finish Route",
    cancel: "Done / Esc",
    inspector: "Inspector",
    scenarioSettings: "Scenario Settings",
    triggers: "Triggers",
    objectives: "Objectives",
    strikeWaves: "Strike Waves",
    timeline: "Timeline",
    guidance: "Guidance",
    commands: "Commands",
    briefing: "Briefing",
    validation: "Validation",
    quickSim: "⚡ Quick Sim",
    json: "JSON",
    addTrigger: "+ Trigger",
    addCond: "+ Cond",
    addAction: "+ Action",
    addObj: "+ Objective",
    addStrike: "+ Strike Wave",
    addEvent: "+ Event",
    addCue: "+ Cue",
    addCmd: "+ Command",
    applyJson: "Apply JSON",
    newTg: "+ TG",
    orbat: "ORBAT",
    grid: "Grid",
    air: "Air Flights",
    threats: "Threat Waves",
    zones: "Zones",
    routes: "Routes",
    duplicateUnit: "Duplicate",
    drawBindRoute: "Draw / Bind Route",
    addWaypoint: "+ Waypoint",
    applyFormation: "Apply Formation",
    ensureOtc: "Ensure Unique OTC",
    addShipToTg: "+ Ship in TG",
  },
  "zh-CN": {
    brand: "NTU 场景编辑器",
    newBlank: "新建",
    clone: "模板...",
    dup: "复制",
    del: "删除",
    undo: "撤销",
    redo: "重做",
    importJson: "导入",
    exportJson: "导出",
    play: "▶ 在仿真中试玩",
    valid: "校验通过",
    issues: "项问题",
    tools: "工具",
    select: "选择 / 移动",
    placeShip: "连续放舰船",
    placeAir: "连续放编队",
    placeThreat: "连续放波次",
    drawRoute: "绘制航线",
    drawZone: "绘制区域",
    ruler: "测距尺",
    options: "视图选项",
    snapGrid: "网格吸附",
    radarRings: "雷达圈预览",
    moveGroupRoutes: "移动舰队同步航线",
    fitView: "居中缩放",
    commitRoute: "完成航线",
    cancel: "完成 / Esc",
    inspector: "属性检查器",
    scenarioSettings: "场景与环境设置",
    triggers: "触发器",
    objectives: "作战目标",
    strikeWaves: "联合打击",
    timeline: "时间线",
    guidance: "引导提示",
    commands: "指挥消息",
    briefing: "作战简报",
    validation: "校验结果",
    quickSim: "⚡ 快速推演",
    json: "JSON 源码",
    addTrigger: "+ 新建触发器",
    addCond: "+ 条件",
    addAction: "+ 动作",
    addObj: "+ 目标",
    addStrike: "+ 打击波次",
    addEvent: "+ 事件",
    addCue: "+ 提示",
    addCmd: "+ 消息",
    applyJson: "应用 JSON",
    newTg: "+ 舰队",
    orbat: "编制树",
    grid: "网格",
    air: "空中编队",
    threats: "威胁波次",
    zones: "区域",
    routes: "航线",
    duplicateUnit: "克隆单位",
    drawBindRoute: "绘制 / 绑定航线",
    addWaypoint: "+ 航点",
    applyFormation: "套用阵型",
    ensureOtc: "自动修正 OTC",
    addShipToTg: "+ 添加舰船",
  },
} as const;

const ZH_FIELD_LABELS: Readonly<Record<string, string>> = {
  Title: "标题",
  "Scenario ID": "场景 ID",
  Region: "战区",
  Year: "年份",
  Seed: "随机种子",
  "Duration (s)": "时长 (秒)",
  "Units / km": "单位 / km",
  "Datalink Era": "数据链年代",
  "Soviet C2 Era": "苏军 C2 年代",
  Environment: "环境预设",
  "Time of Day": "时段",
  "Space Weather": "空间天气",
  Description: "场景说明",
  "Entity ID": "实体 ID",
  Side: "阵营",
  Platform: "平台型号",
  "Heading °": "航向 °",
  "Speed (kt)": "航速 (节)",
  "Force Group ID": "所属舰队",
  "Formation Role": "编队角色",
  "Command Roles": "指挥角色",
  Count: "数量",
  Altitude: "高度",
  Speed: "速度",
  Mission: "任务类型",
  "Weapons Hold Until (s)": "停火截止 (秒)",
  Route: "航线",
  "Radar State": "雷达状态",
  "Lost Comms Doctrine": "失联条令",
  "AI Control": "AI 控制",
  "ECM Enabled": "启用 ECM",
  "Wave ID": "波次 ID",
  "Threat Weapon": "威胁武器",
  Source: "发射源",
  "Source Ship": "发射舰船",
  "Interval (s)": "间隔 (秒)",
  "First Launch (s)": "首枚发射 (秒)",
  Spread: "散布宽度",
  "Zone ID": "区域 ID",
  Kind: "类型",
  Radius: "半径",
  "Route ID": "航线 ID",
  "Strategic Background": "战略背景",
  "Blue Mission": "蓝方任务",
  "Intelligence Estimate": "敌情研判",
  Features: "场景特性",
  Controls: "操作说明",
  "Formation Preset": "阵型预设",
  "Spacing (km)": "间距 (km)",
  "Launch Zone": "发射走廊",
  "Exit Zone": "退出汇合区",
  "Strike Wave": "打击波次",
  "Protect Target": "护航目标",
  "Loadout (0 = default)": "挂载数量 (0=默认)",
  "Weather Front": "锋面气象参数",
  "Zone Motion": "区域移动",
  Intensity: "强度",
  "Visibility (km)": "能见度 (km)",
  "Radar Atten": "雷达衰减",
  Noise: "测量噪声",
  Turbulence: "湍流",
  "Cloud Base": "云底高",
  "Cloud Top": "云顶高",
  "Start Hour (0-24)": "起始时刻 (0-24时)",
  "Time Flow": "时间流速",
  "Coast Backdrop": "海岸背景",
  "RIM-165": "RIM-165 (RCS)",
};

const TIME_OF_DAY_PRESET_HOURS: Readonly<Record<string, number>> = {
  dawn: 5.5,
  noon: 12.0,
  afternoon: 16.0,
  golden: 16.0,
  dusk: 18.75,
  "blue-hour": 19.75,
  "polar-twilight": 19.75,
  midnight: 0.5,
};

function defaultThreatAltitude(threatId: string): number {
  switch (threatId) {
    case "Kh-22": return 48;
    case "P-98 Flashveil": return 4.5;
    case "P-105 Sidestep": return 2.2;
    case "P-95 Hailstorm": return 1.4;
    case "P-500": return 1.2;
    case "P-700": return 1.5;
    default: return 1.8;
  }
}

const SPECIAL_THREAT_NOTES: Readonly<Record<string, string>> = {
  "P-95 Hailstorm": "✦ Cluster anti-ship munition: splits into 42 submunitions (EFP + anti-radar) over the deck.",
  "P-98 Flashveil": "✦ Standoff triple-flash & metal-dust veil weapon: blinds optics/CIWS and degrades radar.",
  "P-105 Sidestep": "✦ RCS side-thrust maneuvering ASM: high-G terminal lateral evasion (best countered by RIM-165).",
};

const WEATHER_PHASES = ["quiet", "warning", "solar-flare", "degrading", "total-blackout", "intermittent", "recovery"] as const;
const MISSIONS = ["cap", "intercept", "escort", "anti-ship", "sead", "aew", "egress", "return"] as const;
const FORMATION_ROLES = ["command", "picket", "screen", "escort", "hvu"] as const;
const ROUTE_KINDS = ["transit", "orbit", "attack", "rendezvous"] as const;
const ZONE_KINDS = ["rendezvous", "launch-corridor", "weather-front", "magnetic-disturbance", "comms-window", "exclusion", "threat-estimate", "deployment-zone"] as const;
const OBJECTIVE_KINDS = ["protect", "intercept", "survive", "observe", "strike"] as const;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function makeUniqueId(existing: Set<string>, prefix: string): string {
  let n = 1;
  while (existing.has(`${prefix}-${n}`)) n++;
  return `${prefix}-${n}`;
}

export class ScenarioEditorApp {
  private slotId: string;
  private history: EditorHistory<ScenarioDocument>;
  private selection: EditorSelection = null;
  private multiSelection: EditorMultiItem[] = [];
  private tool: EditorTool = "select";
  private activeRouteId: string | null = null;
  private drawerTab: DrawerTab = "triggers";
  private drawerCollapsed = false;
  private snapToGrid = true;
  private gridSizeUnits = 50;
  private showRadarRings = true;
  private translateGroupRoutes = true;
  private formationPreset: FleetFormation = "screen";
  private formationSpacingKm = 12;
  private canvasCtrl!: TacticalCanvasController;
  private toastTimer: number | null = null;
  private autoSaveTimer: number | null = null;
  private pendingSavePayload: { slotId: string; doc: ScenarioDocument } | null = null;
  private saveError: string | null = null;
  private docVersion = 0;
  private quickSimWorker: Worker | null = null;
  private quickSimRunId = 0;
  private quickSimBackend: "trained-f16-bin" | "heuristic-fallback" | "idle" = "idle";
  private quickSimModelVersion = "";
  private quickSimLoadError: string | null = null;
  private quickSimRunMeta: { slotId: string; docVersion: number } | null = null;
  private quickSimResults: HeadlessComparisonSummary[] | null = null;
  private quickSimRunning = false;

  // Continuous placement preset state
  private placeShipPreset = { side: "blue" as "blue" | "red", platformId: "ticonderoga", headingDeg: 0, speedKnots: 18 };
  private placeAirPreset = { side: "blue" as "blue" | "red", platformId: "F-14A", count: 2, mission: "cap" as ScenarioAirFormationDefinition["mission"], headingDeg: 0 };
  private placeThreatPreset = { side: "red" as "blue" | "red", threatId: "Kh-22", count: 4, firstLaunchAt: 20, deferred: false };

  private readonly root: HTMLElement;
  private toastEl!: HTMLElement;
  private topbarEl!: HTMLElement;
  private toolbarEl!: HTMLElement;
  private inspectorEl!: HTMLElement;
  private drawerEl!: HTMLElement;
  private canvasHudEl!: HTMLElement;
  private presetBarEl!: HTMLElement;

  constructor(root: HTMLElement) {
    this.root = root;
    const requestedSlot = new URLSearchParams(window.location.search).get("slot");
    const initialSlot = requestedSlot ?? getActiveSlotId();
    const existingDoc = initialSlot ? loadDraft(initialSlot) : null;
    if (initialSlot && existingDoc) {
      this.slotId = initialSlot;
      this.history = new EditorHistory(existingDoc);
    } else {
      const slots = listDraftSlots();
      const firstDoc = slots[0] ? loadDraft(slots[0].slotId) : null;
      if (slots[0] && firstDoc) {
        this.slotId = slots[0].slotId;
        this.history = new EditorHistory(firstDoc);
      } else {
        this.slotId = createDraftSlotId("draft");
        const blank = createBlankScenarioDocument();
        this.history = new EditorHistory(blank);
        saveDraft(this.slotId, blank);
      }
    }

    this.mountShell();
    this.renderAll();
    this.canvasCtrl.fitToScenario();

    window.addEventListener("beforeunload", () => this.flushSave());
    window.addEventListener("pagehide", () => this.flushSave());
    window.addEventListener("keydown", (e) => {
      const inInput = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !inInput) {
        e.preventDefault();
        if (e.shiftKey) this.redo();
        else this.undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d" && !inInput) {
        e.preventDefault();
        this.duplicateSelection();
      } else if (e.key === "Escape") {
        this.tool = "select";
        this.activeRouteId = null;
        this.canvasCtrl.cancelDraft();
        this.renderToolbar();
        this.renderPresetBar();
      } else if ((e.key === "Delete" || e.key === "Backspace") && !inInput) {
        this.deleteSelection();
      }
    });
  }

  private get L() {
    return LABELS[getLanguage()];
  }

  private get doc(): ScenarioDocument {
    return this.history.state;
  }

  private mountShell(): void {
    this.root.innerHTML = "";
    const shell = el("div", { class: "ed-shell" });
    this.topbarEl = el("div", { class: "ed-topbar" });
    const workspace = el("div", { class: "ed-workspace" });
    this.toolbarEl = el("div", { class: "ed-toolbar" });

    const canvasWrap = el("div", { class: "ed-canvas-wrap" });
    const canvas = el("canvas");
    this.canvasHudEl = el("div", { class: "ed-canvas-hud" }, "X: 0.0 km | Z: 0.0 km");
    this.presetBarEl = el("div", { class: "ed-preset-bar", style: "display:none;" });
    const canvasActions = el("div", { class: "ed-canvas-actions" });
    const fitBtn = el("button", { class: "ed-btn", id: "edFitBtn" }, this.L.fitView);
    fitBtn.onclick = () => this.canvasCtrl.fitToScenario();
    const commitBtn = el("button", { class: "ed-btn primary", id: "edCommitRouteBtn" }, this.L.commitRoute);
    commitBtn.onclick = () => {
      if (!this.activeRouteId) this.canvasCtrl.commitDraftRoute();
      this.activeRouteId = null;
      this.tool = "select";
      this.renderAll();
    };
    const cancelBtn = el("button", { class: "ed-btn", id: "edCancelDraftBtn" }, this.L.cancel);
    cancelBtn.onclick = () => {
      this.activeRouteId = null;
      this.canvasCtrl.cancelDraft();
      this.tool = "select";
      this.renderAll();
    };
    canvasActions.append(commitBtn, cancelBtn, fitBtn);
    canvasWrap.append(canvas, this.canvasHudEl, this.presetBarEl, canvasActions);

    this.inspectorEl = el("div", { class: "ed-inspector" });
    workspace.append(this.toolbarEl, canvasWrap, this.inspectorEl);

    this.drawerEl = el("div", { class: "ed-drawer" });
    shell.append(this.topbarEl, workspace, this.drawerEl);
    this.toastEl = el("div", { class: "ed-toast" });
    this.root.append(shell, this.toastEl);

    this.canvasCtrl = new TacticalCanvasController(canvas, {
      getDocument: () => this.doc,
      getSelection: () => this.selection,
      getMultiSelection: () => this.multiSelection,
      getTool: () => this.tool,
      getActiveRouteId: () => this.activeRouteId,
      getPlacePreviewLabel: () => {
        if (this.tool === "place-ship") return `+ ${this.placeShipPreset.side.toUpperCase()} ${this.placeShipPreset.platformId}`;
        if (this.tool === "place-air") return `+ ${this.placeAirPreset.side.toUpperCase()} ${this.placeAirPreset.platformId} ×${this.placeAirPreset.count}`;
        if (this.tool === "place-threat") return `+ ${this.placeThreatPreset.threatId} ×${this.placeThreatPreset.count}`;
        return "";
      },
      getOptions: () => ({
        snapToGrid: this.snapToGrid,
        gridSizeUnits: this.gridSizeUnits,
        showRadarRings: this.showRadarRings,
        translateGroupRoutes: this.translateGroupRoutes,
      }),
      onSelect: (sel, additive) => this.handleSelect(sel, additive),
      onBoxSelect: (items) => {
        this.multiSelection = items;
        if (items.length === 1) {
          this.selection = items[0];
        } else if (items.length > 1) {
          this.selection = items[0];
        } else {
          this.selection = null;
        }
        this.renderToolbar();
        this.renderInspector();
        this.canvasCtrl.requestRender();
      },
      onPlaceAt: (tool, pos) => this.placeEntity(tool, pos),
      onMoveDelta: (items, dx, dz, commit) => this.moveItemsDelta(items, dx, dz, commit),
      onMoveGroup: (side, forceId, dx, dz, moveRoutes, commit) => this.moveGroupDelta(side, forceId, dx, dz, moveRoutes, commit),
      onMoveRoutePoint: (rid, idx, pos, commit) => this.moveRoutePoint(rid, idx, pos, commit),
      onInsertRoutePoint: (rid, afterIdx, pos) => this.insertRoutePoint(rid, afterIdx, pos),
      onAppendRoutePoint: (rid, pos) => this.appendRoutePoint(rid, pos),
      onCreateRoute: (pts) => this.createRoute(pts),
      onCreateZone: (center, radius) => this.createZone(center, radius),
      onCursorMove: (w, kmX, kmZ) => {
        this.canvasHudEl.textContent = `X: ${kmX.toFixed(1)} km | Z: ${kmZ.toFixed(1)} km  (${w[0].toFixed(0)}, ${w[2].toFixed(0)})`;
      },
    });
  }

  private handleSelect(sel: EditorSelection, additive: boolean): void {
    if (!sel) {
      this.selection = null;
      this.multiSelection = [];
    } else if (additive && (sel.kind === "force" || sel.kind === "threat" || sel.kind === "zone")) {
      const idx = this.multiSelection.findIndex((m) => m.kind === sel.kind && m.id === sel.id);
      if (idx >= 0) {
        this.multiSelection = this.multiSelection.filter((_, i) => i !== idx);
        this.selection = this.multiSelection[0] ?? null;
      } else {
        this.multiSelection = [...this.multiSelection, { kind: sel.kind, id: sel.id }];
        this.selection = sel;
      }
    } else {
      this.selection = sel;
      if (sel.kind === "force" || sel.kind === "threat" || sel.kind === "zone") {
        this.multiSelection = [{ kind: sel.kind, id: sel.id }];
      } else {
        this.multiSelection = [];
      }
    }
    this.renderToolbar();
    this.renderInspector();
    this.canvasCtrl.requestRender();
  }

  private toast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add("show");
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove("show"), 2000);
  }

  private mutate(updater: (draft: MutableDoc) => void, pushHistory = true): void {
    const draft = structuredClone(this.doc) as MutableDoc;
    updater(draft);
    if (pushHistory) this.history.push(draft);
    else this.history.replace(draft);
    this.docVersion++;
    this.scheduleSave();
    this.canvasCtrl.requestRender();
    this.refreshTopbarStatus();
    this.renderToolbar();
    this.renderInspector();
    if (this.drawerTab === "validation" || this.drawerTab === "json" || this.drawerTab === "quickSim") this.renderDrawer();
  }

  private persistDraft(slotId: string, doc: ScenarioDocument): boolean {
    const res = trySaveDraft(slotId, doc);
    if (res.ok) {
      this.saveError = null;
      return true;
    }
    this.saveError = res.quotaExceeded
      ? (getLanguage() === "zh-CN" ? "存储空间已满，请先导出 JSON 备份！" : "Storage quota exceeded — export JSON backup!")
      : (res.error ?? "Save failed");
    this.toast(`⚠ ${this.saveError}`);
    this.refreshTopbarStatus();
    return false;
  }

  private refreshTopbarStatus(): void {
    const L = this.L;
    const validation = validateScenarioDocument(this.doc);
    // E09: Always reflect active draft's live title & force count directly from this.doc in dropdown.
    const slotSel = this.topbarEl.querySelector<HTMLSelectElement>("select.ed-select");
    if (slotSel) {
      const opt = [...slotSel.options].find((o) => o.value === this.slotId);
      if (opt) opt.textContent = `${this.doc.metadata.title || "Untitled"} (${this.doc.forces.length})`;
    }
    const badge = this.topbarEl.querySelector<HTMLElement>(".ed-badge[data-status]");
    if (badge) {
      if (this.saveError) {
        badge.className = "ed-badge err";
        badge.textContent = `⚠ ${getLanguage() === "zh-CN" ? "未保存" : "UNSAVED"}`;
        badge.title = this.saveError;
        badge.onclick = () => {
          this.toast(this.saveError!);
        };
      } else {
        badge.className = `ed-badge ${validation.valid ? "ok" : "err"}`;
        badge.textContent = validation.valid ? `✓ ${L.valid}` : `⚠ ${validation.issues.length} ${L.issues}`;
        badge.title = "";
        badge.onclick = validation.valid ? null : () => {
          this.drawerTab = "validation";
          this.drawerCollapsed = false;
          this.renderDrawer();
        };
      }
    }
    const quickSimBtn = this.topbarEl.querySelector<HTMLButtonElement>("#edQuickSimBtn");
    if (quickSimBtn) quickSimBtn.disabled = !validation.valid;
    const playBtn = this.topbarEl.querySelector<HTMLButtonElement>(".ed-btn.primary");
    if (playBtn) playBtn.disabled = !validation.valid;
    const undoBtn = this.topbarEl.querySelector<HTMLButtonElement>("[data-undo]");
    if (undoBtn) undoBtn.disabled = !this.history.canUndo;
    const redoBtn = this.topbarEl.querySelector<HTMLButtonElement>("[data-redo]");
    if (redoBtn) redoBtn.disabled = !this.history.canRedo;
  }

  // E02: Capture (slotId, doc snapshot) at edit time and flush synchronously before slot switches/unload.
  private scheduleSave(): void {
    const capturedSlot = this.slotId;
    const capturedDoc = structuredClone(this.doc);
    this.pendingSavePayload = { slotId: capturedSlot, doc: capturedDoc };
    if (this.autoSaveTimer !== null) window.clearTimeout(this.autoSaveTimer);
    this.autoSaveTimer = window.setTimeout(() => {
      this.autoSaveTimer = null;
      const payload = this.pendingSavePayload;
      this.pendingSavePayload = null;
      if (payload) this.persistDraft(payload.slotId, payload.doc);
    }, 150);
  }

  private flushSave(): boolean {
    if (this.autoSaveTimer !== null) {
      window.clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
    }
    if (this.pendingSavePayload) {
      const payload = this.pendingSavePayload;
      const ok = this.persistDraft(payload.slotId, payload.doc);
      if (ok) this.pendingSavePayload = null;
      return ok;
    }
    if (this.saveError !== null) {
      return this.persistDraft(this.slotId, this.doc);
    }
    return true;
  }

  private ensureSavedBeforeLeave(): boolean {
    if (this.flushSave()) return true;
    const discard = window.confirm(
      getLanguage() === "zh-CN"
        ? "当前草稿保存失败（可能超出存储空间）。是否放弃未保存修改并继续？"
        : "Current draft could not be saved (storage error). Discard unsaved changes and continue?",
    );
    if (discard) {
      this.pendingSavePayload = null;
      this.saveError = null;
      return true;
    }
    this.renderToolbar();
    this.toast(this.saveError ?? "Failed to save draft");
    return false;
  }

  private bindFormationToStrikeWave(d: MutableDoc, formationId: string, nextWaveId: string | undefined): void {
    const cleanedWaves = (d.strikeWaves ?? []).map((w) => {
      const filtered = w.shooterFormationIds.filter((id) => id !== formationId);
      if (w.id === nextWaveId) {
        return { ...w, shooterFormationIds: [...filtered, formationId] };
      }
      return filtered.length === w.shooterFormationIds.length ? w : { ...w, shooterFormationIds: filtered };
    });
    d.strikeWaves = cleanedWaves;
    d.forces = d.forces.map((f) => {
      if (f.kind !== "air-formation" || f.id !== formationId) return f;
      if (nextWaveId) return { ...f, strikeWaveId: nextWaveId };
      const next = { ...f };
      delete next.strikeWaveId;
      return next;
    });
  }

  private setStrikeWaveShooters(d: MutableDoc, waveId: string, shooterIds: readonly string[]): void {
    const unique = [...new Set(shooterIds)];
    const bound = new Set(unique);
    d.strikeWaves = (d.strikeWaves ?? []).map((w) => {
      if (w.id === waveId) return { ...w, shooterFormationIds: unique };
      const filtered = w.shooterFormationIds.filter((id) => !bound.has(id));
      return filtered.length === w.shooterFormationIds.length ? w : { ...w, shooterFormationIds: filtered };
    });
    d.forces = d.forces.map((f) => {
      if (f.kind !== "air-formation") return f;
      if (bound.has(f.id)) return { ...f, strikeWaveId: waveId };
      if (f.strikeWaveId === waveId) {
        const next = { ...f };
        delete next.strikeWaveId;
        return next;
      }
      return f;
    });
  }

  private cancelQuickSim(): void {
    this.quickSimRunId++;
    if (this.quickSimWorker) {
      this.quickSimWorker.terminate();
      this.quickSimWorker = null;
    }
    this.quickSimRunning = false;
  }

  private resetQuickSimState(): void {
    this.cancelQuickSim();
    this.quickSimResults = null;
    this.quickSimRunMeta = null;
    this.quickSimBackend = "idle";
    this.quickSimModelVersion = "";
    this.quickSimLoadError = null;
  }

  private undo(): void {
    if (this.history.undo()) {
      this.docVersion++;
      this.scheduleSave();
      this.renderAll();
    }
  }

  private redo(): void {
    if (this.history.redo()) {
      this.docVersion++;
      this.scheduleSave();
      this.renderAll();
    }
  }

  private selectedGroupContext(): { side: "blue" | "red"; forceId: string; headingDeg: number } | null {
    const sel = this.selection;
    if (sel?.kind === "group") {
      const flag = this.doc.forces.find((f) => f.kind === "ship" && f.side === sel.side && f.forceId === sel.forceId && f.formationRole === "command")
        ?? this.doc.forces.find((f) => f.kind === "ship" && f.side === sel.side && f.forceId === sel.forceId);
      return { side: sel.side, forceId: sel.forceId, headingDeg: flag?.headingDeg ?? 0 };
    }
    if (sel?.kind === "force") {
      const f = this.doc.forces.find((x) => x.id === sel.id);
      if (f?.kind === "ship" && (f.side === "blue" || f.side === "red")) {
        return { side: f.side, forceId: f.forceId, headingDeg: f.headingDeg };
      }
    }
    return null;
  }

  private placeEntity(tool: "place-ship" | "place-air" | "place-threat", pos: ScenarioVec3): void {
    if (tool === "place-ship") {
      const grp = this.selectedGroupContext();
      const side = grp ? grp.side : this.placeShipPreset.side;
      const forceId = grp ? grp.forceId : `tf-${side}-1`;
      const headingDeg = grp ? grp.headingDeg : this.placeShipPreset.headingDeg;
      const hasOtc = this.doc.forces.some((f) => f.kind === "ship" && f.side === side && f.forceId === forceId && f.commandRoles.includes("otc"));
      const ids = new Set(this.doc.forces.map((f) => f.id));
      const id = makeUniqueId(ids, `${side}-${this.placeShipPreset.platformId.split("-")[0]}`);
      const force: ScenarioShipDefinition = {
        kind: "ship",
        id,
        platformId: this.placeShipPreset.platformId,
        side,
        forceId,
        position: [pos[0], 0, pos[2]],
        headingDeg,
        speedKnots: this.placeShipPreset.speedKnots,
        formationRole: hasOtc ? "screen" : "command",
        commandRoles: hasOtc ? [] : ["otc", "aawc", "asuwc"],
        radarState: "active",
        ecmEnabled: false,
      };
      this.mutate((d) => { d.forces = [...d.forces, force]; });
      this.toast(`Placed ${id} in ${forceId}`);
      // Continuous placement: stay in place-ship mode!
    } else if (tool === "place-air") {
      const ids = new Set(this.doc.forces.map((f) => f.id));
      const id = makeUniqueId(ids, `${this.placeAirPreset.side}-flight`);
      const force: ScenarioAirFormationDefinition = {
        kind: "air-formation",
        id,
        platformId: this.placeAirPreset.platformId,
        side: this.placeAirPreset.side,
        count: this.placeAirPreset.count,
        position: [pos[0], 88, pos[2]],
        headingDeg: this.placeAirPreset.headingDeg,
        altitude: 88,
        speed: 3.25,
        mission: this.placeAirPreset.mission,
        radarState: "active",
        ecmEnabled: false,
      };
      this.mutate((d) => { d.forces = [...d.forces, force]; });
      this.toast(`Placed ${id} (${force.platformId} ×${force.count})`);
    } else {
      const ids = new Set((this.doc.threatWaves ?? []).map((t) => t.id));
      const id = makeUniqueId(ids, "wave");
      const alt = defaultThreatAltitude(this.placeThreatPreset.threatId);
      const wave: ScenarioThreatWaveDefinition = {
        id,
        threatId: this.placeThreatPreset.threatId,
        side: this.placeThreatPreset.side,
        source: "in-flight",
        count: this.placeThreatPreset.count,
        firstLaunchAt: this.placeThreatPreset.firstLaunchAt,
        intervalSeconds: 3,
        origin: [pos[0], alt, pos[2]],
        altitude: alt,
        spread: 60,
        deferred: this.placeThreatPreset.deferred,
      };
      this.mutate((d) => { d.threatWaves = [...(d.threatWaves ?? []), wave]; });
      this.toast(`Placed ${id} (${wave.threatId} ×${wave.count})`);
    }
    this.canvasCtrl.requestRender();
  }

  private duplicateSelection(): void {
    const items = this.multiSelection.length > 0
      ? this.multiSelection
      : (this.selection && (this.selection.kind === "force" || this.selection.kind === "threat" || this.selection.kind === "zone")
          ? [{ kind: this.selection.kind, id: this.selection.id }]
          : []);
    if (items.length === 0) return;
    const nextMulti: EditorMultiItem[] = [];
    this.mutate((d) => {
      const fIds = new Set(d.forces.map((f) => f.id));
      const tIds = new Set((d.threatWaves ?? []).map((t) => t.id));
      const zIds = new Set(d.zones.map((z) => z.id));
      for (const item of items) {
        if (item.kind === "force") {
          const src = d.forces.find((f) => f.id === item.id);
          if (!src) continue;
          const id = makeUniqueId(fIds, `${src.id}-c`);
          fIds.add(id);
          const clone = structuredClone(src);
          if (clone.kind === "ship") {
            const groupHasOtc = d.forces.some((f) => f.kind === "ship" && f.side === clone.side && f.forceId === clone.forceId && f.commandRoles.includes("otc"));
            d.forces = [...d.forces, {
              ...clone,
              id,
              position: [clone.position[0] + 60, clone.position[1], clone.position[2] + 40],
              formationRole: groupHasOtc ? "screen" : clone.formationRole,
              commandRoles: groupHasOtc ? [] : clone.commandRoles,
            }];
          } else {
            d.forces = [...d.forces, {
              ...clone,
              id,
              position: [clone.position[0] + 60, clone.position[1], clone.position[2] + 40],
            }];
          }
          nextMulti.push({ kind: "force", id });
        } else if (item.kind === "threat") {
          const src = (d.threatWaves ?? []).find((t) => t.id === item.id);
          if (!src) continue;
          const id = makeUniqueId(tIds, `${src.id}-c`);
          tIds.add(id);
          d.threatWaves = [...(d.threatWaves ?? []), {
            ...structuredClone(src),
            id,
            origin: [src.origin[0] + 60, src.origin[1], src.origin[2] + 40],
          }];
          nextMulti.push({ kind: "threat", id });
        } else if (item.kind === "zone") {
          const src = d.zones.find((z) => z.id === item.id);
          if (!src) continue;
          const id = makeUniqueId(zIds, `${src.id}-c`);
          zIds.add(id);
          d.zones = [...d.zones, {
            ...structuredClone(src),
            id,
            center: [src.center[0] + 80, src.center[1], src.center[2] + 60],
          }];
          nextMulti.push({ kind: "zone", id });
        }
      }
    });
    if (nextMulti.length) {
      this.multiSelection = nextMulti;
      this.selection = nextMulti[0];
      this.toast(`Duplicated ${nextMulti.length} item(s)`);
      this.renderAll();
    }
  }

  private moveItemsDelta(items: readonly EditorMultiItem[], dx: number, dz: number, commit: boolean): void {
    this.mutate((d) => {
      if (dx === 0 && dz === 0) return;
      const fSet = new Set(items.filter((i) => i.kind === "force").map((i) => i.id));
      const tSet = new Set(items.filter((i) => i.kind === "threat").map((i) => i.id));
      const zSet = new Set(items.filter((i) => i.kind === "zone").map((i) => i.id));
      if (fSet.size) {
        d.forces = d.forces.map((f) => fSet.has(f.id) ? { ...f, position: [f.position[0] + dx, f.position[1], f.position[2] + dz] } : f);
      }
      if (tSet.size) {
        d.threatWaves = (d.threatWaves ?? []).map((t) => tSet.has(t.id) ? { ...t, origin: [t.origin[0] + dx, t.origin[1], t.origin[2] + dz] } : t);
      }
      if (zSet.size) {
        d.zones = d.zones.map((z) => zSet.has(z.id) ? { ...z, center: [z.center[0] + dx, z.center[1], z.center[2] + dz] } : z);
      }
    }, commit);
  }

  private moveGroupDelta(side: "blue" | "red", forceId: string, dx: number, dz: number, moveRoutes: boolean, commit: boolean): void {
    this.mutate((d) => {
      if (dx === 0 && dz === 0) return;
      const routeIds = new Set<string>();
      d.forces = d.forces.map((f) => {
        if (f.kind === "ship" && f.side === side && f.forceId === forceId) {
          if (moveRoutes && f.routeId) routeIds.add(f.routeId);
          return { ...f, position: [f.position[0] + dx, f.position[1], f.position[2] + dz] };
        }
        return f;
      });
      if (moveRoutes && routeIds.size > 0) {
        d.routes = d.routes.map((r) => routeIds.has(r.id)
          ? { ...r, points: r.points.map((p) => ({ ...p, position: [p.position[0] + dx, p.position[1], p.position[2] + dz] as ScenarioVec3 })) }
          : r);
      }
    }, commit);
  }

  private moveRoutePoint(routeId: string, pointIndex: number, pos: ScenarioVec3, commit: boolean): void {
    this.mutate((d) => {
      d.routes = d.routes.map((r) => {
        if (r.id !== routeId) return r;
        const pts = r.points.map((p, idx) => idx === pointIndex ? { ...p, position: [pos[0], p.position[1], pos[2]] as ScenarioVec3 } : p);
        return { ...r, points: pts };
      });
    }, commit);
  }

  private insertRoutePoint(routeId: string, afterIndex: number, pos: ScenarioVec3): void {
    this.mutate((d) => {
      d.routes = d.routes.map((r) => {
        if (r.id !== routeId) return r;
        const next = [...r.points];
        next.splice(afterIndex + 1, 0, { position: [pos[0], 0, pos[2]] });
        return { ...r, points: next };
      });
    });
    this.selection = { kind: "route", id: routeId, pointIndex: afterIndex + 1 };
    this.toast("Waypoint inserted");
    this.renderInspector();
  }

  private appendRoutePoint(routeId: string, pos: ScenarioVec3): void {
    this.mutate((d) => {
      d.routes = d.routes.map((r) => r.id === routeId
        ? { ...r, points: [...r.points, { position: [pos[0], 0, pos[2]] }] }
        : r);
    });
  }

  private createRoute(points: ScenarioVec3[], bindForceId?: string): string {
    const ids = new Set(this.doc.routes.map((r) => r.id));
    const id = makeUniqueId(ids, "route");
    const route: ScenarioRouteDefinition = {
      id,
      kind: "transit",
      loop: false,
      points: points.map((p) => ({ position: [p[0], 0, p[2]] })),
    };
    this.mutate((d) => {
      d.routes = [...d.routes, route];
      if (bindForceId) {
        d.forces = d.forces.map((f) => f.id === bindForceId ? { ...f, routeId: id } : f);
      }
    });
    this.selection = { kind: "route", id };
    this.renderInspector();
    return id;
  }

  private createZone(center: ScenarioVec3, radius: number): void {
    const ids = new Set(this.doc.zones.map((z) => z.id));
    const id = makeUniqueId(ids, "zone");
    const zone: ScenarioZoneDefinition = {
      id,
      kind: "rendezvous",
      center: [center[0], 0, center[2]],
      radius,
      visibleInBriefing: true,
    };
    this.mutate((d) => { d.zones = [...d.zones, zone]; });
    this.selection = { kind: "zone", id };
    this.tool = "select";
    this.renderAll();
  }

  private deleteSelection(): void {
    if (this.multiSelection.length > 1) {
      const fSet = new Set(this.multiSelection.filter((i) => i.kind === "force").map((i) => i.id));
      const tSet = new Set(this.multiSelection.filter((i) => i.kind === "threat").map((i) => i.id));
      const zSet = new Set(this.multiSelection.filter((i) => i.kind === "zone").map((i) => i.id));
      this.mutate((d) => {
        d.forces = d.forces.filter((f) => !fSet.has(f.id));
        d.threatWaves = (d.threatWaves ?? []).filter((t) => !tSet.has(t.id));
        d.zones = d.zones.filter((z) => !zSet.has(z.id));
      });
      this.multiSelection = [];
      this.selection = null;
      this.renderAll();
      return;
    }
    const sel = this.selection;
    if (!sel) return;
    if (sel.kind === "group") {
      this.mutate((d) => {
        d.forces = d.forces.filter((f) => !(f.kind === "ship" && f.side === sel.side && f.forceId === sel.forceId));
      });
    } else {
      this.mutate((d) => {
        if (sel.kind === "force") d.forces = d.forces.filter((f) => f.id !== sel.id);
        else if (sel.kind === "threat") d.threatWaves = (d.threatWaves ?? []).filter((t) => t.id !== sel.id);
        else if (sel.kind === "zone") d.zones = d.zones.filter((z) => z.id !== sel.id);
        else if (sel.kind === "route") d.routes = d.routes.filter((r) => r.id !== sel.id);
      });
    }
    this.selection = null;
    this.multiSelection = [];
    this.renderAll();
  }

  private applyFormationToGroup(side: "blue" | "red", forceId: string, preset: FleetFormation, spacingKm: number): void {
    const unitsPerKm = resolveWorldUnitsPerKm(this.doc.simulation.worldUnitsPerKm);
    const scaleFactor = (Math.max(0.5, spacingKm) * unitsPerKm) / 85;
    this.mutate((d) => {
      const members = d.forces.filter((f): f is ScenarioShipDefinition => f.kind === "ship" && f.side === side && f.forceId === forceId);
      if (members.length === 0) return;
      const flag = members.find((s) => s.commandRoles.includes("otc")) ?? members.find((s) => s.formationRole === "command") ?? members[0];
      const rad = (flag.headingDeg * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const ordered = [flag, ...members.filter((m) => m.id !== flag.id)];
      const newPos = new Map<string, ScenarioVec3>();
      ordered.forEach((ship, idx) => {
        const [lx, , lz] = defaultFormationStation(preset, idx, idx === 0 ? "command" : ship.formationRole);
        const rx = (lx * cos - lz * sin) * scaleFactor;
        const rz = (lx * sin + lz * cos) * scaleFactor;
        newPos.set(ship.id, [
          Math.round(flag.position[0] + rx),
          ship.position[1],
          Math.round(flag.position[2] + rz),
        ]);
      });
      d.forces = d.forces.map((f) => newPos.has(f.id) ? { ...f, position: newPos.get(f.id)!, headingDeg: flag.headingDeg } : f);
    });
    this.toast(`Applied ${preset} formation (${spacingKm} km)`);
  }

  private ensureUniqueOtc(side: "blue" | "red", forceId: string): void {
    this.mutate((d) => {
      const members = d.forces.filter((f): f is ScenarioShipDefinition => f.kind === "ship" && f.side === side && f.forceId === forceId);
      if (!members.length) return;
      const chosen = members.find((m) => m.commandRoles.includes("otc")) ?? members.find((m) => m.formationRole === "command") ?? members[0];
      d.forces = d.forces.map((f) => {
        if (f.kind !== "ship" || f.side !== side || f.forceId !== forceId) return f;
        if (f.id === chosen.id) {
          return { ...f, formationRole: "command", commandRoles: [...new Set([...f.commandRoles, "otc" as const])] };
        }
        return { ...f, commandRoles: f.commandRoles.filter((r) => r !== "otc") };
      });
    });
    this.toast(`OTC assigned cleanly in ${forceId}`);
  }

  private renderAll(): void {
    this.renderTopbar();
    this.renderToolbar();
    this.renderPresetBar();
    this.renderInspector();
    this.renderDrawer();
    this.canvasCtrl.requestRender();
  }

  private renderTopbar(): void {
    const L = this.L;
    const slots = listDraftSlots();
    const validation = validateScenarioDocument(this.doc);
    this.topbarEl.innerHTML = "";

    const brand = el("div", { class: "ed-brand" }, L.brand);
    const slotSel = el("select", { class: "ed-select", style: "max-width:190px;" });
    for (const s of slots) {
      const label = s.slotId === this.slotId
        ? `${this.doc.metadata.title || "Untitled"} (${this.doc.forces.length})`
        : `${s.title} (${s.forceCount})`;
      const opt = el("option", { value: s.slotId }, label);
      if (s.slotId === this.slotId) opt.selected = true;
      slotSel.append(opt);
    }
    slotSel.onchange = () => {
      // E02: Flush any pending edit for the previous slot before switching; abort if save failed.
      if (!this.ensureSavedBeforeLeave()) {
        slotSel.value = this.slotId;
        return;
      }
      const nextSlot = slotSel.value;
      const loaded = loadDraft(nextSlot);
      if (loaded) {
        this.slotId = nextSlot;
        setActiveSlotId(nextSlot);
        this.history.reset(loaded);
        this.docVersion = 0;
        this.saveError = null;
        this.resetQuickSimState();
        this.selection = null;
        this.multiSelection = [];
        this.activeRouteId = null;
        this.renderAll();
        this.canvasCtrl.fitToScenario();
      }
    };

    const newBtn = el("button", { class: "ed-btn" }, L.newBlank);
    newBtn.onclick = () => {
      if (!this.ensureSavedBeforeLeave()) return;
      const id = createDraftSlotId("draft");
      const blank = createBlankScenarioDocument(`custom-${Date.now().toString(36)}`, "Untitled Scenario");
      if (!this.persistDraft(id, blank)) {
        this.renderToolbar();
        this.toast(this.saveError ?? "Failed to create draft");
        return;
      }
      this.slotId = id;
      this.history.reset(blank);
      this.docVersion = 0;
      this.resetQuickSimState();
      this.selection = null;
      this.multiSelection = [];
      this.activeRouteId = null;
      this.renderAll();
      this.canvasCtrl.fitToScenario();
    };

    const tplSel = el("select", { class: "ed-select", style: "max-width:140px;" });
    tplSel.append(el("option", { value: "" }, L.clone));
    for (const bi of BUILT_IN_SCENARIOS) tplSel.append(el("option", { value: bi.id }, bi.metadata.title));
    tplSel.onchange = () => {
      if (!tplSel.value) return;
      if (!this.ensureSavedBeforeLeave()) {
        tplSel.value = "";
        return;
      }
      const cloned = copyBuiltInScenario(tplSel.value, `${tplSel.value}-edit-${Date.now().toString(36)}`);
      const id = createDraftSlotId("tpl");
      if (!this.persistDraft(id, cloned)) {
        tplSel.value = "";
        this.renderToolbar();
        this.toast(this.saveError ?? "Failed to create template draft");
        return;
      }
      this.slotId = id;
      this.history.reset(cloned);
      this.docVersion = 0;
      this.resetQuickSimState();
      this.selection = null;
      this.multiSelection = [];
      tplSel.value = "";
      this.renderAll();
      this.canvasCtrl.fitToScenario();
    };

    const dupBtn = el("button", { class: "ed-btn" }, L.dup);
    dupBtn.onclick = () => {
      if (!this.ensureSavedBeforeLeave()) return;
      try {
        saveDraft(this.slotId, this.doc);
        const dup = duplicateDraft(this.slotId);
        if (dup) {
          this.slotId = dup.meta.slotId;
          this.history.reset(dup.document);
          this.docVersion = 0;
          this.resetQuickSimState();
          this.renderAll();
          this.toast("Draft duplicated");
        }
      } catch (err) {
        this.saveError = err instanceof Error ? err.message : String(err);
        this.renderToolbar();
        this.toast(`Duplicate error: ${this.saveError}`);
      }
    };

    const delBtn = el("button", { class: "ed-btn danger" }, L.del);
    delBtn.onclick = () => {
      this.flushSave();
      deleteDraft(this.slotId);
      const remaining = listDraftSlots();
      if (remaining[0]) {
        const nextDoc = loadDraft(remaining[0].slotId) ?? createBlankScenarioDocument();
        this.slotId = remaining[0].slotId;
        setActiveSlotId(this.slotId);
        this.history.reset(nextDoc);
      } else {
        this.slotId = createDraftSlotId("draft");
        const blank = createBlankScenarioDocument();
        this.persistDraft(this.slotId, blank);
        this.history.reset(blank);
      }
      this.docVersion = 0;
      this.resetQuickSimState();
      this.selection = null;
      this.multiSelection = [];
      this.renderAll();
      this.canvasCtrl.fitToScenario();
    };

    const undoBtn = el("button", { class: "ed-btn", "data-undo": "1" }, `↶ ${L.undo}`);
    undoBtn.disabled = !this.history.canUndo;
    undoBtn.onclick = () => this.undo();

    const redoBtn = el("button", { class: "ed-btn", "data-redo": "1" }, `↷ ${L.redo}`);
    redoBtn.disabled = !this.history.canRedo;
    redoBtn.onclick = () => this.redo();

    const importBtn = el("button", { class: "ed-btn" }, L.importJson);
    const fileInput = el("input", { type: "file", accept: ".json,application/json", style: "display:none;" });
    fileInput.onchange = async () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      try {
        const imported = importScenarioJson(await f.text());
        // Re-check dirty/pending saves after async file read so edits made during read are never lost or overwrite activeSlotId.
        if (!this.ensureSavedBeforeLeave()) {
          fileInput.value = "";
          return;
        }
        const id = createDraftSlotId("imp");
        saveDraft(id, imported);
        this.slotId = id;
        this.history.reset(imported);
        this.docVersion = 0;
        this.resetQuickSimState();
        this.selection = null;
        this.multiSelection = [];
        this.renderAll();
        this.canvasCtrl.fitToScenario();
        this.toast(`Imported ${imported.metadata.title}`);
      } catch (err) {
        this.toast(`Import error: ${err instanceof Error ? err.message : String(err)}`);
      }
      fileInput.value = "";
    };
    importBtn.onclick = () => fileInput.click();

    const exportBtn = el("button", { class: "ed-btn" }, L.exportJson);
    exportBtn.onclick = () => {
      try {
        const json = exportScenarioJson(this.doc);
        const blob = new Blob([json], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = el("a", { href: url, download: `${this.doc.id || "scenario"}.json` });
        a.click();
        URL.revokeObjectURL(url);
      } catch (err) {
        this.drawerTab = "validation";
        this.drawerCollapsed = false;
        this.renderDrawer();
        this.toast(`Fix validation issues before export: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`);
      }
    };

    const badge = el("span", {
      class: `ed-badge ${this.saveError ? "err" : validation.valid ? "ok" : "err"}`,
      "data-status": "1",
    }, this.saveError
      ? `⚠ ${getLanguage() === "zh-CN" ? "未保存" : "UNSAVED"}`
      : validation.valid ? `✓ ${L.valid}` : `⚠ ${validation.issues.length} ${L.issues}`);
    if (this.saveError) {
      badge.title = this.saveError;
      badge.onclick = () => this.toast(this.saveError!);
    } else if (!validation.valid) {
      badge.onclick = () => {
        this.drawerTab = "validation";
        this.drawerCollapsed = false;
        this.renderDrawer();
      };
    }

    const langBtn = el("button", { class: "ed-btn" }, getLanguage() === "zh-CN" ? "EN" : "中文");
    langBtn.onclick = () => {
      setLanguage(getLanguage() === "zh-CN" ? "en" : "zh-CN");
      this.renderAll();
    };

    // E07: Disable Quick Sim when scenario validation fails.
    const quickSimBtn = el("button", { class: "ed-btn", id: "edQuickSimBtn" }, L.quickSim);
    quickSimBtn.disabled = !validation.valid;
    quickSimBtn.onclick = () => {
      this.drawerTab = "quickSim";
      this.drawerCollapsed = false;
      this.renderDrawer();
      void this.runQuickSim();
    };

    const playBtn = el("button", { class: "ed-btn primary" }, L.play);
    playBtn.disabled = !validation.valid;
    playBtn.onclick = () => {
      // E03: Do not silently navigate if saving fails (e.g. QuotaExceededError).
      if (!this.persistDraft(this.slotId, this.doc)) return;
      window.location.href = getEditorLaunchUrl(this.slotId);
    };

    this.topbarEl.append(
      brand, slotSel, newBtn, tplSel, dupBtn, delBtn,
      el("div", { class: "ed-sep" }),
      undoBtn, redoBtn,
      el("div", { class: "ed-sep" }),
      importBtn, fileInput, exportBtn,
      el("div", { class: "ed-spacer" }),
      badge, quickSimBtn, langBtn, playBtn,
    );
  }

  private renderPresetBar(): void {
    const bar = this.presetBarEl;
    bar.innerHTML = "";
    if (this.tool === "place-ship") {
      bar.style.display = "flex";
      const grp = this.selectedGroupContext();
      bar.append(el("span", { class: "ed-badge ok" }, grp ? `TG: ${grp.forceId} (${grp.side})` : "CONTINUOUS SHIP"));
      if (!grp) {
        bar.append(this.selectInput(this.placeShipPreset.side, ["blue", "red"], (v) => { this.placeShipPreset.side = v as "blue" | "red"; }));
      }
      bar.append(this.selectInput(this.placeShipPreset.platformId, SCENARIO_SHIP_PLATFORM_IDS, (v) => { this.placeShipPreset.platformId = v; }));
      const spd = this.numInput(this.placeShipPreset.speedKnots, (v) => { this.placeShipPreset.speedKnots = Math.max(0, Math.min(80, v)); });
      spd.style.width = "54px";
      bar.append(el("span", { class: "ed-hint" }, "kt:"), spd, el("span", { class: "ed-hint" }, "Click map repeatedly · Esc done"));
    } else if (this.tool === "place-air") {
      bar.style.display = "flex";
      bar.append(el("span", { class: "ed-badge ok" }, "CONTINUOUS AIR"));
      bar.append(this.selectInput(this.placeAirPreset.side, ["blue", "red"], (v) => { this.placeAirPreset.side = v as "blue" | "red"; }));
      bar.append(this.selectInput(this.placeAirPreset.platformId, SCENARIO_AIR_PLATFORM_IDS, (v) => { this.placeAirPreset.platformId = v; }));
      bar.append(this.selectInput(this.placeAirPreset.mission, MISSIONS, (v) => { this.placeAirPreset.mission = v as ScenarioAirFormationDefinition["mission"]; }));
      const cnt = this.numInput(this.placeAirPreset.count, (v) => { this.placeAirPreset.count = Math.max(1, Math.min(12, Math.round(v))); });
      cnt.style.width = "48px";
      bar.append(el("span", { class: "ed-hint" }, "×"), cnt, el("span", { class: "ed-hint" }, "Esc done"));
    } else if (this.tool === "place-threat") {
      bar.style.display = "flex";
      bar.append(el("span", { class: "ed-badge ok" }, "CONTINUOUS THREAT"));
      bar.append(this.selectInput(this.placeThreatPreset.threatId, SCENARIO_THREAT_IDS, (v) => { this.placeThreatPreset.threatId = v; }));
      const cnt = this.numInput(this.placeThreatPreset.count, (v) => { this.placeThreatPreset.count = Math.max(1, Math.min(48, Math.round(v))); });
      cnt.style.width = "48px";
      const t0 = this.numInput(this.placeThreatPreset.firstLaunchAt, (v) => { this.placeThreatPreset.firstLaunchAt = Math.max(0, v); });
      t0.style.width = "54px";
      const defLbl = el("label", { class: "ed-check" });
      const defCb = el("input", { type: "checkbox" });
      defCb.checked = this.placeThreatPreset.deferred;
      defCb.onchange = () => { this.placeThreatPreset.deferred = defCb.checked; };
      defLbl.append(defCb, document.createTextNode("DEF"));
      bar.append(el("span", { class: "ed-hint" }, "×"), cnt, el("span", { class: "ed-hint" }, "T+"), t0, defLbl, el("span", { class: "ed-hint" }, "Esc done"));
    } else if (this.tool === "draw-route") {
      bar.style.display = "flex";
      bar.append(el("span", { class: "ed-badge ok" }, this.activeRouteId ? `APPEND → ${this.activeRouteId}` : "NEW ROUTE"));
      bar.append(el("span", { class: "ed-hint" }, "Click map to add waypoints · Enter / Right-Click finishes"));
    } else {
      bar.style.display = "none";
    }
  }

  private renderToolbar(): void {
    const L = this.L;
    this.toolbarEl.innerHTML = "";
    this.toolbarEl.append(el("div", { class: "ed-section-label" }, L.tools));

    const tools: [EditorTool, string][] = [
      ["select", `⌖ ${L.select}`],
      ["place-ship", `◆ ${L.placeShip}`],
      ["place-air", `▲ ${L.placeAir}`],
      ["place-threat", `⚡ ${L.placeThreat}`],
      ["draw-route", `╱ ${L.drawRoute}`],
      ["draw-zone", `◯ ${L.drawZone}`],
      ["ruler", `📏 ${L.ruler}`],
    ];
    for (const [id, label] of tools) {
      const btn = el("button", { class: `ed-btn ed-tool-btn${this.tool === id ? " active" : ""}` }, label);
      btn.onclick = () => {
        this.tool = id;
        if (id !== "draw-route") this.activeRouteId = null;
        this.canvasCtrl.cancelDraft();
        this.renderToolbar();
        this.renderPresetBar();
      };
      this.toolbarEl.append(btn);
    }

    this.toolbarEl.append(el("div", { class: "ed-section-label" }, L.options));

    const mkCheck = (label: string, checked: boolean, onChange: (v: boolean) => void) => {
      const w = el("label", { class: "ed-check" });
      const cb = el("input", { type: "checkbox" });
      cb.checked = checked;
      cb.onchange = () => onChange(cb.checked);
      w.append(cb, document.createTextNode(label));
      return w;
    };
    this.toolbarEl.append(
      mkCheck(L.snapGrid, this.snapToGrid, (v) => { this.snapToGrid = v; }),
      mkCheck(L.radarRings, this.showRadarRings, (v) => { this.showRadarRings = v; this.canvasCtrl.requestRender(); }),
      mkCheck(L.moveGroupRoutes, this.translateGroupRoutes, (v) => { this.translateGroupRoutes = v; }),
    );

    const gridSel = el("select", { class: "ed-select" });
    for (const size of [10, 25, 50, 100]) {
      const opt = el("option", { value: String(size) }, `${L.grid}: ${size}u`);
      if (size === this.gridSizeUnits) opt.selected = true;
      gridSel.append(opt);
    }
    gridSel.onchange = () => { this.gridSizeUnits = Number(gridSel.value); this.canvasCtrl.requestRender(); };
    this.toolbarEl.append(gridSel);

    const fitBtn = document.getElementById("edFitBtn");
    if (fitBtn) fitBtn.textContent = L.fitView;
    const commitBtn = document.getElementById("edCommitRouteBtn");
    if (commitBtn) {
      commitBtn.textContent = L.commitRoute;
      commitBtn.style.display = this.tool === "draw-route" ? "" : "none";
    }
    const cancelBtn = document.getElementById("edCancelDraftBtn");
    if (cancelBtn) {
      cancelBtn.textContent = L.cancel;
      cancelBtn.style.display = (this.tool === "draw-route" || this.tool === "draw-zone" || this.tool === "ruler") ? "" : "none";
    }

    // Grouped ORBAT Tree
    const orbatHead = el("div", { style: "display:flex;align-items:center;justify-content:space-between;margin-top:8px;" });
    orbatHead.append(el("span", { class: "ed-section-label", style: "margin:0;" }, `${L.orbat} (${this.doc.forces.length})`));
    const newTgBtn = el("button", { class: "ed-btn", style: "padding:1px 5px;font-size:10px;" }, L.newTg);
    newTgBtn.onclick = () => {
      const ids = new Set(this.doc.forces.map((f) => f.id));
      const tgIds = new Set(this.doc.forces.filter((f): f is ScenarioShipDefinition => f.kind === "ship").map((f) => f.forceId));
      const tgId = makeUniqueId(tgIds, "tg-blue");
      const shipId = makeUniqueId(ids, "ship");
      const ship: ScenarioShipDefinition = {
        kind: "ship",
        id: shipId,
        platformId: "ticonderoga",
        side: "blue",
        forceId: tgId,
        position: [120, 0, 80],
        headingDeg: 0,
        speedKnots: 18,
        formationRole: "command",
        commandRoles: ["otc", "aawc", "asuwc"],
        radarState: "active",
      };
      this.mutate((d) => { d.forces = [...d.forces, ship]; });
      this.selection = { kind: "group", side: "blue", forceId: tgId };
      this.renderAll();
    };
    orbatHead.append(newTgBtn);
    this.toolbarEl.append(orbatHead);

    // Task Groups (Ships grouped by side:forceId)
    const groups = new Map<string, { side: "blue" | "red"; forceId: string; ships: ScenarioShipDefinition[] }>();
    for (const f of this.doc.forces) {
      if (f.kind !== "ship" || f.side === "neutral") continue;
      const key = `${f.side}:${f.forceId}`;
      let g = groups.get(key);
      if (!g) { g = { side: f.side, forceId: f.forceId, ships: [] }; groups.set(key, g); }
      g.ships.push(f);
    }
    for (const g of groups.values()) {
      const box = el("div", { class: "ed-orbat-group" });
      const gActive = this.selection?.kind === "group" && this.selection.side === g.side && this.selection.forceId === g.forceId;
      const gHead = el("div", {
        class: `ed-orbat-group-head${gActive ? " active" : ""}`,
        style: `color:${g.side === "blue" ? "#7dd3fc" : "#fca5a5"};`,
      }, `▣ ${g.forceId} (${g.ships.length})`);
      gHead.onclick = () => this.handleSelect({ kind: "group", side: g.side, forceId: g.forceId }, false);
      box.append(gHead);
      for (const s of g.ships) {
        const sActive = (this.selection?.kind === "force" && this.selection.id === s.id)
          || this.multiSelection.some((m) => m.kind === "force" && m.id === s.id);
        const btn = el("button", {
          class: `ed-btn ed-tool-btn${sActive ? " active" : ""}`,
          style: `padding:3px 6px;font-size:10px;border-left:2px solid ${s.side === "blue" ? "#38bdf8" : "#f87171"};`,
        }, `◆ ${s.id}${s.commandRoles.includes("otc") ? " ★" : ""}`);
        btn.onclick = (e) => this.handleSelect({ kind: "force", id: s.id }, e.shiftKey);
        box.append(btn);
      }
      this.toolbarEl.append(box);
    }

    // Air formations
    const airs = this.doc.forces.filter((f): f is ScenarioAirFormationDefinition => f.kind === "air-formation");
    if (airs.length) {
      this.toolbarEl.append(el("div", { class: "ed-section-label" }, `${L.air} (${airs.length})`));
      for (const a of airs) {
        const active = (this.selection?.kind === "force" && this.selection.id === a.id)
          || this.multiSelection.some((m) => m.kind === "force" && m.id === a.id);
        const btn = el("button", {
          class: `ed-btn ed-tool-btn${active ? " active" : ""}`,
          style: `padding:4px 6px;font-size:10px;border-left:2px solid ${a.side === "blue" ? "#38bdf8" : a.side === "red" ? "#f87171" : "#94a3b8"};`,
        }, `▲ ${a.id} ×${a.count}`);
        btn.onclick = (e) => this.handleSelect({ kind: "force", id: a.id }, e.shiftKey);
        this.toolbarEl.append(btn);
      }
    }

    // Threat waves
    const waves = this.doc.threatWaves ?? [];
    if (waves.length) {
      this.toolbarEl.append(el("div", { class: "ed-section-label" }, `${L.threats} (${waves.length})`));
      for (const w of waves) {
        const active = (this.selection?.kind === "threat" && this.selection.id === w.id)
          || this.multiSelection.some((m) => m.kind === "threat" && m.id === w.id);
        const btn = el("button", {
          class: `ed-btn ed-tool-btn${active ? " active" : ""}`,
          style: "padding:4px 6px;font-size:10px;border-left:2px solid #fb7185;",
        }, `⚡ ${w.id} ×${w.count}${w.deferred ? " [D]" : ""}`);
        btn.onclick = (e) => this.handleSelect({ kind: "threat", id: w.id }, e.shiftKey);
        this.toolbarEl.append(btn);
      }
    }

    // Zones & Routes
    if (this.doc.zones.length) {
      this.toolbarEl.append(el("div", { class: "ed-section-label" }, `${L.zones} (${this.doc.zones.length})`));
      for (const z of this.doc.zones) {
        const active = this.selection?.kind === "zone" && this.selection.id === z.id;
        const btn = el("button", { class: `ed-btn ed-tool-btn${active ? " active" : ""}`, style: "padding:3px 6px;font-size:10px;" }, `◯ ${z.id}`);
        btn.onclick = () => this.handleSelect({ kind: "zone", id: z.id }, false);
        this.toolbarEl.append(btn);
      }
    }
    if (this.doc.routes.length) {
      this.toolbarEl.append(el("div", { class: "ed-section-label" }, `${L.routes} (${this.doc.routes.length})`));
      for (const r of this.doc.routes) {
        const active = this.selection?.kind === "route" && this.selection.id === r.id;
        const btn = el("button", { class: `ed-btn ed-tool-btn${active ? " active" : ""}`, style: "padding:3px 6px;font-size:10px;" }, `╱ ${r.id} (${r.points.length})`);
        btn.onclick = () => this.handleSelect({ kind: "route", id: r.id }, false);
        this.toolbarEl.append(btn);
      }
    }
  }

  private field(label: string, control: HTMLElement): HTMLElement {
    const wrap = el("div", { class: "ed-field" });
    const display = getLanguage() === "zh-CN" ? (ZH_FIELD_LABELS[label] ?? label) : label;
    wrap.append(el("label", {}, display), control);
    return wrap;
  }

  private textInput(val: string, onChange: (v: string) => void): HTMLInputElement {
    const inp = el("input", { class: "ed-input", type: "text" });
    inp.value = val;
    inp.onchange = () => onChange(inp.value.trim());
    return inp;
  }

  private numInput(val: number, onChange: (v: number) => void, step = "1"): HTMLInputElement {
    const inp = el("input", { class: "ed-input", type: "number", step });
    inp.value = String(val);
    inp.onchange = () => { const n = Number(inp.value); if (Number.isFinite(n)) onChange(n); };
    return inp;
  }

  private selectInput(val: string, options: readonly string[], onChange: (v: string) => void): HTMLSelectElement {
    const sel = el("select", { class: "ed-select" });
    for (const o of options) {
      const opt = el("option", { value: o }, o);
      if (o === val) opt.selected = true;
      sel.append(opt);
    }
    sel.onchange = () => onChange(sel.value);
    return sel;
  }

  private renderInspector(): void {
    this.inspectorEl.innerHTML = "";
    if (this.multiSelection.length > 1) {
      this.renderMultiInspector();
      return;
    }
    const sel = this.selection;
    if (!sel) {
      this.renderScenarioInspector();
      return;
    }
    if (sel.kind === "group") {
      this.renderGroupInspector(sel.side, sel.forceId);
    } else if (sel.kind === "force") {
      const force = this.doc.forces.find((f) => f.id === sel.id);
      if (!force) { this.renderScenarioInspector(); return; }
      this.renderForceInspector(force);
    } else if (sel.kind === "threat") {
      const wave = (this.doc.threatWaves ?? []).find((t) => t.id === sel.id);
      if (!wave) { this.renderScenarioInspector(); return; }
      this.renderThreatInspector(wave);
    } else if (sel.kind === "zone") {
      const zone = this.doc.zones.find((z) => z.id === sel.id);
      if (!zone) { this.renderScenarioInspector(); return; }
      this.renderZoneInspector(zone);
    } else if (sel.kind === "route") {
      const route = this.doc.routes.find((r) => r.id === sel.id);
      if (!route) { this.renderScenarioInspector(); return; }
      this.renderRouteInspector(route);
    }
  }

  private renderMultiInspector(): void {
    const count = this.multiSelection.length;
    this.inspectorEl.append(el("div", { class: "ed-section-label" }, `MULTI-SELECT (${count})`));
    const forceIds = new Set(this.multiSelection.filter((m) => m.kind === "force").map((m) => m.id));
    if (forceIds.size > 0) {
      this.inspectorEl.append(this.field("Side", this.selectInput("blue", ["blue", "red", "neutral"], (v) => {
        this.mutate((d) => {
          d.forces = d.forces.map((f) => forceIds.has(f.id) ? ({ ...f, side: v as ScenarioSide } as ScenarioForceDefinition) : f);
        });
      })));
      const assignInp = this.textInput("", (v) => {
        if (!v) return;
        this.mutate((d) => {
          d.forces = d.forces.map((f) => (forceIds.has(f.id) && f.kind === "ship") ? { ...f, forceId: v } : f);
        });
      });
      assignInp.placeholder = "tf-blue-1";
      this.inspectorEl.append(this.field("Force Group ID", assignInp));
    }
    const row = el("div", { class: "ed-row-2" });
    const dupBtn = el("button", { class: "ed-btn" }, `${this.L.duplicateUnit} (${count})`);
    dupBtn.onclick = () => this.duplicateSelection();
    const delBtn = el("button", { class: "ed-btn danger" }, `${this.L.del} (${count})`);
    delBtn.onclick = () => this.deleteSelection();
    row.append(dupBtn, delBtn);
    this.inspectorEl.append(row);
  }

  private renderGroupInspector(side: "blue" | "red", forceId: string): void {
    const members = this.doc.forces.filter((f): f is ScenarioShipDefinition => f.kind === "ship" && f.side === side && f.forceId === forceId);
    const head = el("div", { class: "ed-card-head" });
    head.append(el("strong", {}, `TG / ${forceId} (${side})`), el("div", { class: "ed-spacer" }));
    const delBtn = el("button", { class: "ed-btn danger" }, this.L.del);
    delBtn.onclick = () => this.deleteSelection();
    head.append(delBtn);
    this.inspectorEl.append(head);

    this.inspectorEl.append(
      this.field("Formation Preset", this.selectInput(this.formationPreset, FLEET_FORMATION_OPTIONS.map((o) => o.id), (v) => {
        this.formationPreset = v as FleetFormation;
      })),
      this.field("Spacing (km)", this.numInput(this.formationSpacingKm, (v) => { this.formationSpacingKm = Math.max(0.5, v); }, "0.5")),
    );
    const applyBtn = el("button", { class: "ed-btn primary" }, this.L.applyFormation);
    applyBtn.onclick = () => this.applyFormationToGroup(side, forceId, this.formationPreset, this.formationSpacingKm);

    const otcBtn = el("button", { class: "ed-btn" }, this.L.ensureOtc);
    otcBtn.onclick = () => this.ensureUniqueOtc(side, forceId);

    const addShipBtn = el("button", { class: "ed-btn" }, this.L.addShipToTg);
    addShipBtn.onclick = () => {
      const flag = members[0];
      const basePos: ScenarioVec3 = flag ? [flag.position[0] + 60, 0, flag.position[2] + 50] : [0, 0, 0];
      this.placeShipPreset.side = side;
      this.placeEntity("place-ship", basePos);
    };
    this.inspectorEl.append(applyBtn, otcBtn, addShipBtn, el("div", { class: "ed-hint" }, "Drag any ship in this TG on the canvas to translate the whole Task Group."));

    this.inspectorEl.append(el("div", { class: "ed-section-label" }, `Ships (${members.length})`));
    for (const s of members) {
      const b = el("button", { class: "ed-btn ed-tool-btn", style: "font-size:10px;" }, `◆ ${s.id} · ${s.platformId}${s.commandRoles.includes("otc") ? " ★ OTC" : ""}`);
      b.onclick = () => this.handleSelect({ kind: "force", id: s.id }, false);
      this.inspectorEl.append(b);
    }
  }

  private renderScenarioInspector(): void {
    this.inspectorEl.append(el("div", { class: "ed-section-label" }, this.L.scenarioSettings));
    this.inspectorEl.append(
      this.field("Title", this.textInput(this.doc.metadata.title, (v) => this.mutate((d) => { d.metadata = { ...d.metadata, title: v }; }))),
      this.field("Scenario ID", this.textInput(this.doc.id, (v) => this.mutate((d) => { d.id = v; }))),
      this.field("Region", this.textInput(this.doc.metadata.region, (v) => this.mutate((d) => { d.metadata = { ...d.metadata, region: v }; }))),
    );
    const yrSeed = el("div", { class: "ed-row-2" });
    yrSeed.append(
      this.field("Year", this.numInput(this.doc.metadata.year, (v) => this.mutate((d) => { d.metadata = { ...d.metadata, year: Math.round(v) }; }))),
      this.field("Seed", this.numInput(this.doc.simulation.seed, (v) => this.mutate((d) => { d.simulation = { ...d.simulation, seed: Math.round(v) }; }))),
    );
    const durScale = el("div", { class: "ed-row-2" });
    durScale.append(
      this.field("Duration (s)", this.numInput(this.doc.simulation.durationSeconds, (v) => this.mutate((d) => { d.simulation = { ...d.simulation, durationSeconds: Math.max(10, v) }; }))),
      this.field("Units / km", this.numInput(this.doc.simulation.worldUnitsPerKm, (v) => this.mutate((d) => { d.simulation = { ...d.simulation, worldUnitsPerKm: Math.max(0.001, v) }; }), "0.5")),
    );
    this.inspectorEl.append(
      yrSeed,
      durScale,
      this.field("Datalink Era", this.selectInput(this.doc.simulation.datalinkEra, Object.keys(DATALINK_ERAS), (v) => this.mutate((d) => { d.simulation = { ...d.simulation, datalinkEra: v }; }))),
      this.field("Soviet C2 Era", this.selectInput(this.doc.simulation.sovietCommandEra, Object.keys(SOVIET_COMMAND_ERAS), (v) => this.mutate((d) => { d.simulation = { ...d.simulation, sovietCommandEra: v }; }))),
      this.field("Environment", this.selectInput(this.doc.environment.presetId, SCENARIO_ENVIRONMENT_PRESET_IDS, (v) => this.mutate((d) => { d.environment = { ...d.environment, presetId: v }; }))),
      this.field("Time of Day", this.selectInput(this.doc.environment.timeOfDay ?? "afternoon", SCENARIO_TIME_OF_DAY_IDS, (v) => this.mutate((d) => { d.environment = { ...d.environment, timeOfDay: v, startHour: TIME_OF_DAY_PRESET_HOURS[v] }; }))),
      (() => {
        const todRow = el("div", { class: "ed-row-2" });
        const curHour = this.doc.environment.startHour ?? TIME_OF_DAY_PRESET_HOURS[this.doc.environment.timeOfDay ?? "afternoon"] ?? 16.0;
        todRow.append(
          this.field("Start Hour (0-24)", this.numInput(curHour, (v) => {
            this.mutate((d) => { d.environment = { ...d.environment, startHour: Math.max(0, Math.min(24, v)) }; });
          }, "0.25")),
          this.field("Time Flow", this.selectInput(String(this.doc.environment.timeFlowRate ?? 60), SCENARIO_TIME_FLOW_RATES.map(String), (v) => {
            this.mutate((d) => { d.environment = { ...d.environment, timeFlowRate: Number(v) as 0 | 1 | 60 | 360 }; });
          })),
        );
        return todRow;
      })(),
      this.field("Coast Backdrop", this.selectInput(this.doc.environment.coastBackdropId ?? "", ["", ...SCENARIO_COAST_BACKDROP_IDS], (v) => this.mutate((d) => { d.environment = { ...d.environment, coastBackdropId: v || undefined }; }))),
      this.field("Space Weather", this.selectInput(this.doc.environment.spaceWeatherPresetId ?? "", ["", ...Object.keys(SPACE_WEATHER_PRESETS)], (v) => {
        this.mutate((d) => {
          d.environment = { ...d.environment, spaceWeatherPresetId: v || undefined };
          if (v && !d.timeline.some((e) => e.type === "space-weather-phase" && e.at === 0)) {
            d.timeline = [{ id: `sw-start-${Date.now().toString(36)}`, at: 0, type: "space-weather-phase", value: "quiet" }, ...d.timeline];
          }
        });
      })),
    );
    const mkCheck = (label: string, checked: boolean, onChange: (v: boolean) => void) => {
      const w = el("label", { class: "ed-check" });
      const cb = el("input", { type: "checkbox" });
      cb.checked = checked;
      cb.onchange = () => onChange(cb.checked);
      w.append(cb, document.createTextNode(label));
      return w;
    };
    this.inspectorEl.append(
      mkCheck("Advanced Air AI", this.doc.simulation.advancedAirAi, (v) => this.mutate((d) => { d.simulation = { ...d.simulation, advancedAirAi: v }; })),
      mkCheck("Auto Fire", this.doc.simulation.autoFire, (v) => this.mutate((d) => { d.simulation = { ...d.simulation, autoFire: v }; })),
      mkCheck("Aurora Controlled", Boolean(this.doc.environment.auroraControlled), (v) => this.mutate((d) => { d.environment = { ...d.environment, auroraControlled: v }; })),
    );
    const failRate = this.doc.simulation.failureRate ?? 0;
    const failPresetVal = failRate === 0 ? "0" : failRate === 0.01 ? "0.01" : failRate === 0.03 ? "0.03" : failRate === 0.08 ? "0.08" : "custom";
    const failRow = el("div", { class: "ed-row-2" });
    failRow.append(
      this.field("Failure Preset", this.selectInput(failPresetVal, ["0", "0.01", "0.03", "0.08", "custom"], (v) => {
        if (v !== "custom") this.mutate((d) => { d.simulation = { ...d.simulation, failureRate: Number(v) }; });
      })),
      this.field("Failure %", this.numInput(Math.round(failRate * 1000) / 10, (v) => {
        this.mutate((d) => { d.simulation = { ...d.simulation, failureRate: Math.max(0, Math.min(1, v / 100)) }; });
      }, "0.5")),
    );
    this.inspectorEl.append(failRow);
    const stormBtn = el("button", { class: "ed-btn", style: "margin-top:4px;" }, "⛈ + Thunderstorm Front");
    stormBtn.onclick = () => {
      const zIds = new Set(this.doc.zones.map((z) => z.id));
      const id = makeUniqueId(zIds, "storm");
      this.mutate((d) => {
        d.zones = [...d.zones, {
          id,
          kind: "weather-front",
          center: [0, 0, -260],
          radius: 180,
          visibleInBriefing: true,
          motion: { velocity: [0.4, 0, 0.2] },
          weather: { intensity: 0.85, visibilityKm: 3.5, radarAttenuation: 0.42, measurementNoise: 0.35, turbulence: 0.82, cloudBase: 8, cloudTop: 140 },
        }];
      });
      this.selection = { kind: "zone", id };
      this.renderAll();
      this.canvasCtrl.fitToScenario();
    };
    this.inspectorEl.append(stormBtn);
    const desc = el("textarea", { class: "ed-textarea" });
    desc.value = this.doc.metadata.description;
    desc.onchange = () => this.mutate((d) => { d.metadata = { ...d.metadata, description: desc.value }; });
    this.inspectorEl.append(this.field("Description", desc));
  }

  private renderLoadoutEditor(force: ScenarioForceDefinition, updateForce: (patch: Partial<ScenarioForceDefinition>) => void): HTMLElement {
    const wrap = el("div", { class: "ed-subcard" });
    const ids = force.kind === "ship" ? SCENARIO_SHIP_LOADOUT_IDS : SCENARIO_AIR_WEAPON_IDS;
    const current = force.loadout ?? {};
    const grid = el("div", { class: "ed-row-2" });
    for (const wId of ids) {
      const lbl = el("div", { class: "ed-field" });
      const isLate = wId === "Kh-31P-C";
      const isRcsSam = wId === "RIM-165";
      const labelText = isLate && this.doc.simulation.sovietCommandEra !== "late-soviet"
        ? `${wId} (late!)`
        : isRcsSam
          ? "RIM-165 (RCS)"
          : wId;
      lbl.append(el("label", { style: isLate ? "color:#fde68a;" : isRcsSam ? "color:#67e8f9;" : "", title: isRcsSam ? "Space-tech RCS lateral-thrust anti-air interceptor" : "" }, labelText));
      const inp = this.numInput(current[wId] ?? 0, (v) => {
        const next: Record<string, number> = { ...current };
        const n = Math.max(0, Math.round(v));
        if (n === 0) delete next[wId];
        else next[wId] = n;
        updateForce({ loadout: Object.keys(next).length ? next : undefined });
      });
      lbl.append(inp);
      grid.append(lbl);
    }
    wrap.append(grid);
    return wrap;
  }

  private renderForceInspector(force: ScenarioForceDefinition): void {
    const updateForce = (patch: Partial<ScenarioForceDefinition>) => {
      this.mutate((d) => {
        d.forces = d.forces.map((f) => f.id === force.id ? ({ ...f, ...patch } as ScenarioForceDefinition) : f);
      });
    };

    const head = el("div", { class: "ed-card-head" });
    head.append(el("strong", {}, `${force.kind.toUpperCase()} / ${force.id}`), el("div", { class: "ed-spacer" }));
    const dupBtn = el("button", { class: "ed-btn", title: "Ctrl+D" }, this.L.dup);
    dupBtn.onclick = () => this.duplicateSelection();
    const delBtn = el("button", { class: "ed-btn danger" }, this.L.del);
    delBtn.onclick = () => this.deleteSelection();
    head.append(dupBtn, delBtn);
    this.inspectorEl.append(head);

    // One-stop Draw / Bind Route button
    const routeBtn = el("button", { class: "ed-btn primary" }, `╱ ${this.L.drawBindRoute}`);
    routeBtn.onclick = () => {
      let rId = force.routeId;
      if (!rId || !this.doc.routes.some((r) => r.id === rId)) {
        rId = this.createRoute([[force.position[0], 0, force.position[2]]], force.id);
      }
      this.activeRouteId = rId;
      this.tool = "draw-route";
      this.selection = { kind: "route", id: rId };
      this.renderAll();
    };
    this.inspectorEl.append(routeBtn);

    this.inspectorEl.append(
      this.field("Entity ID", this.textInput(force.id, (v) => {
        const nextId = v.trim();
        if (!nextId || nextId === force.id) return;
        // E11: Reject duplicate IDs and cascade rename across all scenario references.
        if (this.doc.forces.some((f) => f.id === nextId)) {
          this.toast(`Duplicate entity ID: ${nextId}`);
          this.renderInspector();
          return;
        }
        const oldId = force.id;
        this.selection = { kind: "force", id: nextId };
        this.mutate((d) => {
          d.forces = d.forces.map((f) => {
            const renamed = f.id === oldId ? { ...f, id: nextId } : { ...f };
            if (renamed.kind === "air-formation" && renamed.protectedFormationId === oldId) {
              renamed.protectedFormationId = nextId;
            }
            return renamed;
          });
          d.objectives = d.objectives.map((o) => ({
            ...o,
            targetIds: o.targetIds.map((id) => (id === oldId ? nextId : id)),
            criteria: o.criteria
              ? {
                  ...o.criteria,
                  requiredLaunchByFormationIds: o.criteria.requiredLaunchByFormationIds?.map((id) => (id === oldId ? nextId : id)),
                  forbiddenLaunchByFormationIds: o.criteria.forbiddenLaunchByFormationIds?.map((id) => (id === oldId ? nextId : id)),
                }
              : undefined,
          }));
          if (d.strikeWaves) {
            d.strikeWaves = d.strikeWaves.map((w) => ({
              ...w,
              shooterFormationIds: w.shooterFormationIds.map((id) => (id === oldId ? nextId : id)),
              targetCandidates: w.targetCandidates.map((id) => (id === oldId ? nextId : id)),
            }));
          }
          if (d.threatWaves) {
            d.threatWaves = d.threatWaves.map((t) =>
              t.sourcePlatformId === oldId ? { ...t, sourcePlatformId: nextId } : t,
            );
          }
          if (d.commandMessages) {
            d.commandMessages = d.commandMessages.map((m) => ({
              ...m,
              senderId: m.senderId === oldId ? nextId : m.senderId,
              recipientIds: m.recipientIds.map((id) => (id === oldId ? nextId : id)),
              sourceFormationId: m.sourceFormationId === oldId ? nextId : m.sourceFormationId,
            }));
          }
          if (d.triggers) {
            d.triggers = d.triggers.map((tr) => ({
              ...tr,
              conditions: tr.conditions.map((c) => {
                if ((c.type === "platform-lost-comms" || c.type === "weapon-launch") && c.platformId === oldId) {
                  return { ...c, platformId: nextId };
                }
                if (c.type === "unit-in-zone" && c.unitId === oldId) {
                  return { ...c, unitId: nextId };
                }
                return c;
              }),
              actions: tr.actions.map((a) =>
                a.type === "unit-state" && a.unitId === oldId ? { ...a, unitId: nextId } : a,
              ),
            }));
          }
        });
      })),
      this.field("Side", this.selectInput(force.side, ["blue", "red", "neutral"], (v) => updateForce({ side: v as ScenarioSide }))),
      this.field("Platform", this.selectInput(force.platformId, force.kind === "ship" ? SCENARIO_SHIP_PLATFORM_IDS : SCENARIO_AIR_PLATFORM_IDS, (v) => updateForce({ platformId: v }))),
    );

    const posRow = el("div", { class: "ed-row-3" });
    posRow.append(
      this.field("X", this.numInput(force.position[0], (v) => updateForce({ position: [v, force.position[1], force.position[2]] }))),
      this.field("Y", this.numInput(force.position[1], (v) => updateForce({ position: [force.position[0], v, force.position[2]] }))),
      this.field("Z", this.numInput(force.position[2], (v) => updateForce({ position: [force.position[0], force.position[1], v] }))),
    );
    this.inspectorEl.append(posRow);

    if (force.kind === "ship") {
      const r2 = el("div", { class: "ed-row-2" });
      r2.append(
        this.field("Heading °", this.numInput(force.headingDeg, (v) => updateForce({ headingDeg: ((v % 360) + 360) % 360 }))),
        this.field("Speed (kt)", this.numInput(force.speedKnots, (v) => updateForce({ speedKnots: Math.max(0, Math.min(80, v)) }))),
      );
      this.inspectorEl.append(
        r2,
        this.field("Force Group ID", this.textInput(force.forceId, (v) => updateForce({ forceId: v }))),
        this.field("Formation Role", this.selectInput(force.formationRole, FORMATION_ROLES, (v) => updateForce({ formationRole: v as ScenarioShipDefinition["formationRole"] }))),
      );
      const rolesRow = el("div", { class: "ed-row-3" });
      for (const role of ["otc", "aawc", "asuwc"] as const) {
        const lbl = el("label", { class: "ed-check" });
        const cb = el("input", { type: "checkbox" });
        cb.checked = force.commandRoles.includes(role);
        cb.onchange = () => {
          const next = cb.checked ? [...new Set([...force.commandRoles, role])] : force.commandRoles.filter((r) => r !== role);
          updateForce({ commandRoles: next });
        };
        lbl.append(cb, document.createTextNode(role.toUpperCase()));
        rolesRow.append(lbl);
      }
      this.inspectorEl.append(this.field("Command Roles", rolesRow));
    } else {
      const r2 = el("div", { class: "ed-row-2" });
      r2.append(
        this.field("Heading °", this.numInput(force.headingDeg, (v) => updateForce({ headingDeg: ((v % 360) + 360) % 360 }))),
        this.field("Count", this.numInput(force.count, (v) => updateForce({ count: Math.max(1, Math.min(12, Math.round(v))) }))),
      );
      const r3 = el("div", { class: "ed-row-2" });
      r3.append(
        this.field("Altitude", this.numInput(force.altitude, (v) => updateForce({ altitude: Math.max(0, v) }))),
        this.field("Speed", this.numInput(force.speed ?? 3.25, (v) => updateForce({ speed: Math.max(0, v) }), "0.25")),
      );
      const launchZones = this.doc.zones.filter((z) => z.kind === "launch-corridor").map((z) => z.id);
      const exitZones = this.doc.zones.filter((z) => z.kind === "rendezvous").map((z) => z.id);
      const strikeWaves = (this.doc.strikeWaves ?? []).map((w) => w.id);
      const otherEntities = this.doc.forces.map((f) => f.id).filter((id) => id !== force.id);

      this.inspectorEl.append(
        r2,
        r3,
        this.field("Mission", this.selectInput(force.mission, MISSIONS, (v) => updateForce({ mission: v as ScenarioAirFormationDefinition["mission"] }))),
        this.field("Weapons Hold Until (s)", this.numInput(force.weaponsHoldUntil ?? 0, (v) => updateForce({ weaponsHoldUntil: v > 0 ? v : undefined }))),
        this.field("Launch Zone", this.selectInput(force.launchZoneId ?? "", ["", ...launchZones], (v) => updateForce({ launchZoneId: v || undefined }))),
        this.field("Exit Zone", this.selectInput(force.exitZoneId ?? "", ["", ...exitZones], (v) => updateForce({ exitZoneId: v || undefined }))),
        this.field("Strike Wave", this.selectInput(force.strikeWaveId ?? "", ["", ...strikeWaves], (v) => {
          this.mutate((d) => this.bindFormationToStrikeWave(d, force.id, v || undefined));
          this.renderDrawer();
        })),
        this.field("Protect Target", this.selectInput(force.protectedFormationId ?? "", ["", ...otherEntities], (v) => updateForce({ protectedFormationId: v || undefined }))),
      );
    }

    this.inspectorEl.append(
      this.field("Route", this.selectInput(force.routeId ?? "", ["", ...this.doc.routes.map((r) => r.id)], (v) => updateForce({ routeId: v || undefined }))),
      this.field("Radar State", this.selectInput(force.radarState ?? "active", ["active", "silent"], (v) => updateForce({ radarState: v as "active" | "silent" }))),
      ...(force.side === "red"
        ? [this.field("AI Control", (() => {
            const sel = this.selectInput(force.aiControl ?? "acommander", ["acommander", "scripted"], (v) => {
              updateForce({ aiControl: v as "acommander" | "scripted" });
              if (this.drawerTab === "quickSim") this.renderDrawer();
            });
            if (getLanguage() === "zh-CN") {
              for (const opt of sel.options) {
                if (opt.value === "acommander") opt.textContent = "Acommander 指挥";
                if (opt.value === "scripted") opt.textContent = "仅脚本 (scripted)";
              }
            }
            return sel;
          })())]
        : []),
      this.field("Lost Comms Doctrine", this.selectInput(force.lostCommsDoctrineId ?? "", ["", ...Object.keys(LOST_COMMS_DOCTRINES)], (v) => updateForce({ lostCommsDoctrineId: v || undefined }))),
    );
    const ecmWrap = el("label", { class: "ed-check" });
    const ecmCb = el("input", { type: "checkbox" });
    ecmCb.checked = Boolean(force.ecmEnabled);
    ecmCb.onchange = () => updateForce({ ecmEnabled: ecmCb.checked });
    ecmWrap.append(ecmCb, document.createTextNode("ECM Enabled"));
    this.inspectorEl.append(ecmWrap, this.field("Loadout (0 = default)", this.renderLoadoutEditor(force, updateForce)));
  }

  private renderThreatInspector(wave: ScenarioThreatWaveDefinition): void {
    const updateWave = (patch: Partial<ScenarioThreatWaveDefinition>) => {
      this.mutate((d) => {
        d.threatWaves = (d.threatWaves ?? []).map((t) => t.id === wave.id ? { ...t, ...patch } : t);
      });
    };
    const inFlightOnly = SCENARIO_IN_FLIGHT_ONLY_THREAT_IDS.includes(wave.threatId);
    const shipIds = this.doc.forces.filter((f) => f.kind === "ship").map((f) => f.id);

    const head = el("div", { class: "ed-card-head" });
    head.append(el("strong", {}, `THREAT / ${wave.id}`), el("div", { class: "ed-spacer" }));
    const dupBtn = el("button", { class: "ed-btn" }, this.L.dup);
    dupBtn.onclick = () => this.duplicateSelection();
    const delBtn = el("button", { class: "ed-btn danger" }, this.L.del);
    delBtn.onclick = () => this.deleteSelection();
    head.append(dupBtn, delBtn);
    this.inspectorEl.append(head);

    this.inspectorEl.append(
      this.field("Wave ID", this.textInput(wave.id, (v) => {
        if (!v) return;
        this.mutate((d) => { d.threatWaves = (d.threatWaves ?? []).map((t) => t.id === wave.id ? { ...t, id: v } : t); });
        this.selection = { kind: "threat", id: v };
      })),
      this.field("Threat Weapon", this.selectInput(wave.threatId, SCENARIO_THREAT_IDS, (v) => {
        const locked = SCENARIO_IN_FLIGHT_ONLY_THREAT_IDS.includes(v);
        updateWave({
          threatId: v,
          altitude: defaultThreatAltitude(v),
          source: locked ? "in-flight" : wave.source,
          sourcePlatformId: locked ? undefined : wave.sourcePlatformId,
        });
      })),
      this.field("Side", this.selectInput(wave.side, ["red", "blue"], (v) => updateWave({ side: v as "blue" | "red" }))),
      this.field("Source", this.selectInput(inFlightOnly ? "in-flight" : wave.source, inFlightOnly ? ["in-flight"] : ["in-flight", "surface-platform"], (v) => {
        updateWave({ source: v as "in-flight" | "surface-platform", sourcePlatformId: v === "surface-platform" ? (wave.sourcePlatformId ?? shipIds[0]) : undefined });
      })),
    );
    const specialNote = SPECIAL_THREAT_NOTES[wave.threatId];
    if (specialNote) {
      this.inspectorEl.append(el("div", { class: "ed-hint", style: "color:#67e8f9;border:1px solid rgba(103,232,249,0.32);background:rgba(12,48,60,0.45);padding:6px 8px;border-radius:4px;" }, specialNote));
    }
    if (inFlightOnly) {
      this.inspectorEl.append(el("div", { class: "ed-warn" }, "⚠ This weapon supports in-flight waves only (no physical launcher)."));
    }
    if (!inFlightOnly && wave.source === "surface-platform") {
      this.inspectorEl.append(this.field("Source Ship", this.selectInput(wave.sourcePlatformId ?? "", ["", ...shipIds], (v) => updateWave({ sourcePlatformId: v || undefined }))));
    }
    const r2 = el("div", { class: "ed-row-2" });
    r2.append(
      this.field("Count", this.numInput(wave.count, (v) => updateWave({ count: Math.max(1, Math.min(48, Math.round(v))) }))),
      this.field("Interval (s)", this.numInput(wave.intervalSeconds, (v) => updateWave({ intervalSeconds: Math.max(0, v) }))),
    );
    const r3 = el("div", { class: "ed-row-2" });
    r3.append(
      this.field("First Launch (s)", this.numInput(wave.firstLaunchAt, (v) => updateWave({ firstLaunchAt: Math.max(0, v) }))),
      this.field("Spread", this.numInput(wave.spread, (v) => updateWave({ spread: Math.max(0, v) }))),
    );
    this.inspectorEl.append(r2, r3, this.field("Altitude", this.numInput(wave.altitude, (v) => updateWave({ altitude: Math.max(0, v) }), "0.2")));
    const defWrap = el("label", { class: "ed-check" });
    const defCb = el("input", { type: "checkbox" });
    defCb.checked = Boolean(wave.deferred);
    defCb.onchange = () => updateWave({ deferred: defCb.checked });
    defWrap.append(defCb, document.createTextNode("Deferred (Trigger Activated)"));
    this.inspectorEl.append(defWrap);
  }

  private renderZoneInspector(zone: ScenarioZoneDefinition): void {
    const updateZone = (patch: Partial<ScenarioZoneDefinition>) => {
      this.mutate((d) => { d.zones = d.zones.map((z) => z.id === zone.id ? { ...z, ...patch } : z); });
    };
    const head = el("div", { class: "ed-card-head" });
    head.append(el("strong", {}, `ZONE / ${zone.id}`), el("div", { class: "ed-spacer" }));
    const dupBtn = el("button", { class: "ed-btn" }, this.L.dup);
    dupBtn.onclick = () => this.duplicateSelection();
    const delBtn = el("button", { class: "ed-btn danger" }, this.L.del);
    delBtn.onclick = () => this.deleteSelection();
    head.append(dupBtn, delBtn);
    this.inspectorEl.append(head);

    this.inspectorEl.append(
      this.field("Zone ID", this.textInput(zone.id, (v) => {
        if (!v) return;
        this.mutate((d) => { d.zones = d.zones.map((z) => z.id === zone.id ? { ...z, id: v } : z); });
        this.selection = { kind: "zone", id: v };
      })),
      this.field("Kind", this.selectInput(zone.kind, ZONE_KINDS, (v) => {
        const nextKind = v as ScenarioZoneDefinition["kind"];
        updateZone({
          kind: nextKind,
          weather: nextKind === "weather-front"
            ? (zone.weather ?? { intensity: 0.6, visibilityKm: 6, radarAttenuation: 0.25, measurementNoise: 0.2, turbulence: 0.3, cloudBase: 10, cloudTop: 120 })
            : undefined,
        });
      })),
      this.field("Radius", this.numInput(zone.radius, (v) => updateZone({ radius: Math.max(5, v) }))),
      this.field("Side", this.selectInput(zone.side ?? "", ["", "blue", "red", "neutral"], (v) => updateZone({ side: (v || undefined) as ScenarioSide | undefined }))),
    );
    const visWrap = el("label", { class: "ed-check" });
    const visCb = el("input", { type: "checkbox" });
    visCb.checked = zone.visibleInBriefing !== false;
    visCb.onchange = () => updateZone({ visibleInBriefing: visCb.checked });
    visWrap.append(visCb, document.createTextNode("Visible in Briefing"));
    this.inspectorEl.append(visWrap);

    if (zone.kind === "weather-front") {
      const w = zone.weather ?? { intensity: 0.6, visibilityKm: 6, radarAttenuation: 0.25, measurementNoise: 0.2, turbulence: 0.3, cloudBase: 10, cloudTop: 120 };
      const card = el("div", { class: "ed-subcard" });
      const g1 = el("div", { class: "ed-row-2" });
      g1.append(
        this.field("Intensity", this.numInput(w.intensity, (v) => updateZone({ weather: { ...w, intensity: Math.max(0, Math.min(1, v)) } }), "0.05")),
        this.field("Visibility (km)", this.numInput(w.visibilityKm, (v) => updateZone({ weather: { ...w, visibilityKm: Math.max(0.5, v) } }), "0.5")),
        this.field("Radar Atten", this.numInput(w.radarAttenuation, (v) => updateZone({ weather: { ...w, radarAttenuation: Math.max(0, Math.min(1, v)) } }), "0.05")),
        this.field("Noise", this.numInput(w.measurementNoise, (v) => updateZone({ weather: { ...w, measurementNoise: Math.max(0, Math.min(1, v)) } }), "0.05")),
        this.field("Turbulence", this.numInput(w.turbulence, (v) => updateZone({ weather: { ...w, turbulence: Math.max(0, Math.min(1, v)) } }), "0.05")),
        this.field("Cloud Base", this.numInput(w.cloudBase, (v) => updateZone({ weather: { ...w, cloudBase: Math.max(0, v) } }))),
        this.field("Cloud Top", this.numInput(w.cloudTop, (v) => updateZone({ weather: { ...w, cloudTop: Math.max(w.cloudBase + 1, v) } }))),
      );
      card.append(g1);
      this.inspectorEl.append(this.field("Weather Front", card));
    }

    const mv = zone.motion;
    const mvCard = el("div", { class: "ed-subcard" });
    const mvEn = el("label", { class: "ed-check" });
    const mvCb = el("input", { type: "checkbox" });
    mvCb.checked = Boolean(mv);
    mvCb.onchange = () => updateZone({ motion: mvCb.checked ? { velocity: [1, 0, 0] } : undefined });
    mvEn.append(mvCb, document.createTextNode("Enable Motion"));
    mvCard.append(mvEn);
    if (mv) {
      const vr = el("div", { class: "ed-row-3" });
      vr.append(
        this.field("VX", this.numInput(mv.velocity[0], (v) => updateZone({ motion: { ...mv, velocity: [v, mv.velocity[1], mv.velocity[2]] } }), "0.1")),
        this.field("VY", this.numInput(mv.velocity[1], (v) => updateZone({ motion: { ...mv, velocity: [mv.velocity[0], v, mv.velocity[2]] } }), "0.1")),
        this.field("VZ", this.numInput(mv.velocity[2], (v) => updateZone({ motion: { ...mv, velocity: [mv.velocity[0], mv.velocity[1], v] } }), "0.1")),
      );
      mvCard.append(vr);
    }
    this.inspectorEl.append(this.field("Zone Motion", mvCard));
  }

  private renderRouteInspector(route: ScenarioRouteDefinition): void {
    const updateRoute = (patch: Partial<ScenarioRouteDefinition>) => {
      this.mutate((d) => { d.routes = d.routes.map((r) => r.id === route.id ? { ...r, ...patch } : r); });
    };
    const head = el("div", { class: "ed-card-head" });
    head.append(el("strong", {}, `ROUTE / ${route.id}`), el("div", { class: "ed-spacer" }));
    const delBtn = el("button", { class: "ed-btn danger" }, this.L.del);
    delBtn.onclick = () => this.deleteSelection();
    head.append(delBtn);
    this.inspectorEl.append(head);

    this.inspectorEl.append(
      this.field("Route ID", this.textInput(route.id, (v) => {
        if (!v) return;
        this.mutate((d) => { d.routes = d.routes.map((r) => r.id === route.id ? { ...r, id: v } : r); });
        this.selection = { kind: "route", id: v };
      })),
      this.field("Kind", this.selectInput(route.kind, ROUTE_KINDS, (v) => updateRoute({ kind: v as ScenarioRouteDefinition["kind"] }))),
    );
    const loopWrap = el("label", { class: "ed-check" });
    const loopCb = el("input", { type: "checkbox" });
    loopCb.checked = Boolean(route.loop);
    loopCb.onchange = () => updateRoute({ loop: loopCb.checked });
    loopWrap.append(loopCb, document.createTextNode("Loop Route"));
    const appendBtn = el("button", { class: "ed-btn primary" }, `╱ ${this.L.addWaypoint} (Click Map)`);
    appendBtn.onclick = () => {
      this.activeRouteId = route.id;
      this.tool = "draw-route";
      this.renderToolbar();
      this.renderPresetBar();
    };
    this.inspectorEl.append(loopWrap, appendBtn, el("div", { class: "ed-hint" }, "Tip: Click yellow '+' midpoint handles on the map to insert a waypoint."), el("div", { class: "ed-section-label" }, `Waypoints (${route.points.length})`));
    route.points.forEach((p, idx) => {
      const card = el("div", { class: "ed-subcard" });
      const top = el("div", { class: "ed-row-3" });
      top.append(
        this.numInput(p.position[0], (v) => updateRoute({ points: route.points.map((pt, i) => i === idx ? { ...pt, position: [v, pt.position[1], pt.position[2]] } : pt) })),
        this.numInput(p.position[2], (v) => updateRoute({ points: route.points.map((pt, i) => i === idx ? { ...pt, position: [pt.position[0], pt.position[1], v] } : pt) })),
        el("button", { class: "ed-btn danger" }, "×"),
      );
      (top.lastChild as HTMLButtonElement).onclick = () => {
        if (route.points.length <= 1) return;
        updateRoute({ points: route.points.filter((_, i) => i !== idx) });
      };
      const opt = el("div", { class: "ed-row-2" });
      const spInp = this.numInput(p.speed ?? 0, (v) => updateRoute({ points: route.points.map((pt, i) => i === idx ? { ...pt, speed: v > 0 ? v : undefined } : pt) }), "0.5");
      spInp.title = "Speed (0=inherit)";
      const alInp = this.numInput(p.altitude ?? 0, (v) => updateRoute({ points: route.points.map((pt, i) => i === idx ? { ...pt, altitude: v > 0 ? v : undefined } : pt) }));
      alInp.title = "Altitude (0=inherit)";
      opt.append(this.field("Speed", spInp), this.field("Altitude", alInp));
      card.append(el("span", { class: "ed-hint" }, `WP ${idx + 1} (X / Z)`), top, opt);
      this.inspectorEl.append(card);
    });
  }

  private renderDrawer(): void {
    const L = this.L;
    this.drawerEl.className = `ed-drawer${this.drawerCollapsed ? " collapsed" : ""}`;
    this.drawerEl.innerHTML = "";
    const tabs = el("div", { class: "ed-drawer-tabs" });
    const validation = validateScenarioDocument(this.doc);
    const tabList: [DrawerTab, string][] = [
      ["triggers", `${L.triggers} (${(this.doc.triggers ?? []).length})`],
      ["objectives", `${L.objectives} (${this.doc.objectives.length})`],
      ["strikeWaves", `${L.strikeWaves} (${(this.doc.strikeWaves ?? []).length})`],
      ["timeline", `${L.timeline} (${this.doc.timeline.length})`],
      ["guidance", `${L.guidance} (${this.doc.guidance.cues.length})`],
      ["commands", `${L.commands} (${(this.doc.commandMessages ?? []).length})`],
      ["briefing", L.briefing],
      ["validation", `${L.validation} (${validation.issues.length})`],
      ["quickSim", L.quickSim],
      ["json", L.json],
    ];
    for (const [id, label] of tabList) {
      const btn = el("button", { class: `ed-tab${this.drawerTab === id ? " active" : ""}` }, label);
      btn.onclick = () => {
        this.drawerTab = id;
        this.drawerCollapsed = false;
        this.renderDrawer();
      };
      tabs.append(btn);
    }
    tabs.append(el("div", { class: "ed-spacer" }));
    const toggle = el("button", { class: "ed-tab" }, this.drawerCollapsed ? "▲" : "▼");
    toggle.onclick = () => { this.drawerCollapsed = !this.drawerCollapsed; this.renderDrawer(); };
    tabs.append(toggle);

    const body = el("div", { class: "ed-drawer-body" });
    this.drawerEl.append(tabs, body);
    if (this.drawerCollapsed) return;

    if (this.drawerTab === "triggers") this.renderTriggersTab(body);
    else if (this.drawerTab === "objectives") this.renderObjectivesTab(body);
    else if (this.drawerTab === "strikeWaves") this.renderStrikeWavesTab(body);
    else if (this.drawerTab === "timeline") this.renderTimelineTab(body);
    else if (this.drawerTab === "guidance") this.renderGuidanceTab(body);
    else if (this.drawerTab === "commands") this.renderCommandsTab(body);
    else if (this.drawerTab === "briefing") this.renderBriefingTab(body);
    else if (this.drawerTab === "validation") this.renderValidationTab(body);
    else if (this.drawerTab === "quickSim") this.renderQuickSimTab(body);
    else if (this.drawerTab === "json") this.renderJsonTab(body);
  }

  private renderTriggersTab(container: HTMLElement): void {
    const addBtn = el("button", { class: "ed-btn primary", style: "margin-bottom:8px;" }, this.L.addTrigger);
    addBtn.onclick = () => {
      const ids = new Set((this.doc.triggers ?? []).map((t) => t.id));
      const id = makeUniqueId(ids, "trg");
      const trig: ScenarioTriggerDefinition = {
        id,
        name: "New Trigger",
        kind: "once",
        enabled: true,
        conditions: [{ type: "time", at: 60 }],
        actions: [{ type: "guidance-cue", title: "Trigger Fired", message: "Declarative mission event activated.", level: "critical", category: "mission" }],
      };
      this.mutate((d) => { d.triggers = [...(d.triggers ?? []), trig]; });
      this.renderDrawer();
    };
    container.append(addBtn);

    const entityIds = this.doc.forces.map((f) => f.id);
    const zoneIds = this.doc.zones.map((z) => z.id);
    const objIds = this.doc.objectives.map((o) => o.id);
    const waveIds = (this.doc.threatWaves ?? []).map((w) => w.id);
    const cmdIds = (this.doc.commandMessages ?? []).map((m) => m.id);
    const updateTrigger = (id: string, fn: (t: ScenarioTriggerDefinition) => ScenarioTriggerDefinition) => {
      this.mutate((d) => { d.triggers = (d.triggers ?? []).map((t) => t.id === id ? fn(t) : t); });
    };
    const inlineRowStyle = "display:flex;flex-wrap:wrap;gap:5px;align-items:center;padding:4px 6px;border-radius:3px;background:rgba(5,11,16,0.55);border:1px solid rgba(94,234,212,0.14);";

    const list = el("div", { class: "ed-list" });
    for (const trg of this.doc.triggers ?? []) {
      const card = el("div", { class: "ed-card" });
      const head = el("div", { class: "ed-card-head" });
      const enWrap = el("label", { class: "ed-check", title: "Enabled" });
      const enCb = el("input", { type: "checkbox" });
      enCb.checked = trg.enabled !== false;
      enCb.onchange = () => updateTrigger(trg.id, (t) => ({ ...t, enabled: enCb.checked }));
      enWrap.append(enCb);
      const kindSel = this.selectInput(trg.kind, ["mission-start", "once", "repetitive"], (v) => {
        updateTrigger(trg.id, (t) => ({ ...t, kind: v as ScenarioTriggerKind }));
        this.renderDrawer();
      });
      kindSel.style.width = "122px";
      const nameInp = this.textInput(trg.name ?? trg.id, (v) => updateTrigger(trg.id, (t) => ({ ...t, name: v })));
      nameInp.style.width = "160px";
      const cdInp = this.numInput(trg.cooldownSeconds ?? 0, (v) => updateTrigger(trg.id, (t) => ({ ...t, cooldownSeconds: v > 0 ? v : undefined })));
      cdInp.style.width = "58px";
      const delBtn = el("button", { class: "ed-btn danger" }, "×");
      delBtn.onclick = () => { this.mutate((d) => { d.triggers = (d.triggers ?? []).filter((t) => t.id !== trg.id); }); this.renderDrawer(); };
      head.append(enWrap, el("strong", {}, trg.id), nameInp, kindSel);
      if (trg.kind === "repetitive") head.append(el("span", { class: "ed-hint" }, "cd(s):"), cdInp);
      head.append(el("div", { class: "ed-spacer" }), delBtn);

      const condSection = el("div", { style: "display:flex;flex-direction:column;gap:4px;" });
      const condHeader = el("div", { style: "display:flex;align-items:center;gap:6px;" });
      condHeader.append(el("span", { class: "ed-hint", style: "color:#5eead4;font-weight:700;" }, "IF (AND):"));
      const addCondSel = el("select", { class: "ed-select", style: "width:auto;" });
      addCondSel.append(el("option", { value: "" }, this.L.addCond));
      for (const ct of ["time", "flag", "unit-in-zone", "space-weather-phase", "weapon-launch", "confirmed-track", "objective-state", "platform-lost-comms", "network-state", "inactivity"]) {
        addCondSel.append(el("option", { value: ct }, ct));
      }
      addCondSel.onchange = () => {
        if (!addCondSel.value) return;
        const firstEntity = entityIds[0] ?? "";
        const firstZone = zoneIds[0] ?? "";
        const firstObj = objIds[0] ?? "";
        let cond: ScenarioTriggerCondition;
        switch (addCondSel.value) {
          case "flag": cond = { type: "flag", flag: "phase_1", op: "truthy" }; break;
          case "unit-in-zone": cond = { type: "unit-in-zone", unitId: firstEntity, zoneId: firstZone, mode: "inside" }; break;
          case "space-weather-phase": cond = { type: "space-weather-phase", phase: "solar-flare" }; break;
          case "weapon-launch": cond = { type: "weapon-launch", side: "blue" }; break;
          case "confirmed-track": cond = { type: "confirmed-track", side: "blue", classification: "missile" }; break;
          case "objective-state": cond = { type: "objective-state", objectiveId: firstObj, state: "complete" }; break;
          case "platform-lost-comms": cond = { type: "platform-lost-comms", platformId: firstEntity }; break;
          case "network-state": cond = { type: "network-state", side: "blue", state: "degraded" }; break;
          case "inactivity": cond = { type: "inactivity", seconds: 30 }; break;
          default: cond = { type: "time", at: 120 };
        }
        updateTrigger(trg.id, (t) => ({ ...t, conditions: [...t.conditions, cond] }));
        this.renderDrawer();
      };
      condHeader.append(addCondSel);
      condSection.append(condHeader);

      trg.conditions.forEach((cond, ci) => {
        const row = el("div", { style: inlineRowStyle });
        const patchCond = (next: ScenarioTriggerCondition) => updateTrigger(trg.id, (t) => ({ ...t, conditions: t.conditions.map((c, i) => i === ci ? next : c) }));
        row.append(el("span", { class: "ed-badge ok" }, cond.type));
        if (cond.type === "time") {
          const inp = this.numInput(cond.at, (v) => patchCond({ ...cond, at: Math.max(0, v) }));
          inp.style.width = "74px";
          row.append(el("span", { class: "ed-hint" }, "t ≥"), inp, el("span", { class: "ed-hint" }, "s"));
        } else if (cond.type === "inactivity") {
          const inp = this.numInput(cond.seconds, (v) => patchCond({ ...cond, seconds: Math.max(1, v) }));
          inp.style.width = "74px";
          row.append(inp, el("span", { class: "ed-hint" }, "s"));
        } else if (cond.type === "flag") {
          const fInp = this.textInput(cond.flag, (v) => patchCond({ ...cond, flag: v }));
          fInp.style.width = "100px";
          const opSel = this.selectInput(cond.op, ["truthy", "falsy", "equals", "gte", "lte"], (v) => { patchCond({ ...cond, op: v as typeof cond.op }); this.renderDrawer(); });
          opSel.style.width = "82px";
          row.append(fInp, opSel);
          if (cond.op === "equals" || cond.op === "gte" || cond.op === "lte") {
            const vInp = this.numInput(cond.value ?? 1, (v) => patchCond({ ...cond, value: v }));
            vInp.style.width = "62px";
            row.append(vInp);
          }
        } else if (cond.type === "unit-in-zone") {
          const uSel = this.selectInput(cond.unitId, entityIds.length ? entityIds : [cond.unitId], (v) => patchCond({ ...cond, unitId: v }));
          const mSel = this.selectInput(cond.mode, ["inside", "outside"], (v) => patchCond({ ...cond, mode: v as "inside" | "outside" }));
          const zSel = this.selectInput(cond.zoneId, zoneIds.length ? zoneIds : [cond.zoneId || ""], (v) => patchCond({ ...cond, zoneId: v }));
          uSel.style.width = "120px"; mSel.style.width = "82px"; zSel.style.width = "115px";
          row.append(uSel, mSel, zSel);
        } else if (cond.type === "space-weather-phase") {
          const pSel = this.selectInput(cond.phase, WEATHER_PHASES, (v) => patchCond({ ...cond, phase: v }));
          pSel.style.width = "130px"; row.append(pSel);
        } else if (cond.type === "network-state") {
          const sSel = this.selectInput(cond.side, ["blue", "red", "neutral"], (v) => patchCond({ ...cond, side: v as ScenarioSide }));
          const stSel = this.selectInput(cond.state, ["degraded", "disconnected", "recovering"], (v) => patchCond({ ...cond, state: v as typeof cond.state }));
          sSel.style.width = "76px"; stSel.style.width = "112px"; row.append(sSel, stSel);
        } else if (cond.type === "confirmed-track") {
          const sSel = this.selectInput(cond.side, ["blue", "red", "neutral"], (v) => patchCond({ ...cond, side: v as ScenarioSide }));
          const cSel = this.selectInput(cond.classification, ["aircraft", "ship", "missile"], (v) => patchCond({ ...cond, classification: v as typeof cond.classification }));
          sSel.style.width = "76px"; cSel.style.width = "92px"; row.append(sSel, cSel);
        } else if (cond.type === "weapon-launch") {
          const sSel = this.selectInput(cond.side ?? "", ["", "blue", "red", "neutral"], (v) => patchCond({ ...cond, side: (v || undefined) as ScenarioSide | undefined }));
          const pSel = this.selectInput(cond.platformId ?? "", ["", ...entityIds], (v) => patchCond({ ...cond, platformId: v || undefined }));
          sSel.style.width = "76px"; pSel.style.width = "120px"; row.append(sSel, pSel);
        } else if (cond.type === "objective-state") {
          const oSel = this.selectInput(cond.objectiveId, objIds.length ? objIds : [cond.objectiveId || ""], (v) => patchCond({ ...cond, objectiveId: v }));
          const stSel = this.selectInput(cond.state, ["active", "complete", "failed"], (v) => patchCond({ ...cond, state: v as typeof cond.state }));
          oSel.style.width = "125px"; stSel.style.width = "90px"; row.append(oSel, stSel);
        } else if (cond.type === "platform-lost-comms") {
          const pSel = this.selectInput(cond.platformId, entityIds.length ? entityIds : [cond.platformId], (v) => patchCond({ ...cond, platformId: v }));
          pSel.style.width = "130px"; row.append(pSel);
        }
        const rmBtn = el("button", { class: "ed-btn danger", style: "padding:2px 6px;" }, "×");
        rmBtn.onclick = () => { updateTrigger(trg.id, (t) => ({ ...t, conditions: t.conditions.filter((_, i) => i !== ci) })); this.renderDrawer(); };
        row.append(el("div", { class: "ed-spacer" }), rmBtn);
        condSection.append(row);
      });

      const actSection = el("div", { style: "display:flex;flex-direction:column;gap:4px;" });
      const actHeader = el("div", { style: "display:flex;align-items:center;gap:6px;" });
      actHeader.append(el("span", { class: "ed-hint", style: "color:#fbbf24;font-weight:700;" }, "DO:"));
      const addActSel = el("select", { class: "ed-select", style: "width:auto;" });
      addActSel.append(el("option", { value: "" }, this.L.addAction));
      for (const at of ["flag", "guidance-cue", "objective-state", "command-message", "space-weather-phase", "comms-window", "unit-state", "activate-threat-wave"]) {
        addActSel.append(el("option", { value: at }, at));
      }
      addActSel.onchange = () => {
        if (!addActSel.value) return;
        let act: ScenarioTriggerAction;
        switch (addActSel.value) {
          case "flag": act = { type: "flag", flag: "phase_1", op: "set", value: 1 }; break;
          case "objective-state": act = { type: "objective-state", objectiveId: objIds[0] ?? "", state: "complete" }; break;
          case "command-message": act = { type: "command-message", commandMessageId: cmdIds[0] ?? "" }; break;
          case "space-weather-phase": act = { type: "space-weather-phase", phase: "degrading" }; break;
          case "comms-window": act = { type: "comms-window", strength: 0.7, durationSeconds: 60 }; break;
          case "unit-state": act = { type: "unit-state", unitId: entityIds[0] ?? "", radarState: "silent" }; break;
          case "activate-threat-wave": act = { type: "activate-threat-wave", waveId: waveIds[0] ?? "" }; break;
          default: act = { type: "guidance-cue", title: "Alert", message: "Situation update.", level: "critical", category: "combat" };
        }
        updateTrigger(trg.id, (t) => ({ ...t, actions: [...t.actions, act] }));
        this.renderDrawer();
      };
      actHeader.append(addActSel);
      actSection.append(actHeader);

      trg.actions.forEach((act, ai) => {
        const row = el("div", { style: inlineRowStyle });
        const patchAct = (next: ScenarioTriggerAction) => updateTrigger(trg.id, (t) => ({ ...t, actions: t.actions.map((a, i) => i === ai ? next : a) }));
        row.append(el("span", { class: "ed-badge", style: "border-color:#fbbf24;color:#fde68a;" }, act.type));
        if (act.type === "flag") {
          const fInp = this.textInput(act.flag, (v) => patchAct({ ...act, flag: v }));
          fInp.style.width = "100px";
          const opSel = this.selectInput(act.op, ["set", "inc", "clear"], (v) => { patchAct({ ...act, op: v as typeof act.op }); this.renderDrawer(); });
          opSel.style.width = "70px"; row.append(fInp, opSel);
          if (act.op !== "clear") {
            const vInp = this.numInput(act.value ?? 1, (v) => patchAct({ ...act, value: v }));
            vInp.style.width = "62px"; row.append(vInp);
          }
        } else if (act.type === "guidance-cue") {
          const tInp = this.textInput(act.title, (v) => patchAct({ ...act, title: v }));
          tInp.style.width = "128px";
          const mInp = this.textInput(act.message, (v) => patchAct({ ...act, message: v }));
          mInp.style.flex = "1 1 180px"; mInp.style.minWidth = "140px";
          const lvlSel = this.selectInput(act.level ?? "critical", ["full", "critical"], (v) => patchAct({ ...act, level: v as "full" | "critical" }));
          lvlSel.style.width = "92px"; row.append(tInp, mInp, lvlSel);
        } else if (act.type === "objective-state") {
          const oSel = this.selectInput(act.objectiveId, objIds.length ? objIds : [act.objectiveId || ""], (v) => patchAct({ ...act, objectiveId: v }));
          const stSel = this.selectInput(act.state, ["active", "complete", "failed"], (v) => patchAct({ ...act, state: v as typeof act.state }));
          oSel.style.width = "125px"; stSel.style.width = "90px"; row.append(oSel, stSel);
        } else if (act.type === "command-message") {
          const cSel = this.selectInput(act.commandMessageId, cmdIds.length ? cmdIds : [act.commandMessageId || ""], (v) => patchAct({ ...act, commandMessageId: v }));
          cSel.style.width = "140px"; row.append(cSel);
        } else if (act.type === "space-weather-phase") {
          const pSel = this.selectInput(act.phase, WEATHER_PHASES, (v) => patchAct({ ...act, phase: v }));
          pSel.style.width = "130px"; row.append(pSel);
        } else if (act.type === "comms-window") {
          const sInp = this.numInput(act.strength, (v) => patchAct({ ...act, strength: Math.max(0.05, Math.min(1, v)) }), "0.1");
          const dInp = this.numInput(act.durationSeconds, (v) => patchAct({ ...act, durationSeconds: Math.max(1, v) }));
          sInp.style.width = "62px"; dInp.style.width = "68px";
          row.append(el("span", { class: "ed-hint" }, "str:"), sInp, el("span", { class: "ed-hint" }, "dur(s):"), dInp);
        } else if (act.type === "unit-state") {
          const uSel = this.selectInput(act.unitId, entityIds.length ? entityIds : [act.unitId || ""], (v) => patchAct({ ...act, unitId: v }));
          const rSel = this.selectInput(act.radarState ?? "", ["", "active", "silent"], (v) => patchAct({ ...act, radarState: (v || undefined) as "active" | "silent" | undefined }));
          const eSel = this.selectInput(act.ecmEnabled === undefined ? "" : String(act.ecmEnabled), ["", "true", "false"], (v) => patchAct({ ...act, ecmEnabled: v === "" ? undefined : v === "true" }));
          uSel.style.width = "120px"; rSel.style.width = "76px"; eSel.style.width = "68px";
          row.append(uSel, el("span", { class: "ed-hint" }, "radar:"), rSel, el("span", { class: "ed-hint" }, "ecm:"), eSel);
        } else if (act.type === "activate-threat-wave") {
          const wSel = this.selectInput(act.waveId, waveIds.length ? waveIds : [act.waveId || ""], (v) => patchAct({ ...act, waveId: v }));
          wSel.style.width = "140px"; row.append(wSel);
        }
        const rmBtn = el("button", { class: "ed-btn danger", style: "padding:2px 6px;" }, "×");
        rmBtn.onclick = () => { updateTrigger(trg.id, (t) => ({ ...t, actions: t.actions.filter((_, i) => i !== ai) })); this.renderDrawer(); };
        row.append(el("div", { class: "ed-spacer" }), rmBtn);
        actSection.append(row);
      });

      card.append(head, condSection, actSection);
      list.append(card);
    }
    container.append(list);
  }

  private renderChipMultiSelect(allIds: readonly string[], selected: readonly string[], onChange: (next: string[]) => void): HTMLElement {
    const grid = el("div", { class: "ed-chip-grid" });
    const set = new Set(selected);
    for (const id of allIds) {
      const checked = set.has(id);
      const lbl = el("label", { class: `ed-chip-toggle${checked ? " checked" : ""}` });
      const cb = el("input", { type: "checkbox" });
      cb.checked = checked;
      cb.onchange = () => {
        const next = cb.checked ? [...new Set([...selected, id])] : selected.filter((x) => x !== id);
        onChange(next);
        this.renderDrawer();
      };
      lbl.append(cb, document.createTextNode(id));
      grid.append(lbl);
    }
    return grid;
  }

  private renderObjectivesTab(container: HTMLElement): void {
    const addBtn = el("button", { class: "ed-btn primary", style: "margin-bottom:8px;" }, this.L.addObj);
    addBtn.onclick = () => {
      const ids = new Set(this.doc.objectives.map((o) => o.id));
      const nonNeutral = this.doc.forces.find((f) => f.side !== "neutral");
      const obj: ScenarioObjectiveDefinition = {
        id: makeUniqueId(ids, "obj"),
        side: "blue",
        title: "New Objective",
        description: "Describe the mission objective.",
        kind: "protect",
        targetIds: nonNeutral ? [nonNeutral.id] : [],
      };
      this.mutate((d) => { d.objectives = [...d.objectives, obj]; });
      this.renderDrawer();
    };
    container.append(addBtn);
    const combatIds = this.doc.forces.filter((f) => f.side !== "neutral").map((f) => f.id);
    const list = el("div", { class: "ed-list" });
    for (const obj of this.doc.objectives) {
      const patch = (p: Partial<ScenarioObjectiveDefinition>) => this.mutate((d) => { d.objectives = d.objectives.map((o) => o.id === obj.id ? { ...o, ...p } : o); });
      const card = el("div", { class: "ed-card" });
      const head = el("div", { class: "ed-card-head" });
      const sideSel = this.selectInput(obj.side, ["blue", "red", "neutral"], (v) => patch({ side: v as ScenarioSide }));
      sideSel.style.width = "76px";
      const kindSel = this.selectInput(obj.kind, OBJECTIVE_KINDS, (v) => {
        const nextKind = v as ScenarioObjectiveDefinition["kind"];
        // R11: Supply sensible default requiredSpaceWeatherPhases when switching to observe.
        if (nextKind === "observe" && !obj.criteria?.requiredSpaceWeatherPhases?.length) {
          patch({ kind: nextKind, criteria: { ...obj.criteria, requiredSpaceWeatherPhases: ["total-blackout"] } });
        } else {
          patch({ kind: nextKind });
        }
        this.renderDrawer();
      });
      kindSel.style.width = "96px";
      const titleInp = this.textInput(obj.title, (v) => patch({ title: v }));
      titleInp.style.width = "180px";
      const optLbl = el("label", { class: "ed-check" });
      const optCb = el("input", { type: "checkbox" });
      optCb.checked = Boolean(obj.optional);
      optCb.onchange = () => patch({ optional: optCb.checked });
      optLbl.append(optCb, document.createTextNode("Optional"));
      const delBtn = el("button", { class: "ed-btn danger" }, "×");
      delBtn.onclick = () => { this.mutate((d) => { d.objectives = d.objectives.filter((o) => o.id !== obj.id); }); this.renderDrawer(); };
      head.append(el("strong", {}, obj.id), sideSel, kindSel, titleInp, optLbl, el("div", { class: "ed-spacer" }), delBtn);
      const descInp = this.textInput(obj.description, (v) => patch({ description: v }));
      descInp.style.width = "100%";
      card.append(head, descInp, this.renderChipMultiSelect(combatIds, obj.targetIds, (next) => patch({ targetIds: next })));
      if (obj.kind === "observe") {
        const phases = ["quiet", "warning", "solar-flare", "degrading", "total-blackout", "intermittent", "recovery"];
        card.append(
          el("span", { class: "ed-hint" }, getLanguage() === "zh-CN" ? "必需空间天气阶段:" : "Required Space Weather Phases:"),
          this.renderChipMultiSelect(phases, obj.criteria?.requiredSpaceWeatherPhases ?? [], (next) => {
            patch({ criteria: { ...obj.criteria, requiredSpaceWeatherPhases: next } });
          }),
        );
      }
      list.append(card);
    }
    container.append(list);
  }

  private renderStrikeWavesTab(container: HTMLElement): void {
    const addBtn = el("button", { class: "ed-btn primary", style: "margin-bottom:8px;" }, this.L.addStrike);
    addBtn.onclick = () => {
      const ids = new Set((this.doc.strikeWaves ?? []).map((w) => w.id));
      const shooter =
        this.doc.forces.find((f) => f.kind === "air-formation" && !f.strikeWaveId)?.id ??
        this.doc.forces.find((f) => f.kind === "air-formation")?.id;
      const shooterSide = (this.doc.forces.find((f) => f.id === shooter)?.side === "blue" ? "blue" : "red") as "red" | "blue";
      const target = this.doc.forces.find((f) => f.kind === "ship")?.id;
      const waveId = makeUniqueId(ids, "strike");
      const sw: ScenarioStrikeWaveDefinition = {
        id: waveId,
        side: shooterSide,
        shooterFormationIds: [],
        targetCandidates: target ? [target] : [],
        plannedLaunchWindow: [60, 180],
        minimumShooters: 1,
        maximumShooters: 2,
        maximumWeaponsPerTarget: 2,
      };
      // E12: Automatically bind shooter formation bidirectionally and remove from any prior wave.
      this.mutate((d) => {
        d.strikeWaves = [...(d.strikeWaves ?? []), sw];
        if (shooter) {
          this.setStrikeWaveShooters(d, waveId, [shooter]);
        }
      });
      this.renderDrawer();
    };
    container.append(addBtn);
    const airIds = this.doc.forces.filter((f) => f.kind === "air-formation").map((f) => f.id);
    const allIds = this.doc.forces.map((f) => f.id);
    const list = el("div", { class: "ed-list" });
    for (const sw of this.doc.strikeWaves ?? []) {
      const patch = (p: Partial<ScenarioStrikeWaveDefinition>) => this.mutate((d) => {
        d.strikeWaves = (d.strikeWaves ?? []).map((x) => x.id === sw.id ? { ...x, ...p } : x);
        // E12: Keep force.strikeWaveId & prior waves synchronized whenever shooterFormationIds changes.
        if (p.shooterFormationIds) {
          this.setStrikeWaveShooters(d, sw.id, p.shooterFormationIds);
        }
      });
      const card = el("div", { class: "ed-card" });
      const head = el("div", { class: "ed-card-head" });
      const sideSel = this.selectInput(sw.side, ["red", "blue"], (v) => patch({ side: v as "red" | "blue" }));
      sideSel.style.width = "70px";
      const w0 = this.numInput(sw.plannedLaunchWindow[0], (v) => patch({ plannedLaunchWindow: [Math.max(0, v), sw.plannedLaunchWindow[1]] }));
      const w1 = this.numInput(sw.plannedLaunchWindow[1], (v) => patch({ plannedLaunchWindow: [sw.plannedLaunchWindow[0], Math.max(sw.plannedLaunchWindow[0], v)] }));
      w0.style.width = "60px"; w1.style.width = "60px";
      const minS = this.numInput(sw.minimumShooters, (v) => patch({ minimumShooters: Math.max(1, Math.round(v)) }));
      const maxS = this.numInput(sw.maximumShooters, (v) => patch({ maximumShooters: Math.max(sw.minimumShooters, Math.round(v)) }));
      const maxW = this.numInput(sw.maximumWeaponsPerTarget, (v) => patch({ maximumWeaponsPerTarget: Math.max(1, Math.round(v)) }));
      minS.style.width = "46px"; maxS.style.width = "46px"; maxW.style.width = "46px";
      const delBtn = el("button", { class: "ed-btn danger" }, "×");
      delBtn.onclick = () => {
        this.mutate((d) => {
          d.strikeWaves = (d.strikeWaves ?? []).filter((x) => x.id !== sw.id);
          d.forces = d.forces.map((f) => {
            if (f.kind === "air-formation" && f.strikeWaveId === sw.id) {
              const next = { ...f };
              delete next.strikeWaveId;
              return next;
            }
            return f;
          });
        });
        this.renderDrawer();
      };
      head.append(el("strong", {}, sw.id), sideSel, el("span", { class: "ed-hint" }, "Win(s):"), w0, w1, el("span", { class: "ed-hint" }, "Shooters:"), minS, maxS, el("span", { class: "ed-hint" }, "Wpn/Tgt:"), maxW, el("div", { class: "ed-spacer" }), delBtn);
      card.append(
        head,
        el("span", { class: "ed-hint" }, "Shooters:"),
        this.renderChipMultiSelect(airIds, sw.shooterFormationIds, (next) => patch({ shooterFormationIds: next })),
        el("span", { class: "ed-hint" }, "Targets:"),
        this.renderChipMultiSelect(allIds, sw.targetCandidates, (next) => patch({ targetCandidates: next })),
      );
      list.append(card);
    }
    container.append(list);
  }

  private renderTimelineTab(container: HTMLElement): void {
    const addBtn = el("button", { class: "ed-btn primary", style: "margin-bottom:8px;" }, this.L.addEvent);
    addBtn.onclick = () => {
      const ids = new Set(this.doc.timeline.map((e) => e.id));
      const ev: ScenarioTimelineEvent = { id: makeUniqueId(ids, "evt"), at: 60, type: "space-weather-phase", value: "warning" };
      this.mutate((d) => { d.timeline = [...d.timeline, ev]; });
      this.renderDrawer();
    };
    container.append(addBtn);
    const objIds = this.doc.objectives.map((o) => o.id);
    const list = el("div", { class: "ed-list" });
    for (const ev of this.doc.timeline) {
      const patch = (p: Partial<ScenarioTimelineEvent>) => this.mutate((d) => { d.timeline = d.timeline.map((x) => x.id === ev.id ? { ...x, ...p } : x); });
      const row = el("div", { class: "ed-card-head ed-card", style: "flex-direction:row;" });
      const atInp = this.numInput(ev.at, (v) => patch({ at: Math.max(0, v) }));
      atInp.style.width = "68px";
      const typeSel = this.selectInput(ev.type, ["space-weather-phase", "comms-window", "objective", "guidance"], (v) => {
        const nextType = v as ScenarioTimelineEvent["type"];
        patch({
          type: nextType,
          value: nextType === "space-weather-phase" ? "warning" : nextType === "comms-window" ? "0.6" : nextType === "objective" ? (objIds[0] ?? "") : "Event note",
          duration: nextType === "comms-window" ? 30 : undefined,
        });
        this.renderDrawer();
      });
      typeSel.style.width = "145px";
      let valCtrl: HTMLElement;
      if (ev.type === "space-weather-phase") {
        valCtrl = this.selectInput(ev.value, WEATHER_PHASES, (v) => patch({ value: v }));
        valCtrl.style.width = "130px";
      } else if (ev.type === "objective") {
        valCtrl = this.selectInput(ev.value, objIds.length ? objIds : [ev.value], (v) => patch({ value: v }));
        valCtrl.style.width = "140px";
      } else {
        valCtrl = this.textInput(ev.value, (v) => patch({ value: v }));
        valCtrl.style.width = "160px";
      }
      row.append(el("strong", {}, ev.id), el("span", { class: "ed-hint" }, "t:"), atInp, typeSel, valCtrl);
      if (ev.type === "comms-window") {
        const durInp = this.numInput(ev.duration ?? 30, (v) => patch({ duration: Math.max(1, v) }));
        durInp.style.width = "62px";
        row.append(el("span", { class: "ed-hint" }, "dur:"), durInp);
      }
      const delBtn = el("button", { class: "ed-btn danger" }, "×");
      delBtn.onclick = () => { this.mutate((d) => { d.timeline = d.timeline.filter((x) => x.id !== ev.id); }); this.renderDrawer(); };
      row.append(el("div", { class: "ed-spacer" }), delBtn);
      list.append(row);
    }
    container.append(list);
  }

  private renderGuidanceTab(container: HTMLElement): void {
    const addBtn = el("button", { class: "ed-btn primary", style: "margin-bottom:8px;" }, this.L.addCue);
    addBtn.onclick = () => {
      const ids = new Set(this.doc.guidance.cues.map((c) => c.id));
      const cue: ScenarioGuidanceCue = {
        id: makeUniqueId(ids, "cue"),
        level: "full",
        trigger: { type: "time", at: 10 },
        title: "Guidance Cue",
        message: "Monitor your radar tracks and weapon authorization.",
        category: "mission",
        once: true,
      };
      this.mutate((d) => { d.guidance = { ...d.guidance, cues: [...d.guidance.cues, cue] }; });
      this.renderDrawer();
    };
    container.append(addBtn);
    const list = el("div", { class: "ed-list" });
    for (const cue of this.doc.guidance.cues) {
      const patch = (p: Partial<ScenarioGuidanceCue>) => this.mutate((d) => { d.guidance = { ...d.guidance, cues: d.guidance.cues.map((c) => c.id === cue.id ? { ...c, ...p } : c) }; });
      const card = el("div", { class: "ed-card" });
      const head = el("div", { class: "ed-card-head" });
      const lvlSel = this.selectInput(cue.level, ["full", "critical"], (v) => patch({ level: v as "full" | "critical" }));
      lvlSel.style.width = "88px";
      const catSel = this.selectInput(cue.category, ["mission", "sensor", "network", "weather", "combat"], (v) => patch({ category: v as ScenarioGuidanceCue["category"] }));
      catSel.style.width = "92px";
      const tTypeSel = this.selectInput(cue.trigger.type, ["time", "space-weather-phase", "weapon-launch", "confirmed-track", "objective-state", "inactivity"], (v) => {
        let trigger: GuidanceTrigger;
        if (v === "space-weather-phase") trigger = { type: "space-weather-phase", phase: "solar-flare" };
        else if (v === "weapon-launch") trigger = { type: "weapon-launch", side: "blue" };
        else if (v === "confirmed-track") trigger = { type: "confirmed-track", side: "blue", classification: "missile" };
        else if (v === "objective-state") trigger = { type: "objective-state", objectiveId: this.doc.objectives[0]?.id ?? "", state: "complete" };
        else if (v === "inactivity") trigger = { type: "inactivity", seconds: 30 };
        else trigger = { type: "time", at: 10 };
        patch({ trigger });
        this.renderDrawer();
      });
      tTypeSel.style.width = "140px";
      const delBtn = el("button", { class: "ed-btn danger" }, "×");
      delBtn.onclick = () => { this.mutate((d) => { d.guidance = { ...d.guidance, cues: d.guidance.cues.filter((c) => c.id !== cue.id) }; }); this.renderDrawer(); };
      head.append(el("strong", {}, cue.id), lvlSel, catSel, tTypeSel);
      if (cue.trigger.type === "time") {
        const atInp = this.numInput(cue.trigger.at, (v) => patch({ trigger: { type: "time", at: Math.max(0, v) } }));
        atInp.style.width = "60px"; head.append(el("span", { class: "ed-hint" }, "@"), atInp);
      }
      head.append(el("div", { class: "ed-spacer" }), delBtn);
      const r2 = el("div", { style: "display:flex;gap:6px;" });
      const titleInp = this.textInput(cue.title, (v) => patch({ title: v }));
      titleInp.style.width = "160px";
      const msgInp = this.textInput(cue.message, (v) => patch({ message: v }));
      msgInp.style.flex = "1";
      r2.append(titleInp, msgInp);
      card.append(head, r2);
      list.append(card);
    }
    container.append(list);
  }

  private renderCommandsTab(container: HTMLElement): void {
    const addBtn = el("button", { class: "ed-btn primary", style: "margin-bottom:8px;" }, this.L.addCmd);
    addBtn.onclick = () => {
      const ids = new Set((this.doc.commandMessages ?? []).map((m) => m.id));
      const sender = this.doc.forces[0]?.id ?? "";
      const recipient = this.doc.forces[1]?.id ?? sender;
      const msg: ScenarioCommandMessageDefinition = {
        id: makeUniqueId(ids, "cmd"),
        senderId: sender,
        recipientIds: recipient ? [recipient] : [],
        createdAt: 30,
        deliverAt: 35,
        expiresAt: 120,
        payloadType: "mission-update",
        action: "reassess-defense",
      };
      this.mutate((d) => { d.commandMessages = [...(d.commandMessages ?? []), msg]; });
      this.renderDrawer();
    };
    container.append(addBtn);
    const entityIds = this.doc.forces.map((f) => f.id);
    const list = el("div", { class: "ed-list" });
    for (const msg of this.doc.commandMessages ?? []) {
      const patch = (p: Partial<ScenarioCommandMessageDefinition>) => this.mutate((d) => { d.commandMessages = (d.commandMessages ?? []).map((m) => m.id === msg.id ? { ...m, ...p } : m); });
      const card = el("div", { class: "ed-card" });
      const head = el("div", { class: "ed-card-head" });
      const sSel = this.selectInput(msg.senderId, entityIds.length ? entityIds : [msg.senderId], (v) => patch({ senderId: v }));
      sSel.style.width = "120px";
      const pSel = this.selectInput(msg.payloadType, ["track-report", "mission-update", "sector-assignment", "status-report"], (v) => patch({ payloadType: v as ScenarioCommandMessageDefinition["payloadType"] }));
      pSel.style.width = "135px";
      const aSel = this.selectInput(msg.action, ["reassess-defense", "reintercept", "continue-or-abort-strike"], (v) => patch({ action: v as ScenarioCommandMessageDefinition["action"] }));
      aSel.style.width = "165px";
      const cAt = this.numInput(msg.createdAt, (v) => patch({ createdAt: Math.max(0, v) }));
      const dAt = this.numInput(msg.deliverAt, (v) => patch({ deliverAt: Math.max(msg.createdAt, v) }));
      const eAt = this.numInput(msg.expiresAt, (v) => patch({ expiresAt: Math.max(msg.deliverAt, v) }));
      cAt.style.width = "52px"; dAt.style.width = "52px"; eAt.style.width = "52px";
      const delBtn = el("button", { class: "ed-btn danger" }, "×");
      delBtn.onclick = () => { this.mutate((d) => { d.commandMessages = (d.commandMessages ?? []).filter((m) => m.id !== msg.id); }); this.renderDrawer(); };
      head.append(el("strong", {}, msg.id), sSel, pSel, aSel, el("span", { class: "ed-hint" }, "T:"), cAt, dAt, eAt, el("div", { class: "ed-spacer" }), delBtn);
      card.append(head, this.renderChipMultiSelect(entityIds, msg.recipientIds, (next) => patch({ recipientIds: next })));
      list.append(card);
    }
    container.append(list);
  }

  private renderBriefingTab(container: HTMLElement): void {
    const b = this.doc.guidance.briefing;
    const grid = el("div", { class: "ed-row-3" });
    const makeArea = (label: string, lines: readonly string[], key: "strategicBackground" | "blueMission" | "intelligenceEstimate" | "features" | "controls") => {
      const ta = el("textarea", { class: "ed-textarea", style: "min-height:80px;" });
      ta.value = lines.join("\n");
      ta.onchange = () => {
        const nextLines = ta.value.split("\n").map((s) => s.trim()).filter(Boolean);
        this.mutate((d) => {
          d.guidance = { ...d.guidance, briefing: { ...d.guidance.briefing, [key]: nextLines.length ? nextLines : ["TBD"] } };
        });
      };
      return this.field(label, ta);
    };
    grid.append(
      makeArea("Strategic Background", b.strategicBackground, "strategicBackground"),
      makeArea("Blue Mission", b.blueMission, "blueMission"),
      makeArea("Intelligence Estimate", b.intelligenceEstimate, "intelligenceEstimate"),
      makeArea("Features", b.features, "features"),
      makeArea("Controls", b.controls, "controls"),
    );
    container.append(grid);
  }

  private renderValidationTab(container: HTMLElement): void {
    const res = validateScenarioDocument(this.doc);
    if (res.valid) {
      container.innerHTML = `<div class="ed-badge ok">✓ All schema checks passed — ready to export or play in 3D simulation.</div>`;
      return;
    }
    const list = el("div", { class: "ed-list" });
    for (const issue of res.issues) {
      const row = el("div", { class: "ed-issue" });
      row.innerHTML = `<code>${escapeHtml(issue.path)}</code><span>${escapeHtml(issue.message)}</span>`;
      list.append(row);
    }
    container.append(list);
  }

  private runQuickSim(forceReloadWeights = false): void {
    // E07: Block Quick Sim when scenario fails validation.
    const validation = validateScenarioDocument(this.doc);
    if (!validation.valid) {
      this.toast(getLanguage() === "zh-CN" ? "请先修复校验问题再运行快速推演" : "Fix validation issues before running Quick Sim");
      this.drawerTab = "validation";
      this.renderDrawer();
      return;
    }
    // E04/E05: Cancel any previous run and capture an immutable snapshot bound to (slotId, docVersion).
    this.cancelQuickSim();
    const runId = this.quickSimRunId;
    const capturedSlot = this.slotId;
    const capturedVersion = this.docVersion;
    const docSnapshot = structuredClone(this.doc);
    this.quickSimRunning = true;
    this.renderDrawer();

    const worker = new Worker(new URL("./quick-sim-worker.ts", import.meta.url), { type: "module" });
    this.quickSimWorker = worker;
    worker.onmessage = (event: MessageEvent<QuickSimWorkerResponse>) => {
      const res = event.data;
      if (res.runId !== this.quickSimRunId) return; // E05: Discard stale run results.
      this.quickSimWorker?.terminate();
      this.quickSimWorker = null;
      this.quickSimRunning = false;
      this.quickSimBackend = res.backend;
      this.quickSimModelVersion = res.modelVersion;
      this.quickSimLoadError = res.loadError ?? null;
      if (res.ok && res.summaries) {
        this.quickSimResults = res.summaries;
        this.quickSimRunMeta = { slotId: capturedSlot, docVersion: capturedVersion };
      } else {
        this.quickSimResults = null;
        this.quickSimRunMeta = null;
        this.toast(`Quick Sim error: ${res.error ?? "unknown"}`);
      }
      if (this.drawerTab === "quickSim") this.renderDrawer();
    };
    worker.onerror = (err) => {
      if (runId !== this.quickSimRunId) return;
      this.quickSimWorker?.terminate();
      this.quickSimWorker = null;
      this.quickSimRunning = false;
      this.quickSimBackend = "heuristic-fallback";
      this.quickSimLoadError = err.message || "Worker execution error";
      if (this.drawerTab === "quickSim") this.renderDrawer();
    };
    const req: QuickSimWorkerRequest = {
      runId,
      docSnapshot,
      seeds: [101, 202, 303, 404, 505],
      modes: ["off", "tactical", "ruthless"],
      binUrl: new URL("./models/acommander-v1-f16.bin", window.location.href).href,
      metaUrl: new URL("./models/acommander-v1-meta.json", window.location.href).href,
      forceReloadWeights,
    };
    worker.postMessage(req);
  }

  private renderQuickSimTab(container: HTMLElement): void {
    const zh = getLanguage() === "zh-CN";
    const validation = validateScenarioDocument(this.doc);
    const isStale = Boolean(
      this.quickSimResults &&
      (!this.quickSimRunMeta ||
        this.quickSimRunMeta.slotId !== this.slotId ||
        this.quickSimRunMeta.docVersion !== this.docVersion),
    );
    const head = el("div", { class: "ed-card-head", style: "margin-bottom:8px;" });
    const runBtn = el(
      "button",
      { class: "ed-btn primary", id: "edQuickSimRunBtn" },
      this.quickSimRunning
        ? (zh ? "推演中 (Worker)..." : "Running (Worker)...")
        : (zh ? "▶ 运行 5 种子快速推演" : "▶ Run 5-Seed Headless Sim"),
    );
    runBtn.disabled = this.quickSimRunning || !validation.valid;
    runBtn.onclick = () => { this.runQuickSim(false); };
    head.append(runBtn);

    if (this.quickSimRunning) {
      const cancelBtn = el("button", { class: "ed-btn danger", id: "edQuickSimCancelBtn" }, zh ? "取消" : "Cancel");
      cancelBtn.onclick = () => {
        this.cancelQuickSim();
        this.renderDrawer();
      };
      head.append(cancelBtn);
    }

    // E06: Honest backend status badge + Retry button on weight load failure.
    const modelTag = this.quickSimBackend === "trained-f16-bin"
      ? el("span", { class: "ed-badge ok", id: "edQuickSimBackend" }, `NN: ${this.quickSimModelVersion}`)
      : this.quickSimBackend === "heuristic-fallback"
        ? el("span", { class: "ed-badge warn", id: "edQuickSimBackend", title: this.quickSimLoadError ?? "" }, zh ? "⚠ 回退: 启发式规则" : "⚠ Fallback: Heuristic")
        : el("span", { class: "ed-badge", id: "edQuickSimBackend" }, zh ? "后端: 未运行" : "Backend: Ready");
    head.append(modelTag);
    if (this.quickSimBackend === "heuristic-fallback") {
      const retryBtn = el("button", { class: "ed-btn", id: "edQuickSimRetryBtn" }, zh ? "重试加载模型" : "Retry NN");
      retryBtn.onclick = () => { this.runQuickSim(true); };
      head.append(retryBtn);
    }
    if (isStale) {
      head.append(el("span", { class: "ed-badge warn", id: "edQuickSimStale" }, zh ? "结果已过期 — 请重跑" : "STALE — Re-run"));
    }
    head.append(el("span", { class: "ed-hint" }, zh
      ? "判据：蓝方舰损胜负（≥1舰沉没或舰体<50%为红胜；文本/观察目标不在快速推演中评分）"
      : "Criteria: Blue hull damage (Red Win: ≥1 sunk or hull <50%; text/observe objectives not scored)"));
    container.append(head);

    if (!validation.valid) {
      container.append(el("div", { class: "ed-hint" }, zh
        ? `当前剧本有 ${validation.issues.length} 项校验错误，请修复后再运行快速推演。`
        : `Scenario has ${validation.issues.length} validation error(s). Fix them before running Quick Sim.`));
      return;
    }

    if (!this.quickSimResults) {
      container.append(el("div", { class: "ed-hint" }, zh
        ? "点击运行按钮，在后台 Worker 中以 5 个固定种子对比 Classic / Tactical / Ruthless。"
        : "Click Run to benchmark this campaign across 5 deterministic seeds in a background Web Worker."));
      return;
    }

    const scrollWrap = el("div", { class: "ed-table-scroll" });
    const table = el("table", { class: "ed-quicksim-table", id: "edQuickSimTable" });
    const thead = el("thead");
    const headRow = el("tr");
    const cols: Array<[string, string]> = zh
      ? [
          ["模式", "指挥模式"],
          ["蓝舰存活%", "蓝方舰艇存活率"],
          ["蓝舰血量%", "蓝方剩余舰体百分比"],
          ["红方舰损胜率", "蓝方≥1舰沉没或总舰体<50%的比例（不计入文本/观察目标）"],
          ["反舰命中", "平均反舰导弹命中数"],
          ["SEAD命中", "平均反辐射导弹命中数"],
          ["峰值来袭", "单步最高来袭导弹数"],
          ["饱和时长(s)", "蓝方火控通道全部占满的累计秒数"],
          ["红方损失", "平均红方舰机损失"],
          ["综合分", "红方综合战果评分"],
          ["耗时(ms)", "单局推演耗时（毫秒）"],
        ]
      : [
          ["Mode", "Command mode"],
          ["Blue Surv %", "Blue ship survival rate"],
          ["Blue Hull %", "Blue hull remaining %"],
          ["Red Win % (Hull)", "Blue hull-damage win criteria (>=1 sunk or hull <50%; text/observe objectives not scored)"],
          ["AShM Hits", "Average anti-ship missile hits"],
          ["SEAD Hits", "Average ARM hits"],
          ["Peak Incoming", "Peak simultaneous incoming missiles"],
          ["SAT (s)", "Seconds with all Blue fire-control channels saturated"],
          ["Red Losses", "Average Red ship/aircraft losses"],
          ["Score", "Composite Red tactical score"],
          ["Sim ms", "Average simulation wall time (ms)"],
        ];
    for (const [label, title] of cols) {
      headRow.append(el("th", { title }, label));
    }
    thead.append(headRow);
    table.append(thead);
    const tbody = el("tbody");
    for (const r of this.quickSimResults) {
      const tr = el("tr");
      const label = r.mode === "off"
        ? (zh ? "经典 C2" : "Classic C2")
        : r.mode === "tactical"
          ? (zh ? "Acommander 战术" : "Acommander Tactical")
          : (zh ? "Acommander 冷酷" : "Acommander Ruthless");
      const labelCell = el("td");
      labelCell.append(el("strong", {}, label));
      tr.append(
        labelCell,
        el("td", {}, `${r.blueSurvivalRatePct.toFixed(1)}%`),
        el("td", {}, `${r.blueHullRemainingPct.toFixed(1)}%`),
        el("td", {}, `${r.redWinRatePct.toFixed(0)}%`),
        el("td", {}, r.avgAntiShipHits.toFixed(1)),
        el("td", {}, r.avgSeadHits.toFixed(1)),
        el("td", {}, r.avgPeakIncoming.toFixed(1)),
        el("td", {}, r.avgSaturationSeconds.toFixed(1)),
        el("td", {}, r.avgRedLosses.toFixed(1)),
        el("td", {}, r.avgCompositeRedScore.toFixed(1)),
        el("td", {}, r.avgSimTimeMs.toFixed(1)),
      );
      tbody.append(tr);
    }
    table.append(tbody);
    scrollWrap.append(table);
    container.append(scrollWrap);

    const allNotes = [...new Set(this.quickSimResults.flatMap((r) => r.notes ?? []))];
    if (allNotes.length > 0) {
      container.append(el("div", { class: "ed-hint", style: "margin-top:6px;" }, `ℹ ${allNotes.join(" | ")}`));
    }
  }

  private renderJsonTab(container: HTMLElement): void {
    const ta = el("textarea", { class: "ed-json-area" });
    ta.value = JSON.stringify(this.doc, null, 2);
    const applyBtn = el("button", { class: "ed-btn primary", style: "margin-top:6px;" }, this.L.applyJson);
    applyBtn.onclick = () => {
      try {
        const parsed = importScenarioJson(ta.value);
        this.history.push(parsed);
        this.scheduleSave();
        this.selection = null;
        this.multiSelection = [];
        this.renderAll();
        this.canvasCtrl.fitToScenario();
        this.toast("JSON applied");
      } catch (err) {
        this.toast(`Invalid JSON: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`);
      }
    };
    container.append(ta, applyBtn);
  }
}

export function bootScenarioEditor(): void {
  const root = document.getElementById("editor-root");
  if (!root) throw new Error("Missing #editor-root container");
  new ScenarioEditorApp(root);
}

bootScenarioEditor();
