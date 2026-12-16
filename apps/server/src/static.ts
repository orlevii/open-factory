import { existsSync } from "node:fs";
import path from "node:path";
import fastifyStatic from "@fastify/static";
import type { FastifyInstance } from "fastify";
import { notFoundBody } from "./errors.ts";

/** Whether a URL is the API's (`/api` and below), not the web build's. */
export const isApiPath = (url: string) => {
  const p = url.split("?", 1)[0] ?? url;
  return p === "/api" || p.startsWith("/api/");
};

/**
 * The `Content-Security-Policy` of every HTML page the server sends (spec §4.3): only the server itself and the
 * allowed Brownie apps (`clientOrigins`) may frame it; with client origins off, the server only.
 */
export const frameAncestors = (clientOrigins: readonly string[]): string =>
  ["frame-ancestors", "'self'", ...clientOrigins].join(" ");

/** The web build's HTML pages: the app shell (also the SPA fallback) and the offline page. */
const HTML_PAGES = new Set(["index.html", "offline.html"]);

/**
 * Serves the built SPA. Returns false (API-only) when the folder is missing. `htmlCsp` (from `frameAncestors`) goes
 * on every HTML page, the SPA fallback included.
 */
export async function registerStatic(
  app: FastifyInstance,
  webRoot: string | undefined,
  htmlCsp: string,
): Promise<boolean> {
  if (!webRoot || !existsSync(path.join(webRoot, "index.html"))) {
    app.log.warn({ webRoot }, "web UI build not found; serving the API only");
    app.setNotFoundHandler((_req, reply) => reply.code(404).send(notFoundBody));
    return false;
  }
  await app.register(fastifyStatic, {
    root: webRoot,
    wildcard: false,
    setHeaders(res, filePath) {
      const name = path.basename(filePath);
      // Revalidate on every load so a deploy is picked up at once (the service worker
      // update check and the app shell must never be served stale).
      if (name === "sw.js" || HTML_PAGES.has(name)) res.header("cache-control", "no-cache");
      if (HTML_PAGES.has(name)) res.header("content-security-policy", htmlCsp);
      if (name === "sw.js") res.header("content-type", "text/javascript; charset=utf-8");
      if (name.endsWith(".webmanifest")) res.header("content-type", "application/manifest+json");
    },
  });
  app.setNotFoundHandler((request, reply) => {
    if ((request.method === "GET" || request.method === "HEAD") && !isApiPath(request.url))
      return reply.header("content-security-policy", htmlCsp).sendFile("index.html");
    return reply.code(404).send(notFoundBody);
  });
  return true;
}
