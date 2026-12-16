// Bundles a service worker entry into one self-contained classic script (an IIFE, no imports): emitted as /sw.js by
// `vite build`, and served at the same URL by the dev server, rebuilt when any file it is made of changes.
//
// A custom plugin rather than vite-plugin-pwa's injectManifest: that pulls in workbox-build (about 130 MB of
// dependencies) and an empty precache manifest for apps/web, builds an ES module by default, serves a module worker
// with imports in dev (the contract is one classic script with no imports), and names the output after the source.

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { build, type Plugin } from "vite";

export type ServiceWorkerPluginOptions = {
  /** The worker's entry module, relative to the Vite root. */
  entry: string;
  /** The emitted file and the URL path it is served at. */
  fileName?: string;
  /** Replacements in the worker's code, as Vite's `define`. */
  define?: Record<string, string>;
};

export type WorkerBundle = {
  code: string;
  /** The files the bundle is made of (for watching in dev). */
  files: string[];
};

/** Builds the entry (an absolute path) into one minified ES2022 IIFE. */
export async function bundleWorker(opts: {
  entry: string;
  root: string;
  define?: Record<string, string>;
  mode?: string;
}): Promise<WorkerBundle> {
  const result = await build({
    configFile: false,
    root: opts.root,
    mode: opts.mode ?? "production",
    publicDir: false,
    logLevel: "warn",
    define: opts.define,
    build: {
      write: false,
      emptyOutDir: false,
      copyPublicDir: false,
      reportCompressedSize: false,
      lib: { entry: opts.entry, formats: ["iife"], name: "sw", fileName: () => "sw.js" },
      target: "es2022",
      minify: true,
    },
  });
  // Never a watcher: `build.watch` is unset.
  const outputs = Array.isArray(result) ? result : "output" in result ? [result] : [];
  const chunks = outputs.flatMap((o) => o.output).filter((o) => o.type === "chunk");
  const [chunk] = chunks;
  if (!chunk || chunks.length !== 1)
    throw new Error(`the worker built into ${chunks.length} chunks, not one script`);
  return { code: chunk.code, files: chunk.moduleIds.filter((id) => existsSync(id)) };
}

export function serviceWorkerPlugin(opts: ServiceWorkerPluginOptions): Plugin {
  const fileName = opts.fileName ?? "sw.js";
  let root = process.cwd();
  let mode = "production";
  const bundle = () =>
    bundleWorker({ entry: resolve(root, opts.entry), root, define: opts.define, mode });

  return {
    name: "brownie:service-worker",
    configResolved(config) {
      root = config.root;
      mode = config.mode;
    },
    async generateBundle() {
      const { code } = await bundle();
      this.emitFile({ type: "asset", fileName, source: code });
    },
    configureServer(server) {
      let current: Promise<WorkerBundle> | undefined;
      let files = new Set<string>();
      const latest = () => {
        if (!current) {
          const building = bundle();
          current = building;
          building.then(
            (b) => {
              files = new Set(b.files);
              server.watcher.add(b.files);
            },
            // A failed build is retried on the next request.
            () => {
              if (current === building) current = undefined;
            },
          );
        }
        return current;
      };
      const invalidate = (file: string) => {
        if (files.has(resolve(file))) current = undefined;
      };
      server.watcher.on("change", invalidate);
      server.watcher.on("unlink", invalidate);

      server.middlewares.use((req, res, next) => {
        if (req.url?.split("?")[0] !== `/${fileName}`) return next();
        latest().then(
          ({ code }) => {
            res.setHeader("Content-Type", "text/javascript");
            res.setHeader("Cache-Control", "no-cache");
            res.end(code);
          },
          (error: unknown) => next(error),
        );
      });
    },
  };
}
