import { expect, test } from "vitest";
import { agentBrowserNotice, checkAgentBrowser } from "./agent-browser-check.ts";

const ran = (code: number, stdout: string) => async () => ({ code, stdout });

test("the matching version is ok", async () => {
  expect(await checkAgentBrowser(ran(0, "agent-browser 0.45.0\n"), "0.45.0")).toEqual({ ok: true });
});

test("a different version names what was found", async () => {
  expect(await checkAgentBrowser(ran(0, "agent-browser 0.44.1\n"), "0.45.0")).toEqual({
    ok: false,
    found: "0.44.1",
  });
});

test("a missing binary (throws or exits non-zero) names nothing found", async () => {
  expect(
    await checkAgentBrowser(async () => {
      throw new Error("ENOENT");
    }, "0.45.0"),
  ).toEqual({ ok: false });
  expect(await checkAgentBrowser(ran(127, ""), "0.45.0")).toEqual({ ok: false });
});

test("output with no version counts as not installed", async () => {
  expect(await checkAgentBrowser(ran(0, "hello"), "0.45.0")).toEqual({ ok: false });
});

test("the notice names both versions or the install hint", () => {
  expect(agentBrowserNotice({}, "0.45.0")).toBe(
    "agent-browser isn't installed; the factory expects 0.45.0. Install it with `npm i -g agent-browser@0.45.0`.",
  );
  expect(agentBrowserNotice({ found: "0.44.1" }, "0.45.0")).toBe(
    "agent-browser 0.44.1 is installed; the factory expects 0.45.0. Install it with `npm i -g agent-browser@0.45.0`.",
  );
});
