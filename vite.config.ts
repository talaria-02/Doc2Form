import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

const root = import.meta.dirname;

/**
 * 메인 빌드: Side Panel(HTML) + Service Worker(ES module).
 * Content Script는 classic script(IIFE)여야 하므로 vite.content.config.ts에서 별도 빌드한다.
 */
export default defineConfig({
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false,
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: {
        sidepanel: resolve(root, "src/sidepanel/index.html"),
        service_worker: resolve(root, "src/background/service_worker.ts"),
      },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === "service_worker" ? "service_worker.js" : "assets/[name]-[hash].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    coverage: {
      provider: "v8",
      include: ["src/core/**", "src/content/injector.ts", "src/shared/**"],
      reporter: ["text-summary", "text"],
    },
  },
});
