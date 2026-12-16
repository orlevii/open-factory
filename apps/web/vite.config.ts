import { fileURLToPath } from "node:url";
import { serviceWorkerPlugin } from "@brownie/shared/sw-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { pwaIcons } from "./vite/pwa-icons";

export default defineConfig({
  plugins: [
    tanstackRouter({ target: "react", autoCodeSplitting: true }),
    react(),
    tailwindcss(),
    pwaIcons(),
    serviceWorkerPlugin({ entry: "src/sw/index.ts" }),
  ],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://localhost:3000", ws: true, changeOrigin: false },
      "/manifest.webmanifest": { target: "http://localhost:3000", changeOrigin: false },
    },
  },
  test: {
    name: "web",
    environment: "jsdom",
    include: ["src/**/*.test.tsx", "src/**/*.test.ts", "vite/**/*.test.ts"],
    setupFiles: ["./src/test-setup.ts"],
  },
});
