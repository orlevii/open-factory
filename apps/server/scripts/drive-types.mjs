// Regenerates (or, with --check, verifies) src/drive/api-types.ts from src/drive/openapi.json,
// the mindmount drive's OpenAPI document (pinned to the drive version in docker-compose.dev.yml).
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = join(here, "..");
const spec = join(pkgRoot, "src/drive/openapi.json");
const target = join(pkgRoot, "src/drive/api-types.ts");
const check = process.argv.includes("--check");

const tmp = mkdtempSync(join(tmpdir(), "drive-types-"));
try {
  const out = join(tmp, "api-types.ts");
  const gen = spawnSync("pnpm", ["exec", "openapi-typescript", spec, "-o", out], {
    cwd: pkgRoot,
    stdio: "inherit",
  });
  if (gen.status !== 0) process.exit(gen.status ?? 1);
  if (check) {
    const diff = spawnSync("diff", [out, target], { encoding: "utf8" });
    if (diff.status !== 0) {
      console.error(diff.stdout || diff.stderr);
      console.error("drive types drift: run `pnpm --filter @brownie/server drive:types`");
      process.exit(1);
    }
    console.log("drive types up to date");
  } else {
    const text = readFileSync(out);
    rmSync(target, { force: true });
    renameSync(out, target);
    console.log(`wrote ${target} (${text.length} bytes)`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
