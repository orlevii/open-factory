import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { bundleWorker, serviceWorkerPlugin } from "./sw-plugin.ts";

const pushWorker = resolve(import.meta.dirname, "../src/push-worker/index.ts");

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "sw-plugin-"));
  writeFileSync(join(dir, "greeting.ts"), `export const greeting = "first";\n`);
  writeFileSync(
    join(dir, "entry.ts"),
    [
      `import { installWorker } from ${JSON.stringify(pushWorker)};`,
      `import { greeting } from "./greeting.ts";`,
      `declare const self: ServiceWorkerGlobalScope;`,
      `declare const __BUILD__: string;`,
      `installWorker(self, {`,
      `  base: "",`,
      `  api: (p, i) => fetch(p, i),`,
      `  offline: { kind: "page", cache: "c", url: "/offline.html" },`,
      `  title: async (p) => p.title + greeting + __BUILD__,`,
      `  push: true,`,
      `});`,
    ].join("\n"),
  );
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Runs a bundle as a classic script with `self` bound to a fake scope; returns the event types it listens to. */
function listenedEvents(code: string): string[] {
  const types: string[] = [];
  const self = { addEventListener: (type: string) => types.push(type) };
  new Function("self", code)(self);
  return types;
}

describe("the service worker build", () => {
  test("the build emits one self-contained sw.js", async () => {
    const { code } = await bundleWorker({
      entry: join(dir, "entry.ts"),
      root: dir,
      define: { __BUILD__: JSON.stringify("b42") },
    });
    expect(code).not.toMatch(/\bimport\s*[\s{*("'`]/);
    expect(() => new Function(code)).not.toThrow();
    expect(code).toContain("b42");
    expect(listenedEvents(code).sort()).toEqual(
      ["activate", "fetch", "install", "message", "notificationclick", "push"].sort(),
    );
  });

  describe("in dev", () => {
    let server: ViteDevServer;
    let origin: string;

    beforeAll(async () => {
      server = await createServer({
        configFile: false,
        root: dir,
        logLevel: "silent",
        plugins: [
          serviceWorkerPlugin({ entry: "entry.ts", define: { __BUILD__: JSON.stringify("dev") } }),
        ],
        server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
      });
      await server.listen();
      const address = server.httpServer?.address() as AddressInfo;
      origin = `http://127.0.0.1:${address.port}`;
    });

    afterAll(() => server.close());

    test("the dev server serves the worker at /sw.js as JavaScript, never cached", async () => {
      const res = await fetch(`${origin}/sw.js?v=1`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/javascript");
      expect(res.headers.get("cache-control")).toBe("no-cache");
      const code = await res.text();
      expect(() => new Function(code)).not.toThrow();
      expect(listenedEvents(code)).toContain("push");
    });

    test("a change to a file the worker imports rebuilds it", async () => {
      expect(await (await fetch(`${origin}/sw.js`)).text()).toContain("first");
      const file = join(dir, "greeting.ts");
      writeFileSync(file, `export const greeting = "second";\n`);
      server.watcher.emit("change", file);
      const code = await (await fetch(`${origin}/sw.js`)).text();
      expect(code).toContain("second");
      expect(code).not.toContain("first");
    });
  });
});
