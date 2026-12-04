import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";

declare const __AGENT_BROWSER_VERSION__: string | undefined;

/** The version the factory expects on a local agent's host: `images/base/agent-browser-version`, bundled by build.mjs. */
export const AGENT_BROWSER_VERSION: string =
  typeof __AGENT_BROWSER_VERSION__ === "string"
    ? __AGENT_BROWSER_VERSION__
    : readFileSync(
        new URL("../../../../images/base/agent-browser-version", import.meta.url),
        "utf8",
      ).trim();

export type RunBin = (bin: string, args: string[]) => Promise<{ code: number; stdout: string }>;

/** Runs a binary from PATH; a missing one or a timeout is a non-zero code, never a throw. */
export const runBin: RunBin = (bin, args) =>
  new Promise((resolve) => {
    execFile(bin, args, { timeout: 10_000, maxBuffer: 64 * 1024 }, (err, stdout) => {
      const code = err ? (typeof err.code === "number" ? err.code : 1) : 0;
      resolve({ code, stdout: String(stdout ?? "") });
    });
  });

/** Whether the host's agent-browser is the pinned version. Never throws: a failed check only costs a notice (T19). */
export async function checkAgentBrowser(
  run: RunBin,
  pin: string,
): Promise<{ ok: true } | { ok: false; found?: string }> {
  let out: { code: number; stdout: string };
  try {
    out = await run("agent-browser", ["--version"]);
  } catch {
    return { ok: false };
  }
  if (out.code !== 0) return { ok: false };
  const found = /\d+\.\d+\.\d+[\w.+-]*/.exec(out.stdout)?.[0];
  if (!found) return { ok: false };
  return found === pin ? { ok: true } : { ok: false, found };
}

export const agentBrowserNotice = (r: { found?: string }, pin: string) =>
  `agent-browser ${r.found ? `${r.found} is installed` : "isn't installed"}; the factory expects ${pin}. Install it with \`npm i -g agent-browser@${pin}\`.`;
