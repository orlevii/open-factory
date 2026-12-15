import { describe, expect, test } from "vitest";
import {
  SESSION_NAME_MAX,
  sessionHandle,
  sessionNameLimit,
  sessionSlug,
} from "./session-handle.ts";

describe("a session handle", () => {
  test("a named handle is agent-slug-id", () => {
    expect(sessionHandle("of-cpo", "Q3 plan!! v2", "k7x2m")).toBe("of-cpo-q3-plan-v2-k7x2m");
    expect(sessionHandle("of-cpo", "Pricing", "k7x2m")).toBe("of-cpo-pricing-k7x2m");
  });

  test("an unnamed handle is agent-id", () => {
    expect(sessionHandle("of-cpo", undefined, "k7x2m")).toBe("of-cpo-k7x2m");
    expect(sessionHandle("of-cpo", "   ", "k7x2m")).toBe("of-cpo-k7x2m");
  });

  test("a name with no usable slug (Hebrew, Japanese, emoji, punctuation) gets agent-id", () => {
    for (const name of ["שלום", "価格", "🙂🙂", "!!!"])
      expect(sessionHandle("of-cpo", name, "k7x2m")).toBe("of-cpo-k7x2m");
  });

  test("a long agent handle is cut before the id, never the id", () => {
    // 39 + "-k7x2m" would be 45 characters: the agent part gives up 6.
    expect(sessionHandle("a".repeat(39), undefined, "k7x2m")).toBe(`${"a".repeat(34)}-k7x2m`);
    // A cut that lands on a hyphen leaves no double hyphen.
    expect(sessionHandle(`${"a".repeat(33)}-bcdef`, undefined, "k7x2m")).toBe(
      `${"a".repeat(33)}-k7x2m`,
    );
    const named = sessionHandle("p".repeat(39), "x", "k7x2m");
    expect(named.endsWith("-x-k7x2m")).toBe(true);
    expect(named.length).toBeLessThanOrEqual(40);
  });

  test("a name that lowercases longer than itself still gives a valid handle", () => {
    for (const agent of ["of-cpo", "a".repeat(39), "a".repeat(20)]) {
      const handle = sessionHandle(agent, "İ".repeat(24), "k7x2m");
      expect(handle).toMatch(/^[a-z0-9][a-z0-9-]*-k7x2m$/);
      expect(handle.length).toBeLessThanOrEqual(40);
    }
  });

  test("the name limit shrinks with the agent's handle", () => {
    expect(SESSION_NAME_MAX).toBe(24);
    expect(sessionNameLimit("of-cpo")).toBe(24);
    expect(sessionNameLimit("p".repeat(20))).toBe(13);
    expect(sessionNameLimit("p".repeat(30))).toBe(3);
    expect(sessionNameLimit("p".repeat(39))).toBeLessThan(1);
  });

  test("the slug is lowercase, runs of other characters become a hyphen, trimmed", () => {
    expect(sessionSlug("  Q3 plan!! v2 ")).toBe("q3-plan-v2");
    expect(sessionSlug("!!!")).toBe("");
  });
});
