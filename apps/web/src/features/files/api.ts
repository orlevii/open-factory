import {
  apiFetch,
  folderListingSchema,
  openFileSchema,
  type SavedFile,
  savedFileSchema,
} from "@open-factory/shared";
import { queryOptions } from "@tanstack/react-query";
import { apiPath } from "@/features/files/paths";

const base = (ref: string) => `/api/agents/${encodeURIComponent(ref)}/files`;

/** Every key starts with this: one invalidation refreshes the page. */
export const filesKey = (ref: string) => ["files", ref] as const;

export const folderQuery = (ref: string, path: string) =>
  queryOptions({
    queryKey: [...filesKey(ref), "list", path],
    queryFn: () =>
      apiFetch(`${base(ref)}/list?path=${apiPath(path)}`, { schema: folderListingSchema }),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
  });

export const openFileQuery = (ref: string, path: string) =>
  queryOptions({
    queryKey: [...filesKey(ref), "file", path],
    queryFn: () => apiFetch(`${base(ref)}/file?path=${apiPath(path)}`, { schema: openFileSchema }),
    staleTime: 0,
    refetchOnWindowFocus: "always",
  });

/** `baseHash` is the hash the editor opened (null: the file wasn't there). */
export const saveFile = (
  ref: string,
  path: string,
  content: string,
  baseHash: string | null,
): Promise<SavedFile> =>
  apiFetch(`${base(ref)}/file?path=${apiPath(path)}&baseHash=${baseHash ?? "none"}`, {
    method: "PUT",
    text: content,
    schema: savedFileSchema,
  });

export const rawUrl = (ref: string, path: string, download = false): string =>
  `${base(ref)}/raw?path=${apiPath(path)}${download ? "&download=1" : ""}`;
