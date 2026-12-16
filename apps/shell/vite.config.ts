import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { serviceWorkerPlugin } from "@brownie/shared/sw-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { pwaIcons } from "../web/vite/pwa-icons.ts";
import { shellHeaders } from "./vite/headers-plugin.ts";

// The Brownie release this app is built from: the repository's version, the one the server reports too.
const { version } = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as { version: string };

// This build's id: the worker script's `?v=` and its cache's name, so a deploy replaces every registration's worker.
const build = `${version}-${Date.now().toString(36)}`;

/**
 * The files the worker caches for the offline launch: every file the build writes, but the page itself (cached as
 * "/"), the Pages config and source maps.
 */
const precached = (file: string) =>
  file !== "/index.html" && file !== "/_headers" && !file.endsWith(".map");

export default defineConfig({
  define: { __BROWNIE_VERSION__: JSON.stringify(version), __SHELL_BUILD__: JSON.stringify(build) },
  plugins: [
    react(),
    tailwindcss(),
    shellHeaders(),
    pwaIcons(),
    // The one worker script (/sw.js), emitted after the rest of the build so it can cache every file of it.
    serviceWorkerPlugin({
      entry: "src/sw/index.ts",
      define: (files) => ({
        __SHELL_BUILD__: JSON.stringify(build),
        __SHELL_ASSETS__: JSON.stringify(files.filter(precached)),
      }),
    }),
  ],
  resolve: {
    alias: {
      // apps/web's source, so its files keep resolving their own `@/…` imports. What the shell may
      // import from it is limited by biome.json and scripts/check-build.ts.
      "@": fileURLToPath(new URL("../web/src", import.meta.url)),
      "~": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  // The shell's dev port: 5174, next to apps/web's 5173 (the origin the server's dev config accepts in
  // BROWNIE_CLIENT_ORIGINS). SHELL_PORT overrides it, for a second checkout on one machine. No proxy:
  // servers are cross-origin.
  server: { port: Number(process.env.SHELL_PORT ?? 5174), strictPort: true },
  build: {
    // The polyfill is an inline script, which the CSP (script-src 'self') forbids.
    modulePreload: { polyfill: false },
  },
  test: {
    name: "shell",
    environment: "jsdom",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "*.test.ts", "vite/**/*.test.ts"],
    setupFiles: ["./src/test-setup.ts"],
  },
});
