export type AcommanderMode = "off" | "tactical" | "ruthless";
export type AcommanderAiControl = "acommander" | "scripted";

export type AcommanderTactic =
  | "commit"
  | "hold-regroup"
  | "sead-lead"
  | "pincer-left"
  | "pincer-right"
  | "aew-hunt"
  | "cap-tieup"
  | "egress";

export const ACOMMANDER_TACTICS: readonly AcommanderTactic[] = [
  "commit",
  "hold-regroup",
  "sead-lead",
  "pincer-left",
  "pincer-right",
  "aew-hunt",
  "cap-tieup",
  "egress",
] as const;

export interface AcommanderZoneConstraint {
  id: string;
  center: readonly [number, number, number];
  radius: number;
  kind: "exclusion" | "weather-front";
  radarAttenuation?: number;
}

export interface AcommanderRedUnitInput {
  id: string;
  kind: "ship" | "air";
  roleCapability: {
    antiShip: number; // [0, 1]
    sead: number;     // [0, 1]
    escort: number;   // [0, 1]
    aew: number;      // [0, 1]
  };
  position: readonly [number, number, number];
  velocity: readonly [number, number, number];
  maxWeaponRange: number;     // world units
  missileSpeed: number;       // world units / sec
  antiShipAmmoRatio: number;  // [0, 1]
  armAmmoRatio: number;       // [0, 1]
  aaAmmoRatio: number;        // [0, 1]
  ammoCount: number;
  health: number;             // [0, 1]
  speed: number;              // world units / sec
  radarSilent: boolean;
  launcherReady: boolean;
  weaponsHoldUntil: number;   // seconds
  aiControl: AcommanderAiControl;
  lockedRole: "none" | "aew" | "egress" | "return";
  formationId?: string;
}

/**
 * STRICTLY Red-observed fog-of-war track estimate.
 * Never carries Blue ground-truth position, unemitted sensors, or hidden ammo.
 */
export interface AcommanderBlueTrackInput {
  trackId: string;
  estimatedPosition: readonly [number, number, number];
  estimatedVelocity: readonly [number, number, number];
  classification: "ship" | "aircraft" | "aew" | "unknown";
  quality: number;             // [0, 1]
  uncertainty: number;         // world units
  esmStrength: number;         // [0, 1] passive emission cue
  observedSamDensity: number;  // [0, 1] observed recent SAM launches from bearing
  ageSeconds: number;          // track age
}

export interface AcommanderGlobalContext {
  time: number;
  worldUnitsPerKm: number;
  commsReliability: number;        // [0, 1]
  commsDelaySeconds: number;
  commandNodeAlive: boolean;
  commandNodeHealth: number;       // [0, 1]
  spaceWeatherAttenuation: number; // [0, 1]
  eraIndex: number;                // [0, 3]
  redForceRatio: number;           // [0, 1] remaining alive / initial
  mode: AcommanderMode;
  exclusionZones: readonly AcommanderZoneConstraint[];
  weatherFronts: readonly AcommanderZoneConstraint[];
}

export interface AcommanderFogOfWarState {
  redUnits: readonly AcommanderRedUnitInput[];
  blueTracks: readonly AcommanderBlueTrackInput[];
  context: AcommanderGlobalContext;
}

export interface AcommanderUnitOrder {
  unitId: string;
  targetTrackId: string | null;
  tactic: AcommanderTactic;
  jointTotAt: number | null;
  flankAngleDeg: number;
  approachPoint: readonly [number, number, number] | null;
  priority: number;
  holdFire: boolean;
  reason: string;
  issuedAt: number;
  deliveredAt: number;
  expiresAt: number;
}

export interface AcommanderDirective {
  time: number;
  mode: AcommanderMode;
  degraded: boolean;
  focusTargetTrackId: string | null;
  focusTargetPosition: readonly [number, number, number] | null;
  jointArrivalAt: number | null;
  orders: readonly AcommanderUnitOrder[];
  summary: string;
}

export interface AcommanderEventView {
  id: string;
  time: number;
  text: string;
  degraded: boolean;
}

export interface AcommanderObservation {
  mode: AcommanderMode;
  active: boolean;
  degraded: boolean;
  weightsLoaded: boolean;
  weightsSource: "trained-f16-bin" | "heuristic-fallback";
  modelVersion: string;
  decisionCount: number;
  lastDecisionAt: number;
  focusTargetId: string | null;
  focusTargetPosition: readonly [number, number, number] | null;
  jointArrivalAt: number | null;
  activeOrders: readonly AcommanderUnitOrder[];
  recentEvents: readonly AcommanderEventView[];
  lastInferenceMs: number;
  constraintAdjustments: number;
  droppedOrders: number;
}

export interface AcommanderWeightsMeta {
  model: string;
  version: string;
  format: string;
  dRed: number;
  dBlue: number;
  dGlobal: number;
  dEdge: number;
  dModel: number;
  nHeads: number;
  dFf: number;
  nLayers: number;
  nTactics: number;
  paramCount: number;
  byteSize: number;
  trainedOn?: string;
  datasetScenarios?: number;
  stage1Epochs?: number;
  stage2Rounds?: number;
  heldOutMetrics?: Record<string, Record<string, number>>;
  parityTest?: {
    red: number[][];
    blue: number[][];
    global: number[];
    edges: number[][][];
    pointerLogits: number[][];
    tacticLogits: number[][];
    coordOut: number[][];
  };
}
