// Cuts the PWA / Apple / badge icon set from the brand roofline.
// Usage: node scripts/icons.mjs
// Output: apps/web/public/icons/*.png (see docs/designs/pwa-ux.md §4).

import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright-core";

const root = new URL("../", import.meta.url);
const outDir = new URL("apps/web/public/icons/", root);

// The roofline is the first <path> of the primary horizontal logo.
const logo = readFileSync(new URL("brand/horizontal-color.svg", root), "utf8");
const d = logo.match(/<path[^>]*\sd="([^"]+)"/)?.[1];
if (!d) throw new Error("no <path d> found in brand/horizontal-color.svg");

// Roofline bounding box in source units; its centre is the mark's centre.
const BOX_W = 196; // x 30 to 226
const CX = 128;
const CY = 136.71; // y 57.42 to 216

const INK = "#16140F";
const ORANGE = "#FF5A1F";

// tile: background fill or null (transparent). radius: corner radius as a
// fraction of the tile size. width: mark width as a fraction of the tile.
const VARIANTS = [
  { file: "icon-192.png", size: 192, tile: INK, radius: 0.22, mark: ORANGE, width: 0.62 },
  { file: "icon-512.png", size: 512, tile: INK, radius: 0.22, mark: ORANGE, width: 0.62 },
  { file: "icon-maskable-512.png", size: 512, tile: INK, radius: 0, mark: ORANGE, width: 0.58 },
  { file: "icon-monochrome-512.png", size: 512, tile: null, mark: "#000000", width: 0.58 },
  {
    file: "apple-touch-icon.png",
    size: 180,
    tile: INK,
    radius: 0,
    mark: ORANGE,
    width: 0.6,
    opaque: true,
  },
  { file: "badge-96.png", size: 96, tile: null, mark: "#FFFFFF", width: 0.8 },
];

function svgFor(v) {
  const s = v.size;
  const k = (v.width * s) / BOX_W;
  const tx = s / 2 - CX * k;
  const ty = s / 2 - CY * k;
  const tile = v.tile
    ? `<rect width="${s}" height="${s}" rx="${v.radius * s}" fill="${v.tile}"/>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}">${tile}<path fill="${v.mark}" transform="translate(${tx} ${ty}) scale(${k})" d="${d}"/></svg>`;
}

mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
try {
  for (const v of VARIANTS) {
    const page = await browser.newPage({
      viewport: { width: v.size, height: v.size },
      deviceScaleFactor: 1,
    });
    await page.setContent(
      `<!doctype html><html><head><style>html,body{margin:0;padding:0;background:transparent}svg{display:block}</style></head><body>${svgFor(v)}</body></html>`,
    );
    await page.screenshot({
      path: new URL(v.file, outDir).pathname,
      omitBackground: !v.opaque,
      clip: { x: 0, y: 0, width: v.size, height: v.size },
    });
    await page.close();
  }
} finally {
  await browser.close();
}
