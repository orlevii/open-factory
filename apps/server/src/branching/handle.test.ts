import { describe, expect, test } from "vitest";
import { branchDisplayName, branchHandle, branchNameLimit, resolveBranchHandle } from "./handle.ts";

const none = async () => undefined;

describe("a branch handle", () => {
  test("is parent-slug of the name", () => {
    expect(branchHandle("of-cpo", "Pricing", "abcde")).toEqual({
      ok: true,
      handle: "of-cpo-pricing",
    });
    expect(branchHandle("of-cpo", "  Q3 plan!! v2 ", "abcde")).toEqual({
      ok: true,
      handle: "of-cpo-q3-plan-v2",
    });
  });

  test("a name with no letter or digit is unusable", () => {
    expect(branchHandle("of-cpo", "!!!", "abcde")).toMatchObject({
      ok: false,
      code: "name_unusable",
    });
  });

  test("a name over the limit is refused with the limit, never cut", () => {
    const parent = "p".repeat(30);
    expect(branchNameLimit(parent)).toBe(9);
    expect(branchHandle(parent, "123456789", "abcde")).toEqual({
      ok: true,
      handle: `${parent}-123456789`,
    });
    expect(branchHandle(parent, "1234567890", "abcde")).toMatchObject({
      ok: false,
      code: "name_too_long",
      limit: 9,
    });
    expect(branchNameLimit("of-cpo")).toBe(24);
    expect(branchHandle("of-cpo", "n".repeat(25), "abcde")).toMatchObject({
      code: "name_too_long",
      limit: 24,
    });
  });

  test("no name gives parent-suffix", () => {
    for (const name of [undefined, "", "   "])
      expect(branchHandle("of-cpo", name, "k7x2m")).toEqual({ ok: true, handle: "of-cpo-k7x2m" });
    expect(branchHandle("of-cpo", undefined)).toMatchObject({
      handle: expect.stringMatching(/^of-cpo-[a-z0-9]{5}$/),
    });
  });

  test("with a parent handle of 39 or 40 characters only an unnamed branch is possible, and the parent part is cut, never the suffix", () => {
    for (const len of [39, 40]) {
      const parent = "p".repeat(len);
      expect(branchNameLimit(parent)).toBeLessThan(1);
      expect(branchHandle(parent, "x", "abcde")).toMatchObject({
        ok: false,
        code: "name_too_long",
        limit: 0,
      });
      const r = branchHandle(parent, undefined, "abcde");
      expect(r).toEqual({ ok: true, handle: `${"p".repeat(34)}-abcde` });
    }
  });

  test("a cut parent part doesn't leave a double hyphen", () => {
    const parent = `${"a".repeat(33)}-bcdef`;
    const r = branchHandle(parent, undefined, "abcde");
    expect(r).toEqual({ ok: true, handle: `${"a".repeat(33)}-abcde` });
  });
});

describe("resolving a branch handle", () => {
  test("a taken named handle is refused with its state and ref, whether live or archived", async () => {
    const held = (state: "live" | "archived") => async (h: string) =>
      h === "of-cpo-pricing" ? { state, ref: "abcd2345" } : undefined;
    expect(await resolveBranchHandle("of-cpo", "pricing", held("live"))).toMatchObject({
      ok: false,
      code: "handle_taken",
      state: "live",
      ref: "abcd2345",
    });
    expect(await resolveBranchHandle("of-cpo", "Pricing", held("archived"))).toMatchObject({
      ok: false,
      code: "handle_taken",
      state: "archived",
      ref: "abcd2345",
    });
    expect(await resolveBranchHandle("of-cpo", "other", held("live"))).toEqual({
      ok: true,
      handle: "of-cpo-other",
    });
  });

  test("an unnamed handle that collides retries with a new suffix, up to 5 tries", async () => {
    const suffixes = ["aaaaa", "bbbbb", "ccccc"];
    const taken = new Set(["of-cpo-aaaaa", "of-cpo-bbbbb"]);
    const r = await resolveBranchHandle(
      "of-cpo",
      undefined,
      async (h) => (taken.has(h) ? { state: "live", ref: "x" } : undefined),
      () => suffixes.shift() ?? "zzzzz",
    );
    expect(r).toEqual({ ok: true, handle: "of-cpo-ccccc" });
    let calls = 0;
    const never = await resolveBranchHandle(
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

  test("a name that fits and is free resolves", async () => {
    expect(await resolveBranchHandle("of-cpo", "pricing", none)).toEqual({
      ok: true,
      handle: "of-cpo-pricing",
    });
  });
});

test("the display name is parent name · name, or the suffix when unnamed", () => {
  expect(branchDisplayName("Factory CPO", "pricing", "of-cpo-pricing")).toBe(
    "Factory CPO · pricing",
  );
  expect(branchDisplayName("Factory CPO", null, "of-cpo-k7x2m")).toBe("Factory CPO · k7x2m");
});
