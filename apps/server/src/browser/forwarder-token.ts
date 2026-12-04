import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

/** The forwarder token's file in `browser-run/`, mounted at `/run/browser/token` (spec §6.3). */
const TOKEN_FILE = "token";

/** Makes `browser-run/` (0700) when missing and tightens it when it isn't. */
export async function ensureRunDir(runDir: string): Promise<void> {
  await mkdir(runDir, { recursive: true, mode: 0o700 });
  await chmod(runDir, 0o700);
}

/**
 * Writes a fresh token (32 random bytes, base64url) before a start: a 0600 file replaced by a rename, so the container
 * never reads half a token and an older file's mode never carries over. Never log the result.
 */
export async function writeForwarderToken(runDir: string): Promise<string> {
  await ensureRunDir(runDir);
  const token = randomBytes(32).toString("base64url");
  const file = path.join(runDir, TOKEN_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, token, { mode: 0o600 });
  await chmod(tmp, 0o600);
  await rename(tmp, file);
  return token;
}

/** The token a running container started with; undefined when there is none. */
export async function readForwarderToken(runDir: string): Promise<string | undefined> {
  try {
    return (await readFile(path.join(runDir, TOKEN_FILE), "utf8")).trim() || undefined;
  } catch {
    return undefined;
  }
}
