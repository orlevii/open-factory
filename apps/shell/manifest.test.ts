import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { VARIANTS } from "../web/vite/pwa-icons.ts";

const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
const manifest = JSON.parse(read("./public/manifest.webmanifest")) as {
  icons: { src: string; sizes: string; type: string; purpose?: string }[];
};
const emitted = new Map(VARIANTS.map((v) => [`/icons/${v.file}`, v]));

describe("manifest icons", () => {
  it("lists at least the any, maskable and monochrome purposes", () => {
    const purposes = new Set(manifest.icons.map((i) => i.purpose));
    expect(purposes).toEqual(new Set(["any", "maskable", "monochrome"]));
  });

  it.each(manifest.icons)("$src is emitted by the icon plugin at the declared size", (icon) => {
    const variant = emitted.get(icon.src);
    expect(variant).toBeDefined();
    expect(icon.sizes).toBe(`${variant?.size}x${variant?.size}`);
    expect(icon.type).toBe("image/png");
  });

  it("index.html's icon links point at emitted files", () => {
    const html = read("./index.html");
    const hrefs = [
      ...html.matchAll(/<link rel="(?:icon|apple-touch-icon)"[^>]*href="([^"]+)"/g),
    ].map((m) => m[1]);
    expect(hrefs.sort()).toEqual(["/icons/apple-touch-icon.png", "/icons/favicon-48.png"]);
    for (const href of hrefs) expect(emitted.has(href as string)).toBe(true);
  });
});
