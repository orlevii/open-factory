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

/** Serves the built SPA. Returns false (API-only) when the folder is missing. */
export async function registerStatic(
  app: FastifyInstance,
  webRoot: string | undefined,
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
      if (name === "sw.js" || name === "offline.html" || name === "index.html")
        res.header("cache-control", "no-cache");
      if (name === "sw.js") res.header("content-type", "text/javascript; charset=utf-8");
      if (name.endsWith(".webmanifest")) res.header("content-type", "application/manifest+json");
    },
  });
  app.setNotFoundHandler((request, reply) => {
    if ((request.method === "GET" || request.method === "HEAD") && !isApiPath(request.url))
      return reply.sendFile("index.html");
    return reply.code(404).send(notFoundBody);
  });
  return true;
}
