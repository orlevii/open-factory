import { expect, test } from "vitest";
import { treeOrder } from "./tree.ts";

const agent = (ref: string) => ({ kind: "agent" as const, ref, handle: `h-${ref}` });
const user = (ref: string) => ({ kind: "human" as const, ref, handle: `h-${ref}` });
const row = (
  ref: string,
  displayName: string,
  reportsTo: ReturnType<typeof agent> | ReturnType<typeof user>,
) => ({
  ref,
  handle: `h-${ref}`,
  displayName,
  reportsTo,
  kind: "persistent" as "persistent" | "ephemeral" | "session",
  startedAt: undefined as string | undefined,
});

test("depth-first, siblings by display name; a human or unknown manager makes a root", () => {
  const rows = [
    row("devdevde", "Dev", agent("leadlead")),
    row("leadlead", "Lead", user("orhuman1")),
    row("alphalph", "Alpha", agent("leadlead")),
    row("orphanor", "Orphan", agent("archived")),
  ];
  expect(treeOrder(rows)).toEqual([
    { ref: "leadlead", depth: 0 },
    { ref: "alphalph", depth: 1 },
    { ref: "devdevde", depth: 1 },
    { ref: "orphanor", depth: 0 },
  ]);
});

test("a renamed agent keeps its place under its manager", () => {
  const rows = [
    { ...row("leadlead", "Lead", user("orhuman1")), handle: "boss" },
    row("devdevde", "Dev", agent("leadlead")),
  ];
  expect(treeOrder(rows)).toEqual([
    { ref: "leadlead", depth: 0 },
    { ref: "devdevde", depth: 1 },
  ]);
});

test("a parent's sessions come after its other reports, oldest first, whatever their names", () => {
  const session = (ref: string, name: string, startedAt: string) => ({
    ...row(ref, name, agent("leadlead")),
    kind: "session" as const,
    startedAt,
  });
  const rows = [
    session("newnewne", "A new one", "2026-12-10T12:00:00.000Z"),
    row("zedzedze", "Zed", agent("leadlead")),
    row("leadlead", "Lead", user("orhuman1")),
    session("oldoldol", "Z old one", "2026-12-10T09:00:00.000Z"),
    row("alphalph", "Alpha", agent("leadlead")),
  ];
  expect(treeOrder(rows).map((r) => r.ref)).toEqual([
    "leadlead",
    "alphalph",
    "zedzedze",
    "oldoldol",
    "newnewne",
  ]);
});

test("a session's own reports and spawns nest under it as under any agent", () => {
  const rows = [
    row("leadlead", "Lead", user("orhuman1")),
    {
      ...row("sessionb", "Lead · x", agent("leadlead")),
      kind: "session" as const,
      startedAt: "2026-12-10T09:00:00.000Z",
    },
    { ...row("spawnspa", "Spawned", agent("sessionb")), kind: "ephemeral" as const },
  ];
  expect(treeOrder(rows)).toEqual([
    { ref: "leadlead", depth: 0 },
    { ref: "sessionb", depth: 1 },
    { ref: "spawnspa", depth: 2 },
  ]);
});
