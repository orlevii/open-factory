import { CODEX } from "@open-factory/shared";
import { describe, expect, it } from "vitest";
import { buildInstructions } from "../../workspace/instructions.ts";
import { codexContextFile, codexInstructionNotes } from "./adapter.ts";

describe("codex adapter pieces", () => {
  it("puts the instructions in CODEX_HOME/AGENTS.md", () => {
    expect(codexContextFile("/w")).toBe("/w/.codex-home/AGENTS.md");
  });

  it("adds the policy and request_user_input lines, and no CronCreate", () => {
    const text = buildInstructions(
      {
        self: { ref: "a1b2c3d4", handle: "dev" },
        displayName: "Dev",
        description: "d",
        persona: "Be brief.",
        manager: { kind: "human", ref: "h1", handle: "or", name: "Or" },
        workdir: "/w",
        projects: [],
        secretNames: [],
        peers: [],
        reports: [],
        humans: [],
        kind: "persistent",
        spawner: null,
        spawning: false,
        scheduling: null,
        manageOrg: false,
        descriptionWrittenBy: null,
        memberUpdateSeconds: 60,
      },
      { label: CODEX.label, caps: CODEX.capabilities, notes: codexInstructionNotes },
    );
    expect(text).toContain(
      "Some commands are blocked by policy; if you need one, ask your manager.",
    );
    expect(text).toContain(
      "No one can answer here. Use send_message to ask your manager, or decide yourself.",
    );
    expect(text).toContain("Be brief.");
    expect(text).not.toContain("CronCreate");
  });
});
