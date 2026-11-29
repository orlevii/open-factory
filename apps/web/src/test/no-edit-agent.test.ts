import { execFileSync } from "node:child_process";
import { expect, test } from "vitest";

/**
 * Configure is the only way to change an agent (spec §13.3a, ADR 0028): the Edit agent sheet, its sheet kind and every
 * path that opened it are gone, with no alias, and so is the start-failure fix code that linked to it (now
 * `credential`). Case-insensitive: `editAgent`, `EditAgent`, `edit-agent`, `edit_agent`. This test is the one place the
 * old names may appear.
 */
const SELF = "apps/web/src/test/no-edit-agent.test.ts";

test("nothing in the web, the server or the packages names Edit agent", () => {
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  let out = "";
  try {
    out = execFileSync(
      "git",
      [
        "grep",
        "-n",
        "-i",
        "--untracked",
        "-e",
        "edit-agent",
        "-e",
        "EditAgent",
        "-e",
        "edit_agent",
        "-e",
        "Edit agent",
        "-e",
        "Edit the agent",
        "--",
        "apps/web/src",
        "apps/server/src",
        "packages",
        `:(exclude)${SELF}`,
      ],
      { cwd: root, encoding: "utf8" },
    );
  } catch (err) {
    // `git grep` exits 1 when nothing matches: the pass. Anything else is a real failure.
    if ((err as { status?: number }).status !== 1) throw err;
  }
  expect(out.split("\n").filter(Boolean)).toEqual([]);
});
