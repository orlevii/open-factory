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
import { codexHomeOf, workspaceKeysDir, workspaceKeysMount } from "../../workspace/paths.ts";
import { WorkspaceError } from "../../workspace/safe-fs.ts";
import type { CredentialDelivery } from "../types.ts";
import { ACCOUNT_FILE_MISSING, ChatgptAccounts } from "./sign-in/accounts.ts";

const oneSegment = (ref: string) =>
  Boolean(ref) && ref === path.basename(ref) && !ref.startsWith(".");

/**
 * One process's key file (spec §8.1, B1): `<FACTORY_HOME>/state/workspaces/<ownerRef>/keys/<ref>.json`, outside the
 * workspace, mode 0600. The owner's `keys/` folder is mounted once, read-only, for every process of the workspace.
 */
export const codexKeyFile = (stateDir: string, ownerRef: string, ref: string) => {
  if (!oneSegment(ref) || !oneSegment(ownerRef))
    throw new Error("A Codex key file is named by agent refs, one path segment each.");
  return path.join(workspaceKeysDir(path.dirname(stateDir), ownerRef), `${ref}.json`);
};

/** Every write is in place (the same inode), so a stop's emptying reaches whatever still holds the file open.
 *  `O_NOFOLLOW` refuses a link planted where the file belongs. */
function writeInPlace(file: string, content: string): void {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  // The folder is mounted whole: a link in its place would mount (and write into) whatever it points at.
  if (!lstatSync(path.dirname(file)).isDirectory())
    throw new Error("The Codex keys folder must be a real folder.");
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
 * Spec §8.1: writes `{"auth_mode":"apikey","OPENAI_API_KEY":<key>}` to this process's key file in the owner's `keys/`
 * folder and names that folder's read-only mount at `<workdir>/.bwn-keys` (the same for every process of the workspace,
 * so the container spec doesn't change per process), with `<codexHome>/auth.json` linked to this process's file in it.
 * No env: the key reaches Codex only through that file. Never logs or returns the key.
 */
export function deliverCodexKey(i: {
  stateDir: string;
  ownerRef: string;
  ref: string;
  workdir: string;
  codexHome: string;
  key: string;
}): CredentialDelivery {
  const file = codexKeyFile(i.stateDir, i.ownerRef, i.ref);
  writeInPlace(file, JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: i.key }));
  return {
    env: {},
    files: [
      {
        hostPath: path.dirname(file),
        mountTarget: workspaceKeysMount(i.workdir),
        readOnly: true,
        keys: { file: path.basename(file), link: path.join(i.codexHome, "auth.json") },
      },
    ],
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
 * Stop empties this process's key file in place (a container may still hold the mount); terminate and archive remove
 * it. The other files in the owner's `keys/` (the workspace's other processes) are never touched. Either way a regular
 * file at this process's `CODEX_HOME/auth.json` is emptied too: real Codex may replace the link there by a file that
 * holds the key (the workspace sits next to `state/`, under the factory home).
 */
export async function releaseCodexKey(
  stateDir: string,
  ownerRef: string,
  ref: string,
  how: "stop" | "remove",
): Promise<void> {
  const file = codexKeyFile(stateDir, ownerRef, ref);
  const ownerDir = path.join(path.dirname(stateDir), "agents", ownerRef);
  const homeName = path.basename(codexHomeOf("", ref, ref === ownerRef));
  // The agent controls its workspace: a link at `workspace` or its `CODEX_HOME` would carry the truncation to a file
  // elsewhere (O_NOFOLLOW guards only the last component), so every directory under the owner's dir must be real.
  if (realDirs(ownerDir, ["workspace", homeName]))
    emptyInPlace(path.join(ownerDir, "workspace", homeName, "auth.json"));
  // Before B1 the key sat at `state/agents/<ref>/codex-auth.json`: a file left there by an earlier version goes too.
  const legacy = path.join(stateDir, "agents", ref, "codex-auth.json");
  for (const f of [file, legacy]) {
    if (how === "remove") rmSync(f, { force: true });
    else emptyInPlace(f);
  }
}
