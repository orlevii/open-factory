/**
 * What the Library shows of one skill folder's contents (spec §9.1): a walk that decides which files are shown,
 * folder listings, single files and raw streams. Skill content is untrusted, so nothing here follows a link:
 * every path segment is lstat'ed and the final open is O_NOFOLLOW.
 */
import { constants, type ReadStream } from "node:fs";
import { type FileHandle, lstat, open, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import type { FileEntry, FolderListing, OpenFile } from "@open-factory/shared";
import { ApiError } from "../errors.ts";
import { parseWalkedPath } from "../files/walked-path.ts";
import { fileHash } from "../profiles/profile-index.ts";
import { type ImageMime, isSvg, sniffType } from "../uploads/sniff.ts";

export const TEXT_CAP = 256 * 1024;
export const SHOWN_FILE_CAP = 2000;
export const TOTAL_COUNT_CAP = 100_000;

/** Enough of a file's start to read an image's size from its header. */
const SNIFF_BYTES = 512 * 1024;

/** Shown file paths, the folders holding them (`""` included), and how many files the skill has (to the count cap). */
export type SkillWalk = { shown: Set<string>; folders: Set<string>; total: number };

export type RawSkillFile = {
  stream?: ReadStream;
  size: number;
  name: string;
  image?: ImageMime;
  svg: boolean;
};

const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const isGit = (name: string) => name.toLowerCase() === ".git";
const notFound = () => new ApiError(404, "path_not_found", "That path isn't in this skill.");

/**
 * The skill's regular files: the first 2,000 (sorted, `.git` and links left out) are shown, the rest only counted.
 * Cap semantics: the walk stops after TOTAL_COUNT_CAP entries looked at, folders and links included, so `total` is
 * a lower bound ("100,000+") once a tree is that big. Only the listing is capped: a file past the first 2,000 can
 * still be opened by its address (`resolveSkillPath` doesn't consult the walk), by design.
 */
export async function walkSkill(dir: string): Promise<SkillWalk> {
  const walk: SkillWalk = { shown: new Set(), folders: new Set([""]), total: 0 };
  // Every entry looked at (folders too) counts toward the cap, so a tree of empty folders can't be walked unbounded.
  let visited = 0;
  const visit = async (abs: string, rel: string): Promise<void> => {
    const entries = await readdir(abs, { withFileTypes: true }).catch(() => []);
    for (const e of entries.sort((a, b) => byName(a.name, b.name))) {
      if (walk.total >= TOTAL_COUNT_CAP || visited >= TOTAL_COUNT_CAP) return;
      visited++;
      if (isGit(e.name)) continue;
      const r = rel === "" ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) await visit(path.join(abs, e.name), r);
      else if (e.isFile()) {
        walk.total++;
        if (walk.shown.size < SHOWN_FILE_CAP) {
          walk.shown.add(r);
          const parts = r.split("/");
          for (let n = 1; n < parts.length; n++) walk.folders.add(parts.slice(0, n).join("/"));
        }
      }
    }
  };
  await visit(dir, "");
  return walk;
}

/**
 * Checks every segment of `rel` with lstat (a missing one, a link or `.git` is a 404) and returns the absolute path
 * with the last segment's stat. "" is the skill folder itself.
 */
async function resolveSkillPath(dir: string, rel: string) {
  const segments = parseWalkedPath(rel);
  if (segments.some(isGit)) throw notFound();
  let cur = dir;
  let st = await lstat(cur).catch(() => undefined);
  if (!st?.isDirectory()) throw notFound();
  for (const part of segments) {
    cur = path.join(cur, part);
    st = await lstat(cur).catch(() => undefined);
    if (!st || st.isSymbolicLink()) throw notFound();
  }
  return { segments, abs: cur, stat: st };
}

/** A folder's rows: only folders holding shown files and only shown files; folders first, then by name. */
export async function listSkillFolder(
  dir: string,
  rel: string,
  walk: SkillWalk,
): Promise<FolderListing> {
  const { segments, abs, stat } = await resolveSkillPath(dir, rel);
  if (!stat.isDirectory()) throw new ApiError(422, "not_a_folder", "That isn't a folder.");
  const dirents = await readdir(abs, { withFileTypes: true }).catch(() => {
    throw notFound();
  });
  const rows: FileEntry[] = [];
  for (const d of dirents) {
    if (isGit(d.name)) continue;
    const r = [...segments, d.name].join("/");
    const kind = d.isDirectory() ? "folder" : d.isFile() ? "file" : undefined;
    if (kind === "folder" ? !walk.folders.has(r) : kind === "file" ? !walk.shown.has(r) : true)
      continue;
    const info = await lstat(path.join(abs, d.name)).catch(() => undefined);
    if (!info || info.isSymbolicLink()) continue;
    rows.push({
      name: d.name,
      kind: kind as "folder" | "file",
      isLink: false,
      size: info.size,
      modifiedAt: info.mtime.toISOString(),
      executable: (info.mode & 0o111) !== 0,
    });
  }
  rows.sort(
    (a, b) => Number(b.kind === "folder") - Number(a.kind === "folder") || byName(a.name, b.name),
  );
  return { path: segments.join("/"), entries: rows, total: rows.length };
}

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

/**
 * Opens the path without following a link: lstat of every segment, then O_NOFOLLOW (O_NONBLOCK so a FIFO can't hang
 * it) and fstat. A folder in the middle swapped for a link after the lstat is caught by comparing real paths.
 */
async function openNoFollow(dir: string, rel: string) {
  const { segments, abs } = await resolveSkillPath(dir, rel);
  let fh: FileHandle;
  try {
    fh = await open(abs, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code === "ELOOP" || code === "ENOENT" || code === "ENOTDIR") throw notFound();
    throw e;
  }
  try {
    // Residual window: Node has no openat, so the open above resolves `abs` from the root. A folder swapped for a link
    // between the lstat walk and the open is caught here (real path differs), and a file swapped after the open by
    // the identity check (dev/ino of the handle vs the path). A swap that is restored around the open itself, or
    // between this check and the reads, can't be closed from Node; that needs a writer inside the skill folder.
    const expected = path.join(await realpath(dir), ...segments);
    if ((await realpath(abs).catch(() => undefined)) !== expected) throw notFound();
    const st = await fh.stat();
    const now = await lstat(abs).catch(() => undefined);
    if (!now || now.dev !== st.dev || now.ino !== st.ino) throw notFound();
    return { fh, segments, st };
  } catch (e) {
    await fh.close();
    throw e;
  }
}

const notRegular = () =>
  new ApiError(422, "not_a_regular_file", "Only regular files can be shown.");

/** What the browser shows for a path in the skill. Reads at most one cap's worth, never a FIFO or device. */
export async function openSkillFile(dir: string, rel: string): Promise<OpenFile> {
  const { fh, segments, st } = await openNoFollow(dir, rel);
  try {
    const base = {
      path: segments.join("/"),
      size: st.size,
      modifiedAt: st.mtime.toISOString(),
      executable: (st.mode & 0o111) !== 0,
    };
    if (st.isDirectory()) return { ...base, view: { kind: "folder" } };
    if (!st.isFile()) throw notRegular();
    const head = await readHeadOf(fh, Math.min(st.size, SNIFF_BYTES));
    const sniffed = sniffType(head);
    if ("kind" in sniffed && sniffed.kind === "image")
      return {
        ...base,
        view: { kind: "image", mime: sniffed.mime, width: sniffed.width, height: sniffed.height },
      };
    if (st.size > TEXT_CAP) return { ...base, view: { kind: "file", tooLarge: true } };
    if (isSvg(head)) return { ...base, view: { kind: "svg" } };
    if (!head.includes(0)) {
      try {
        const content = new TextDecoder("utf-8", { fatal: true }).decode(head);
        return { ...base, view: { kind: "text", content, hash: fileHash(head) } };
      } catch {
        // not UTF-8: a download
      }
    }
    return { ...base, view: { kind: "file", tooLarge: false } };
  } finally {
    await fh.close();
  }
}

/** A file to stream, from the O_NOFOLLOW handle (which moves into the stream); a folder is `not_a_file`. */
export async function rawSkillFile(dir: string, rel: string): Promise<RawSkillFile> {
  const { fh, segments, st } = await openNoFollow(dir, rel);
  let handedOff = false;
  try {
    if (st.isDirectory()) throw new ApiError(422, "not_a_file", "That's a folder, not a file.");
    if (!st.isFile()) throw notRegular();
    const name = segments.at(-1) ?? "";
    const head = await readHeadOf(fh, Math.min(st.size, SNIFF_BYTES));
    const sniffed = sniffType(head);
    const image = "kind" in sniffed && sniffed.kind === "image" ? sniffed.mime : undefined;
    const meta = { size: st.size, name, svg: isSvg(head), ...(image ? { image } : {}) };
    if (st.size === 0) return meta;
    const stream = fh.createReadStream({ start: 0, end: st.size - 1 });
    handedOff = true;
    return { ...meta, stream };
  } finally {
    if (!handedOff) await fh.close();
  }
}

/** Reads at most `cap + 1` bytes of a regular file, refusing a link at the file itself; null when it can't be read. */
export async function readCapped(file: string, cap: number): Promise<Buffer | null> {
  let fh: Awaited<ReturnType<typeof open>> | undefined;
  try {
    // O_NONBLOCK: opening a FIFO without a writer would otherwise hang; the isFile check below refuses it.
    fh = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    if (!(await fh.stat()).isFile()) return null;
    const buf = Buffer.alloc(cap + 1);
    const { bytesRead } = await fh.read(buf, 0, cap + 1, 0);
    return buf.subarray(0, bytesRead);
  } catch {
    return null;
  } finally {
    await fh?.close();
  }
}

/** `SKILL.md`'s text cut to 256 KB (on a character boundary, `cut` says it was); empty when it can't be read. */
export async function readSkillMdText(dir: string): Promise<{ text: string; cut: boolean }> {
  const buf = await readCapped(path.join(dir, "SKILL.md"), TEXT_CAP);
  if (!buf) return { text: "", cut: false };
  const decoded = new TextDecoder().decode(buf.subarray(0, TEXT_CAP));
  // Invalid bytes decode to 3-byte U+FFFD, so the text can outgrow the buffer: one cut, on a character boundary.
  const { read } = new TextEncoder().encodeInto(decoded, new Uint8Array(TEXT_CAP));
  const text = decoded.slice(0, read);
  return { text, cut: buf.length > TEXT_CAP };
}
