import {
  type ServerMessage,
  type SkillGroupsResponse,
  skillDetailSchema,
  skillGroupsResponseSchema,
  type skillSourceAddBodySchema,
  type skillSourcePreviewBodySchema,
  sourceDetailSchema,
  sourcePreviewSchema,
  sourceRemovedSchema,
  sourceViewSchema,
} from "@brownie/shared";
import { type QueryClient, queryOptions } from "@tanstack/react-query";
import type { z } from "zod";
import { notify } from "@/components/ui/toaster";
import { apiFetch } from "@/lib/api-fetch";

// Keys are arrays of primitives under the `["library"]` prefix, which a `library_changed` frame invalidates. A skill's
// files (`["skill-files", ...]`, see skill-root.ts) are deliberately outside it.

/**
 * Every skill group (spec §9.1). staleTime 0, so a window focus refreshes the host and profile-bundled lists, which
 * have no watcher (spec §9.5).
 */
export const libraryQueryOptions = queryOptions({
  queryKey: ["library", "skills"],
  queryFn: () => apiFetch("/api/library/skills", { schema: skillGroupsResponseSchema }),
  staleTime: 0,
});

/** The source id inside a `source:<id>` group, raw: the URL builders encode it, once. */
export const sourceIdOf = (group: string): string | undefined =>
  group.startsWith("source:") ? group.slice("source:".length) : undefined;

/** One skill's detail. `group` is the URL form: `host`, `source:<id>`, `profile:<name>`, `kit:<name>` or `unknown`. */
export const skillQueryOptions = (group: string, name: string) =>
  queryOptions({
    queryKey: ["library", "skill", group, name],
    queryFn: () =>
      apiFetch(`/api/library/skills/${encodeURIComponent(group)}/${encodeURIComponent(name)}`, {
        schema: skillDetailSchema,
      }),
  });

export const sourceQueryOptions = (id: string) =>
  queryOptions({
    queryKey: ["library", "source", id],
    queryFn: () =>
      apiFetch(`/api/library/sources/${encodeURIComponent(id)}`, { schema: sourceViewSchema }),
  });

/**
 * The group a Library skill known by name alone belongs to: the first ready source listing it, else the host, else
 * `unknown` (a source still being added has no readable files).
 */
export function libraryGroupOf(data: SkillGroupsResponse, name: string): string {
  const lists = (g: Group) => g.skills.some((r) => r.name === name);
  const source = data.groups.find(
    (g) => g.kind === "source" && g.source.state === "ready" && lists(g),
  );
  if (source) return source.group;
  return data.groups.some((g) => g.kind === "host" && lists(g)) ? "host" : "unknown";
}

type Group = SkillGroupsResponse["groups"][number];
type SourceGroup = Extract<Group, { kind: "source" }>;
export type SkillRowView = {
  row: Group["skills"][number];
  source: SourceGroup["source"] | undefined;
};

const SELECTORS_MAX = 200;

/** A `select` per key, made once and handed back every render. Bounded: past the cap the oldest is dropped (its next
 *  caller just builds a fresh one), so a long session opening many peeks doesn't grow the map without end. */
function memoSelectors<D, R>() {
  const cache = new Map<string, (data: D) => R>();
  return (key: string, make: () => (data: D) => R) => {
    let select = cache.get(key);
    if (select)
      cache.delete(key); // re-inserted below: the map's order is recency
    else {
      select = make();
      if (cache.size >= SELECTORS_MAX) cache.delete(cache.keys().next().value as string);
    }
    cache.set(key, select);
    return select;
  };
}

const rowSelectors = memoSelectors<SkillGroupsResponse, SkillRowView | undefined>();

/**
 * `select` for a peek reading one skill's row from the cached list (R-L2). Memoised per `(group, name)` at module level,
 * so a render hands `useQuery` the same function and it doesn't re-select on every render.
 */
export function selectSkillRow(group: string, name: string) {
  return rowSelectors(`${group}\0${name}`, () => (data) => {
    const g = data.groups.find((x) => x.group === group);
    const row = g?.skills.find((r) => r.name === name);
    return g && row ? { row, source: g.kind === "source" ? g.source : undefined } : undefined;
  });
}

const sourceSelectors = memoSelectors<SkillGroupsResponse, SourceGroup | undefined>();

/** `select` for a Source peek: the source's group (its summary and its skills' rows) from the cached list. */
export function selectSourceGroup(id: string) {
  return sourceSelectors(
    id,
    () => (data) =>
      data.groups.find((g): g is SourceGroup => g.kind === "source" && g.source.id === id),
  );
}

export type SkillSourcePreviewBody = z.infer<typeof skillSourcePreviewBodySchema>;
export type SkillSourceAddBody = z.infer<typeof skillSourceAddBodySchema>;

// Source actions (spec §9.2). POSTs are mutations, started from handlers (R-Q1), never queries.
const sourceUrl = (id: string, action?: string) =>
  `/api/library/sources/${encodeURIComponent(id)}${action ? `/${action}` : ""}`;
const post = <T>(url: string, schema: z.ZodType<T>, body: unknown = {}, signal?: AbortSignal) =>
  apiFetch(url, { method: "POST", body, schema, ...(signal ? { signal } : {}) });

/** Step 1 of Add skills: what a folder or GitHub source holds. `signal` cancels it (Close, a newer Find). */
export const previewSkillSource = (body: SkillSourcePreviewBody, signal?: AbortSignal) =>
  post("/api/library/sources/preview", sourcePreviewSchema, body, signal);
/** Step 2: adds the source with the picked skills (201, or 202 while a GitHub add re-fetches). */
export const addSkillSource = (body: SkillSourceAddBody) =>
  post("/api/library/sources", sourceDetailSchema, body);

export const checkSource = (id: string) => post(sourceUrl(id, "check"), sourceDetailSchema);
export const updateSource = (id: string, commit: string) =>
  post(sourceUrl(id, "update"), sourceDetailSchema, { commit });
export const refetchSource = (id: string) => post(sourceUrl(id, "fetch"), sourceDetailSchema);
export const findSkills = (id: string) => post(sourceUrl(id, "find"), sourcePreviewSchema);
export const addSkillsTo = (id: string, skills: string[]) =>
  post(sourceUrl(id, "add"), sourceDetailSchema, { skills });
export const removeSource = (id: string) =>
  apiFetch(sourceUrl(id), { method: "DELETE", schema: sourceRemovedSchema });
export const restoreSource = (id: string) => post(sourceUrl(id, "restore"), sourceDetailSchema);

/** A `library_changed` frame (spec §9.5). */
export type LibraryChanged = Extract<ServerMessage, { type: "library_changed" }>;

const COALESCE_MS = 250;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Drops a pending window (tests: a window must not leak into the next one). */
export function resetLibraryChanged() {
  clearTimeout(timer);
  timer = undefined;
}

/**
 * Handles a `library_changed` frame (spec §9.5, R-Q3): the whole `["library"]` prefix refetches once per 250 ms
 * trailing window, however many frames land in it (a check-all sends one per source). The timer is module-level, never per
 * render. A failed background add is a toast, shown per frame at once and never coalesced away.
 */
export function onLibraryChanged(qc: QueryClient, frame: LibraryChanged) {
  if (frame.addFailed !== undefined) notify({ text: `Couldn't add ${frame.addFailed}.` });
  invalidateLibrary(qc);
}

/**
 * Schedules the coalesced `["library"]` refetch without a frame. A profile or agent config change (`config_changed`) moves
 * the profile-bundled lists and the used-by counts (spec §9.5), and shares the same 250 ms window as `library_changed`.
 */
export function invalidateLibrary(qc: QueryClient) {
  if (timer !== undefined) return;
  timer = setTimeout(() => {
    timer = undefined;
    void qc.invalidateQueries({ queryKey: ["library"] });
  }, COALESCE_MS);
}
