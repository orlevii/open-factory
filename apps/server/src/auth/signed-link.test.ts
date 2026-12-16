import { createHmac } from "node:crypto";
import { describe, expect, test } from "vitest";
import { deriveKey } from "../crypto/keys.ts";
import { signLink, verifyLink } from "./signed-link.ts";

/** Spec §4.6: the signed link's own rules. The session behind it is checked in auth.test.ts. */

const KEY = "k".repeat(40);
const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);
const NOW_S = NOW / 1000;
const ids = { userId: "6f1c2d3e-0000-4000-8000-000000000001", sessionId: "sess-1" };
const sign = (path: string, o: { upgrade?: boolean; ttlS?: number; key?: string } = {}) =>
  signLink(o.key ?? KEY, { ...ids, path, upgrade: o.upgrade ?? false, now: NOW, ttlS: o.ttlS });
const expOf = (link: string) => Number(new URL(link, "http://x").searchParams.get("exp"));

describe("verifyLink", () => {
  test("a link verifies for its own path until it expires", () => {
    const link = sign("/api/workspace/raw?path=a.txt");
    expect(expOf(link)).toBe(NOW_S + 60);
    expect(verifyLink(KEY, "GET", link, false, NOW)).toEqual(ids);
    expect(verifyLink(KEY, "HEAD", link, false, NOW + 60_000)).toEqual(ids);
  });

  test("a link is refused one second after exp", () => {
    const link = sign("/api/workspace/raw?path=a.txt");
    expect(verifyLink(KEY, "GET", link, false, NOW + 61_000)).toBeNull();
  });

  test("a changed path is refused", () => {
    const link = sign("/api/workspace/raw?path=a.txt");
    expect(verifyLink(KEY, "GET", link.replace("path=a.txt", "path=b.txt"), false, NOW)).toBeNull();
    expect(verifyLink(KEY, "GET", link.replace("/raw?", "/raw2?"), false, NOW)).toBeNull();
  });

  test("a dot segment that resolves to the signed path is refused", () => {
    const link = sign("/api/agents/a/avatar.svg");
    expect(
      verifyLink(KEY, "GET", link.replace("/agents/a/", "/agents/b/../a/"), false, NOW),
    ).toBeNull();
  });

  test.each([
    ["an extra parameter", (l: string) => `${l}&download=1`],
    ["an extra parameter first", (l: string) => l.replace("?", "?download=1&")],
    ["an encoded copy of a signed key", (l: string) => `${l}&p%61th=b.txt`],
    ["a repeated sig", (l: string) => `${l}&sig=${new URL(l, "http://x").searchParams.get("sig")}`],
    ["a repeated exp", (l: string) => `${l}&exp=${expOf(l)}`],
    ["a repeated uid", (l: string) => `${l}&uid=${ids.userId}`],
    ["a repeated sid", (l: string) => `${l}&sid=${ids.sessionId}`],
    ["an empty parameter", (l: string) => `${l}&`],
    ["a parameter without a value", (l: string) => `${l}&download`],
  ])("an added query parameter is refused: %s", (_name, change) => {
    const link = sign("/api/workspace/raw?path=a.txt");
    expect(verifyLink(KEY, "GET", change(link), false, NOW)).toBeNull();
  });

  test("a GET link can't open a WebSocket and the reverse", () => {
    const get = sign("/api/ws");
    const upgrade = sign("/api/ws", { upgrade: true });
    expect(verifyLink(KEY, "GET", upgrade, true, NOW)).toEqual(ids);
    expect(verifyLink(KEY, "GET", get, true, NOW)).toBeNull();
    expect(verifyLink(KEY, "GET", upgrade, false, NOW)).toBeNull();
  });

  test.each(["POST", "PUT", "PATCH", "DELETE", "OPTIONS"])(
    "a link never authorizes %s",
    (method) => {
      expect(verifyLink(KEY, method, sign("/api/me"), false, NOW)).toBeNull();
      expect(verifyLink(KEY, method, sign("/api/ws", { upgrade: true }), true, NOW)).toBeNull();
    },
  );

  test("a ttl over 300 s is clamped to 300", () => {
    const link = sign("/api/me", { ttlS: 3600 });
    expect(expOf(link)).toBe(NOW_S + 300);
    expect(verifyLink(KEY, "GET", link, false, NOW + 301_000)).toBeNull();
  });

  test("a tampered sig is refused", () => {
    const link = sign("/api/me");
    const sig = new URL(link, "http://x").searchParams.get("sig") ?? "";
    const flipped = `${sig.slice(0, -2)}${sig.at(-2) === "A" ? "B" : "A"}${sig.at(-1)}`;
    expect(verifyLink(KEY, "GET", link.replace(sig, flipped), false, NOW)).toBeNull();
    expect(verifyLink(KEY, "GET", link.replace(sig, `${sig}A`), false, NOW)).toBeNull();
    expect(verifyLink(KEY, "GET", link.replace(`sig=${sig}`, "sig="), false, NOW)).toBeNull();
  });

  test("a link signed under another secret key is refused", () => {
    expect(verifyLink(KEY, "GET", sign("/api/me", { key: "o".repeat(40) }), false, NOW)).toBeNull();
  });

  test("a swapped uid or sid is refused", () => {
    const link = sign("/api/me");
    expect(verifyLink(KEY, "GET", link.replace("sid=sess-1", "sid=sess-2"), false, NOW)).toBeNull();
    expect(verifyLink(KEY, "GET", link.replace(ids.userId, "someone-else"), false, NOW)).toBeNull();
  });

  test.each(["", "1e10", "0x10", " 1", "-1", "1.5", "99999999999999999999"])(
    "a malformed exp %j is refused even when signed",
    (exp) => {
      // Signed with the real key over the malformed exp, so only the exp check can refuse it.
      const mac = createHmac("sha256", deriveKey(KEY, "signed-link"))
        .update(`v1\n${ids.userId}\n${ids.sessionId}\n${exp}\nGET\n/api/me\n`)
        .digest("base64url");
      const url = `/api/me?uid=${ids.userId}&sid=${ids.sessionId}&exp=${encodeURIComponent(exp)}&sig=${mac}`;
      expect(verifyLink(KEY, "GET", url, false, NOW)).toBeNull();
    },
  );

  test("the signed string is bound to the documented fields", () => {
    // A well-formed link built from the documented format verifies: the format is the contract B2 and others mint to.
    const exp = NOW_S + 60;
    const mac = createHmac("sha256", deriveKey(KEY, "signed-link"))
      .update(`v1\n${ids.userId}\n${ids.sessionId}\n${exp}\nGET\n/api/x\na=1&b=2`)
      .digest("base64url");
    const url = `/api/x?b=2&a=1&uid=${ids.userId}&sid=${ids.sessionId}&exp=${exp}&sig=${mac}`;
    expect(verifyLink(KEY, "GET", url, false, NOW)).toEqual(ids);
  });
});

describe("signLink", () => {
  test("a path with spaces or an odd parameter is normalized so the browser's request verifies", () => {
    const link = sign("/api/workspace/raw?path=my file.txt&download");
    expect(link).toMatch(/^\/api\/workspace\/raw\?path=my\+file\.txt&download=&uid=/);
    expect(verifyLink(KEY, "GET", link, false, NOW)).toEqual(ids);
  });

  test.each([
    "https://evil.example/api/me",
    "//evil.example/api/me",
    "api/me",
    "/api/me?sig=x",
    "/api/me?exp=1",
    "/api/me?a=1&a=2",
  ])("%s can't be signed", (path) => {
    expect(() => sign(path)).toThrow();
  });
});
