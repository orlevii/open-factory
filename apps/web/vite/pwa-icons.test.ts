import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { pwaIcons, rasterise, VARIANTS } from "./pwa-icons";

const FILES = [
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
  "icon-monochrome-512.png",
  "apple-touch-icon.png",
  "badge-96.png",
  "favicon-48.png",
];

const OPAQUE_CORNERS = new Set(["icon-maskable-512.png", "apple-touch-icon.png"]);
const ALPHA_ONLY = new Set(["icon-monochrome-512.png", "badge-96.png"]);

const isPng = (b: Buffer) => b.subarray(1, 4).toString("latin1") === "PNG";
const size = (b: Buffer) => [b.readUInt32BE(16), b.readUInt32BE(20)];

type Handler = (req: IncomingMessage, res: ServerResponse, next: () => void) => void;
type Hook = (this: unknown, ...args: unknown[]) => void;

function plugin() {
  const p = pwaIcons();
  return {
    generateBundle: p.generateBundle as Hook,
    configureServer: p.configureServer as (server: unknown) => void,
  };
}

describe("pwaIcons", () => {
  it("emits every icon of the set at its URL, at its size", () => {
    const emitted: { fileName: string; source: Buffer }[] = [];
    plugin().generateBundle.call({ emitFile: (f: (typeof emitted)[number]) => emitted.push(f) });

    expect(emitted.map((e) => e.fileName).sort()).toEqual(FILES.map((f) => `icons/${f}`).sort());
    for (const v of VARIANTS) {
      const png = emitted.find((e) => e.fileName === `icons/${v.file}`)?.source as Buffer;
      expect(isPng(png)).toBe(true);
      expect(size(png)).toEqual([v.size, v.size]);
    }
  });

  it("serves the same icons from the dev server and passes other requests on", () => {
    let handler: Handler | undefined;
    plugin().configureServer({ middlewares: { use: (h: Handler) => (handler = h) } });

    const res = { setHeader: vi.fn(), end: vi.fn() };
    const next = vi.fn();
    handler?.({ url: "/icons/icon-192.png?v=1" } as IncomingMessage, res as never, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.setHeader).toHaveBeenCalledWith("Content-Type", "image/png");
    expect(size(res.end.mock.calls[0]?.[0] as Buffer)).toEqual([192, 192]);

    for (const url of ["/icons/missing.png", "/api/health", "/"]) {
      handler?.({ url } as IncomingMessage, res as never, next);
    }
    expect(next).toHaveBeenCalledTimes(3);
  });

  const rendered = VARIANTS.map((v) => [v.file, rasterise(v).rgba] as const);

  it.each(rendered)("%s: corners are opaque or transparent as its mask needs", (file, rgba) => {
    expect(rgba[3]).toBe(OPAQUE_CORNERS.has(file) ? 255 : 0);
  });

  it.each(rendered)("%s: draws the mark", (_, rgba) => {
    let visible = 0;
    for (let i = 3; i < rgba.length; i += 4) if ((rgba[i] ?? 0) > 0) visible++;
    expect(visible / (rgba.length / 4)).toBeGreaterThan(0.05);
  });

  it.each(rendered.filter(([file]) => ALPHA_ONLY.has(file)))(
    "monochrome and badge use only alpha: every opaque pixel is white (%s)",
    (_, rgba) => {
      // Resvg's pixels are premultiplied: a white pixel of alpha a is (a, a, a, a).
      const offWhite: number[] = [];
      for (let i = 0; i < rgba.length; i += 4) {
        const a = rgba[i + 3] ?? 0;
        if (a === 0) continue;
        if (rgba[i] !== a || rgba[i + 1] !== a || rgba[i + 2] !== a) offWhite.push(i / 4);
      }
      expect(offWhite).toEqual([]);
    },
  );
});
