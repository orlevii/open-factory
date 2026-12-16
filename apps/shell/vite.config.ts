import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { pwaIcons } from "../web/vite/pwa-icons.ts";
import { shellHeaders } from "./vite/headers-plugin.ts";

// The Brownie release this app is built from: the repository's version, the one the server reports too.
const { version } = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as { version: string };

export default defineConfig({
  define: { __BROWNIE_VERSION__: JSON.stringify(version) },
  plugins: [react(), tailwindcss(), shellHeaders(), pwaIcons()],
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
