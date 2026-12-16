import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import { devHeaders, SHELL_HEADERS } from "../headers.ts";

/**
 * dist/_headers in Cloudflare Pages' format, from SHELL_HEADERS only. Pages applies every matching rule in
 * order and joins a header set twice with a comma, so `/*` makes the page, every client route's fallback and
 * the unhashed public files no-store, and `/assets/*` (after it) detaches that before marking hashed files
 * immutable.
 */
export function pagesHeaders(): string {
  const block = (pattern: string, lines: string[]) =>
    [pattern, ...lines.map((l) => `  ${l}`)].join("\n");
  const set = (headers: Record<string, string>) =>
    Object.entries(headers).map(([k, v]) => `${k}: ${v}`);
  return `${[
    block("/*", set({ ...SHELL_HEADERS, "Cache-Control": "no-store" })),
    block("/assets/*", [
      "! Cache-Control",
      ...set({ "Cache-Control": "public, max-age=31536000, immutable" }),
    ]),
  ].join("\n\n")}\n`;
}

/**
 * Where the build lists every bundled module, for scripts/check-build.ts: under node_modules/.cache (ignored
 * by git), so it never ships in dist.
 */
export const MODULES_FILE = "node_modules/.cache/brownie-shell/modules.json";

/**
 * The shell's headers: devHeaders() on the dev server, SHELL_HEADERS on `vite preview`, and the
 * build's dist/_headers. It also writes the bundled modules' ids (relative to the repo root), since
 * Vite's manifest names only each chunk's entry.
 */
export function shellHeaders(): Plugin {
  let root = "";
  let modulesFile = "";
  return {
    name: "brownie-shell-headers",
    configResolved(config) {
      root = path.resolve(config.root, "../..");
      modulesFile = path.resolve(config.root, MODULES_FILE);
    },
    buildStart() {
      // A failed build must not leave the last build's list for check-build to pass on.
      rmSync(modulesFile, { force: true });
    },
    configureServer(server) {
      const headers = devHeaders();
      server.middlewares.use((_req, res, next) => {
        for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
        next();
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        for (const [k, v] of Object.entries(SHELL_HEADERS)) res.setHeader(k, v);
        // The worker script, as dist/_headers (and the dev server) serve it: never cached, so a deploy is picked up.
        if (req.url?.split("?")[0] === "/sw.js") res.setHeader("Cache-Control", "no-store");
        next();
      });
    },
    generateBundle(_options, bundle) {
      const modules = new Set<string>();
      for (const output of Object.values(bundle)) {
        if (output.type !== "chunk") continue;
        for (const id of output.moduleIds)
          if (!id.startsWith("\0")) modules.add(path.relative(root, id.split("?")[0] ?? id));
      }
      this.emitFile({ type: "asset", fileName: "_headers", source: pagesHeaders() });
      mkdirSync(path.dirname(modulesFile), { recursive: true });
      writeFileSync(modulesFile, `${JSON.stringify([...modules].sort(), null, 2)}\n`);
    },
  };
}
