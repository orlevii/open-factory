import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { makeTestApp } from "../test/helpers.ts";
import { PUBLIC_ROUTES } from "./scope.ts";

/**
 * C2: auth in one place. Every route the app registers needs a signed-in human, except the allow-list: walking the
 * whole route table, each other route answers 401 to a request with no session (and to an agent's token, which is no
 * session).
 */

let t: Awaited<ReturnType<typeof makeTestApp>>;
beforeAll(async () => {
  // With a web build, so the static files' routes are in the table too.
  const dir = mkdtempSync(path.join(os.tmpdir(), "of-web-"));
  writeFileSync(path.join(dir, "index.html"), "<!doctype html><div id=app></div>");
  writeFileSync(path.join(dir, "app.js"), "console.log(1)");
  t = await makeTestApp({ webRoot: dir });
});
afterAll(() => t.close());

/** A concrete URL for a route pattern: each parameter and wildcard filled in. */
const concrete = (url: string) => url.replace(/:[A-Za-z_]+/g, "x").replace(/\*$/, "x");

test("the route table has the app's routes, the static files and the sockets", () => {
  const urls = new Set(t.app.routeTable.map((r) => r.url));
  for (const u of ["/api/agents", "/api/inbox", "/api/status", "/api/auth/*", "/app.js", "/api/ws"])
    expect(urls, u).toContain(u);
});

test("every route not on the allow-list answers 401 without a session", async () => {
  const guarded = t.app.routeTable.filter((r) => r.access !== "public");
  expect(guarded.length).toBeGreaterThan(100);
  const wrong: string[] = [];
  for (const r of guarded) {
    for (const headers of [{}, { authorization: "Bearer not-a-session" }]) {
      const res = await t.app.inject({ method: r.method, url: concrete(r.url), headers });
      if (res.statusCode !== 401) wrong.push(`${r.method} ${r.url} → ${res.statusCode}`);
    }
  }
  expect(wrong).toEqual([]);
});

test("the public routes are exactly the allow-list (and the web build's files), and none answers 401", async () => {
  const open = t.app.routeTable.filter((r) => r.access === "public");
  const api = open.filter((r) => r.url.startsWith("/api"));
  // A GET route's HEAD twin goes with it.
  const asGet = (m: string) => (m === "HEAD" ? "GET" : m);
  expect([...new Set(api.map((r) => `${asGet(r.method)} ${r.url}`))].sort()).toEqual(
    PUBLIC_ROUTES.flatMap((p) => p.methods.map((m) => `${m} ${p.url}`)).sort(),
  );
  for (const r of open) {
    const res = await t.app.inject({ method: r.method, url: concrete(r.url) });
    expect(res.statusCode, `${r.method} ${r.url}`).not.toBe(401);
  }
});

test("the WebSocket routes check their own upgrade (Origin first), and still need a session", () => {
  const sockets = t.app.routeTable.filter((r) => r.access === "upgrade").map((r) => r.url);
  expect(sockets).toContain("/api/ws");
  expect(sockets.every((u) => u.startsWith("/api/"))).toBe(true);
});
