import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { renderRules } from "./rules.ts";

describe("renderRules", () => {
  it("renders one forbidden prefix_rule per command", () => {
    expect(
      renderRules([
        ["git", "push", "--force"],
        ["rm", "-rf", "/"],
      ]),
    ).toBe(
      'prefix_rule(pattern=["git", "push", "--force"], decision="forbidden")\n' +
        'prefix_rule(pattern=["rm", "-rf", "/"], decision="forbidden")\n',
    );
  });

  it("escapes quotes and backslashes", () => {
    expect(renderRules([['a"b', "c\\d"]])).toBe(
      'prefix_rule(pattern=["a\\"b", "c\\\\d"], decision="forbidden")\n',
    );
  });

  it("renders nothing for no commands", () => {
    expect(renderRules([])).toBe("");
  });

  const bin = process.env.FACTORY_CODEX_BIN;
  it.skipIf(!bin)("is accepted by codex execpolicy", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rules-"));
    try {
      const file = path.join(dir, "rules", "factory.rules");
      mkdirSync(path.dirname(file));
      writeFileSync(file, renderRules([["git", "push", "--force"]]));
      const r = spawnSync(
        bin as string,
        ["execpolicy", "check", "--rules", file, "git", "push", "--force"],
        { encoding: "utf8" },
      );
      expect(r.stdout).toContain('"decision":"forbidden"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
