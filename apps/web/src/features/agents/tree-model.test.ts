import type { AgentStatus } from "@brownie/shared";
import { expect, test } from "vitest";
import { refFor } from "@/test/refs";
import {
  ancestorsOf,
  buildTree,
  chiefFirst,
  indentOf,
  isExpanded,
  pruneStored,
  railRefs,
  type TreeNode,
  visibleNodes,
  workingCounts,
} from "./tree-model";

const row = (ref: string, displayName: string, parent?: string) => ({
  ref,
  handle: ref,
  displayName,
  kind: "persistent" as const,
  reportsTo: parent
    ? { kind: "agent" as const, ref: parent, handle: parent }
    : { kind: "human" as const, ref: refFor("or"), handle: "or" },
});
const rows = [row("a", "A"), row("b", "B", "a"), row("c", "C", "b"), row("s", "S · ab12", "b")];

test("roots open, the rest closed; stored toggles override; revealed forces open", () => {
  const n = buildTree(rows);
  expect(visibleNodes(n, {}, new Set()).map((x) => x.ref)).toEqual(["a", "b"]);
  expect(visibleNodes(n, { b: true }, new Set()).map((x) => x.ref)).toEqual(["a", "b", "c", "s"]);
  expect(visibleNodes(n, { a: false }, new Set(["a"])).map((x) => x.ref)).toEqual(["a", "b"]);
});

test("buildTree records level, parent and hasChildren", () => {
  const n = buildTree(rows);
  expect(n.find((x) => x.ref === "c")).toEqual({
    ref: "c",
    level: 2,
    parent: "b",
    hasChildren: false,
  });
  expect(n.find((x) => x.ref === "a")?.hasChildren).toBe(true);
  expect(isExpanded(n[0] as never, {}, new Set())).toBe(true);
});

test("buildTree puts the Chief of Staff first, at the top level, whatever its manager and name", () => {
  const n = buildTree([...rows, row("z", "Z", "c")], "z");
  expect(n[0]).toEqual({ ref: "z", level: 0, parent: null, hasChildren: false });
  expect(n.slice(1)).toEqual(buildTree(rows));
});

test("buildTree ignores a Chief of Staff ref that isn't in the rows", () => {
  expect(buildTree(rows, "gone")).toEqual(buildTree(rows));
});

test("chiefFirst moves the Chief of Staff to the front and keeps the rest in order", () => {
  const list = [
    { ref: "a", chiefOfStaff: false },
    { ref: "b", chiefOfStaff: false },
    { ref: "z", chiefOfStaff: true },
    { ref: "c", chiefOfStaff: false },
  ];
  expect(chiefFirst(list).map((x) => x.ref)).toEqual(["z", "a", "b", "c"]);
  const none = list.filter((x) => !x.chiefOfStaff);
  expect(chiefFirst(none)).toBe(none);
});

test("working count on collapsed managers counts all working descendants", () => {
  const n = buildTree(rows);
  const status = (s: string) => (s === "c" || s === "s" ? "working" : "idle") as AgentStatus;
  const m = workingCounts(n, status, (s) =>
    isExpanded(n.find((x) => x.ref === s) as TreeNode, {}, new Set()),
  );
  expect(m.b).toBe(2);
  expect("a" in m).toBe(false);
});

test("working count reaches through a collapsed ancestor's collapsed child at any depth", () => {
  const n = buildTree(rows);
  const status = (s: string) => (s === "c" ? "working" : "idle") as AgentStatus;
  const m = workingCounts(n, status, () => false);
  expect(m).toEqual({ a: 1, b: 1 });
});

test("working count ignores waiting children of a collapsed manager", () => {
  const n = buildTree(rows);
  const status = (s: string) =>
    (s === "c" ? "working" : s === "s" ? "waiting" : "idle") as AgentStatus;
  const m = workingCounts(n, status, () => false);
  expect(m.b).toBe(1);
});

test("a collapsed manager whose only child is waiting has no working count", () => {
  const n = buildTree([row("a", "A"), row("b", "B", "a"), row("w", "W · cd34", "b")]);
  const status = (s: string) => (s === "w" ? "waiting" : "idle") as AgentStatus;
  const m = workingCounts(n, status, () => false);
  expect("b" in m).toBe(false);
  expect(m).toEqual({});
});

test("indent stops at level 4", () => expect([0, 4, 9].map(indentOf)).toEqual([0, 32, 32]));

test("rail keeps active, unread and badge-worthy agents in tree order", () => {
  const n = buildTree(rows);
  const status = (s: string) =>
    (s === "s" ? "errored" : s === "b" ? "idle" : undefined) as AgentStatus | undefined;
  expect(
    railRefs(n, { active: "c", unread: (s) => (s === "b" ? 2 : 0), statusOf: status }),
  ).toEqual(["b", "c", "s"]);
  expect(railRefs(n, { active: null, unread: () => 0, statusOf: () => "idle" })).toEqual([]);
  expect(railRefs(n, { active: null, unread: () => 0, statusOf: () => "waiting" })).toEqual(
    n.map((x) => x.ref),
  );
});

test("a session with unread is in the rail, like any agent", () => {
  const n = buildTree([...rows, { ...row("br", "A · pricing", "a"), kind: "session" as const }]);
  expect(
    railRefs(n, { active: null, unread: (s) => (s === "br" ? 1 : 0), statusOf: () => "idle" }),
  ).toEqual(["br"]);
});

test("a paused agent stays in the collapsed rail", () => {
  const n = buildTree(rows);
  const status = (s: string) => (s === "b" ? "paused" : undefined) as AgentStatus | undefined;
  expect(railRefs(n, { active: null, unread: () => 0, statusOf: status })).toEqual(["b"]);
});

test("ancestorsOf", () => expect(ancestorsOf(buildTree(rows), "c")).toEqual(["a", "b"]));

test("pruneStored drops refs that no longer exist", () => {
  expect(pruneStored({ a: true, gone: false }, new Set(["a"]))).toEqual({ a: true });
});

test("buildTree puts a parent's sessions after its reports, oldest first, whatever their names", () => {
  const session = (ref: string, name: string, startedAt: string) => ({
    ...row(ref, name, "a"),
    kind: "session" as const,
    startedAt,
  });
  const n = buildTree([
    row("a", "A"),
    session("x", "A · aaa", "2026-12-10T12:00:00Z"),
    session("y", "A · zzz", "2026-12-10T09:00:00Z"),
    row("r", "Zed", "a"),
  ]);
  expect(n.map((v) => v.ref)).toEqual(["a", "r", "y", "x"]);
  expect(n.find((v) => v.ref === "y")?.hasChildren).toBe(false);
});
