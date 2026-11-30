import { lstat, readdir, readlink, stat } from "node:fs/promises";
import path from "node:path";
import type { FileEntry, FolderListing } from "@open-factory/shared";
import { ApiError } from "../errors.js";
import { agentWorkdir } from "../workspace/paths.ts";
import { fsError } from "./fs-error.ts";
import { resolveWalked } from "./walked-path.ts";

export const MAX_LIST_ENTRIES = 1000;

const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * An agent's workspace as the file browser sees it. Unlike every other reader of the workspace it deliberately
 * follows links, including ones that leave it: the browser is for signed-in humans only.
 */
export class WorkspaceFiles {
  constructor(private readonly factoryHome: string) {}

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
      const kinds = await Promise.all(
        dirents.map(async (d): Promise<FileEntry["kind"]> => {
          if (d.isSymbolicLink()) {
            const s = await stat(path.join(dir, d.name)).catch(() => undefined);
            return s ? (s.isDirectory() ? "folder" : "file") : "broken";
          }
          return d.isDirectory() ? "folder" : "file";
        }),
      );
      const all = dirents
        .map((d, i) => ({
          name: d.name,
          isLink: d.isSymbolicLink(),
          kind: kinds[i] as FileEntry["kind"],
        }))
        .sort(
          (a, b) =>
            Number(b.kind === "folder") - Number(a.kind === "folder") || byName(a.name, b.name),
        );
      const entries = await Promise.all(
        all.slice(0, MAX_LIST_ENTRIES).map(async (e): Promise<FileEntry> => {
          const full = path.join(dir, e.name);
          const [info, target] = await Promise.all([
            lstat(full),
            e.isLink ? readlink(full) : undefined,
          ]);
          return {
            name: e.name,
            kind: e.kind,
            isLink: e.isLink,
            ...(target !== undefined ? { linkTarget: target } : {}),
            ...(e.kind === "broken"
              ? {}
              : { size: info.size, modifiedAt: info.mtime.toISOString() }),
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
}
