import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { pwaIcons, VARIANTS } from "./pwa-icons";

const FILES = [
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
  "icon-monochrome-512.png",
  "apple-touch-icon.png",
  "badge-96.png",
];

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
});
