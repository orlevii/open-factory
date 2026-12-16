import { createHash } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { makeTestApp, signUp } from "../test/helpers.ts";
import { testJpeg, testPng } from "../test/png.ts";

/** Spec §4.4: the team icon, stored on the settings row, uploaded with a session and served publicly. */
let t: Awaited<ReturnType<typeof makeTestApp>>;
let cookie: string;
beforeAll(async () => {
  t = await makeTestApp();
  ({ cookie } = await signUp(t.app));
});
afterAll(async () => {
  await t.close();
});

const MAX = 262_144;
let fills = 0;
/** A valid pair, different from every other pair made here. */
const pair = () => {
  fills += 1;
  return { icon: testPng(256, 256, 2_000, fills), maskable: testPng(512, 512, 3_000, fills) };
};
const b64 = (p: { icon: Buffer; maskable: Buffer }) => ({
  icon: p.icon.toString("base64"),
  maskable: p.maskable.toString("base64"),
});
const put = (payload: object, headers: Record<string, string> = { cookie }) =>
  t.app.inject({ method: "PUT", url: "/api/team/icon", headers, payload });
const upload = async (p = pair()) => {
  const res = await put(b64(p));
  expect(res.statusCode, res.body).toBe(200);
  return { ...p, hash: res.json().iconHash as string };
};
const get = (url: string, headers: Record<string, string> = {}) =>
  t.app.inject({ method: "GET", url, headers });

const expectServedHeaders = (headers: Record<string, unknown>) => {
  expect(headers["content-type"]).toBe("image/png");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["content-security-policy"]).toBe("default-src 'none'; frame-ancestors 'none'");
};

test("an uploaded icon is served at its hash URL with immutable caching", async () => {
  const { icon, maskable, hash } = await upload();
  expect(hash).toBe(
    createHash("sha256")
      .update(Buffer.concat([icon, maskable]))
      .digest("hex")
      .slice(0, 16),
  );
  for (const [url, bytes] of [
    [`/api/team/icon/${hash}.png`, icon],
    [`/api/team/maskable/${hash}.png`, maskable],
  ] as const) {
    // Public: no session.
    const res = await get(url);
    expect(res.statusCode, url).toBe(200);
    expect(res.rawPayload.equals(bytes), url).toBe(true);
    expectServedHeaders(res.headers);
    expect(res.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
  }
});

test("the stable favicon URL serves the current icon with an ETag, and 304 when it matches", async () => {
  const { icon, hash } = await upload();
  const res = await get("/api/team/icon.png");
  expect(res.statusCode).toBe(200);
  expect(res.rawPayload.equals(icon)).toBe(true);
  expectServedHeaders(res.headers);
  expect(res.headers["cache-control"]).toBe("no-cache");
  expect(res.headers.etag).toBe(`"${hash}"`);
  const again = await get("/api/team/icon.png", { "if-none-match": `"${hash}"` });
  expect(again.statusCode).toBe(304);
  expect(again.rawPayload.length).toBe(0);
  const stale = await get("/api/team/icon.png", { "if-none-match": `"0000000000000000"` });
  expect(stale.statusCode).toBe(200);
});

const big = testPng(256, 256, MAX + 1);
test.each([
  ["a JPEG", () => ({ ...b64(pair()), icon: testJpeg().toString("base64") })],
  ["a 257×256 icon", () => ({ ...b64(pair()), icon: testPng(257, 256).toString("base64") })],
  [
    "a 512×511 maskable",
    () => ({ ...b64(pair()), maskable: testPng(512, 511).toString("base64") }),
  ],
  ["an icon over 262,144 bytes", () => ({ ...b64(pair()), icon: big.toString("base64") })],
  [
    "a maskable over 262,144 bytes",
    () => ({ ...b64(pair()), maskable: testPng(512, 512, MAX + 1).toString("base64") }),
  ],
  ["the icons swapped", () => ({ icon: b64(pair()).maskable, maskable: b64(pair()).icon })],
  ["no maskable", () => ({ icon: b64(pair()).icon })],
  ["non-string fields", () => ({ icon: 42, maskable: null })],
])("a bad upload is refused and the old icon kept: %s", async (_name, body) => {
  const before = await upload();
  const res = await put(body());
  expect(res.statusCode).toBe(400);
  expect(res.json()).toEqual({
    error: { code: "invalid_icon", message: "This image couldn't be used." },
  });
  const now = await get("/api/team/icon.png");
  expect(now.statusCode).toBe(200);
  expect(now.headers.etag).toBe(`"${before.hash}"`);
  expect((await get(`/api/team/icon/${before.hash}.png`)).statusCode).toBe(200);
});

test("an icon of exactly 262,144 bytes is taken", async () => {
  const icon = testPng(256, 256, MAX);
  const { hash } = await upload({ icon, maskable: testPng(512, 512, MAX) });
  expect((await get(`/api/team/icon/${hash}.png`)).rawPayload.equals(icon)).toBe(true);
});

test("the upload and the reset need a session", async () => {
  const before = await upload();
  expect((await put(b64(pair()), {})).statusCode).toBe(401);
  const del = await t.app.inject({ method: "DELETE", url: "/api/team/icon" });
  expect(del.statusCode).toBe(401);
  expect((await get("/api/team/icon.png")).headers.etag).toBe(`"${before.hash}"`);
});

test("the settings read never carries icon bytes", async () => {
  await upload({ icon: testPng(256, 256, MAX, 7), maskable: testPng(512, 512, MAX, 7) });
  const res = await get("/api/settings/team", { cookie });
  expect(res.statusCode).toBe(200);
  expect(res.body.length).toBeLessThan(2_000);
  expect(t.app.teamSettings.get()).not.toHaveProperty("iconPng");
  expect(t.app.teamSettings.get()).not.toHaveProperty("maskablePng");
});

test("a reset returns the favicon to the default", async () => {
  const { hash } = await upload();
  const del = await t.app.inject({ method: "DELETE", url: "/api/team/icon", headers: { cookie } });
  expect(del.statusCode).toBe(204);
  const res = await get("/api/team/icon.png");
  expect(res.statusCode).toBe(302);
  expect(res.headers.location).toBe("/icons/favicon-48.png");
  expect(res.headers.etag).toBeUndefined();
  expect((await get(`/api/team/icon/${hash}.png`)).statusCode).toBe(404);
  expect((await get(`/api/team/maskable/${hash}.png`)).statusCode).toBe(404);
});

test("an old hash URL is gone after a new upload", async () => {
  const old = await upload();
  const next = await upload();
  expect(next.hash).not.toBe(old.hash);
  expect((await get(`/api/team/icon/${old.hash}.png`)).statusCode).toBe(404);
  expect((await get(`/api/team/maskable/${old.hash}.png`)).statusCode).toBe(404);
  expect((await get(`/api/team/icon/${next.hash}.png`)).statusCode).toBe(200);
});

test("an unknown or malformed hash URL is 404", async () => {
  const { hash } = await upload();
  for (const file of ["0000000000000000.png", hash, `${hash}.jpg`, `${hash.toUpperCase()}.png`]) {
    expect((await get(`/api/team/icon/${file}`)).statusCode, file).toBe(404);
  }
});
