import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  openSync,
  rmSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import { WorkspaceError } from "../../workspace/safe-fs.ts";
import type { CredentialDelivery } from "../types.ts";
import { ACCOUNT_FILE_MISSING, ChatgptAccounts } from "./sign-in/accounts.ts";

/** The per-agent key file under `state/` (spec §8.1): outside the workspace, mode 0600, never mounted but as this one file. */
export const codexKeyFile = (stateDir: string, ref: string) => {
  if (!ref || ref !== path.basename(ref) || ref.startsWith("."))
    throw new Error("A Codex key file is named by an agent ref, one path segment.");
  return path.join(stateDir, "agents", ref, "codex-auth.json");
};

/** Every write is in place (the same inode): a Docker bind mount of one file follows its inode, so a rename would
 *  leave a running container on the old content. `O_NOFOLLOW` refuses a link planted where the file belongs. */
function writeInPlace(file: string, content: string): void {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  // O_NONBLOCK: opening a FIFO planted here must not hang; the fstat then refuses anything but a regular file.
  const fd = openSync(
    file,
    constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    0o600,
  );
  try {
    if (!fstatSync(fd).isFile()) throw new Error("The Codex key file must be a regular file.");
    fchmodSync(fd, 0o600);
    ftruncateSync(fd, 0);
    writeSync(fd, content);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/**
 * Spec §8.1: writes `{"auth_mode":"apikey","OPENAI_API_KEY":<key>}` to the agent's key file and names the bind mount
 * onto `<codexHome>/auth.json`. No env: the key reaches Codex only through that file. Never logs or returns the key.
 */
export function deliverCodexKey(i: {
  stateDir: string;
  ref: string;
  codexHome: string;
  key: string;
}): CredentialDelivery {
  const hostPath = codexKeyFile(i.stateDir, i.ref);
  writeInPlace(hostPath, JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: i.key }));
  return {
    env: {},
    files: [{ hostPath, mountTarget: path.join(i.codexHome, "auth.json"), readOnly: true }],
  };
}

/**
 * A ChatGPT credential: the account's one host-owned `auth.json` is mounted read-write onto the agent's own
 * `<codexHome>/auth.json` (Codex refreshes its tokens through it, so every agent on the account shares them). Nothing is
 * written per agent, no env carries a key, and `OPENAI_API_KEY` is hidden from Codex.
 */
export function deliverCodexAccount(i: {
  stateDir: string;
  codexHome: string;
  accountKey: string;
}): CredentialDelivery {
  const accounts = new ChatgptAccounts({ factoryHome: path.dirname(i.stateDir) });
  const hostPath = accounts.pathOf(i.accountKey);
  // Missing now (the credential's sign-in was removed or never stored): fail early with the fixed, id-free message.
  try {
    lstatSync(hostPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT")
      throw new WorkspaceError(ACCOUNT_FILE_MISSING, "credentials");
    throw err;
  }
  return {
    env: {},
    files: [
      {
        hostPath,
        mountTarget: path.join(i.codexHome, "auth.json"),
        readOnly: false,
        account: true,
      },
    ],
    unset: ["OPENAI_API_KEY"],
  };
}

/** Empties a regular file in place (never through a link); a missing file or a link is left alone. */
function emptyInPlace(file: string): void {
  let fd: number;
  try {
    fd = openSync(file, constants.O_WRONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ELOOP" || code === "ENXIO") return;
    throw err;
  }
  try {
    if (!fstatSync(fd).isFile()) return;
    ftruncateSync(fd, 0);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** True when each named directory under `base` exists as a real directory, not a link. */
function realDirs(base: string, parts: string[]): boolean {
  let at = base;
  for (const part of parts) {
    at = path.join(at, part);
    try {
      if (!lstatSync(at).isDirectory()) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Stop empties the key file in place (a container may still hold the mount); terminate and archive remove it. Either
 * way a regular file at the workspace's `auth.json` is emptied too: real Codex may replace the link there by a file
 * that holds the key (the workspace sits next to `state/`, under the factory home).
 */
export async function releaseCodexKey(
  stateDir: string,
  ref: string,
  how: "stop" | "remove",
): Promise<void> {
  const file = codexKeyFile(stateDir, ref);
  const agentDir = path.join(path.dirname(stateDir), "agents", ref);
  const home = path.join(agentDir, "workspace", ".codex-home");
  // The agent controls its workspace: a link at `workspace` or `.codex-home` would carry the truncation to a file
  // elsewhere (O_NOFOLLOW guards only the last component), so every directory under the agent's dir must be real.
  if (realDirs(agentDir, ["workspace", ".codex-home"])) emptyInPlace(path.join(home, "auth.json"));
  if (how === "remove") {
    rmSync(file, { force: true });
    return;
  }
  emptyInPlace(file);
}
