import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { build } from "esbuild";
import { pathToFileURL } from "node:url";

const binPath = resolve("public/models/acommander-v1-f16.bin");
const metaPath = resolve("public/models/acommander-v1-meta.json");
assert.ok(existsSync(binPath), "Missing public/models/acommander-v1-f16.bin");
assert.ok(existsSync(metaPath), "Missing public/models/acommander-v1-meta.json");

const tempDir = mkdtempSync(join(tmpdir(), "cdi-acommander-"));
try {
  const entry = join(tempDir, "entry.ts");
  const outfile = join(tempDir, "bundle.mjs");
  writeFileSync(entry, `
export { parseAcommanderWeightsBin, forwardAcommander, decideWithAcommander } from ${JSON.stringify(resolve("src/acommander/model.ts"))};
export { extractAcommanderFeatures } from ${JSON.stringify(resolve("src/acommander/features.ts"))};
export { applyScenarioConstraints, auditAcommanderInvariants } from ${JSON.stringify(resolve("src/acommander/constraints.ts"))};
export { generateHeldOutEvalSuite, generateProceduralScenario } from ${JSON.stringify(resolve("src/sim/procedural-scenario-generator.ts"))};
export { runHeadlessBattle } from ${JSON.stringify(resolve("src/sim/headless-battle-sim.ts"))};
`);
  await build({ entryPoints: [entry], bundle: true, format: "esm", platform: "node", outfile, logLevel: "warning" });
  const { parseAcommanderWeightsBin, forwardAcommander, generateHeldOutEvalSuite, generateProceduralScenario, runHeadlessBattle } =
    await import(pathToFileURL(outfile).href);

  const meta = JSON.parse(readFileSync(metaPath, "utf8"));
  const buf = readFileSync(binPath);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const weights = parseAcommanderWeightsBin(ab, meta);
  assert.ok(weights, "Failed to parse ACMD v1 f16 binary");

  // 1. PyTorch <-> JS FP16 forward-pass numerical parity check (V09: FAIL when missing or empty!)
  assert.ok(meta.parityTest && typeof meta.parityTest === "object", "Missing meta.parityTest reference data");
  const pt = meta.parityTest;
  assert.ok(Array.isArray(pt.red) && pt.red.length > 0, "parityTest.red must be non-empty");
  assert.ok(Array.isArray(pt.blue) && pt.blue.length > 0, "parityTest.blue must be non-empty");
  assert.ok(Array.isArray(pt.global) && pt.global.length === 10, "parityTest.global must have length 10");
  assert.ok(Array.isArray(pt.edges) && pt.edges.length === pt.red.length, "parityTest.edges length mismatch");
  const nRed = pt.red.length;
  const nBlue = pt.blue.length;
  const expPtrLen = nRed * (nBlue + 1);
  const expTacLen = nRed * 8;
  const expCoordLen = nRed * 3;
  const ptrRef = Array.isArray(pt.pointerLogits) ? pt.pointerLogits.flat() : [];
  const tacRef = Array.isArray(pt.tacticLogits) ? pt.tacticLogits.flat() : [];
  const coordRef = Array.isArray(pt.coordOut) ? pt.coordOut.flat() : [];
  assert.equal(ptrRef.length, expPtrLen, `parityTest.pointerLogits expected ${expPtrLen} values, got ${ptrRef.length}`);
  assert.equal(tacRef.length, expTacLen, `parityTest.tacticLogits expected ${expTacLen} values, got ${tacRef.length}`);
  assert.equal(coordRef.length, expCoordLen, `parityTest.coordOut expected ${expCoordLen} values, got ${coordRef.length}`);

  let maxParityErr = 0;
  const batch = {
    nRed,
    nBlue,
    refOrigin: [0, 0],
    refAngleRad: 0,
    refScale: 1000,
    red: Float32Array.from(pt.red.flat()),
    blue: Float32Array.from(pt.blue.flat()),
    global: Float32Array.from(pt.global),
    edges: Float32Array.from(pt.edges.flat(2)),
  };
  for (let w = 0; w < 5; w++) forwardAcommander(weights, batch);
  const t0 = performance.now();
  let out;
  for (let r = 0; r < 10; r++) out = forwardAcommander(weights, batch);
  const inferMs = (performance.now() - t0) / 10;
  const check = (jsArr, pyFlat, name) => {
    assert.ok(pyFlat.length > 0, `Empty reference vector for ${name}`);
    assert.equal(jsArr.length, pyFlat.length, `Length mismatch for ${name}`);
    for (let i = 0; i < pyFlat.length; i++) {
      assert.ok(Number.isFinite(pyFlat[i]) && Number.isFinite(jsArr[i]), `Non-finite value in ${name}[${i}]`);
      maxParityErr = Math.max(maxParityErr, Math.abs(jsArr[i] - pyFlat[i]));
    }
  };
  check(out.pointerLogits, ptrRef, "pointerLogits");
  check(out.tacticLogits, tacRef, "tacticLogits");
  check(out.coordOut, coordRef, "coordOut");
  assert.ok(maxParityErr < 0.05, `PyTorch-to-JS parity error too high: ${maxParityErr}`);
  assert.ok(inferMs < 5.0, `JS inference too slow: ${inferMs.toFixed(2)} ms`);

  // 2. Held-out 100-scenario generalization benchmark
  const suite = generateHeldOutEvalSuite(100);
  const stats = {};
  for (const mode of ["off", "tactical", "ruthless"]) {
    const runs = suite.map((doc, i) =>
      runHeadlessBattle(doc, { seed: 910000 + i * 13, acommanderMode: mode, acommanderWeights: weights, recordTrajectory: mode !== "off" }),
    );
    const avg = (fn) => runs.reduce((s, r) => s + fn(r), 0) / runs.length;
    stats[mode] = {
      blueSurvivalPct: Number(avg((r) => (r.metrics.blueShipsInitial > 0 ? (r.metrics.blueShipsAlive / r.metrics.blueShipsInitial) * 100 : 0)).toFixed(2)),
      blueHullPct: Number(avg((r) => r.metrics.blueHullRemainingPct).toFixed(2)),
      redWinPct: Number(avg((r) => (r.metrics.redWin ? 100 : 0)).toFixed(2)),
      avgAntiShipHits: Number(avg((r) => r.metrics.antiShipHits).toFixed(2)),
      avgSeadHits: Number(avg((r) => r.metrics.seadHits).toFixed(2)),
      avgPeakIncoming: Number(avg((r) => r.metrics.peakSimultaneousIncoming).toFixed(2)),
      avgSaturationSeconds: Number(avg((r) => r.metrics.fireControlSaturationSeconds).toFixed(2)),
      avgCompositeRedScore: Number(avg((r) => r.metrics.compositeRedScore).toFixed(2)),
      fogViolations: runs.reduce((s, r) => s + r.metrics.commanderFogViolations, 0),
      constraintViolations: runs.reduce((s, r) => s + r.metrics.commanderConstraintViolations, 0),
    };
    assert.equal(stats[mode].fogViolations, 0, `Fog violations detected in ${mode}`);
    assert.equal(stats[mode].constraintViolations, 0, `Constraint violations detected in ${mode}`);
  }

  // Assert monotonic improvement over Classic C2
  assert.ok(
    stats.tactical.avgCompositeRedScore > stats.off.avgCompositeRedScore,
    `Expected Tactical (${stats.tactical.avgCompositeRedScore}) > Classic (${stats.off.avgCompositeRedScore})`,
  );
  assert.ok(
    stats.ruthless.avgCompositeRedScore > stats.off.avgCompositeRedScore,
    `Expected Ruthless (${stats.ruthless.avgCompositeRedScore}) > Classic (${stats.off.avgCompositeRedScore})`,
  );

  // 3. Blackout degradation check (Q26: assert real blackout entry AND non-zero degraded steps!)
  const blackoutDoc = generateProceduralScenario(905555, "blackout-window");
  blackoutDoc.environment.spaceWeatherPresetId = "TOTAL_BAND_DENIAL";
  blackoutDoc.timeline = [
    { id: "sw-t0", at: 0, type: "space-weather-phase", value: "quiet" },
    { id: "sw-t1", at: 10, type: "space-weather-phase", value: "total-blackout" },
    { id: "sw-t2", at: 200, type: "space-weather-phase", value: "recovery" },
  ];
  const blkRes = runHeadlessBattle(blackoutDoc, { seed: 905555, acommanderMode: "ruthless", acommanderWeights: weights });
  assert.ok(blkRes.metrics.commanderDegradedSteps > 0, `Expected degraded steps > 0 during total-blackout, got ${blkRes.metrics.commanderDegradedSteps}`);

  console.log(JSON.stringify({
    status: "PASS",
    model: meta.model,
    paramCount: meta.paramCount,
    byteSize: buf.byteLength,
    maxParityErr: Number(maxParityErr.toFixed(6)),
    heldOut100: stats,
    blackoutDegradedSteps: blkRes.metrics.commanderDegradedSteps,
  }, null, 2));
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
