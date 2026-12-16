// Bundles a service worker entry into one self-contained classic script (an IIFE, no imports): emitted as /sw.js by
// `vite build`, and served at the same URL by the dev server (never cached), rebuilt when any file it is made of
// changes.
//
// A custom plugin rather than vite-plugin-pwa's injectManifest: that pulls in workbox-build (about 130 MB of
// dependencies) and an empty precache manifest for apps/web, builds an ES module by default, serves a module worker
// with imports in dev (the contract is one classic script with no imports), and names the output after the source.

import { existsSync, readdirSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { build, type Plugin } from "vite";

/** Replacements in the worker's code, given the URL paths of every other file the build writes ([] in dev). */
export type WorkerDefine = Record<string, string> | ((files: string[]) => Record<string, string>);

export type ServiceWorkerPluginOptions = {
  /** The worker's entry module, relative to the Vite root. */
  entry: string;
  /** The emitted file and the URL path it is served at. */
  fileName?: string;
  /**
   * Replacements in the worker's code, as Vite's `define`. As a function it gets the build's files (its chunks and
   * assets, from every plugin, and the public directory's files) as URL paths, for a precache list.
   */
  define?: WorkerDefine;
};

/** Every file under `dir`, as URL paths ("/icons/a.png"); none when it doesn't exist. */
function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => `/${relative(dir, join(e.parentPath, e.name)).split(sep).join("/")}`);
}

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
  let publicDir = "";
  const bundle = (files: string[]) =>
    bundleWorker({
      entry: resolve(root, opts.entry),
      root,
      define: typeof opts.define === "function" ? opts.define(files) : opts.define,
      mode,
    });

  return {
    name: "brownie:service-worker",
    configResolved(config) {
      root = config.root;
      mode = config.mode;
      publicDir = config.publicDir && config.build.copyPublicDir ? config.publicDir : "";
    },
    generateBundle: {
      // After every other plugin's generateBundle, so the files they emit are in the list.
      order: "post",
      async handler(_options, output) {
        const emitted = Object.keys(output).map((name) => `/${name}`);
        const files = [...new Set([...emitted, ...(publicDir ? filesUnder(publicDir) : [])])]
          .filter((f) => f !== `/${fileName}`)
          .sort();
        const { code } = await bundle(files);
        this.emitFile({ type: "asset", fileName, source: code });
      },
    },
    configureServer(server) {
      let current: Promise<WorkerBundle> | undefined;
      let files = new Set<string>();
      const latest = () => {
        if (!current) {
          const building = bundle([]);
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
            res.setHeader("Cache-Control", "no-store");
            res.end(code);
          },
          (error: unknown) => next(error),
        );
      });
    },
  };
}
