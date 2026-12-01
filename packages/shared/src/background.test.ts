import { expect, test } from "vitest";
import {
  backgroundCounts,
  backgroundNoun,
  monitorEnd,
  redactWsUrl,
  taskKind,
  taskOutcome,
} from "./background.ts";

const T = Date.parse("2026-11-30T10:00:00.000Z");
const at = (ms: number) => new Date(ms).toISOString();

test.each([
  ["local_bash", "Monitor", "monitor"],
  ["local_bash", "Bash", "shell"],
  ["local_bash", undefined, "shell"],
  ["monitor_ws", undefined, "monitor"],
  ["remote_agent", undefined, "agent"],
  ["mcp_task", undefined, "other"],
  ["future_type", "Bash", "other"],
  ["local_agent", undefined, "agent"],
  ["local_workflow", undefined, "agent"],
  ["in_process_teammate", undefined, "agent"],
  ["monitor_mcp", undefined, "monitor"],
  ["local_bash", "Other", "shell"],
  ["future_type", "Monitor", "other"],
] as const)("task type %s with tool %s is classed as %s", (taskType, toolName, kind) => {
  expect(taskKind(taskType, toolName)).toBe(kind);
});

test("counts name each kind in order and skip absent ones", () => {
  const kinds = [
    { kind: "shell" },
    { kind: "agent" },
    { kind: "monitor" },
    { kind: "shell" },
    { kind: "other" },
  ] as const;
  expect(backgroundCounts(kinds)).toBe("1 subagent, 2 shells, 1 monitor, 1 task");
  expect(backgroundCounts([])).toBe("");
});

test("noun is the kind's plural when all tasks share one kind, else 'tasks'", () => {
  expect(backgroundNoun([{ kind: "shell" }, { kind: "shell" }])).toBe("2 shells");
  expect(backgroundNoun([{ kind: "shell" }, { kind: "monitor" }, { kind: "agent" }])).toBe(
    "3 tasks",
  );
  expect(backgroundNoun([{ kind: "agent" }])).toBe("1 subagent");
});

test("a persistent monitor has no end time", () => {
  expect(monitorEnd({ persistent: true, timeout_ms: 5000 }, T)).toEqual({ persistent: true });
});

test("a monitor without a timeout ends after five minutes", () => {
  expect(monitorEnd({}, T)).toEqual({ endsBy: at(T + 300_000) });
});

test("a monitor's timeout sets its end time", () => {
  expect(monitorEnd({ timeout_ms: 7_200_000 }, T)).toEqual({ endsBy: at(T + 3_600_000) });
});

test("a monitor with a non-numeric timeout falls back to five minutes", () => {
  expect(monitorEnd({ timeout_ms: "x" }, T)).toEqual({ endsBy: at(T + 300_000) });
});

test.each([0, -5])("a monitor with timeout %s falls back to five minutes", (timeout_ms) => {
  expect(monitorEnd({ timeout_ms }, T)).toEqual({ endsBy: at(T + 300_000) });
});

test("credentials and query/fragment are stripped from a websocket URL and flagged", () => {
  expect(redactWsUrl("wss://u:p@h.io/x/y?token=s#f")).toEqual({
    url: "wss://h.io/x/y",
    redacted: true,
  });
});

test("a plain websocket URL is kept and not flagged", () => {
  expect(redactWsUrl("wss://h.io/x")).toEqual({ url: "wss://h.io/x", redacted: false });
});

test("an unparsable URL is dropped, never echoed back", () => {
  expect(redactWsUrl("not a url secret-token")).toEqual({ url: "", redacted: true });
});

test("a finished Claude task status maps to its outcome", () => {
  expect(taskOutcome("killed")).toBe("stopped");
  expect(taskOutcome("stopped")).toBe("stopped");
  expect(taskOutcome("failed")).toBe("failed");
  expect(taskOutcome("weird")).toBe("completed");
});
