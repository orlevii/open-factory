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
  const dir = mkdtempSync(path.join(os.tmpdir(), "bwn-web-"));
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

/**
 * The app's routes outside `/api` that are not web build files, each with the auth it takes. Only the public manifest today: a new one
 * fails this test until it is classified here, with a test that it refuses a request without its credential.
 */
const NON_API_ROUTES: readonly { method: string; url: string; auth: string }[] = [
  {
    method: "GET",
    url: "/manifest.webmanifest",
    auth: "public: the installed app's name and icons",
  },
  {
    method: "HEAD",
    url: "/manifest.webmanifest",
    auth: "public: the installed app's name and icons",
  },
];

test("outside /api, only the web build's files are open; any other route is listed with its auth", () => {
  const outside = t.app.routeTable.filter((r) => !r.url.startsWith("/api"));
  expect(outside.filter((r) => r.access === "static").map((r) => r.url)).toContain("/app.js");
  expect(
    outside.filter((r) => r.access !== "static").map((r) => ({ method: r.method, url: r.url })),
  ).toEqual(NON_API_ROUTES.map(({ method, url }) => ({ method, url })));
});

test("every route not on the allow-list answers 401 without a session", async () => {
  const guarded = t.app.routeTable.filter((r) => r.access === "session" || r.access === "upgrade");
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

test("the public routes are exactly the allow-list, and none (nor a web build file) answers 401", async () => {
  const open = t.app.routeTable.filter((r) => r.access === "public" || r.access === "static");
  const api = t.app.routeTable.filter((r) => r.access === "public");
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
