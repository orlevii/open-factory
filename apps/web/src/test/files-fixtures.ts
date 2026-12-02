import type { FileEntry, FolderListing, OpenFile } from "@open-factory/shared";
import { type Handler, json } from "@/test/mock-api";
import { refFor } from "@/test/refs";

const MODIFIED = "2026-11-20T10:00:00.000Z";

export const entry = (
  name: string,
  kind: FileEntry["kind"],
  o: Partial<FileEntry> = {},
): FileEntry => ({
  name,
  kind,
  isLink: false,
  ...(kind === "file" ? { size: 10, modifiedAt: MODIFIED } : {}),
  ...o,
});

export const listing = (
  path: string,
  entries: FileEntry[],
  total = entries.length,
): FolderListing => ({
  path,
  entries,
  total,
});

const opened = (path: string, size: number, view: OpenFile["view"]): OpenFile => ({
  path,
  size,
  modifiedAt: MODIFIED,
  view,
});

export const textFile = (path: string, content: string, hash: string): OpenFile =>
  opened(path, new TextEncoder().encode(content).length, { kind: "text", content, hash });

export const imageFile = (path: string): OpenFile =>
  opened(path, 2048, { kind: "image", mime: "image/png", width: 64, height: 48 });

export const svgFile = (path: string): OpenFile => opened(path, 300, { kind: "svg" });

export const opaqueFile = (path: string, tooLarge: boolean): OpenFile =>
  opened(path, tooLarge ? 5_000_000 : 300, { kind: "file", tooLarge });

export const folderFile = (path: string): OpenFile => opened(path, 0, { kind: "folder" });

const notFound = (path: string) =>
  json({ error: { code: "path_not_found", message: `Nothing at ${path}` } }, 404);

const pathOf = (url: string) => new URL(url, "http://x").searchParams.get("path") ?? "";

/** Routes for mockApi: `list` answers from `tree`, `file` from `files` (a listed folder opens as a folder). Else 404 path_not_found. */
export function filesApi(
  tree: Record<string, FolderListing>,
  files: Record<string, OpenFile>,
  ref = refFor("lead"),
): Record<string, Handler> {
  return {
    [`GET /api/agents/${ref}/files/list?`]: (_b, url) => {
      const path = pathOf(url);
      const hit = tree[path];
      return hit ? json(hit) : notFound(path);
    },
    [`GET /api/agents/${ref}/files/file?`]: (_b, url) => {
      const path = pathOf(url);
      const hit = files[path] ?? (tree[path] ? folderFile(path) : undefined);
      return hit ? json(hit) : notFound(path);
    },
  };
}
