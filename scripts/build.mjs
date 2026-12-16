import { execSync } from "node:child_process";
import { cpSync, rmSync } from "node:fs";

const run = (cmd) => execSync(cmd, { stdio: "inherit" });
rmSync("apps/server/dist", { recursive: true, force: true });
run("pnpm --filter @brownie/server build");
run("pnpm --filter @brownie/cli build");
run("pnpm --filter @brownie/web build");
// The shell is a separate static app (deployed on its own); building it here runs its build checks (CSP, forbidden modules) in CI.
run("pnpm --filter @brownie/shell build");
cpSync("packages/db/migrations", "apps/server/dist/migrations", { recursive: true });
cpSync("apps/web/dist", "apps/server/dist/public", { recursive: true });
