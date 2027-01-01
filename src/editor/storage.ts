import type { ScenarioDocument } from "../scenario-system/types.js";
import { validateScenarioDocument } from "../scenario-system/validator.js";

export interface EditorDraftSlotMeta {
  slotId: string;
  title: string;
  scenarioId: string;
  updatedAt: number;
  forceCount: number;
}

export interface EditorDraftRecord {
  meta: EditorDraftSlotMeta;
  document: ScenarioDocument;
}

const INDEX_KEY = "ntu-intercept:editor:draft-index:v1";
const DRAFT_PREFIX = "ntu-intercept:editor:draft:v1:";
const ACTIVE_SLOT_KEY = "ntu-intercept:editor:active-slot:v1";

function safeStorage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function createDraftSlotId(prefix = "draft"): string {
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export function createBlankScenarioDocument(id = "custom-sandbox-scenario", title = "Untitled Tactical Scenario"): ScenarioDocument {
  return {
    schemaVersion: 1,
    id,
    metadata: {
      title,
      subtitle: "USER SANDBOX",
      description: "Custom naval-air tactical scenario created in NTU Intercept Scenario Editor.",
      year: 1986,
      region: "North Atlantic / Norwegian Sea",
      author: "Editor",
      tags: ["custom", "sandbox"],
      builtIn: false,
    },
    simulation: {
      seed: 198601,
      durationSeconds: 900,
      worldUnitsPerKm: 10,
      datalinkEra: "ntu-baseline",
      sovietCommandEra: "ocean-navy",
      advancedAirAi: true,
      autoFire: true,
    },
    environment: {
      presetId: "open-ocean-afternoon",
      timeOfDay: "afternoon",
      auroraControlled: false,
    },
    forces: [
      {
        kind: "ship",
        id: "blue-cg57-1",
        platformId: "ticonderoga",
        side: "blue",
        forceId: "tf-blue-1",
        position: [0, 0, 0],
        headingDeg: 0,
        speedKnots: 18,
        formationRole: "command",
        commandRoles: ["otc", "aawc", "asuwc"],
        radarState: "active",
        ecmEnabled: false,
      },
      {
        kind: "ship",
        id: "red-slava-1",
        platformId: "slava-moskva",
        side: "red",
        forceId: "tf-red-1",
        position: [0, 0, -420],
        headingDeg: 180,
        speedKnots: 18,
        formationRole: "command",
        commandRoles: ["otc", "aawc", "asuwc"],
        radarState: "active",
        ecmEnabled: false,
      },
    ],
    threatWaves: [
      {
        id: "wave-opening",
        threatId: "Kh-22",
        side: "red",
        source: "in-flight",
        count: 2,
        firstLaunchAt: 2,
        intervalSeconds: 3,
        origin: [80, 52, -460],
        altitude: 52,
        spread: 60,
        deferred: false,
      },
      {
        id: "wave-reinforce",
        threatId: "P-500",
        side: "red",
        source: "in-flight",
        count: 2,
        firstLaunchAt: 0,
        intervalSeconds: 3,
        origin: [-240, 1.8, -560],
        altitude: 1.8,
        spread: 70,
        deferred: true,
      },
    ],
    strikeWaves: [],
    commandMessages: [],
    routes: [],
    zones: [],
    timeline: [],
    objectives: [
      {
        id: "obj-blue-protect",
        side: "blue",
        title: "Protect Flagship",
        description: "Keep the blue flagship afloat until the end of the engagement.",
        kind: "protect",
        targetIds: ["blue-cg57-1"],
      },
    ],
    triggers: [
      {
        id: "trg-reinforce",
        name: "Deferred Wave Launch",
        kind: "once",
        enabled: true,
        conditions: [{ type: "time", at: 18 }],
        actions: [
          { type: "activate-threat-wave", waveId: "wave-reinforce" },
          {
            type: "guidance-cue",
            title: "Second Wave Inbound",
            message: "Trigger activated deferred P-500 reinforcement salvo.",
            level: "critical",
            category: "combat",
          },
        ],
      },
    ],
    guidance: {
      briefing: {
        strategicBackground: ["Custom tactical sandbox engagement."],
        blueMission: ["Defend the blue task force and intercept incoming threats."],
        intelligenceEstimate: ["Surface and air threats may operate in the sector."],
        features: ["Custom Scenario Editor draft"],
        controls: ["Use camera keys and tactical radar to monitor the battle."],
      },
      cues: [],
    },
  };
}

export function listDraftSlots(): EditorDraftSlotMeta[] {
  const storage = safeStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is EditorDraftSlotMeta =>
        Boolean(entry) && typeof entry === "object" && typeof entry.slotId === "string" && typeof entry.title === "string")
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

function writeDraftIndex(index: readonly EditorDraftSlotMeta[]): void {
  const storage = safeStorage();
  if (!storage) return;
  storage.setItem(INDEX_KEY, JSON.stringify(index));
}

export function getActiveSlotId(): string | null {
  const storage = safeStorage();
  try {
    return storage ? storage.getItem(ACTIVE_SLOT_KEY) : null;
  } catch {
    return null;
  }
}

export function setActiveSlotId(slotId: string): boolean {
  const storage = safeStorage();
  if (!storage) return false;
  try {
    storage.setItem(ACTIVE_SLOT_KEY, slotId);
    return true;
  } catch {
    return false;
  }
}

export interface SaveDraftResult {
  ok: boolean;
  meta: EditorDraftSlotMeta;
  quotaExceeded?: boolean;
  error?: string;
}

/** E03: Non-throwing save helper returning explicit success/quota status for UI feedback. */
export function trySaveDraft(slotId: string, document: ScenarioDocument): SaveDraftResult {
  const storage = safeStorage();
  const meta: EditorDraftSlotMeta = {
    slotId,
    title: document.metadata.title || "Untitled",
    scenarioId: document.id || slotId,
    updatedAt: Date.now(),
    forceCount: document.forces.length,
  };
  if (!storage) {
    return { ok: false, meta, error: "localStorage unavailable" };
  }
  try {
    storage.setItem(`${DRAFT_PREFIX}${slotId}`, JSON.stringify(document));
    const nextIndex = [meta, ...listDraftSlots().filter((item) => item.slotId !== slotId)];
    writeDraftIndex(nextIndex);
    storage.setItem(ACTIVE_SLOT_KEY, slotId);
    return { ok: true, meta };
  } catch (err) {
    const isQuota =
      err instanceof DOMException &&
      (err.name === "QuotaExceededError" || err.name === "NS_ERROR_DOM_QUOTA_REACHED" || err.code === 22);
    return {
      ok: false,
      meta,
      quotaExceeded: isQuota,
      error: isQuota ? "Storage quota exceeded" : (err instanceof Error ? err.message : String(err)),
    };
  }
}

export function saveDraft(slotId: string, document: ScenarioDocument): EditorDraftSlotMeta {
  const res = trySaveDraft(slotId, document);
  if (!res.ok) throw new Error(res.error ?? "Failed to save scenario draft");
  return res.meta;
}

export function loadDraft(slotId: string): ScenarioDocument | null {
  const storage = safeStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(`${DRAFT_PREFIX}${slotId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ScenarioDocument;
    if (!parsed || typeof parsed !== "object" || parsed.schemaVersion !== 1) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function loadValidatedDraft(slotId: string): { document: ScenarioDocument } | { error: string } {
  const doc = loadDraft(slotId);
  if (!doc) return { error: `Scenario draft "${slotId}" not found in localStorage.` };
  const result = validateScenarioDocument(doc);
  if (!result.valid) {
    return {
      error: `Scenario draft "${slotId}" failed validation:\n${result.issues.map((i) => `${i.path}: ${i.message}`).join("\n")}`,
    };
  }
  return { document: doc };
}

export function deleteDraft(slotId: string): void {
  const storage = safeStorage();
  if (!storage) return;
  storage.removeItem(`${DRAFT_PREFIX}${slotId}`);
  const nextIndex = listDraftSlots().filter((item) => item.slotId !== slotId);
  writeDraftIndex(nextIndex);
  if (storage.getItem(ACTIVE_SLOT_KEY) === slotId) {
    if (nextIndex[0]) storage.setItem(ACTIVE_SLOT_KEY, nextIndex[0].slotId);
    else storage.removeItem(ACTIVE_SLOT_KEY);
  }
}

export function duplicateDraft(sourceSlotId: string): EditorDraftRecord | null {
  const source = loadDraft(sourceSlotId);
  if (!source) return null;
  const newSlotId = createDraftSlotId("draft");
  const cloned = structuredClone(source) as {
    -readonly [K in keyof ScenarioDocument]: ScenarioDocument[K];
  };
  const nextDoc: ScenarioDocument = {
    ...cloned,
    id: `${source.id}-copy`,
    metadata: {
      ...source.metadata,
      title: `${source.metadata.title} (Copy)`,
      builtIn: false,
    },
  };
  const meta = saveDraft(newSlotId, nextDoc);
  return { meta, document: nextDoc };
}

export function getEditorLaunchUrl(slotId: string): string {
  return `./index.html?scenarioDraft=${encodeURIComponent(slotId)}`;
}
