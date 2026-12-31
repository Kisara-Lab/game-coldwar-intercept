import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const packageMetadata = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
  base: "./",
  plugins: [{
    name: "inject-app-version",
    transformIndexHtml(html) {
      return html.replaceAll("__APP_VERSION__", packageMetadata.version);
    },
  }],
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        aircraftGallery: fileURLToPath(new URL("./aircraft-gallery.html", import.meta.url)),
        surfaceGallery: fileURLToPath(new URL("./surface-gallery.html", import.meta.url)),
        weaponStudio: fileURLToPath(new URL("./weapon-studio.html", import.meta.url)),
        webgpuLab: fileURLToPath(new URL("./webgpu-lab.html", import.meta.url)),
        scenarioEditor: fileURLToPath(new URL("./scenario-editor.html", import.meta.url)),
      },
    },
  },
});
