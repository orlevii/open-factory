import { folderListingSchema, openFileSchema } from "@brownie/shared";
import { apiPath } from "@/features/files/paths";
import type { FileRoot } from "@/features/files/root";
import { skillHref } from "@/features/skills/skill-link";
import { apiFetch } from "@/lib/api-fetch";
import { skillQueryOptions } from "@/lib/library";

const TEXT_CAP = 256 * 1024;
// Grows by one small object per skill visited in this tab; never evicted (a tab sees a handful).
const roots = new Map<string, FileRoot>();

/** A skill's folder as a read-only file root. One object per skill and pin state, so the context value is stable.
 *  `pinned`: the skill is a GitHub source's, which can't change under you; every other group is live. */
export function skillRoot(group: string, name: string, pinned: boolean): FileRoot {
  const id = `${pinned ? "p" : "l"}\0${group}\0${name}`;
  const cached = roots.get(id);
  if (cached) return cached;
  const base = `/api/library/skills/${encodeURIComponent(group)}/${encodeURIComponent(name)}`;
  const root: FileRoot = {
    // Not under ["library"]: a library_changed frame refetches every active query there, and each open folder would
    // walk the whole skill again. Files are stale-0 anyway: they refetch on mount, window focus and Refresh.
    key: ["skill-files", group, name],
    alsoRefresh: [skillQueryOptions(group, name).queryKey],
    label: name,
    list: (path) => apiFetch(`${base}/list?path=${apiPath(path)}`, { schema: folderListingSchema }),
    open: (path) => apiFetch(`${base}/file?path=${apiPath(path)}`, { schema: openFileSchema }),
    rawPath: (path, download = false) =>
      `${base}/raw?path=${apiPath(path)}${download ? "&download=1" : ""}`,
    href: (path) => skillHref(group, name, path),
    pinned,
    textCap: TEXT_CAP,
  };
  roots.set(id, root);
  return root;
}
