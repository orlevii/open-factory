import { describe, expect, test } from "vitest";
import {
  claimSessionHandle,
  resolveSessionHandle,
  sessionDisplayName,
  sessionHandle,
  sessionNameLimit,
} from "./handle.ts";

const none = async () => undefined;

describe("a session handle", () => {
  test("is parent-slug of the name", () => {
    expect(sessionHandle("of-cpo", "Pricing", "abcde")).toEqual({
      ok: true,
      handle: "of-cpo-pricing",
    });
    expect(sessionHandle("of-cpo", "  Q3 plan!! v2 ", "abcde")).toEqual({
      ok: true,
      handle: "of-cpo-q3-plan-v2",
    });
  });

  test("a name with no letter or digit is unusable", () => {
    expect(sessionHandle("of-cpo", "!!!", "abcde")).toMatchObject({
      ok: false,
      code: "name_unusable",
    });
  });

  test("a name over the limit is refused with the limit, never cut", () => {
    const parent = "p".repeat(30);
    expect(sessionNameLimit(parent)).toBe(9);
    expect(sessionHandle(parent, "123456789", "abcde")).toEqual({
      ok: true,
      handle: `${parent}-123456789`,
    });
    expect(sessionHandle(parent, "1234567890", "abcde")).toMatchObject({
      ok: false,
      code: "name_too_long",
      limit: 9,
    });
    expect(sessionNameLimit("of-cpo")).toBe(24);
    expect(sessionHandle("of-cpo", "n".repeat(25), "abcde")).toMatchObject({
      code: "name_too_long",
      limit: 24,
    });
  });

  test("no name gives parent-suffix", () => {
    for (const name of [undefined, "", "   "])
      expect(sessionHandle("of-cpo", name, "k7x2m")).toEqual({ ok: true, handle: "of-cpo-k7x2m" });
    expect(sessionHandle("of-cpo", undefined)).toMatchObject({
      handle: expect.stringMatching(/^of-cpo-[a-z0-9]{5}$/),
    });
  });

  test("with a parent handle of 39 or 40 characters only an unnamed session is possible, and the parent part is cut, never the suffix", () => {
    for (const len of [39, 40]) {
      const parent = "p".repeat(len);
      expect(sessionNameLimit(parent)).toBeLessThan(1);
      expect(sessionHandle(parent, "x", "abcde")).toMatchObject({
        ok: false,
        code: "name_too_long",
        limit: 0,
      });
      const r = sessionHandle(parent, undefined, "abcde");
      expect(r).toEqual({ ok: true, handle: `${"p".repeat(34)}-abcde` });
    }
  });

  test("a cut parent part doesn't leave a double hyphen", () => {
    const parent = `${"a".repeat(33)}-bcdef`;
    const r = sessionHandle(parent, undefined, "abcde");
    expect(r).toEqual({ ok: true, handle: `${"a".repeat(33)}-abcde` });
  });
});

describe("resolving a session handle", () => {
  test("a taken named handle is refused with its state and ref, whether live or archived", async () => {
    const held = (state: "live" | "archived") => async (h: string) =>
      h === "of-cpo-pricing" ? { state, ref: "abcd2345" } : undefined;
    expect(await resolveSessionHandle("of-cpo", "pricing", held("live"))).toMatchObject({
      ok: false,
      code: "handle_taken",
      state: "live",
      ref: "abcd2345",
    });
    expect(await resolveSessionHandle("of-cpo", "Pricing", held("archived"))).toMatchObject({
      ok: false,
      code: "handle_taken",
      state: "archived",
      ref: "abcd2345",
    });
    expect(await resolveSessionHandle("of-cpo", "other", held("live"))).toEqual({
      ok: true,
      handle: "of-cpo-other",
    });
  });

  test("an unnamed handle that collides retries with a new suffix, up to 5 tries", async () => {
    const suffixes = ["aaaaa", "bbbbb", "ccccc"];
    const taken = new Set(["of-cpo-aaaaa", "of-cpo-bbbbb"]);
    const r = await resolveSessionHandle(
      "of-cpo",
      undefined,
      async (h) => (taken.has(h) ? { state: "live", ref: "x" } : undefined),
      () => suffixes.shift() ?? "zzzzz",
    );
    expect(r).toEqual({ ok: true, handle: "of-cpo-ccccc" });
    let calls = 0;
    const never = await resolveSessionHandle(
      "of-cpo",
      undefined,
      async () => {
        calls++;
        return { state: "live", ref: "x" };
      },
      () => "abcde",
    );
    expect(never.ok).toBe(false);
    expect(calls).toBe(5);
  });

  test("a taken handle's message names a session only when a session holds it, and says whether one does (M6, Q92)", async () => {
    const held =
      (session: boolean, state: "live" | "archived" = "live") =>
      async () => ({
        state,
        ref: "abcd2345",
        session,
      });
    expect(await resolveSessionHandle("of-cpo", "pricing", held(true))).toMatchObject({
      session: true,
      message: "There's already a session called pricing: @of-cpo-pricing.",
    });
    expect(await resolveSessionHandle("of-cpo", "pricing", held(true, "archived"))).toMatchObject({
      session: true,
      message: "There's an archived session called pricing: @of-cpo-pricing.",
    });
    expect(await resolveSessionHandle("of-cpo", "pricing", held(false))).toMatchObject({
      session: false,
      message: "@of-cpo-pricing is already taken. Choose another name.",
    });
    expect(await resolveSessionHandle("of-cpo", "pricing", held(false, "archived"))).toMatchObject({
      session: false,
      message: "@of-cpo-pricing belongs to an archived agent. Choose another name.",
    });
  });

  test("a name's length is checked without its surrounding spaces (M6)", () => {
    const limit = sessionNameLimit("of-cpo");
    expect(sessionHandle("of-cpo", `  ${"a".repeat(limit)}  `, "abcde")).toEqual({
      ok: true,
      handle: `of-cpo-${"a".repeat(limit)}`,
    });
  });

  test("a name that fits and is free resolves", async () => {
    expect(await resolveSessionHandle("of-cpo", "pricing", none)).toEqual({
      ok: true,
      handle: "of-cpo-pricing",
    });
  });
});

test("the display name is parent name · name, or the suffix when unnamed", () => {
  expect(sessionDisplayName("Factory CPO", "pricing", "of-cpo-pricing")).toBe(
    "Factory CPO · pricing",
  );
  expect(sessionDisplayName("Factory CPO", null, "of-cpo-k7x2m")).toBe("Factory CPO · k7x2m");
});

describe("claiming a session handle (M6)", () => {
  test("an unnamed session that loses the race for its handle retries with a new suffix", async () => {
    const suffixes = ["aaaaa", "bbbbb"];
    const tried: string[] = [];
    const r = await claimSessionHandle(
      "of-cpo",
      undefined,
      none,
      async (h) => {
        tried.push(h);
        return h === "of-cpo-aaaaa" ? undefined : `row:${h}`; // another start took aaaaa in between
      },
      () => suffixes.shift() ?? "zzzzz",
    );
    expect(tried).toEqual(["of-cpo-aaaaa", "of-cpo-bbbbb"]);
    expect(r).toEqual({ ok: true, handle: "of-cpo-bbbbb", claimed: "row:of-cpo-bbbbb" });
  });

  test("a named session that loses the race is refused like a taken name", async () => {
    let held = false;
    const r = await claimSessionHandle(
      "of-cpo",
      "pricing",
      async () => (held ? { state: "live" as const, ref: "abcd2345", session: true } : undefined),
      async () => {
        held = true;
        return undefined;
      },
    );
    expect(r).toEqual({
      ok: false,
      code: "handle_taken",
      state: "live",
      ref: "abcd2345",
      session: true,
      message: "There's already a session called pricing: @of-cpo-pricing.",
    });
  });
});
