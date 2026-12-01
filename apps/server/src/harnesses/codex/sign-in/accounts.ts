import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, rename, rm } from "node:fs/promises";
import path from "node:path";

const STORE_FAILED = "Could not store the ChatGPT sign-in.";
const ACCOUNT_ID = /^[A-Za-z0-9._-]{1,128}$/;

/** What a missing or refused account file says: fixed, never the account id or its path. */
export const ACCOUNT_FILE_MISSING =
  "The ChatGPT sign-in for this credential is missing. Sign in again.";

/** The one account-id rule: it is a path segment, so nothing that could leave its folder gets through. */
export function isAccountId(id: string): boolean {
  return ACCOUNT_ID.test(id) && id !== "." && id !== "..";
}

/**
 * One host-owned `auth.json` per ChatGPT account: `state/credentials/codex/<account_id>/auth.json`
 * (dir 0700, file 0600). Running containers mount the file, so after the first write it is only ever
 * rewritten in place on the same inode (spec §8.1), never renamed over or deleted and recreated.
 */
export class ChatgptAccounts {
  private readonly root: string;

  constructor(d: { factoryHome: string }) {
    this.root = path.join(d.factoryHome, "state", "credentials", "codex");
  }

  private dirOf(accountId: string): string {
    if (!isAccountId(accountId)) throw new Error("invalid account id");
    return path.join(this.root, accountId);
  }

  pathOf(accountId: string): string {
    return path.join(this.dirOf(accountId), "auth.json");
  }

  async save(accountId: string, bytes: Buffer): Promise<void> {
    const dir = this.dirOf(accountId);
    const file = path.join(dir, "auth.json");
    try {
      await this.writeFile(dir, file, bytes);
    } catch {
      // The real error names the account's folder; what leaves here never does.
      throw new Error(STORE_FAILED);
    }
  }

  private async writeFile(dir: string, file: string, bytes: Buffer): Promise<void> {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    if (!(await lstat(dir)).isDirectory()) throw new Error("not a directory");
    await chmod(dir, 0o700);
    let existing: Awaited<ReturnType<typeof open>> | undefined;
    try {
      // The host-owned file is never a link: O_NOFOLLOW refuses one instead of writing through it.
      // O_NONBLOCK: a FIFO in its place must not hang the open.
      existing = await open(file, constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
    if (existing) {
      try {
        if (!(await existing.stat()).isFile()) throw new Error("not a regular file");
        // Bytes first, then cut the tail: the file is never empty, so a reader never sees a blank auth.json.
        await writeAll(existing, bytes);
        await existing.truncate(bytes.length);
        await existing.sync();
      } finally {
        await existing.close();
      }
      return;
    }
    // First write: atomic, before any container mounts the file.
    const tmp = path.join(dir, `.auth.${randomUUID()}.tmp`);
    try {
      const fh = await open(tmp, "wx", 0o600);
      try {
        await writeAll(fh, bytes);
        await fh.sync();
      } finally {
        await fh.close();
      }
      await rename(tmp, file);
    } catch (err) {
      await rm(tmp, { force: true });
      throw err;
    }
  }

  async remove(accountId: string): Promise<void> {
    const dir = this.dirOf(accountId);
    try {
      await rm(dir, { recursive: true, force: true });
    } catch {
      throw new Error(STORE_FAILED);
    }
  }
}

async function writeAll(fh: Awaited<ReturnType<typeof open>>, bytes: Buffer): Promise<void> {
  let off = 0;
  while (off < bytes.length) {
    const { bytesWritten } = await fh.write(bytes, off, bytes.length - off, off);
    off += bytesWritten;
  }
}
