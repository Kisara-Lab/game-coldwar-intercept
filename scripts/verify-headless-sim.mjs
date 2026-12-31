import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { build } from "esbuild";
import { pathToFileURL } from "node:url";

const tempDir = mkdtempSync(join(tmpdir(), "cdi-headless-sim-"));
try {
  const entry = join(tempDir, "entry.ts");
  const outfile = join(tempDir, "bundle.mjs");
  writeFileSync(entry, `
export { BUILT_IN_SCENARIOS } from ${JSON.stringify(resolve("src/scenario-system/catalog.ts"))};
export { validateScenarioDocument } from ${JSON.stringify(resolve("src/scenario-system/validator.ts"))};
export { generateProceduralScenario, generateHeldOutEvalSuite } from ${JSON.stringify(resolve("src/sim/procedural-scenario-generator.ts"))};
export { runHeadlessBattle, runHeadlessComparison } from ${JSON.stringify(resolve("src/sim/headless-battle-sim.ts"))};
`);
  await build({ entryPoints: [entry], bundle: true, format: "esm", platform: "node", outfile, logLevel: "warning" });
  const { BUILT_IN_SCENARIOS, validateScenarioDocument, generateProceduralScenario, generateHeldOutEvalSuite, runHeadlessBattle, runHeadlessComparison } =
    await import(pathToFileURL(outfile).href);

  // 1. Procedural generator produces schema-valid scenarios
  for (let i = 0; i < 30; i++) {
    const doc = generateProceduralScenario(5000 + i * 19, "balanced");
    const res = validateScenarioDocument(doc);
    assert.equal(res.valid, true, `Procedural scenario ${doc.id} invalid: ${JSON.stringify(res.issues)}`);
  }

  // 2. Determinism check
  const detDoc = generateProceduralScenario(4242, "joint-sea-air");
  const r1 = runHeadlessBattle(detDoc, { seed: 777, acommanderMode: "tactical" });
  const r2 = runHeadlessBattle(detDoc, { seed: 777, acommanderMode: "tactical" });
  assert.deepEqual(r1.metrics, r2.metrics, "Headless battle sim must be strictly deterministic");

  // 3. Built-in scenarios run cleanly & quickly
  for (const doc of BUILT_IN_SCENARIOS) {
    const cmp = runHeadlessComparison(doc, { seeds: [101, 202], modes: ["off", "tactical", "ruthless"] });
    assert.equal(cmp.length, 3);
    for (const c of cmp) {
      assert.equal(c.totalFogViolations, 0, `Fog violation in ${doc.id}/${c.mode}`);
      assert.equal(c.totalConstraintViolations, 0, `Constraint violation in ${doc.id}/${c.mode}`);
    }
  }

  // 4. Constrained editor scenario (weaponsHoldUntil, exclusion zones, scripted units)
  const constrained = generateProceduralScenario(901234, "constrained-editor");
  const cRes = runHeadlessBattle(constrained, { seed: 901234, acommanderMode: "ruthless", recordTrajectory: true });
  assert.equal(cRes.metrics.commanderFogViolations, 0);
  assert.equal(cRes.metrics.commanderConstraintViolations, 0);

  // 5. Held-out suite size check & speed check
  const suite = generateHeldOutEvalSuite(20);
  const t0 = Date.now();
  for (const doc of suite) runHeadlessBattle(doc, { seed: doc.simulation.seed, acommanderMode: "off" });
  const avgMs = (Date.now() - t0) / suite.length;
  assert.ok(avgMs < 80, `Headless battle too slow: ${avgMs.toFixed(1)} ms avg`);

  console.log(JSON.stringify({
    status: "PASS",
    proceduralValidated: 30,
    builtInChecked: BUILT_IN_SCENARIOS.length,
    deterministic: true,
    avgSimMs: Number(avgMs.toFixed(2)),
    fogViolations: 0,
    constraintViolations: 0,
  }, null, 2));
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
