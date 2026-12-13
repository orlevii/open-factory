import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { hostOnlyLibrary } from "../test/library.ts";
import { readKit, validateKit } from "./validate.ts";

const claude = mkdtempSync(path.join(tmpdir(), "claude-"));
const refs = {
  secrets: new Set<string>(),
  projects: new Set<string>(),
  library: hostOnlyLibrary(claude, claude),
};

function kitWith(files: Record<string, string>) {
  const dir = path.join(mkdtempSync(path.join(tmpdir(), "kit-")), "github");
  mkdirSync(dir, { recursive: true });
  for (const [f, c] of Object.entries({ "kit.yaml": "description: GitHub.\n", ...files }))
    writeFileSync(path.join(dir, f), c);
  return dir;
}

const errorsOf = async (mcp: string) => {
  const after = await readKit(kitWith({ "mcp.json": mcp }));
  const { issues } = await validateKit({ before: null, after, actor: null, refs, mode: "write" });
  return issues.filter((i) => i.severity === "error").map((i) => i.message);
};

test("an MCP server named brownie is refused as reserved; one named factory is accepted", async () => {
  expect(await errorsOf('{"mcpServers":{"brownie":{"command":"x"}}}')).toEqual([
    'The MCP server name "brownie" is reserved.',
  ]);
  expect(await errorsOf('{"mcpServers":{"factory":{"command":"x"}}}')).toEqual([]);
});
