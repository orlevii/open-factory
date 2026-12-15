import { describe, expect, test } from "vitest";
import { maySpawn } from "./may-spawn.ts";

const agent = (over: Partial<Parameters<typeof maySpawn>[0]> = {}) => ({
  kind: "persistent" as const,
  archivedAt: null,
  terminatedAt: null,
  chiefOfStaff: false,
  ...over,
});
const may = { maySpawn: ["designer"] };
const none = { maySpawn: [] };

describe("maySpawn", () => {
  test("a persistent agent spawns exactly when its config lists profiles", () => {
    expect(maySpawn(agent(), may)).toBe(true);
    expect(maySpawn(agent(), none)).toBe(false);
  });

  test("a session may spawn what its parent may (the config it is given is the parent's); a spawned agent still can't", () => {
    expect(maySpawn(agent({ kind: "session" }), may)).toBe(true);
    expect(maySpawn(agent({ kind: "session" }), none)).toBe(false);
    expect(maySpawn(agent({ kind: "ephemeral" }), may)).toBe(false);
  });

  test("an archived or terminated session, and a Chief of Staff, never spawn", () => {
    expect(maySpawn(agent({ kind: "session", archivedAt: new Date() }), may)).toBe(false);
    expect(maySpawn(agent({ terminatedAt: new Date() }), may)).toBe(false);
    expect(maySpawn(agent({ chiefOfStaff: true }), may)).toBe(false);
  });
});
