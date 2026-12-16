import { describe, expect, test } from "vitest";
import { cspOf, devHeaders, SHELL_HEADERS } from "./headers.ts";

describe("the shell's production CSP", () => {
  const csp = cspOf(SHELL_HEADERS);

  test("production script-src never allows inline or eval", () => {
    // The A21 style exception ('unsafe-inline' styles) must never spread to scripts.
    expect(csp.get("script-src")).toEqual(["'self'"]);
    expect(csp.get("script-src")).not.toContain("'unsafe-inline'");
    expect(csp.get("script-src")).not.toContain("'unsafe-eval'");
    expect(csp.get("default-src")).toEqual(["'self'"]);
  });

  test("nobody may frame the shell", () => {
    expect(csp.get("frame-ancestors")).toEqual(["'none'"]);
  });

  test("Trusted Types are required in production", () => {
    expect(csp.get("require-trusted-types-for")).toEqual(["'script'"]);
  });
});

describe("the shell's dev CSP", () => {
  test("dev headers allow only localhost beyond https", () => {
    const csp = cspOf(devHeaders());
    expect(csp.get("frame-src")).toEqual(["https:", "http://localhost:*"]);
    // Plus Vite's HMR socket.
    expect(csp.get("connect-src")).toEqual(["https:", "http://localhost:*", "ws://localhost:*"]);
  });
});
