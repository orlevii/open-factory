import { describe, expect, test, vi } from "vitest";
import { claimCode, signOutRemote } from "./api.ts";

/** A fetch that answers every call with `answer()`. */
const serving = (answer: () => Response | Promise<Response>) =>
  vi.fn<typeof fetch>(async () => answer());

const CLAIMED = { token: "new-session", user: { name: "Ada", email: "ada@example.com" } };

describe("claimCode", () => {
  test("posts the code to the stored origin only, with no bearer, cookies, referrer or redirects", async () => {
    const f = serving(() => Response.json(CLAIMED));
    expect(await claimCode("https://a.example", "the-code", f)).toEqual({ ok: true, ...CLAIMED });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] ?? [];
    expect(String(url)).toBe("https://a.example/api/shell/claim");
    expect(init).toMatchObject({
      method: "POST",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
    });
    expect(JSON.parse(String(init?.body))).toEqual({ code: "the-code" });
    expect(new Headers(init?.headers).get("authorization")).toBeNull();
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  test.each([
    "https://a.example/",
    "https://a.example/path",
    "https://user@a.example",
    "not a url",
  ])("an origin that isn't bare (%s) is never called", async (origin) => {
    const f = serving(() => Response.json(CLAIMED));
    expect(await claimCode(origin, "the-code", f)).toEqual({ ok: false, reason: "unreachable" });
    expect(f).not.toHaveBeenCalled();
  });

  test("a used, expired or unknown code is code_invalid", async () => {
    const f = serving(() => Response.json({ error: "code_invalid" }, { status: 400 }));
    expect(await claimCode("https://a.example", "the-code", f)).toEqual({
      ok: false,
      reason: "code_invalid",
    });
  });

  test("too many claims is rate_limited", async () => {
    const f = serving(() => Response.json({ error: "rate_limited" }, { status: 429 }));
    expect(await claimCode("https://a.example", "the-code", f)).toEqual({
      ok: false,
      reason: "rate_limited",
    });
  });

  test.each<[string, () => Response | Promise<Response>]>([
    ["a 500", () => new Response(null, { status: 500 })],
    ["a 404", () => new Response(null, { status: 404 })],
    ["a body that isn't JSON", () => new Response("not json", { status: 200 })],
    ["a body without a token", () => Response.json({ user: CLAIMED.user })],
    ["a body without the user", () => Response.json({ token: "t" })],
    [
      "a network failure",
      () => {
        throw new TypeError("Failed to fetch");
      },
    ],
  ])("%s is unreachable", async (_name, answer) => {
    expect(await claimCode("https://a.example", "the-code", serving(answer))).toEqual({
      ok: false,
      reason: "unreachable",
    });
  });

  test("the code is never logged", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    try {
      for (const answer of [
        () => new Response(null, { status: 500 }),
        () => {
          throw new TypeError("Failed to fetch");
        },
      ])
        await claimCode("https://a.example", "secret-code", serving(answer));
      for (const spy of spies) expect(JSON.stringify(spy.mock.calls)).not.toContain("secret-code");
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe("signOutRemote", () => {
  test("posts the bearer to the server's sign-out route without cookies, referrer or redirects", async () => {
    const f = serving(() => new Response(null, { status: 200 }));
    await signOutRemote("https://a.example", "t", f);
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] ?? [];
    expect(String(url)).toBe("https://a.example/api/auth/sign-out");
    expect(init).toMatchObject({
      method: "POST",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
    });
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer t");
  });

  test("an origin that isn't bare is never called", async () => {
    const f = serving(() => new Response(null, { status: 200 }));
    await signOutRemote("https://a.example/evil", "t", f);
    expect(f).not.toHaveBeenCalled();
  });

  test("a network failure is swallowed", async () => {
    const f = serving(() => {
      throw new TypeError("Failed to fetch");
    });
    await expect(signOutRemote("https://a.example", "t", f)).resolves.toBeUndefined();
  });
});
