import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire("/home/ubuntu/projects/open-factory/.worktrees/workspaces-check/package.json");
export const pw = require("playwright-core");
export const SHELL = "https://shell.localhost:3223";
export const OTHER = "https://other.localhost:3223";
export const A = "https://a.localhost:3221";
export const B = "https://b.localhost:3222";
const CHROMIUM = "/home/ubuntu/.cache/ms-playwright/chromium-1255/chrome-linux-arm64/chrome";

/** kind: chromium | chromium-3pcd | webkit. Returns a headed persistent context (Xvfb). */
export async function launch(kind, name) {
  const dir = `/tmp/dev-ws-check/profile-${name}`;
  fs.rmSync(dir, { recursive: true, force: true });
  if (kind === "webkit") {
    return pw.webkit.launchPersistentContext(dir, { headless: false, ignoreHTTPSErrors: true, executablePath: "/tmp/dev-ws-check/webkit/pw_run.sh" });
  }
  const args = ["--ignore-certificate-errors", "--no-sandbox"];
  if (kind === "chromium-3pcd") args.push("--test-third-party-cookie-phaseout");
  return pw.chromium.launchPersistentContext(dir, {
    headless: false,
    executablePath: CHROMIUM,
    ignoreHTTPSErrors: true,
    args,
    permissions: ["notifications", "clipboard-read", "clipboard-write"],
  });
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const out = (k, v) => console.log(`${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
export async function until(fn, ms = 15000, what = "cond") {
  const t = Date.now();
  for (;;) {
    let v; try { v = await fn(); } catch { v = false; }
    if (v) return v;
    if (Date.now() - t > ms) throw new Error(`timeout: ${what}`);
    await sleep(200);
  }
}
export const frameOf = (page) => page.frames().find((f) => f !== page.mainFrame());
export const shellLog = (page) => page.evaluate(() => window.__log);
