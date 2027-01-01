/// <reference lib="webworker" />
import { loadAcommanderWeights, type AcommanderWeights } from "../acommander/model.js";
import type { AcommanderMode } from "../acommander/types.js";
import type { ScenarioDocument } from "../scenario-system/types.js";
import type { HeadlessComparisonSummary } from "../sim/battle-metrics.js";
import { runHeadlessComparison } from "../sim/headless-battle-sim.js";

export interface QuickSimWorkerRequest {
  runId: number;
  docSnapshot: ScenarioDocument;
  seeds: readonly number[];
  modes: readonly AcommanderMode[];
  binUrl: string;
  metaUrl: string;
  forceReloadWeights?: boolean;
}

export interface QuickSimWorkerResponse {
  runId: number;
  ok: boolean;
  summaries?: HeadlessComparisonSummary[];
  backend: "trained-f16-bin" | "heuristic-fallback";
  modelVersion: string;
  loadError?: string;
  error?: string;
  elapsedMs: number;
}

let cachedWeights: AcommanderWeights | null = null;
let cachedLoadError: string | undefined;

async function ensureWeights(binUrl: string, metaUrl: string, forceReload: boolean): Promise<{
  weights: AcommanderWeights | null;
  backend: "trained-f16-bin" | "heuristic-fallback";
  modelVersion: string;
  loadError?: string;
}> {
  if (cachedWeights && !forceReload) {
    return {
      weights: cachedWeights,
      backend: "trained-f16-bin",
      modelVersion: cachedWeights.meta.version ?? "1.0.0",
    };
  }
  if (forceReload) {
    cachedWeights = null;
    cachedLoadError = undefined;
  }
  try {
    const loaded = await loadAcommanderWeights(binUrl, metaUrl);
    if (loaded) {
      cachedWeights = loaded;
      cachedLoadError = undefined;
      return {
        weights: loaded,
        backend: "trained-f16-bin",
        modelVersion: loaded.meta.version ?? "1.0.0",
      };
    }
    cachedLoadError = `Failed to load weights from ${binUrl}`;
  } catch (err) {
    cachedLoadError = err instanceof Error ? err.message : String(err);
  }
  return {
    weights: null,
    backend: "heuristic-fallback",
    modelVersion: "heuristic-fallback",
    loadError: cachedLoadError,
  };
}

self.addEventListener("message", (event: MessageEvent<QuickSimWorkerRequest>) => {
  const req = event.data;
  void (async () => {
    const t0 = performance.now();
    const wInfo = await ensureWeights(req.binUrl, req.metaUrl, Boolean(req.forceReloadWeights));
    try {
      const summaries = runHeadlessComparison(req.docSnapshot, {
        seeds: req.seeds,
        modes: req.modes,
        weights: wInfo.weights,
      });
      const response: QuickSimWorkerResponse = {
        runId: req.runId,
        ok: true,
        summaries,
        backend: wInfo.backend,
        modelVersion: wInfo.modelVersion,
        loadError: wInfo.loadError,
        elapsedMs: performance.now() - t0,
      };
      self.postMessage(response);
    } catch (err) {
      const response: QuickSimWorkerResponse = {
        runId: req.runId,
        ok: false,
        backend: wInfo.backend,
        modelVersion: wInfo.modelVersion,
        loadError: wInfo.loadError,
        error: err instanceof Error ? err.message : String(err),
        elapsedMs: performance.now() - t0,
      };
      self.postMessage(response);
    }
  })();
});
