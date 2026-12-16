import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { shellHeaders } from "./vite/headers-plugin.ts";

export default defineConfig({
  plugins: [react(), tailwindcss(), shellHeaders()],
  resolve: {
    alias: {
      // apps/web's source, so its files keep resolving their own `@/…` imports. What the shell may
      // import from it is limited by biome.json and scripts/check-build.ts.
      "@": fileURLToPath(new URL("../web/src", import.meta.url)),
      "~": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  // The shell's dev port (the server's PORT + 1000 in the plan); no proxy: servers are cross-origin.
  server: { port: 3231, strictPort: true },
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
