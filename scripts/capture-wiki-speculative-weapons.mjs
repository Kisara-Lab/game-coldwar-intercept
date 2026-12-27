import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const outputDir = resolve(process.env.CAPTURE_DIR ?? "wiki/assets/weapons");
mkdirSync(outputDir, { recursive: true });

const defaultChromePath = process.platform === "win32"
  ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
  : process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    : "/usr/bin/google-chrome";

const targets = [
  { key: "p95-hailstorm", kind: "threat", id: "P-95 Hailstorm", rot: [0.16, 2.30, -0.04], dist: 1.24 },
  { key: "p98-flashveil", kind: "threat", id: "P-98 Flashveil", rot: [0.16, 2.30, -0.04], dist: 1.32 },
  { key: "p105-sidestep", kind: "threat", id: "P-105 Sidestep", rot: [0.14, 2.26, -0.04], dist: 1.46 },
  { key: "rim165-sidethrust", kind: "interceptor", id: "RIM-165", rot: [0.16, 0.14, -1.24], dist: 1.38 },
  { key: "aim54x-cec", kind: "air-weapon", id: "AIM-54X-CEC", rot: [0.16, 2.24, -0.04], dist: 1.50 },
];

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH ?? defaultChromePath,
  args: [
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--renderer-process-limit=1",
    "--disable-background-networking",
  ],
});

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
  page.on("pageerror", (err) => errors.push(err.message));

  await page.route("**/__wiki-speculative-weapons", (route) => route.fulfill({
    contentType: "text/html",
    body: `<!doctype html><html><body style="margin:0;overflow:hidden;background:#06131b">
      <canvas id="gallery"></canvas>
      <script type="module">
        import * as THREE from '/node_modules/.vite/deps/three.js';
        import { updateRegisteredAssetDetailLods } from '/src/visual/asset-detail-lod.ts';
        import { THREAT_DEFINITIONS } from '/src/threats/catalog.ts';
        import { createShipInterceptorModel } from '/src/models/ship-interceptors.ts';
        import { createAirWeaponModel } from '/src/models/air-weapons.ts';

        const canvas = document.querySelector('#gallery');
        const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
        renderer.setSize(innerWidth, innerHeight);
        renderer.setPixelRatio(devicePixelRatio);
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.24;

        const scene = new THREE.Scene();
        scene.background = new THREE.Color(0x06131b);

        // Subtle tactical studio backdrop grid
        const grid = new THREE.GridHelper(48, 24, 0x164456, 0x0b2633);
        grid.position.y = -3.4;
        scene.add(grid);

        const camera = new THREE.PerspectiveCamera(32, innerWidth / innerHeight, 0.05, 160);
        scene.add(new THREE.HemisphereLight(0xbbe2f2, 0x16252c, 2.8));
        const key = new THREE.DirectionalLight(0xffe1b5, 4.8);
        key.position.set(-5, 7, 6);
        scene.add(key);
        const rim = new THREE.DirectionalLight(0x52c7f2, 3.2);
        rim.position.set(6, 1.5, -5);
        scene.add(rim);
        const fill = new THREE.DirectionalLight(0x88b4cc, 1.5);
        fill.position.set(2, -4, 6);
        scene.add(fill);

        let current = null;
        window.showSpeculative = (target) => {
          if (current) {
            scene.remove(current);
            current.traverse((obj) => {
              obj.geometry?.dispose?.();
              const mats = obj.material ? (Array.isArray(obj.material) ? obj.material : [obj.material]) : [];
              for (const m of mats) m.dispose?.();
            });
          }

          let model;
          if (target.kind === 'threat') {
            const def = THREAT_DEFINITIONS.find((item) => item.id === target.id);
            model = def.createModel();
            for (const k of ['particleTrail', 'seekerFov', 'shockCone', 'exhaust', 'mist', 'glow']) {
              const eff = model.userData[k];
              if (eff) { eff.visible = false; eff.parent?.remove?.(eff); }
            }
          } else if (target.kind === 'interceptor') {
            model = createShipInterceptorModel(target.id);
            if (model.userData.booster) model.userData.booster.visible = true;
            if (model.userData.flame) model.userData.flame.visible = false;
          } else {
            model = createAirWeaponModel({ id: target.id, guidance: 'active-radar' });
            if (model.userData.flame) model.userData.flame.visible = false;
          }

          model.rotation.set(target.rot[0], target.rot[1], target.rot[2]);
          scene.add(model);
          model.traverse((obj) => {
            if (obj.userData?.lodGroups?.ultra) {
              obj.userData.lodGroups.ultra.visible = true;
            }
          });
          model.updateMatrixWorld(true);

          const box = new THREE.Box3();
          model.traverse((obj) => {
            if (!obj.isMesh || !obj.visible) return;
            let p = obj.parent;
            while (p) { if (!p.visible) return; p = p.parent; }
            box.expandByObject(obj);
          });
          const size = box.getSize(new THREE.Vector3());
          const center = box.getCenter(new THREE.Vector3());
          grid.position.y = box.min.y - Math.max(0.8, size.y * 0.42);

          const span = Math.max(size.x, size.y * 1.45, size.z * 0.9);
          const camDist = Math.max(2.2, span * target.dist);
          camera.position.copy(center).add(new THREE.Vector3(camDist * 0.34, camDist * 0.24, camDist * 0.98));
          camera.lookAt(center);
          camera.near = Math.max(0.01, camDist * 0.02);
          camera.far = Math.max(120, camDist * 8);
          camera.updateProjectionMatrix();

          updateRegisteredAssetDetailLods(model, camera.position, 'ultra');
          model.traverse((obj) => {
            if (obj.userData?.lodGroups?.ultra) {
              obj.userData.lodGroups.ultra.visible = true;
            }
          });
          for (const k of ['particleTrail', 'seekerFov', 'shockCone', 'exhaust', 'mist', 'glow']) {
            const eff = model.userData[k];
            if (eff) eff.visible = false;
          }

          current = model;
          renderer.render(scene, camera);
          document.body.dataset.rendered = target.key;
        };
        document.body.dataset.ready = '1';
      </script>
    </body></html>`,
  }));

  const base = (process.env.APP_URL ?? "http://127.0.0.1:5188").replace(/\/$/, "");
  await page.goto(`${base}/__wiki-speculative-weapons`, { waitUntil: "domcontentloaded", timeout: 20_000 });
  try {
    await page.waitForFunction(() => document.body.dataset.ready === "1", null, { timeout: 15_000 });
  } catch (err) {
    console.error("ERRORS BEFORE TIMEOUT:", errors);
    throw err;
  }

  const captured = [];
  for (const target of targets) {
    await page.evaluate((t) => window.showSpeculative(t), target);
    await page.waitForFunction((k) => document.body.dataset.rendered === k, target.key, { timeout: 15_000 });
    await page.waitForTimeout(160);
    const outPath = join(outputDir, `${target.key}-model.png`);
    await page.locator("#gallery").screenshot({ path: outPath });
    captured.push(`${target.key}-model.png`);
  }

  console.log(JSON.stringify({ ok: true, outputDir, captured, errors }, null, 2));
  if (captured.length !== targets.length || errors.length) process.exitCode = 1;
} finally {
  await browser.close();
}
