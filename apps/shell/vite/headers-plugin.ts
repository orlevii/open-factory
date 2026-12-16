import path from "node:path";
import type { Plugin } from "vite";
import { devHeaders, SHELL_HEADERS } from "../headers.ts";

const NO_STORE = ["/", "/index.html", "/manifest.webmanifest", "/sw.js", "/theme-boot.js"];

/** dist/_headers in Cloudflare Pages' format, from SHELL_HEADERS only. */
export function pagesHeaders(): string {
  const block = (pattern: string, headers: Record<string, string>) =>
    [pattern, ...Object.entries(headers).map(([k, v]) => `  ${k}: ${v}`)].join("\n");
  return `${[
    block("/*", SHELL_HEADERS),
    ...NO_STORE.map((p) => block(p, { "Cache-Control": "no-store" })),
    block("/assets/*", { "Cache-Control": "public, max-age=31536000, immutable" }),
  ].join("\n\n")}\n`;
}

/** Where the build lists every bundled module, for scripts/check-build.ts. */
export const MODULES_FILE = ".vite/modules.json";

/**
 * The shell's headers: devHeaders() on the dev server, SHELL_HEADERS on `vite preview`, and the
 * build's dist/_headers. It also writes the bundled modules' ids (relative to the repo root), since
 * Vite's manifest names only each chunk's entry.
 */
export function shellHeaders(): Plugin {
  let root = "";
  return {
    name: "brownie-shell-headers",
    configResolved(config) {
      root = path.resolve(config.root, "../..");
    },
    configureServer(server) {
      const headers = devHeaders();
      server.middlewares.use((_req, res, next) => {
        for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
        next();
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((_req, res, next) => {
        for (const [k, v] of Object.entries(SHELL_HEADERS)) res.setHeader(k, v);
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
      this.emitFile({
        type: "asset",
        fileName: MODULES_FILE,
        source: `${JSON.stringify([...modules].sort(), null, 2)}\n`,
      });
    },
  };
}
