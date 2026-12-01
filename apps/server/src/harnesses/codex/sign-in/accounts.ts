import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, rename, rm } from "node:fs/promises";
import path from "node:path";

const ACCOUNT_ID = /^[A-Za-z0-9._-]{1,128}$/;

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
    await mkdir(dir, { recursive: true, mode: 0o700 });
    let existing: Awaited<ReturnType<typeof open>> | undefined;
    try {
      // The host-owned file is never a link: O_NOFOLLOW refuses one instead of writing through it.
      existing = await open(file, constants.O_RDWR | constants.O_NOFOLLOW);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
    if (existing) {
      try {
        await existing.truncate(0);
        await existing.write(bytes, 0, bytes.length, 0);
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
        await fh.write(bytes, 0, bytes.length, 0);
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
    await rm(this.dirOf(accountId), { recursive: true, force: true });
  }
}
