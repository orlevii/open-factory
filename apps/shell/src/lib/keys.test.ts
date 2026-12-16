import { describe, expect, test } from "vitest";
import { digitOfCode, isMacPlatform, workspaceForKey } from "./keys.ts";

const HOSTS = ["a.example", "b.example", "c.example"];
const cmd = (key: string) => ({ key, metaKey: true, ctrlKey: false });
const ctrl = (key: string) => ({ key, metaKey: false, ctrlKey: true });

describe("workspaceForKey", () => {
  test("⌘2 on a Mac, installed, is the second workspace in rail order", () => {
    expect(workspaceForKey(cmd("2"), true, true, HOSTS)).toBe("b.example");
    expect(workspaceForKey(cmd("1"), true, true, HOSTS)).toBe("a.example");
  });

  test("Ctrl+2 elsewhere, installed, is the second workspace", () => {
    expect(workspaceForKey(ctrl("2"), true, false, HOSTS)).toBe("b.example");
  });

  test("only the platform's modifier: Ctrl+2 on a Mac and ⌘2 elsewhere are nothing", () => {
    expect(workspaceForKey(ctrl("2"), true, true, HOSTS)).toBeNull();
    expect(workspaceForKey(cmd("2"), true, false, HOSTS)).toBeNull();
    // Both held is neither.
    expect(
      workspaceForKey({ key: "2", metaKey: true, ctrlKey: true }, true, true, HOSTS),
    ).toBeNull();
    // No modifier at all: a plain 2 is typing.
    expect(
      workspaceForKey({ key: "2", metaKey: false, ctrlKey: false }, true, true, HOSTS),
    ).toBeNull();
  });

  test("Shift or Alt with it is another shortcut, not a switch", () => {
    expect(workspaceForKey({ ...cmd("2"), shiftKey: true }, true, true, HOSTS)).toBeNull();
    expect(workspaceForKey({ ...cmd("2"), altKey: true }, true, true, HOSTS)).toBeNull();
    expect(
      workspaceForKey({ ...cmd("2"), altKey: false, shiftKey: false }, true, true, HOSTS),
    ).toBe("b.example");
  });

  test("not installed: a browser tab keeps these keys for its own tabs", () => {
    expect(workspaceForKey(cmd("2"), false, true, HOSTS)).toBeNull();
    expect(workspaceForKey(ctrl("2"), false, false, HOSTS)).toBeNull();
  });

  test("only the digits 1 to 9, exactly", () => {
    for (const key of ["0", "10", "²", "２", "٢", "1.", " 1", "", "a", "Digit2", "-1", "1e0"]) {
      expect(workspaceForKey(cmd(key), true, true, HOSTS)).toBeNull();
    }
  });

  test("a digit beyond the last workspace is nothing", () => {
    expect(workspaceForKey(cmd("4"), true, true, HOSTS)).toBeNull();
    expect(workspaceForKey(cmd("9"), true, true, HOSTS)).toBeNull();
    expect(workspaceForKey(cmd("1"), true, true, [])).toBeNull();
  });

  test("a key that names an object property is nothing", () => {
    for (const key of ["length", "constructor", "__proto__"]) {
      expect(workspaceForKey(cmd(key), true, true, HOSTS)).toBeNull();
    }
  });
});

describe("digitOfCode", () => {
  test("the physical digit row only, whatever the layout types there", () => {
    expect(digitOfCode("Digit1")).toBe("1");
    expect(digitOfCode("Digit9")).toBe("9");
    expect(digitOfCode("Digit0")).toBeNull();
    expect(digitOfCode("Numpad2")).toBeNull();
    expect(digitOfCode("Backquote")).toBeNull();
    expect(digitOfCode("")).toBeNull();
  });
});

describe("isMacPlatform", () => {
  test("from userAgentData when there is one", () => {
    expect(isMacPlatform({ userAgentData: { platform: "macOS" }, platform: "Win32" })).toBe(true);
    expect(isMacPlatform({ userAgentData: { platform: "Windows" }, platform: "MacIntel" })).toBe(
      false,
    );
  });

  test("else from navigator.platform: Apple's platforms use ⌘", () => {
    expect(isMacPlatform({ platform: "MacIntel" })).toBe(true);
    expect(isMacPlatform({ platform: "iPad" })).toBe(true);
    expect(isMacPlatform({ platform: "iPhone" })).toBe(true);
    expect(isMacPlatform({ platform: "Win32" })).toBe(false);
    expect(isMacPlatform({ platform: "Linux x86_64" })).toBe(false);
    expect(isMacPlatform({ userAgentData: { platform: "" }, platform: "" })).toBe(false);
    expect(isMacPlatform({})).toBe(false);
  });
});
