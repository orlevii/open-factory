import { randomUUID } from "node:crypto";
import type { Stats } from "node:fs";
import { constants } from "node:fs";
import {
  type FileHandle,
  lstat,
  mkdir,
  open,
  readdir,
  readlink,
  rename,
  rm,
  symlink,
  unlink,
} from "node:fs/promises";
import path from "node:path";

export class WorkspaceError extends Error {
  /** The message without its advice; see `AgentStartError.diagnosis`. */
  readonly diagnosis: string;
  constructor(
    message: string,
    readonly fix?: "projects" | "credential" | "credentials" | "config",
    diagnosis?: string,
  ) {
    super(message);
    this.name = "WorkspaceError";
    this.diagnosis = diagnosis ?? message;
  }
}

/** A component Brownie expects to be a real folder or file is a symlink (spec §11.4 part 3). */
export class UnsafePathError extends WorkspaceError {
  constructor(readonly unsafePath: string) {
    super(`${unsafePath} is a symlink; Brownie won't write through it.`);
    this.name = "UnsafePathError";
  }
}

const enoent = (err: unknown) => (err as NodeJS.ErrnoException).code === "ENOENT";

async function lstatOrNull(p: string): Promise<Stats | null> {
  try {
    return await lstat(p);
  } catch (err) {
    if (enoent(err)) return null;
    throw err;
  }
}

// O_NOFOLLOW makes open fail (ELOOP) when the final component is a symlink; O_NONBLOCK keeps a
// planted FIFO from blocking the open (harmless for regular files).
const READ_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

/**
 * Every host-side write, copy or delete under an agent's workdir goes through this class. The
 * workdir is agent-writable, so any component below it may be a symlink the agent planted to
 * redirect a Brownie write (`.claude-config` → a host dir) or read (`AGENTS.md` → a key file).
 *
 * What it guarantees: before each operation every component between `root` and the target's parent
 * is `lstat`ed and must be a real directory (a symlink throws `UnsafePathError`), the root itself
 * included. Final components are never followed: writes go to a fresh `wx` temp file in the checked
 * parent and are `rename`d into place (rename replaces a link, never writes through it); reads and
 * copies open with `O_NOFOLLOW`; Brownie links are replaced by rename and only links are removed.
 *
 * What it doesn't (TOCTOU): the walk and the operation are separate syscalls, so a process that
 * can write the workdir *concurrently* could swap a checked directory for a link in between. The
 * final component is race-free (O_NOFOLLOW, O_EXCL temp, rename); the parents are not (Node has no
 * openat/O_BENEATH). That race is closed by the caller, not here: Docker agents are prepared only
 * with their container stopped, and an agent's `config/` (written while it may run) is never mounted
 * into its container (spec §10.3), so no agent process can reach these writes as they happen. A local
 * agent is no boundary (it runs as the host user) and gets the same code.
 *
 * One exception (B2): a session start writes into the parent's workdir (the session's own config dir, the
 * session copy, the shared memory folder) while the parent may be running, its container up with that
 * workdir mounted. The parents of those writes are not race-free against the running parent; the
 * O_NOFOLLOW / O_EXCL / rename guarantees on the final component still hold.
 *
 * `remove` (recursive) carries the same accepted limit: a process that can write the shared workdir could
 * swap an inner folder for a symlink between rm's lstat and its readdir. It is accepted for the same
 * reason as B2's writes and the workspace deletion.
 */
export class SafeFs {
  constructor(readonly root: string) {}

  private abs(rel: string): string {
    const abs = path.resolve(this.root, rel);
    const r = path.relative(this.root, abs);
    if (!r || r.startsWith("..") || path.isAbsolute(r)) {
      throw new WorkspaceError(`${rel} isn't a path inside ${this.root}.`);
    }
    return abs;
  }

  /** The root plus each folder component between it and `abs` (exclusive). */
  private chain(abs: string): string[] {
    const out = [this.root];
    let cur = this.root;
    for (const part of path.relative(this.root, path.dirname(abs)).split(path.sep)) {
      if (!part) continue;
      cur = path.join(cur, part);
      out.push(cur);
    }
    return out;
  }

  private static checkDir(p: string, st: Stats): void {
    if (st.isSymbolicLink()) throw new UnsafePathError(p);
    if (!st.isDirectory()) throw new WorkspaceError(`${p} isn't a folder; move it away.`);
  }

  /** Walks the parents; false when one is missing (nothing below it exists). */
  private async walk(abs: string): Promise<boolean> {
    for (const dir of this.chain(abs)) {
      const st = await lstatOrNull(dir);
      if (!st) return false;
      SafeFs.checkDir(dir, st);
    }
    return true;
  }

  /** lstat every component between root and target's parent; each must be a real directory. */
  async assertParents(rel: string): Promise<void> {
    const abs = this.abs(rel);
    if (!(await this.walk(abs))) {
      throw Object.assign(new Error(`${path.dirname(abs)} is missing.`), { code: "ENOENT" });
    }
  }

  /** The entry's own lstat after checking its parents; null when it or a parent is missing. */
  async entry(rel: string): Promise<Stats | null> {
    const abs = this.abs(rel);
    if (!(await this.walk(abs))) return null;
    return lstatOrNull(abs);
  }

  /** Creates `rel` and its missing parents one level at a time, refusing any symlink on the way. */
  async mkdirp(rel: string): Promise<void> {
    const abs = this.abs(rel);
    for (const dir of [...this.chain(abs), abs]) {
      let st = await lstatOrNull(dir);
      if (!st) {
        await mkdir(dir).catch((err: NodeJS.ErrnoException) => {
          if (err.code !== "EEXIST") throw err;
        });
        st = await lstat(dir);
      }
      SafeFs.checkDir(dir, st);
    }
  }

  private async ensureParent(rel: string): Promise<string> {
    const abs = this.abs(rel);
    const parent = path.dirname(abs);
    if (parent === this.root) await this.walk(abs);
    else await this.mkdirp(path.relative(this.root, parent));
    return abs;
  }

  /** temp (wx) + rename. An existing symlink at `rel` is replaced, never written through. */
  async writeFile(rel: string, data: string | Buffer, mode?: number): Promise<void> {
    const abs = await this.ensureParent(rel);
    const tmp = `${abs}.tmp-${randomUUID()}`;
    let fh: FileHandle | undefined;
    try {
      fh = await open(tmp, "wx", mode === undefined ? 0o666 : 0o600);
      await fh.writeFile(data);
      if (mode !== undefined) await fh.chmod(mode);
      await fh.close();
      fh = undefined;
      await rename(tmp, abs);
    } catch (err) {
      await fh?.close().catch(() => {});
      await rm(tmp, { force: true }).catch(() => {});
      throw err;
    }
  }

  /**
   * `writeFile`, but a regular file that already holds exactly `data` is left alone (no write, no new inode): a second
   * process starting in a workspace must not rewrite a file the first one's harness has read.
   */
  async writeFileIfChanged(rel: string, data: string, mode?: number): Promise<void> {
    const current = await this.readIfRegular(rel);
    if (current !== undefined && current.toString("utf8") === data) return;
    await this.writeFile(rel, data, mode);
  }

  /** Create/replace a Brownie-made symlink (one already at `target` is left alone); an existing non-symlink entry fails. */
  async link(rel: string, target: string): Promise<void> {
    const abs = await this.ensureParent(rel);
    const st = await lstatOrNull(abs);
    if (st && !st.isSymbolicLink()) {
      throw new WorkspaceError(`${abs} exists and isn't a link; move it away.`);
    }
    if (st && (await readlink(abs).catch(() => undefined)) === target) return;
    const tmp = `${abs}.tmp-${randomUUID()}`;
    try {
      await symlink(target, tmp);
      await rename(tmp, abs);
    } catch (err) {
      await rm(tmp, { force: true }).catch(() => {});
      throw err;
    }
  }

  /**
   * Moves the file or folder at `from` to `to` (both relative to the root; one `rename`, so within the root's
   * filesystem), creating `to`'s parents. Both parents are checked; a link at `from` is refused, never moved.
   * False when `from` doesn't exist.
   */
  async move(from: string, to: string): Promise<boolean> {
    const st = await this.entry(from);
    if (!st) return false;
    if (st.isSymbolicLink()) throw new WorkspaceError(`${this.abs(from)} is a link; not moved.`);
    const dest = await this.ensureParent(to);
    await rename(this.abs(from), dest);
    return true;
  }

  /** Only removes a symlink; missing is fine, anything else fails. */
  async removeLink(rel: string): Promise<void> {
    const st = await this.entry(rel);
    if (!st) return;
    const abs = this.abs(rel);
    if (!st.isSymbolicLink()) throw new WorkspaceError(`${abs} isn't a link; move it away.`);
    await unlink(abs);
  }

  /**
   * Removes the entry at `rel` after checking its parents: a link is unlinked (never followed), a folder is removed with
   * its contents (`rm` never follows links inside it), a file is unlinked. Missing is fine.
   */
  async remove(rel: string): Promise<void> {
    const st = await this.entry(rel);
    if (!st) return;
    const abs = this.abs(rel);
    if (st.isDirectory()) await rm(abs, { recursive: true, force: true });
    else await unlink(abs);
  }

  /**
   * Empties the folder at `rel`: a link in its place is removed as a link, every link inside is unlinked (never followed)
   * and every real entry is removed with its contents (`rm` never follows links). Missing is fine; a file there fails. Names in `keep` stay.
   */
  async emptyDir(rel: string, opts: { keep?: readonly string[] } = {}): Promise<void> {
    const st = await this.entry(rel);
    if (!st) return;
    const abs = this.abs(rel);
    if (st.isSymbolicLink()) {
      await unlink(abs);
      return;
    }
    if (!st.isDirectory()) throw new WorkspaceError(`${abs} isn't a folder; move it away.`);
    // One entry that can't go doesn't stop the rest: the folder is left as empty as it can be, then the first failure surfaces.
    let failure: unknown;
    for (const name of await readdir(abs)) {
      if (opts.keep?.includes(name)) continue;
      try {
        const cst = await this.entry(path.join(rel, name));
        if (!cst) continue;
        if (cst.isSymbolicLink()) await unlink(path.join(abs, name));
        else await rm(path.join(abs, name), { recursive: true, force: true });
      } catch (err) {
        failure ??= err;
      }
    }
    if (failure) throw failure;
  }

  /**
   * undefined for missing, a symlink, or anything that isn't a regular file. With `maxBytes`, a file over it is not
   * read at all: `onTooLarge` is called (its throw propagates) before any byte is read.
   */
  async readIfRegular(
    rel: string,
    limit?: { maxBytes: number; onTooLarge: () => never },
  ): Promise<Buffer | undefined> {
    const abs = this.abs(rel);
    if (!(await this.walk(abs))) return undefined;
    let fh: FileHandle;
    try {
      fh = await open(abs, READ_FLAGS);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ELOOP" || code === "EISDIR" || code === "ENXIO")
        return undefined;
      throw err;
    }
    try {
      const st = await fh.stat();
      if (!st.isFile()) return undefined;
      if (limit && st.size > limit.maxBytes) limit.onTooLarge();
      return await fh.readFile();
    } finally {
      await fh.close();
    }
  }

  /** Removes the whole root (create's rollback). A symlinked root is unlinked, never followed;
   *  `rm` never follows links inside the tree. */
  async removeAll(): Promise<void> {
    const st = await lstatOrNull(this.root);
    if (!st) return;
    if (st.isSymbolicLink()) await unlink(this.root);
    else await rm(this.root, { recursive: true, force: true });
  }
}
