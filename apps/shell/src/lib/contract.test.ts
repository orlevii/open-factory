import { describe, expect, test } from "vitest";
import { negotiate } from "./contract.ts";

describe("negotiate", () => {
  test("a server on the shell's version talks it", () => {
    expect(negotiate({ version: 1, min: 1 })).toEqual({ kind: "ok", v: 1 });
  });

  test("a newer server that still serves the shell's version talks the shell's", () => {
    expect(negotiate({ version: 2, min: 1 })).toEqual({ kind: "ok", v: 1 });
  });

  test("a server older than the shell's version minus one is too old", () => {
    expect(negotiate({ version: 0, min: 0 })).toEqual({ kind: "too-old" });
  });

  test("a server that no longer serves the shell's version needs a newer app", () => {
    expect(negotiate({ version: 3, min: 2 }, 1)).toEqual({ kind: "needs-newer-app" });
  });
});
