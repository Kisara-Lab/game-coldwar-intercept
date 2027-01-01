import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { mkdirSync, writeFileSync, createWriteStream, createReadStream, unlinkSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { cpus } from "node:os";
import { build } from "esbuild";
import { pathToFileURL } from "node:url";

// Parse CLI args
function getArg(name, fallback) {
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

if (!isMainThread) {
  // Worker thread: loads bundled headless sim + acommander module and searches candidate strategies
  const { bundlePath, scenarioSeeds, candidatesPerScenario, heldOut, shardOutPath } = workerData;
  const mod = await import(pathToFileURL(bundlePath).href);
  const {
    generateProceduralScenario,
    runHeadlessBattle,
    extractAcommanderFeatures,
    encodeTotLead,
    validateScenarioDocument,
    ACOMMANDER_TACTICS,
  } = mod;

  // T12: Stream worker output directly to its shard file respecting backpressure instead of buffering millions in RAM.
  const shardStream = shardOutPath ? createWriteStream(shardOutPath, { encoding: "utf8" }) : null;
  const writeLine = async (line) => {
    if (!shardStream) return;
    if (!shardStream.write(line)) {
      await new Promise((res) => { shardStream.once("drain", res); });
    }
  };
  let sampleCount = 0;
  const tacticIndex = (t) => Math.max(0, ACOMMANDER_TACTICS.indexOf(t));

  // Build parameterized macro-strategy candidate factory for Monte-Carlo search
  function makeStrategyCandidate(params) {
    return (state) => {
      const { redUnits, blueTracks, context } = state;
      const ships = blueTracks.filter((t) => t.classification === "ship");
      const aews = blueTracks.filter((t) => t.classification === "aew");
      const air = blueTracks.filter((t) => t.classification === "aircraft");
      if (!ships.length && !blueTracks.length) return null;

      // Focus target selection policy
      const scoredShips = [...ships].sort((a, b) => {
        const sa = params.focusMode === "esm"
          ? a.esmStrength * 0.7 + a.observedSamDensity * 0.3
          : params.focusMode === "sam"
            ? a.observedSamDensity * 0.7 + a.esmStrength * 0.3
            : params.focusMode === "quality"
              ? a.quality * 0.8 + a.esmStrength * 0.2
              : (a.trackId.length * 0.1 - a.uncertainty * 0.01);
        const sb = params.focusMode === "esm"
          ? b.esmStrength * 0.7 + b.observedSamDensity * 0.3
          : params.focusMode === "sam"
            ? b.observedSamDensity * 0.7 + b.esmStrength * 0.3
            : params.focusMode === "quality"
              ? b.quality * 0.8 + b.esmStrength * 0.2
              : (b.trackId.length * 0.1 - b.uncertainty * 0.01);
        return sb - sa;
      });
      const focusShip = scoredShips[params.targetRank % Math.max(1, scoredShips.length)] ?? blueTracks[0];
      if (!focusShip) return null;

      const strikers = redUnits.filter((u) => u.aiControl !== "scripted" && u.lockedRole === "none" && u.roleCapability.antiShip > 0.5 && u.antiShipAmmoRatio > 0);
      const inRangeStrikers = strikers.filter((u) => {
        const d = Math.hypot(focusShip.estimatedPosition[0] - u.position[0], focusShip.estimatedPosition[2] - u.position[2]);
        return d <= u.maxWeaponRange * 1.15;
      });
      const totPool = inRangeStrikers.some((u) => u.launcherReady)
        ? inRangeStrikers.filter((u) => u.launcherReady)
        : inRangeStrikers;
      let maxTof = 0;
      for (const u of totPool) {
        const d = Math.hypot(focusShip.estimatedPosition[0] - u.position[0], focusShip.estimatedPosition[2] - u.position[2]);
        maxTof = Math.max(maxTof, d / Math.max(1, u.missileSpeed));
      }
      const jointTot = totPool.length > 0 ? context.time + maxTof + params.totBuffer : null;

      const orders = [];
      let sIdx = 0;
      for (const u of redUnits) {
        if (u.aiControl === "scripted" || u.lockedRole !== "none") continue;
        let target = focusShip;
        let tactic = "commit";
        let flankDeg = 0;
        let tot = params.syncTot ? jointTot : null;
        let priority = 0.8;

        if (u.roleCapability.sead > 0.5 && u.armAmmoRatio > 0) {
          target = scoredShips[0] ?? focusShip;
          tactic = "sead-lead";
          tot = jointTot !== null ? jointTot - params.seadLead : null;
          priority = 0.95;
        } else if (u.roleCapability.antiShip > 0.5 && u.antiShipAmmoRatio > 0) {
          target = params.focusFire ? focusShip : (scoredShips[sIdx % Math.max(1, scoredShips.length)] ?? focusShip);
          if (u.kind === "air" && params.pincerDeg > 0 && strikers.length >= 2) {
            const sign = sIdx % 2 === 0 ? -1 : 1;
            flankDeg = sign * params.pincerDeg;
            tactic = sign < 0 ? "pincer-left" : "pincer-right";
          } else if (params.holdEarly && context.time < 35 && strikers.length >= 2) {
            tactic = "hold-regroup";
          } else {
            tactic = "commit";
          }
          priority = params.focusFire ? 0.95 : 0.7;
          sIdx++;
        } else if (u.roleCapability.escort > 0.5 && u.aaAmmoRatio > 0) {
          if (params.huntAew && aews.length > 0) {
            target = aews[0];
            tactic = "aew-hunt";
            tot = null;
            priority = 0.88;
          } else if (air.length > 0) {
            target = air[0];
            tactic = "cap-tieup";
            tot = null;
            priority = 0.72;
          } else {
            tactic = "hold-regroup";
            tot = null;
            priority = 0.4;
          }
        } else {
          target = null;
          tactic = "egress";
          tot = null;
          priority = 0.2;
        }

        const dx = u.position[0] - (target?.estimatedPosition[0] ?? 0);
        const dz = u.position[2] - (target?.estimatedPosition[2] ?? 0);
        const baseA = Math.atan2(dz, dx) + (flankDeg * Math.PI) / 180;
        const r = Math.max(u.maxWeaponRange * params.standoffRatio, 60);
        const approachPoint = target
          ? [target.estimatedPosition[0] + Math.cos(baseA) * r, u.position[1], target.estimatedPosition[2] + Math.sin(baseA) * r]
          : null;

        orders.push({
          unitId: u.id,
          targetTrackId: target?.trackId ?? null,
          tactic,
          jointTotAt: tot,
          flankAngleDeg: flankDeg,
          approachPoint,
          priority,
          holdFire: context.time < u.weaponsHoldUntil || tactic === "hold-regroup" || tactic === "egress",
          reason: `MC:${tactic}`,
          issuedAt: context.time,
          deliveredAt: context.time,
          expiresAt: context.time + 10,
        });
      }

      return {
        time: context.time,
        mode: "ruthless",
        degraded: false,
        focusTargetTrackId: focusShip.trackId,
        focusTargetPosition: [...focusShip.estimatedPosition],
        jointArrivalAt: jointTot,
        orders,
        summary: "MC",
      };
    };
  }

  const candidatePool = [
    { focusMode: "esm", targetRank: 0, focusFire: true, syncTot: true, totBuffer: 0.5, seadLead: 9, pincerDeg: 42, holdEarly: false, huntAew: true, standoffRatio: 0.72 },
    { focusMode: "sam", targetRank: 0, focusFire: true, syncTot: true, totBuffer: 1.0, seadLead: 10, pincerDeg: 52, holdEarly: true, huntAew: true, standoffRatio: 0.70 },
    { focusMode: "quality", targetRank: 0, focusFire: true, syncTot: true, totBuffer: 1.5, seadLead: 7, pincerDeg: 35, holdEarly: true, huntAew: false, standoffRatio: 0.78 },
    { focusMode: "esm", targetRank: 0, focusFire: true, syncTot: true, totBuffer: 0.5, seadLead: 6, pincerDeg: 28, holdEarly: false, huntAew: true, standoffRatio: 0.74 },
    { focusMode: "esm", targetRank: 1, focusFire: true, syncTot: true, totBuffer: 1.0, seadLead: 8, pincerDeg: 48, holdEarly: false, huntAew: false, standoffRatio: 0.76 },
    { focusMode: "quality", targetRank: 0, focusFire: false, syncTot: true, totBuffer: 1.0, seadLead: 8, pincerDeg: 40, holdEarly: false, huntAew: true, standoffRatio: 0.78 },
    { focusMode: "esm", targetRank: 0, focusFire: true, syncTot: false, totBuffer: 0, seadLead: 0, pincerDeg: 0, holdEarly: false, huntAew: false, standoffRatio: 0.85 },
    { focusMode: "sam", targetRank: 0, focusFire: true, syncTot: true, totBuffer: 0.5, seadLead: 11, pincerDeg: 56, holdEarly: false, huntAew: true, standoffRatio: 0.68 },
  ];

  const profiles = ["standard", "conservative", "aggressive", "cec-enabled", "radar-cautious"];
  let classicSum = 0;
  let bestSum = 0;

  for (const seed of scenarioSeeds) {
    const doc = generateProceduralScenario(seed, "balanced");
    // T07: Validate every generated scenario at the dataset collection entry point.
    const validation = validateScenarioDocument(doc);
    if (!validation.valid) {
      throw new Error(`Procedural scenario seed ${seed} failed validation: ${validation.issues.map((x) => `${x.path}: ${x.message}`).join("; ")}`);
    }
    const blueProfile = profiles[seed % profiles.length];
    const classicRes = runHeadlessBattle(doc, { seed, acommanderMode: "off", blueDefenseProfile: blueProfile });
    classicSum += classicRes.metrics.compositeRedScore;

    const k = Math.min(candidatesPerScenario, candidatePool.length);
    let bestScore = -Infinity;
    let bestResult = null;
    let bestParams = candidatePool[0];
    for (let c = 0; c < k; c++) {
      const idx = (seed + c) % candidatePool.length;
      const params = candidatePool[idx];
      const res = runHeadlessBattle(doc, {
        seed,
        acommanderMode: "ruthless",
        blueDefenseProfile: blueProfile,
        recordTrajectory: true,
        overrideDirective: makeStrategyCandidate(params),
      });
      if (res.metrics.compositeRedScore > bestScore) {
        bestScore = res.metrics.compositeRedScore;
        bestResult = res;
        bestParams = params;
      }
    }
    bestSum += bestScore;
    if (!bestResult || heldOut) continue;

    // T03/T06: Filter to non-degraded, valid-supervision frames FIRST, then sample strictly <= 6 snapshots.
    const advantage = Math.max(-2, Math.min(4, (bestScore - classicRes.metrics.compositeRedScore) / 60));
    const eligibleSteps = [];
    for (const step of bestResult.trajectory) {
      // T03: Exclude blackout/degraded frames where C2 cannot deliver orders.
      if (step.state.context.commsReliability < 0.15 || !step.state.context.commandNodeAlive || step.state.context.commandNodeHealth <= 0.05) {
        continue;
      }
      const f = extractAcommanderFeatures(step.state);
      if (f.nRed < 1 || f.nBlue < 1 || f.nRed > 24 || f.nBlue > 24) continue;
      const orderById = new Map(step.directive.orders.map((o) => [o.unitId, o]));
      const hasValidUnit = step.state.redUnits.some((u) => orderById.has(u.id) && u.aiControl !== "scripted" && u.lockedRole === "none");
      if (!hasValidUnit) continue;
      eligibleSteps.push({ step, f, orderById });
    }
    const maxPerBattle = 6;
    const picked = [];
    if (eligibleSteps.length <= maxPerBattle) {
      picked.push(...eligibleSteps);
    } else {
      for (let slot = 0; slot < maxPerBattle; slot++) {
        const idx = Math.floor((slot * (eligibleSteps.length - 1)) / Math.max(1, maxPerBattle - 1));
        picked.push(eligibleSteps[idx]);
      }
    }
    for (const { step, f, orderById } of picked) {
      const trackIdxById = new Map(step.state.blueTracks.map((t, j) => [t.trackId, j]));

      const targetTargets = [];
      const tacticTargets = [];
      const coordTargets = [];
      const unitMask = [];
      for (let i = 0; i < step.state.redUnits.length; i++) {
        const u = step.state.redUnits[i];
        const ord = orderById.get(u.id);
        if (!ord || u.aiControl === "scripted" || u.lockedRole !== "none") {
          unitMask.push(0);
          targetTargets.push(f.nBlue);
          tacticTargets.push(0);
          coordTargets.push([0, 0, 0.5]);
          continue;
        }
        unitMask.push(1);
        const tIdx = ord.targetTrackId && trackIdxById.has(ord.targetTrackId)
          ? trackIdxById.get(ord.targetTrackId)
          : f.nBlue;
        targetTargets.push(tIdx);
        tacticTargets.push(tacticIndex(ord.tactic));
        // T04: Use shared encodeTotLead matching TS inference decoder identically.
        const totNorm = ord.tactic === "sead-lead"
          ? encodeTotLead(bestParams.seadLead, "sead-lead", true)
          : ord.jointTotAt !== null && step.directive.jointArrivalAt !== null
            ? encodeTotLead(ord.jointTotAt - step.directive.jointArrivalAt, ord.tactic, true)
            : 0;
        const flankNorm = Math.max(-1, Math.min(1, ord.flankAngleDeg / 60));
        coordTargets.push([totNorm, flankNorm, ord.priority]);
      }

      const row = {
        scenarioSeed: seed,
        controllerSource: "MC",
        nRed: f.nRed,
        nBlue: f.nBlue,
        red: Array.from(f.red, (x) => Number(x.toFixed(4))),
        blue: Array.from(f.blue, (x) => Number(x.toFixed(4))),
        global: Array.from(f.global, (x) => Number(x.toFixed(4))),
        edges: Array.from(f.edges, (x) => Number(x.toFixed(4))),
        unitMask,
        targetTargets,
        tacticTargets,
        coordTargets,
        advantage: Number(advantage.toFixed(4)),
        returnToGo: Number((step.returnToGo / 200).toFixed(4)),
      };
      await writeLine(`${JSON.stringify(row)}\n`);
      sampleCount++;
    }
  }

  if (shardStream) {
    await new Promise((res) => { shardStream.end(res); });
  }
  parentPort.postMessage({
    sampleCount,
    count: scenarioSeeds.length,
    classicSum,
    bestSum,
  });
} else {
  const parsePositiveInt = (raw, label, min = 1) => {
    const num = Number(raw);
    if (!Number.isInteger(num) || num < min) {
      throw new Error(`Invalid --${label} value "${raw}": expected integer >= ${min}`);
    }
    return num;
  };
  const scenarios = parsePositiveInt(getArg("scenarios", "3200"), "scenarios", 10);
  const workersCount = parsePositiveInt(getArg("workers", String(Math.max(2, cpus().length - 1))), "workers", 1);
  const candidates = parsePositiveInt(getArg("candidates", "6"), "candidates", 2);
  const outPath = resolve(getArg("out", "work/acommander-dataset.jsonl"));
  const workDir = dirname(outPath);
  mkdirSync(workDir, { recursive: true });

  // Bundle pure TS simulation + acommander code once
  const bundlePath = resolve(workDir, "headless-bundle.mjs");
  const entryPath = resolve(workDir, "headless-entry.ts");
  writeFileSync(entryPath, `
export { generateProceduralScenario, generateHeldOutEvalSuite } from ${JSON.stringify(resolve("src/sim/procedural-scenario-generator.ts"))};
export { runHeadlessBattle, runHeadlessComparison } from ${JSON.stringify(resolve("src/sim/headless-battle-sim.ts"))};
export { extractAcommanderFeatures } from ${JSON.stringify(resolve("src/acommander/features.ts"))};
export { ACOMMANDER_TACTICS } from ${JSON.stringify(resolve("src/acommander/types.ts"))};
export { parseAcommanderWeightsBin, encodeTotLead, decodeTotLeadOffset } from ${JSON.stringify(resolve("src/acommander/model.ts"))};
export { validateScenarioDocument } from ${JSON.stringify(resolve("src/scenario-system/validator.ts"))};
`);
  await build({
    entryPoints: [entryPath],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile: bundlePath,
    logLevel: "warning",
  });

  const t0 = Date.now();
  const seeds = Array.from({ length: scenarios }, (_, i) => 10000 + i * 17);
  const chunkSize = Math.ceil(seeds.length / workersCount);
  const stream = createWriteStream(outPath, { encoding: "utf8" });

  let totalSamples = 0;
  let totalClassic = 0;
  let totalBest = 0;

  const workerResults = new Array(workersCount);

  const shardPaths = [];
  await Promise.all(
    Array.from({ length: workersCount }, (_, wIdx) => {
      const slice = seeds.slice(wIdx * chunkSize, (wIdx + 1) * chunkSize);
      if (!slice.length) {
        workerResults[wIdx] = { sampleCount: 0, count: 0, classicSum: 0, bestSum: 0 };
        return Promise.resolve();
      }
      const shardOutPath = resolve(workDir, `${Date.now()}-shard-${wIdx}.jsonl`);
      shardPaths[wIdx] = shardOutPath;
      return new Promise((res, rej) => {
        const w = new Worker(new URL(import.meta.url), {
          workerData: { bundlePath, scenarioSeeds: slice, candidatesPerScenario: candidates, heldOut: false, shardOutPath },
        });
        w.on("message", (msg) => {
          workerResults[wIdx] = msg;
          res();
        });
        w.on("error", rej);
        w.on("exit", (code) => {
          if (code !== 0) rej(new Error(`Worker exited with code ${code}`));
        });
      });
    }),
  );

  // T12: Merge temporary shard files sequentially with backpressure handling.
  let completedScenarios = 0;
  for (let wIdx = 0; wIdx < workersCount; wIdx++) {
    const msg = workerResults[wIdx];
    if (!msg) throw new Error(`Missing result for worker shard ${wIdx}`);
    const sp = shardPaths[wIdx];
    if (sp) {
      await new Promise((res, rej) => {
        const reader = createReadStream(sp, { encoding: "utf8" });
        reader.on("error", rej);
        reader.on("end", res);
        reader.pipe(stream, { end: false });
      });
      try { unlinkSync(sp); } catch {}
    }
    completedScenarios += msg.count;
    totalSamples += msg.sampleCount;
    totalClassic += msg.classicSum;
    totalBest += msg.bestSum;
  }
  if (completedScenarios !== scenarios) {
    throw new Error(`Scenario count mismatch: completed ${completedScenarios} != requested ${scenarios}`);
  }

  await new Promise((r) => {
    stream.end(() => {
      r();
    });
  });
  const elapsed = (Date.now() - t0) / 1000;
  console.log(JSON.stringify({
    status: "dataset-collected",
    scenarios,
    workers: workersCount,
    candidates,
    totalSamples,
    elapsedSeconds: Number(elapsed.toFixed(2)),
    avgClassicScore: Number((totalClassic / scenarios).toFixed(2)),
    avgBestSearchScore: Number((totalBest / scenarios).toFixed(2)),
    outPath,
  }, null, 2));
}
