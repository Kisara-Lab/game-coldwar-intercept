import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { createMig29Model } from "../dist-test/air/models.js";

// V03: Verify real generated MiG-29A hardpoints, count, and weapon compatibility instead of old source literal.
const tmp = mkdtempSync(join(tmpdir(), "cdi-mig29-"));
let AIR_PLATFORM_BY_ID;
let AIR_WEAPONS;
try {
  const entry = join(tmp, "entry.ts");
  const outfile = join(tmp, "bundle.mjs");
  writeFileSync(entry, `export { AIR_PLATFORM_BY_ID, AIR_WEAPONS } from ${JSON.stringify(resolve("src/air/catalog.ts"))};`);
  await build({ entryPoints: [entry], bundle: true, platform: "node", format: "esm", packages: "external", outfile, logLevel: "warning" });
  ({ AIR_PLATFORM_BY_ID, AIR_WEAPONS } = await import(pathToFileURL(outfile).href));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

const model = createMig29Model();
const mig = AIR_PLATFORM_BY_ID["MIG-29A"];
const r27 = AIR_WEAPONS["R-27R"];
const r73 = AIR_WEAPONS["R-73"];
const hardpointIds = mig.hardpoints.map((h) => h.id);
const uniqueIds = new Set(hardpointIds).size === hardpointIds.length;
const compatibleOk = mig.hardpoints.length >= 6 &&
  mig.hardpoints.every((h) => Array.isArray(h.compatibleWeapons) && h.compatibleWeapons.length > 0) &&
  mig.hardpoints.some((h) => h.compatibleWeapons.includes("R-27R")) &&
  mig.hardpoints.some((h) => h.compatibleWeapons.includes("R-73"));

const result = {
  modelLength: model.userData.modelLength,
  exhausts: model.userData.exhausts?.length ?? 0,
  platform: mig?.id === "MIG-29A" && mig?.name === "MiG-29A Fulcrum-A",
  loadout: mig.loadout["R-27R"] === 4 && mig.loadout["R-73"] === 2,
  r27: r27?.id === "R-27R" && r27?.name === "R-27R Alamo-A",
  r73: r73?.id === "R-73" && r73?.name === "R-73 Archer",
  semiActive: r27?.guidance === "semi-active-radar",
  infrared: r73?.guidance === "infrared",
  hardpointCount: mig.hardpoints.length,
  hardpointSet: uniqueIds && compatibleOk,
};
console.log(JSON.stringify(result, null, 2));
assert.ok(result.platform && result.loadout && result.r27 && result.r73);
assert.ok(result.semiActive && result.infrared && result.hardpointSet);
assert.equal(model.userData.modelLength, 8.66);
assert.equal(model.userData.exhausts?.length, 2);
