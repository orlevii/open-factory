// Renders the PWA / Apple / badge / favicon icon set from the brand masters at build time, so no
// PNGs live in the repo (see docs/designs/pwa-ux.md §4). `vite build` emits each file to
// /icons/<file>; the dev server answers the same URLs from a cache made on first request.

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import type { Plugin } from "vite";

const brandDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../../brand");

export type IconVariant = {
  file: string;
  size: number;
  /** A file name in brand/. */
  master: string;
};

export const VARIANTS: IconVariant[] = [
  { file: "icon-192.png", size: 192, master: "brownie-app-icon.svg" },
  { file: "icon-512.png", size: 512, master: "brownie-app-icon.svg" },
  { file: "icon-maskable-512.png", size: 512, master: "brownie-app-icon-maskable.svg" },
  { file: "icon-monochrome-512.png", size: 512, master: "brownie-app-icon-monochrome.svg" },
  // iOS applies its own mask: a full-bleed tile, so no transparency and no rounded corners.
  { file: "apple-touch-icon.png", size: 180, master: "brownie-app-icon-square.svg" },
  { file: "badge-96.png", size: 96, master: "brownie-badge-96.svg" },
  // PNG fallback for browsers that skip the SVG favicon.
  { file: "favicon-48.png", size: 48, master: "brownie-favicon.svg" },
];

/** Renders a variant's master at its size: the PNG, and Resvg's premultiplied RGBA pixels. */
export function rasterise(v: IconVariant): { png: Buffer; rgba: Uint8Array } {
  const svg = readFileSync(resolve(brandDir, v.master), "utf8");
  const image = new Resvg(svg, { fitTo: { mode: "width", value: v.size } }).render();
  return { png: image.asPng(), rgba: image.pixels };
}

export function pwaIcons(): Plugin {
  let cache: Map<string, Buffer> | undefined;
  const icons = () => {
    if (!cache) cache = new Map(VARIANTS.map((v) => [v.file, rasterise(v).png]));
    return cache;
  };

  return {
    name: "brownie:pwa-icons",
    generateBundle() {
      for (const [file, source] of icons()) {
        this.emitFile({ type: "asset", fileName: `icons/${file}`, source });
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split("?")[0] ?? "";
        const file = path.startsWith("/icons/") ? path.slice("/icons/".length) : "";
        const png = file ? icons().get(file) : undefined;
        if (!png) return next();
        res.setHeader("Content-Type", "image/png");
        res.setHeader("Cache-Control", "no-cache");
        res.end(png);
      });
    },
  };
}
