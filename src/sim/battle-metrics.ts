import type { AcommanderMode } from "../acommander/types.js";

export interface HeadlessBattleMetrics {
  seed: number;
  scenarioId: string;
  acommanderMode: AcommanderMode;
  blueDefenseProfile: string;
  durationSeconds: number;
  blueShipsInitial: number;
  blueShipsAlive: number;
  blueHullRemainingPct: number;
  blueDamageInflicted: number;
  blueAewInitial: number;
  blueAewAlive: number;
  blueCapInitial: number;
  blueCapAlive: number;
  redShipsInitial: number;
  redShipsAlive: number;
  redAirInitial: number;
  redAirAlive: number;
  redLosses: number;
  antiShipLaunched: number;
  antiShipHits: number;
  seadLaunched: number;
  seadHits: number;
  samFired: number;
  samIntercepts: number;
  peakSimultaneousIncoming: number;
  peakArrivalBurst3s: number;
  fireControlSaturationSeconds: number;
  meanSalvoSpreadSeconds: number;
  commanderDecisions: number;
  commanderDegradedSteps: number;
  commanderFogViolations: number;
  commanderConstraintViolations: number;
  blueWin: boolean;
  redWin: boolean;
  compositeRedScore: number;
}

export interface HeadlessComparisonSummary {
  mode: AcommanderMode;
  runs: number;
  blueSurvivalRatePct: number;
  blueHullRemainingPct: number;
  redWinRatePct: number;
  avgAntiShipHits: number;
  avgSeadHits: number;
  avgPeakIncoming: number;
  avgPeakBurst3s: number;
  avgSaturationSeconds: number;
  avgSalvoSpreadSeconds: number;
  avgRedLosses: number;
  avgCompositeRedScore: number;
  avgSimTimeMs: number;
  totalFogViolations: number;
  totalConstraintViolations: number;
}
