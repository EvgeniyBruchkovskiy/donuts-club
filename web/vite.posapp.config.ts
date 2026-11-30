import { defineConfig } from "vite";

/**
 * Builds the Poster terminal app («Стоп-лист QR-меню») into one file, `posapp-dist/bundle.js`,
 * which `scripts/poster-pos-upload.mjs` sends to Poster. Older Android/Windows terminals → ES2017.
 */
export default defineConfig({
  publicDir: false,
  build: {
    outDir: "posapp-dist",
    emptyOutDir: true,
    target: "es2017",
    lib: { entry: "src/posapp/app.ts", formats: ["iife"], name: "dcStopList", fileName: () => "bundle.js" },
  },
});
