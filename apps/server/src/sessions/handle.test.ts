import { describe, expect, test } from "vitest";
import { HandleTakenError } from "../principals/principal-store.ts";
import { claimSessionHandle, sessionDisplayName } from "./handle.ts";

/** An insert that takes a handle once, and refuses a handle already taken, as the principal insert does. */
const takingInsert = () => {
  const taken = new Set<string>();
  return {
    taken,
    insert: async (handle: string) => {
      if (taken.has(handle)) throw new HandleTakenError(handle);
      taken.add(handle);
      return `row:${handle}`;
    },
  };
};

describe("claiming a session handle", () => {
  test("a name that fits gets agent-slug-id", async () => {
    const r = await claimSessionHandle(
      "of-cpo",
      "Pricing",
      async (h) => h,
      () => "k7x2m",
    );
    expect(r).toEqual({
      ok: true,
      handle: "of-cpo-pricing-k7x2m",
      claimed: "of-cpo-pricing-k7x2m",
    });
  });

  test("two sessions named pricing get different handles", async () => {
    const { insert } = takingInsert();
    const suffixes = ["aaaaa", "bbbbb"];
    const random = () => suffixes.shift() ?? "zzzzz";
    const first = await claimSessionHandle("of-cpo", "pricing", insert, random);
    const second = await claimSessionHandle("of-cpo", "pricing", insert, random);
    expect(first).toMatchObject({ ok: true, handle: "of-cpo-pricing-aaaaa" });
    expect(second).toMatchObject({ ok: true, handle: "of-cpo-pricing-bbbbb" });
  });

  test("a lost race on a handle retries with a new suffix", async () => {
    const { taken, insert } = takingInsert();
    taken.add("of-cpo-pricing-aaaaa");
    const suffixes = ["aaaaa", "bbbbb"];
    const r = await claimSessionHandle("of-cpo", "pricing", insert, () => suffixes.shift() ?? "z");
    expect(r).toMatchObject({ ok: true, handle: "of-cpo-pricing-bbbbb" });
  });

  test("a failure other than a taken handle is not retried", async () => {
    let calls = 0;
    await expect(
      claimSessionHandle(
        "of-cpo",
        "pricing",
        async () => {
          calls++;
          throw new Error("boom");
        },
        () => "abcde",
      ),
    ).rejects.toThrow("boom");
    expect(calls).toBe(1);
  });

  test("a name of emoji only keeps its display name and gets the agent-id handle", async () => {
    const r = await claimSessionHandle(
      "of-cpo",
      "🙂🙂",
      async (h) => h,
      () => "k7x2m",
    );
    expect(r).toEqual({ ok: true, handle: "of-cpo-k7x2m", claimed: "of-cpo-k7x2m" });
    expect(sessionDisplayName("Factory CPO", "🙂🙂", "of-cpo-k7x2m")).toBe("Factory CPO · 🙂🙂");
  });

  test("a name over the limit is refused with the limit, never cut", async () => {
    let calls = 0;
    const r = await claimSessionHandle(
      "of-cpo",
      "n".repeat(25),
      async () => {
        calls++;
      },
      () => "abcde",
    );
    expect(r).toMatchObject({ ok: false, code: "name_too_long", limit: 24 });
    const parent = "p".repeat(30);
    expect(
      await claimSessionHandle(
        parent,
        "1234",
        async () => {},
        () => "abcde",
      ),
    ).toMatchObject({
      ok: false,
      code: "name_too_long",
      limit: 3,
    });
    expect(calls).toBe(0);
  });

  test("a name's length is checked without its surrounding spaces", async () => {
    const r = await claimSessionHandle(
      "of-cpo",
      `  ${"a".repeat(24)}  `,
      async (h) => h,
      () => "k7x2m",
    );
    expect(r).toMatchObject({ ok: true, handle: `of-cpo-${"a".repeat(24)}-k7x2m` });
  });

  test("five lost races fail with try again", async () => {
    let calls = 0;
    await expect(
      claimSessionHandle(
        "of-cpo",
        undefined,
        async (h) => {
          calls++;
          throw new HandleTakenError(h);
        },
        () => "abcde",
      ),
    ).rejects.toMatchObject({
      status: 503,
      code: "handle_unavailable",
      message: "Couldn't start the session. Try again.",
    });
    expect(calls).toBe(5);
  });
});

test("the display name is parent name · name, or the suffix when unnamed", () => {
  expect(sessionDisplayName("Factory CPO", "pricing", "of-cpo-pricing-k7x2m")).toBe(
    "Factory CPO · pricing",
  );
  expect(sessionDisplayName("Factory CPO", null, "of-cpo-k7x2m")).toBe("Factory CPO · k7x2m");
});
