// Regenerates (or, with --check, verifies) the vendored Codex app-server protocol types in
// src/codex/protocol/ against the Codex version pinned in images/base/codex-version.
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = join(here, "..");
const pinFile = join(pkgRoot, "../../images/base/codex-version");
const target = join(pkgRoot, "src/codex/protocol");
const check = process.argv.includes("--check");
const bin = process.env.FACTORY_CODEX_BIN || "codex";

const want = readFileSync(pinFile, "utf8").trim();
const ver = spawnSync(bin, ["--version"], { encoding: "utf8" });
const got = ver.status === 0 ? ver.stdout.trim().replace(/^codex-cli\s+/, "") : "unavailable";
if (ver.status !== 0 || !ver.stdout.trim().startsWith("codex-cli ") || got !== want) {
  console.error(`codex version mismatch: pinned ${want}, ${bin} reports ${got}`);
  process.exit(1);
}

const tmp = mkdtempSync(join(tmpdir(), "codex-protocol-"));
try {
  const gen = spawnSync(bin, ["app-server", "generate-ts", "--out", tmp], { stdio: "inherit" });
  if (gen.status !== 0) process.exit(gen.status ?? 1);
  if (check) {
    const diff = spawnSync("diff", ["-r", tmp, target], { encoding: "utf8" });
    if (diff.status !== 0) {
      console.error(diff.stdout || diff.stderr);
      console.error(
        "codex protocol drift: run `pnpm --filter @open-factory/harness codex:protocol`",
      );
      process.exit(1);
    }
    console.log("codex protocol up to date");
  } else {
    rmSync(target, { recursive: true, force: true });
    cpSync(tmp, target, { recursive: true });
    console.log(`wrote ${target}`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
