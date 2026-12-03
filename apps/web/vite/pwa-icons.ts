// Cuts the PWA / Apple / badge icon set from the brand roofline at build time, so no PNGs live in
// the repo (see docs/designs/pwa-ux.md §4). `vite build` emits each file to /icons/<file>; the dev
// server answers the same URLs from a cache made on first request.

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import type { Plugin } from "vite";

const logoPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../brand/horizontal-color.svg",
);

// Roofline bounding box in source units; its centre is the mark's centre.
const BOX_W = 196; // x 30 to 226
const CX = 128;
const CY = 136.71; // y 57.42 to 216

const INK = "#16140F";
const ORANGE = "#FF5A1F";

export type IconVariant = {
  file: string;
  size: number;
  /** Background fill, or null for a transparent icon. */
  tile: string | null;
  /** Corner radius as a fraction of the tile size. */
  radius?: number;
  mark: string;
  /** Mark width as a fraction of the tile. */
  width: number;
};

export const VARIANTS: IconVariant[] = [
  { file: "icon-192.png", size: 192, tile: INK, radius: 0.22, mark: ORANGE, width: 0.62 },
  { file: "icon-512.png", size: 512, tile: INK, radius: 0.22, mark: ORANGE, width: 0.62 },
  { file: "icon-maskable-512.png", size: 512, tile: INK, radius: 0, mark: ORANGE, width: 0.58 },
  { file: "icon-monochrome-512.png", size: 512, tile: null, mark: "#000000", width: 0.58 },
  // iOS applies its own mask: a full-bleed tile, so no transparency and no rounded corners.
  { file: "apple-touch-icon.png", size: 180, tile: INK, radius: 0, mark: ORANGE, width: 0.6 },
  { file: "badge-96.png", size: 96, tile: null, mark: "#FFFFFF", width: 0.8 },
];

/** The roofline is the first <path> of the primary horizontal logo. */
export function roofline(logo: string): string {
  const d = logo.match(/<path[^>]*\sd="([^"]+)"/)?.[1];
  if (!d) throw new Error("no <path d> found in brand/horizontal-color.svg");
  return d;
}

export function iconSvg(v: IconVariant, d: string): string {
  const s = v.size;
  const k = (v.width * s) / BOX_W;
  const tx = s / 2 - CX * k;
  const ty = s / 2 - CY * k;
  const tile = v.tile
    ? `<rect width="${s}" height="${s}" rx="${(v.radius ?? 0) * s}" fill="${v.tile}"/>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}">${tile}<path fill="${v.mark}" transform="translate(${tx} ${ty}) scale(${k})" d="${d}"/></svg>`;
}

export function renderIcon(v: IconVariant, d: string): Buffer {
  return new Resvg(iconSvg(v, d), { fitTo: { mode: "width", value: v.size } }).render().asPng();
}

export function pwaIcons(): Plugin {
  let cache: Map<string, Buffer> | undefined;
  const icons = () => {
    if (!cache) {
      const d = roofline(readFileSync(logoPath, "utf8"));
      cache = new Map(VARIANTS.map((v) => [v.file, renderIcon(v, d)]));
    }
    return cache;
  };

  return {
    name: "open-factory:pwa-icons",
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
