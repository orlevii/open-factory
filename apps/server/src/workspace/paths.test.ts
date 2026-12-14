import path from "node:path";
import { expect, test } from "vitest";
import { claudeConfigDir, claudeConfigDirOf, codexHomeOf, workspaceKeysDir } from "./paths.ts";

test("a session's config dir is .claude-config-<ref> in the owner's workdir; the owner keeps .claude-config", () => {
  const wd = "/h/agents/owner/workspace";
  expect(claudeConfigDirOf(wd, "owner", true)).toBe(path.join(wd, ".claude-config"));
  expect(claudeConfigDirOf(wd, "owner", true)).toBe(claudeConfigDir(wd));
  expect(claudeConfigDirOf(wd, "br4nch12", false)).toBe(path.join(wd, ".claude-config-br4nch12"));
});

test("a session's Codex home is .codex-home-<ref>; the owner keeps .codex-home", () => {
  const wd = "/h/agents/owner/workspace";
  expect(codexHomeOf(wd, "owner", true)).toBe(path.join(wd, ".codex-home"));
  expect(codexHomeOf(wd, "br4nch12", false)).toBe(path.join(wd, ".codex-home-br4nch12"));
});

test("the keys folder is per workspace owner, under state", () => {
  expect(workspaceKeysDir("/h", "owner")).toBe("/h/state/workspaces/owner/keys");
});
