/**
 * The shell contract over HTTP (spec §5): the shell's own client (`src/lib/api.ts`, `src/lib/discovery.ts`) against
 * a real server, with the Origin header a browser would send from the Brownie app. Each test fails if the server's
 * side of its rule breaks.
 */
import { SHELL_CONTRACT_VERSION, shellDiscoverySchema } from "@brownie/shared";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { claimCode, fetchUnread, signOutRemote } from "../src/lib/api.ts";
import { negotiate } from "../src/lib/contract.ts";
import { discover } from "../src/lib/discovery.ts";
import { type ContractServer, contractServer, fetchFrom } from "./server.ts";

let s: ContractServer;

beforeAll(async () => {
  s = await contractServer();
}, 60_000);
afterAll(() => s?.close());

/** `fetchFrom`, keeping the last response so a test can read its CORS headers. */
function recording(origin: string) {
  const inner = fetchFrom(origin);
  const seen: Response[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const res = await inner(input, init);
    seen.push(res);
    return res;
  };
  return { fetchImpl, last: () => seen.at(-1) };
}

const bearerCall = (method: string, path: string, token: string, body?: object) =>
  fetchFrom(s.clientOrigin)(`${s.origin}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    credentials: "omit",
    redirect: "error",
  });

describe("the shell contract over HTTP", () => {
  test("discovery answers any origin and says whether it is allowed", async () => {
    const res = await fetchFrom(s.clientOrigin)(`${s.origin}/api/shell`, { credentials: "omit" });
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect((res.headers.get("vary") ?? "").split(",").map((v) => v.trim().toLowerCase())).toContain(
      "origin",
    );
    const body = shellDiscoverySchema.parse(await res.json());
    expect(body.allowed).toBe(true);
    expect(body.origin).toBe(s.origin);

    const other = await fetchFrom("https://other.example")(`${s.origin}/api/shell`, {
      credentials: "omit",
    });
    expect(other.headers.get("access-control-allow-origin")).toBe("*");
    expect(shellDiscoverySchema.parse(await other.json()).allowed).toBe(false);

    // The shell's own discovery accepts it.
    const found = await discover(s.origin, fetchFrom(s.clientOrigin));
    expect(found).toMatchObject({ kind: "ok", info: { allowed: true, origin: s.origin } });
  });

  test("this shell accepts the server's contract range", async () => {
    const body = shellDiscoverySchema.parse(
      await (
        await fetchFrom(s.clientOrigin)(`${s.origin}/api/shell`, { credentials: "omit" })
      ).json(),
    );
    const { version, min } = body.contract;
    // Against a release server (CONTRACT_SERVER_URL) this is the version check: too old or too new fails by name.
    expect(
      negotiate({ version, min }).kind,
      `the server's contract {version: ${version}, min: ${min}} and this shell (S=${SHELL_CONTRACT_VERSION})`,
    ).toBe("ok");
  });

  test("unread with a bearer from the client origin", async () => {
    const r = recording(s.clientOrigin);
    expect(await fetchUnread(s.origin, s.bearer, r.fetchImpl)).toEqual({ count: 0 });
    expect(r.last()?.headers.get("access-control-allow-origin")).toBe(s.clientOrigin);
  });

  test("an internal route gives a client origin no CORS", async () => {
    const res = await bearerCall("GET", "/api/agents", s.bearer);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  test("push subscribe and delete with a bearer", async () => {
    const created = await bearerCall("POST", "/api/push/subscriptions", s.bearer, {
      endpoint: "https://push.example.com/send/contract",
      keys: { p256dh: "p256dh-key", auth: "auth-key" },
      deviceName: "Brownie app",
      timeZone: "Europe/Paris",
    });
    expect(created.status).toBe(201);
    expect(created.headers.get("access-control-allow-origin")).toBe(s.clientOrigin);
    const { id } = (await created.json()) as { id: string };

    const deleted = await bearerCall("DELETE", `/api/push/subscriptions/${id}`, s.bearer);
    expect(deleted.status).toBe(204);
    expect(deleted.headers.get("access-control-allow-origin")).toBe(s.clientOrigin);
  });

  test("sign-out with a bearer ends the token", async () => {
    const token = await s.newBearer();
    const fromClient = fetchFrom(s.clientOrigin);
    expect(await fetchUnread(s.origin, token, fromClient)).toEqual({ count: 0 });
    await signOutRemote(s.origin, token, fromClient);
    expect(await fetchUnread(s.origin, token, fromClient)).toEqual({ signedOut: true });
    // Only that session ended.
    expect(await fetchUnread(s.origin, s.bearer, fromClient)).toEqual({ count: 0 });
  });

  test("a code minted on the server is claimed from the shell", async (ctx) => {
    // Minting is apps/web's call, with its cookie session on the server's own origin.
    const minted = await fetchFrom(s.origin)(`${s.origin}/api/shell/codes`, {
      method: "POST",
      headers: { cookie: s.cookie },
    });
    if (!s.local && minted.status === 404) {
      ctx.skip("this server predates the one-time add codes");
    }
    expect(minted.status).toBe(201);
    const link = new URL(((await minted.json()) as { url: string }).url);
    expect(link.origin).toBe(s.clientOrigin);
    expect(link.pathname).toBe("/add");
    expect(link.searchParams.get("server")).toBe(new URL(s.origin).host);
    const code = new URLSearchParams(link.hash.slice(1)).get("code");
    expect(code).toBeTruthy();

    const r = recording(s.clientOrigin);
    const claimed = await claimCode(s.origin, code ?? "", r.fetchImpl);
    expect(r.last()?.headers.get("access-control-allow-origin")).toBe(s.clientOrigin);
    expect(claimed).toMatchObject({ ok: true, user: s.user });
    if (!claimed.ok) return;
    // The device's own new session, which works as the shell's bearer.
    // `s.bearer` is the signed `token.sig` form; the claim returns the raw token, so compare the token part.
    expect(claimed.token).not.toBe(s.bearer.split(".")[0]);
    expect(await fetchUnread(s.origin, claimed.token, r.fetchImpl)).toEqual({ count: 0 });

    // A code works once.
    expect(await claimCode(s.origin, code ?? "", r.fetchImpl)).toEqual({
      ok: false,
      reason: "code_invalid",
    });
  });
});
