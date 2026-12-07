import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { exportTacviewAcmi } from "../dist-test-m5/aar/acmi-exporter.js";
import { DatalinkAarRecorder } from "../dist-test-m5/aar/datalink-recorder.js";
import { FleetAarRecorder } from "../dist-test-m5/aar/fleet-recorder.js";
import { SovietC2AarRecorder } from "../dist-test-m5/aar/soviet-c2-recorder.js";
import { DynamicScoreRuntime } from "../dist-test-m5/audio/dynamic-score-runtime.js";
import { TacticalRadarDisplay } from "../dist-test-m5/visual/tactical-radar.js";
import { build as esbuild } from "esbuild";

// 1. 3B-01: ACMI dangling references & per-snapshot OTC succession
{
  const base = {
    ship: { x: 0, y: 0, z: 0, heading: 0, pitch: 0, roll: 0, speed: 5, verticalSpeed: 0, hull: 100 },
    missiles: [],
    interceptors: [
      { id: 1, weapon: "SM-2MR", x: 1, y: 1, z: -1, heading: 0, pitch: 0, roll: 0, speed: 500, verticalSpeed: 0, targetId: "red-1" },
    ],
    chaff: [],
    enemyPlatform: null,
    surfaceStrikes: [
      { id: 2, phase: "cruise", x: 2, y: 0.2, z: -2, heading: 0, pitch: 0, roll: 0, speed: 280, verticalSpeed: 0 },
    ],
    aircraft: [],
    airWeapons: [],
    airDecoys: [],
  };
  const noOtcFleet = {
    id: "tg-1",
    datalinkEra: "link-11",
    link11Enabled: true,
    formation: "screen",
    members: [
      {
        id: "ddg-1",
        name: "USS Kidd",
        hullNumber: "DDG-993",
        side: "blue",
        x: 0, y: 0, z: 0,
        heading: 0, speedKnots: 20, hull: 100, alive: true,
        formationRole: "escort",
        commandRoles: [],
        stationStatus: "on-station",
        stationError: 0,
        magazines: { rim67: 0, sm2mr: 20, sm2er: 0 },
        localTracks: 0, networkTracks: 0,
      },
    ],
    tracks: [],
    assignments: [],
    engagements: [],
    physicalLaunches: [],
  };
  const acmiNoOtc = exportTacviewAcmi(
    [{ ...base, time: 0, fleet: noOtcFleet }],
    [],
    { title: "No OTC", referenceTime: new Date(0), blueShipName: "CGN-9" },
  );
  assert(!acmiNoOtc.includes(",Parent="), "3B-01: Must not emit dangling Parent= when fleet has no OTC");
  assert(!acmiNoOtc.includes(",Target="), "3B-01: Must not emit dangling Target= when enemyPlatform is null");
  assert(!acmiNoOtc.includes("0,Event=HasFired|"), "3B-01: Must not emit HasFired for unemitted parent");

  const makeFleet = (otcId) => ({
    ...noOtcFleet,
    members: [
      { ...noOtcFleet.members[0], id: "cg-57", name: "USS Lake Champlain", hullNumber: "CG-57", commandRoles: otcId === "cg-57" ? ["otc"] : [] },
      { ...noOtcFleet.members[0], id: "cgn-9", name: "USS Long Beach", hullNumber: "CGN-9", commandRoles: otcId === "cgn-9" ? ["otc"] : [] },
    ],
  });
  const acmiSuccession = exportTacviewAcmi(
    [
      { ...base, time: 0, fleet: makeFleet("cg-57"), surfaceStrikes: [{ ...base.surfaceStrikes[0], id: 10 }], interceptors: [] },
      { ...base, time: 1, fleet: makeFleet("cgn-9"), surfaceStrikes: [{ ...base.surfaceStrikes[0], id: 11 }], interceptors: [] },
    ],
    [],
    { title: "OTC Succession", referenceTime: new Date(0), blueShipName: "CGN-9" },
  );
  const lines = acmiSuccession.split("\n");
  const cg57Id = lines.find((l) => l.includes("Name=USS Lake Champlain"))?.split(",")[0];
  const cgn9Id = lines.find((l) => l.includes("Name=USS Long Beach"))?.split(",")[0];
  const frame0Strike = lines.slice(lines.indexOf("#0.00"), lines.indexOf("#1.00")).find((l) => l.includes("Name=RGM-84 Harpoon"));
  const frame1Strike = lines.slice(lines.indexOf("#1.00")).find((l) => l.includes("Name=RGM-84 Harpoon"));
  assert(frame0Strike?.includes(`Parent=${cg57Id}`), "3B-01: Frame 0 strike should reference cg-57");
  assert(frame1Strike?.includes(`Parent=${cgn9Id}`), "3B-01: Frame 1 strike should reference cgn-9 after OTC succession");
}

// 2. 3B-02: Event sorting and post-loop flushing
{
  const base = {
    ship: { x: 0, y: 0, z: 0, heading: 0, pitch: 0, roll: 0, speed: 5, verticalSpeed: 0, hull: 100 },
    missiles: [], interceptors: [], chaff: [], enemyPlatform: null, surfaceStrikes: [], aircraft: [], airWeapons: [], airDecoys: [],
  };
  const acmi = exportTacviewAcmi(
    [{ ...base, time: 0 }, { ...base, time: 0.5 }, { ...base, time: 1 }],
    [
      { time: 0.8, category: "network", text: "EVENT_08" },
      { time: 0.2, category: "network", text: "EVENT_02" },
      { time: 2.5, category: "system", text: "EVENT_25" },
    ],
    { title: "Event Order", referenceTime: new Date(0), blueShipName: "CGN-9" },
  );
  const idx02 = acmi.indexOf("0,Event=Message|EVENT_02");
  const idxFrame05 = acmi.indexOf("#0.50");
  const idx08 = acmi.indexOf("0,Event=Message|EVENT_08");
  const idxFrame1 = acmi.indexOf("#1.00");
  const idxFrame25 = acmi.indexOf("#2.50");
  const idx25 = acmi.indexOf("0,Event=Message|EVENT_25");
  assert(idx02 !== -1 && idx08 !== -1 && idx25 !== -1, "3B-02: All events must be emitted");
  assert(idxFrame05 < idx02 && idx02 < idxFrame1 && idxFrame1 < idx08, "3B-02: Out-of-order events must be sorted into their frame");
  assert(idxFrame25 > idxFrame1 && idx25 > idxFrame25, "3B-02: Trailing events after last snapshot must be flushed with timestamp");
}

// 3. 3B-03: Bounded AAR recorder collections
{
  const dl = new DatalinkAarRecorder();
  for (let i = 0; i < 4200; i++) {
    dl.sample({
      era: "link-16", enabled: true,
      link11: { netControlStation: "cg-57", cycleSeconds: 2, meanDelay: 0.1 },
      link16: { transmitted: i, delivered: i, meanDelay: 0.05 },
      nodes: [], activities: [], decisions: [],
      tracks: [{
        id: `trk-${i}`, network: "link16",
        position: { x: 0, y: 0, z: 0 }, classification: "aircraft",
        quality: 0.8, uncertainty: 10, age: 0, senderId: "aew-1",
      }],
    }, i * 0.1);
  }
  assert(dl.trackIds.size <= 4096, `3B-03: DatalinkAarRecorder.trackIds should be bounded, got ${dl.trackIds.size}`);

  const fleet = new FleetAarRecorder();
  for (let i = 0; i < 4200; i++) {
    fleet.sample({
      id: "tg-1", datalinkEra: "link-11", link11Enabled: true, formation: "screen",
      members: [], tracks: [], networkActivities: [{ id: `act-${i}`, network: "link11", kind: "poll", senderId: "a", time: i * 0.1 }],
      assignments: [{ id: `asg-${i}`, shooterId: "a", targetId: `t-${i}`, requestedShots: 1, weapon: "SM-2MR", localTrackId: "l1", status: "active", weaponsAway: 0, updatedAt: i * 0.1 }],
      engagements: [{ targetId: `eng-${i}`, status: "engaged", weaponsCommitted: 1, estimatedPk: 0.5, shooters: ["a"], updatedAt: i * 0.1 }],
      physicalLaunches: [],
    }, i * 0.1);
  }
  assert(fleet.seen.size <= 4096, `3B-03: FleetAarRecorder.seen should be bounded, got ${fleet.seen.size}`);
  assert(fleet.assignmentStates.size <= 512, `3B-03: FleetAarRecorder.assignmentStates should be bounded, got ${fleet.assignmentStates.size}`);
  assert(fleet.engagementStates.size <= 512, `3B-03: FleetAarRecorder.engagementStates should be bounded, got ${fleet.engagementStates.size}`);

  const soviet = new SovietC2AarRecorder();
  for (let i = 0; i < 4200; i++) {
    soviet.sample({
      era: "1983", enabled: true, nodes: [], events: [], maritimeAreas: [], fleetOrders: [], salvoAssignments: [],
      gciCommands: [{
        id: `gci-${i}`, participantId: "f-1", controllerTrackId: "t-1",
        interceptPoint: { x: 0, y: 0, z: 0 }, quality: 0.7, uncertainty: 5,
        commandedSpeed: 300, radarActivationRange: 50, commandMode: "close",
        deliveredAt: i * 0.1, expiresAt: i * 0.1 + 10,
      }],
    }, i * 0.1);
  }
  assert(soviet.seen.size <= 4096, `3B-03: SovietC2AarRecorder.seen should be bounded, got ${soviet.seen.size}`);
}

// 4. 3B-04 & 3B-05: DynamicScoreRuntime async races & accent() master guard
{
  let disconnectedMasters = 0;
  let startedSources = 0;
  const resolveFetches = [];
  globalThis.AudioContext = class FakeAudioContext {
    currentTime = 1;
    destination = {};
    async resume() {}
    async close() {}
    createGain() {
      return { gain: { value: 0, cancelScheduledValues() {}, setTargetAtTime() {}, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() { return this; }, disconnect() { disconnectedMasters++; } };
    }
    createOscillator() {
      return { type: "triangle", frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect(dest) { if (!dest) throw new TypeError("null dest"); return dest; }, start() {}, stop() {} };
    }
    createBufferSource() {
      return { buffer: null, loop: false, connect(dest) { return dest; }, start() { startedSources++; }, stop() {}, disconnect() {} };
    }
    async decodeAudioData() { return {}; }
  };
  globalThis.fetch = () => new Promise((resolve) => { resolveFetches.push(resolve); });

  const score = new DynamicScoreRuntime();
  score.configure("silent-meridian");
  // 3B-05: accent() before master exists must not throw
  score.accent("blue");
  // 3B-04: start loading, then configure(undefined) mid-flight
  const p = score.setEnabled(true);
  await new Promise((r) => setTimeout(r, 10));
  score.configure(undefined);
  for (const r of resolveFetches) r({ ok: true, async arrayBuffer() { return new ArrayBuffer(8); } });
  await p;
  assert.equal(startedSources, 0, "3B-04: Cancelled startLayers must not start ghost AudioBufferSourceNodes");
  assert(disconnectedMasters >= 1, "3B-04: Cancelled startLayers must disconnect master GainNode");
  score.dispose();
}

// 5. 3B-09: TacticalRadarDisplay zero-width/height pointerdown guard
{
  let selected = null;
  const listeners = {};
  const fakeCanvas = {
    width: 360,
    height: 360,
    dataset: {},
    addEventListener(type, fn) { listeners[type] = fn; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; },
    getContext() { return null; },
  };
  const radar = new TacticalRadarDisplay({
    canvas: fakeCanvas,
    title: { textContent: "" },
    onTrackSelected(id) { selected = id; },
  });
  radar.hits = [{ id: "trk-1", x: 0, y: 0, radius: 100 }];
  listeners.pointerdown({ clientX: 10, clientY: 10 });
  assert.equal(selected, null, "3B-09: pointerdown on 0x0 canvas must return early without NaN matching");
}

// 6. 3B-10, 3B-11, 3B-12: Built dist/ multi-page HTML & index.html SEO/a11y
{
  for (const page of ["dist/index.html", "dist/aircraft-gallery.html", "dist/surface-gallery.html", "dist/webgpu-lab.html"]) {
    assert.ok(existsSync(page), `3B-10: Missing built page ${page}`);
  }
  const indexHtml = readFileSync("dist/index.html", "utf8");
  assert.match(indexHtml, /<html lang="en">/, "3B-12: index.html must use lang='en'");
  assert.match(indexHtml, /<div lang="zh-CN">/, "3B-12: Chinese project-info div must have lang='zh-CN'");
  assert.match(indexHtml, /<canvas id="scene"[^>]*aria-label=/, "3B-12: #scene canvas must have aria-label");
  assert.match(indexHtml, /<canvas id="radar"[^>]*aria-label=/, "3B-12: #radar canvas must have aria-label");
  assert.match(indexHtml, /<div class="reticle" id="reticle" aria-hidden="true">/, "3B-12: #reticle must have aria-hidden='true'");
  assert.doesNotMatch(indexHtml, /Sekai6\/game-coldwar-intercept/, "3B-11: Stale Sekai6 repo URL must be removed");
  assert.match(indexHtml, /Kisara-Lab\/game-coldwar-intercept/, "3B-11: Kisara-Lab repo URL must be present");
}

// 7. M5-1: ScenarioGuidanceUi.escape() escapes quotes and apostrophes to prevent attribute-injection XSS
{
  await esbuild({
    entryPoints: ["src/visual/scenario-guidance-ui.ts"],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: "dist-test/scenario-guidance-ui-bundle.mjs",
  });
  const { ScenarioGuidanceUi } = await import("../dist-test/scenario-guidance-ui-bundle.mjs");
  const escaped = ScenarioGuidanceUi.prototype.escape(`Dossier" data-injected="pwned'<> &`);
  assert.equal(
    escaped,
    "Dossier&quot; data-injected=&quot;pwned&#39;&lt;&gt; &amp;",
    `M5-1: ScenarioGuidanceUi.escape() must escape quotes and apostrophes, got ${escaped}`,
  );
}

console.log(JSON.stringify({ m5RegressionSuite: "PASSED" }, null, 2));
