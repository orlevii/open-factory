import { createHash } from "node:crypto";
import { constants, type ReadStream } from "node:fs";
import {
  type FileHandle,
  lstat,
  open as openFile,
  readdir,
  readlink,
  realpath,
  stat,
} from "node:fs/promises";
import path from "node:path";
import {
  type FileEntry,
  type FolderListing,
  MAX_TEXT_BYTES,
  type OpenFile,
  type SavedFile,
} from "@open-factory/shared";
import { ApiError } from "../errors.ts";
import { KeyLock } from "../profiles/key-lock.ts";
import { fileHash } from "../profiles/profile-index.ts";
import { type ImageMime, sniffType } from "../uploads/sniff.ts";
import { writeAtomic } from "../workspace/files.ts";
import { agentWorkdir } from "../workspace/paths.ts";
import { fsError } from "./fs-error.ts";
import { resolveWalked } from "./walked-path.ts";

export const MAX_LIST_ENTRIES = 1000;

const CREDENTIAL_MESSAGE = "This file holds a credential and is never shown.";

const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The first `bytes` of a regular file, or undefined when the path is no longer one. O_NONBLOCK keeps a FIFO that
 * appeared since the stat from blocking the open; the fstat after it is the check that counts.
 */
async function readHead(file: string, bytes: number): Promise<Buffer | undefined> {
  const fh = await openFile(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!(await fh.stat()).isFile()) return undefined;
    return await readHeadOf(fh, bytes);
  } finally {
    await fh.close();
  }
}

/** The first `bytes` of an open file, read by position so the file's own offset stays at 0. */
async function readHeadOf(fh: FileHandle, bytes: number): Promise<Buffer> {
  const buf = Buffer.alloc(bytes);
  let filled = 0;
  while (filled < bytes) {
    const { bytesRead } = await fh.read(buf, filled, bytes - filled, filled);
    if (bytesRead === 0) break;
    filled += bytesRead;
  }
  return buf.subarray(0, filled);
}

/** A file ready to stream: the open handle's stream, its size, its own name, and its image type when it is one. */
export interface RawFile {
  /** Absent for an empty file. */
  stream?: ReadStream;
  size: number;
  name: string;
  image?: ImageMime;
}

/**
 * An agent's workspace as the file browser sees it. Unlike every other reader of the workspace it deliberately
 * follows links, including ones that leave it: the browser is for signed-in humans only.
 */
export class WorkspaceFiles {
  private readonly locks = new KeyLock();

  constructor(private readonly factoryHome: string) {}

  /**
   * Refuses a path whose real location is under `<factory home>/state`, where the factory keeps credentials (a local
   * Codex agent's `.codex-home/auth.json` links there). Links are followed on purpose, so this is checked on the
   * resolved path.
   */
  private async refuseCredential(file: string): Promise<void> {
    // A file that isn't there yet (a save creating one) is judged by its folder.
    const real =
      (await realpath(file).catch(() => undefined)) ??
      (await realpath(path.dirname(file)).catch(() => undefined));
    if (real === undefined) return;
    const state = await realpath(path.join(this.factoryHome, "state")).catch(() => undefined);
    if (state === undefined) return;
    if (real === state || real.startsWith(state + path.sep))
      throw new ApiError(403, "credential_protected", CREDENTIAL_MESSAGE);
  }

  /** Throws 404 workspace_deleted when agents/<ref>/workspace isn't a folder. */
  async root(ref: string): Promise<string> {
    const dir = agentWorkdir(this.factoryHome, ref);
    const isFolder = await stat(dir).then(
      (s) => s.isDirectory(),
      () => false,
    );
    if (!isFolder)
      throw new ApiError(404, "workspace_deleted", "This agent's workspace no longer exists.");
    return dir;
  }

  async list(ref: string, segments: string[]): Promise<FolderListing> {
    const dir = resolveWalked(await this.root(ref), segments);
    try {
      const own = segments.length > 0 ? await lstat(dir) : undefined;
      const linkTarget = own?.isSymbolicLink() ? await readlink(dir) : undefined;
      const dirents = await readdir(dir, { withFileTypes: true });
      // A link is listed as what it points at, so its target's stat is kept; any other entry is lstat'd below.
      const probed = await Promise.all(
        dirents.map(async (d) => {
          if (!d.isSymbolicLink()) {
            return {
              name: d.name,
              isLink: false,
              kind: d.isDirectory() ? "folder" : "file",
            } as const;
          }
          const info = await stat(path.join(dir, d.name)).catch(() => undefined);
          const kind: FileEntry["kind"] = info
            ? info.isDirectory()
              ? "folder"
              : "file"
            : "broken";
          return { name: d.name, isLink: true, kind, info } as const;
        }),
      );
      const all = probed.sort(
        (a, b) =>
          Number(b.kind === "folder") - Number(a.kind === "folder") || byName(a.name, b.name),
      );
      // One entry that vanished or can't be read keeps its row, without size and date; it never fails the listing.
      const entries = await Promise.all(
        all.slice(0, MAX_LIST_ENTRIES).map(async (e): Promise<FileEntry> => {
          const full = path.join(dir, e.name);
          const [info, target] = await Promise.all([
            e.isLink ? e.info : lstat(full).catch(() => undefined),
            e.isLink ? readlink(full).catch(() => undefined) : undefined,
          ]);
          return {
            name: e.name,
            kind: e.kind,
            isLink: e.isLink,
            ...(target !== undefined ? { linkTarget: target } : {}),
            ...(info ? { size: info.size, modifiedAt: info.mtime.toISOString() } : {}),
          };
        }),
      );
      return {
        path: segments.join("/"),
        ...(linkTarget !== undefined ? { linkTarget } : {}),
        entries,
        total: all.length,
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code === "ENOTDIR" && segments.length > 0) {
        const isFile = await stat(dir).then(
          (s) => !s.isDirectory(),
          () => false,
        );
        if (isFile) throw new ApiError(422, "not_a_folder", "That isn't a folder.");
      }
      throw fsError(e);
    }
  }

  /** What the browser shows for a path. Reads at most one cap's worth of a file, never a FIFO or device. */
  async open(ref: string, segments: string[]): Promise<OpenFile> {
    const file = resolveWalked(await this.root(ref), segments);
    try {
      const own = segments.length > 0 ? await lstat(file) : undefined;
      const linkTarget = own?.isSymbolicLink() ? await readlink(file) : undefined;
      await this.refuseCredential(file);
      const info = await stat(file);
      const base = {
        path: segments.join("/"),
        ...(linkTarget !== undefined ? { linkTarget } : {}),
        size: info.size,
        modifiedAt: info.mtime.toISOString(),
      };
      const download = { kind: "file" as const, tooLarge: false };
      if (info.isDirectory()) return { ...base, view: { kind: "folder" } };
      if (!info.isFile()) return { ...base, view: download };
      if (info.size === 0)
        return { ...base, view: { kind: "text", content: "", hash: fileHash(Buffer.alloc(0)) } };
      const head = await readHead(file, Math.min(info.size, MAX_TEXT_BYTES));
      if (!head) return { ...base, view: download };
      const sniffed = sniffType(head);
      if (!("kind" in sniffed)) return { ...base, view: download };
      if (sniffed.kind === "image")
        return {
          ...base,
          view: { kind: "image", mime: sniffed.mime, width: sniffed.width, height: sniffed.height },
        };
      if (info.size > MAX_TEXT_BYTES) return { ...base, view: { kind: "file", tooLarge: true } };
      if (sniffed.kind === "text")
        return {
          ...base,
          view: { kind: "text", content: head.toString("utf8"), hash: fileHash(head) },
        };
      return { ...base, view: download };
    } catch (e) {
      throw fsError(e);
    }
  }

  /**
   * A file for download or inline preview. Checked by stat, then again by fstat on an O_NONBLOCK handle, so a FIFO or
   * device that appears between the two is refused rather than blocking the stream. The handle moves into the stream.
   */
  async raw(ref: string, segments: string[]): Promise<RawFile> {
    const file = resolveWalked(await this.root(ref), segments);
    const notFile = () => new ApiError(422, "not_a_file", "That's a folder, not a file.");
    const notRegular = () =>
      new ApiError(422, "not_a_regular_file", "Only regular files can be downloaded.");
    try {
      await this.refuseCredential(file);
      const info = await stat(file);
      if (info.isDirectory()) throw notFile();
      if (!info.isFile()) throw notRegular();
      const fh = await openFile(file, constants.O_RDONLY | constants.O_NONBLOCK);
      let handedOff = false;
      try {
        const st = await fh.stat();
        if (st.isDirectory()) throw notFile();
        if (!st.isFile()) throw notRegular();
        const sniffed = sniffType(await readHeadOf(fh, Math.min(st.size, MAX_TEXT_BYTES)));
        const image = "kind" in sniffed && sniffed.kind === "image" ? sniffed.mime : undefined;
        // Bounded to the size read above, so the body never outgrows its content-length; a file that shrinks
        // meanwhile yields a short body (accepted). An empty file (/proc-style too) is sent without streaming.
        if (st.size === 0)
          return { size: 0, name: segments.at(-1) ?? "", ...(image ? { image } : {}) };
        const stream = fh.createReadStream({ start: 0, end: st.size - 1 });
        handedOff = true;
        return { stream, size: st.size, name: segments.at(-1) ?? "", ...(image ? { image } : {}) };
      } finally {
        if (!handedOff) await fh.close();
      }
    } catch (e) {
      throw fsError(e);
    }
  }

  /**
   * Saves a file's exact bytes, through links (the link stays, its target changes), if it is still what the browser
   * opened: `baseHash` is the hash it showed, or null for a file that wasn't there. A missing folder is never created.
   */
  async save(
    ref: string,
    segments: string[],
    content: Buffer,
    baseHash: string | null,
  ): Promise<SavedFile> {
    const walked = resolveWalked(await this.root(ref), segments);
    try {
      const own = await lstat(walked).catch(missingAsUndefined);
      if (own?.isSymbolicLink() && !(await stat(walked).catch(missingAsUndefined)))
        throw new ApiError(422, "fs_error", "The link's target is missing");
      const real = own
        ? await realpath(walked)
        : path.join(
            await realpath(path.dirname(walked)).catch((e) => {
              if ((e as NodeJS.ErrnoException)?.code === "ENOENT")
                throw new ApiError(422, "fs_error", "That folder doesn't exist.");
              throw e;
            }),
            path.basename(walked),
          );
      await this.refuseCredential(real);
      return await this.locks.run(real, async () => {
        const existing = await stat(real).catch(missingAsUndefined);
        if (existing && !existing.isFile()) throw notRegularFile();
        const current = existing ? await hashRegularFile(real) : null;
        if (current !== baseHash)
          throw new ApiError(
            409,
            "changed_on_disk",
            "This file changed on disk since you opened it.",
            { currentHash: current },
          );
        await writeAtomic(real, content, existing ? existing.mode & 0o7777 : undefined);
        const written = await stat(real);
        return {
          hash: fileHash(content),
          size: content.length,
          modifiedAt: written.mtime.toISOString(),
        };
      });
    } catch (e) {
      throw fsError(e);
    }
  }
}

const notRegularFile = () =>
  new ApiError(422, "not_a_regular_file", "Only regular files can be saved.");

/**
 * The sha-256 hex of a regular file, streamed so memory stays bounded; the same digest `fileHash` gives. The handle
 * is O_NONBLOCK and fstat'd first so a FIFO swapped in since the stat can't hang the save's lock.
 */
async function hashRegularFile(file: string): Promise<string> {
  const fh = await openFile(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!(await fh.stat()).isFile()) throw notRegularFile();
    const hash = createHash("sha256");
    for await (const chunk of fh.createReadStream({ start: 0, autoClose: false }))
      hash.update(chunk);
    return hash.digest("hex");
  } finally {
    await fh.close();
  }
}

/** For `.catch`: a path that isn't there becomes undefined; any other failure stays one. */
function missingAsUndefined(e: unknown): undefined {
  if ((e as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
  throw e;
}
