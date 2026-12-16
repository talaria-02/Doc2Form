import { resolve } from "node:path";
import { defineConfig } from "vite";

const root = import.meta.dirname;

/**
 * Content Script 빌드: chrome.scripting.executeScript({ files }) 로 주입되므로
 * import 문이 없는 단일 IIFE 파일(dist/content.js)로 번들링한다.
 */
export default defineConfig({
  publicDir: false,
  build: {
    outDir: "dist",
    emptyOutDir: false,
    target: "es2022",
    sourcemap: false,
    lib: {
      entry: resolve(root, "src/content/index.ts"),
      formats: ["iife"],
      name: "PdfFormAutofillContent",
      fileName: () => "content.js",
    },
  },
});
