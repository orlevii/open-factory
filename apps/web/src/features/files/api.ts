import { queryOptions } from "@tanstack/react-query";
import type { FileRoot } from "@/features/files/root";

export const folderQuery = (root: FileRoot, path: string) =>
  queryOptions({
    queryKey: [...root.key, "list", path],
    queryFn: () => root.list(path),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
  });

export const openFileQuery = (root: FileRoot, path: string) =>
  queryOptions({
    queryKey: [...root.key, "file", path],
    queryFn: () => root.open(path),
    staleTime: 0,
    refetchOnWindowFocus: "always",
  });
