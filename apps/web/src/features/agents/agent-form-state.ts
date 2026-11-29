import type { CreateAgentBody } from "@open-factory/shared";

/** What a profile pick fills: its description, kits and runtime (from the profile's config, not its list summary). */
export type PickableProfile = {
  name: string;
  description: string;
  kits: string[];
  runtime?: "docker" | "local";
};

/**
 * The fast-create form's values. `displayName` undefined is derived from the handle, and every other optional field
 * undefined (or empty) is the default the server applies. `filledBy` records what the picked profile filled, so a
 * swap or a clear reverts only that: a field the user edits is theirs from then on.
 */
export type CreateDraft = {
  handle: string;
  displayName?: string;
  managerRef: string;
  profile?: string;
  runtime?: "docker" | "local";
  credential?: string;
  kits: string[];
  maySpawn: string[];
  projects: string[];
  description?: string;
  manageOrg: boolean;
  filledBy: {
    /** The profile's name when it filled the description. */
    description?: string;
    /** The profile's name when it filled the runtime. */
    runtime?: string;
    /** The kits the profile added, per item. */
    kits?: string[];
  };
};

/** The user edits the description: it is theirs now. */
export function setDescription(d: CreateDraft, description: string | undefined): CreateDraft {
  const { description: _, ...filledBy } = d.filledBy;
  return { ...d, description, filledBy };
}

/** The user picks a runtime: it is theirs now. */
export function setRuntime(d: CreateDraft, runtime: CreateDraft["runtime"]): CreateDraft {
  const { runtime: _, ...filledBy } = d.filledBy;
  return { ...d, runtime, filledBy };
}

/**
 * The user changes the kits. `filledBy.kits` stays as the profile set it: the body compares against it to tell
 * whether the profile's kits were changed, and a clear removes only the items the user didn't keep apart.
 */
export function setKits(d: CreateDraft, kits: string[]): CreateDraft {
  return { ...d, kits };
}

/**
 * Picks (or, with `undefined`, clears) the profile. Its description, kits and runtime fill only what is empty or was
 * filled by the previous pick; what that pick filled is taken back first. A profile's `local` runtime is ignored
 * when the factory disallows local.
 */
export function pickProfile(
  d: CreateDraft,
  p: PickableProfile | undefined,
  opts: { allowLocal: boolean },
): CreateDraft {
  const filledKits = d.filledBy.kits ?? [];
  const kept = d.kits.filter((k) => !filledKits.includes(k));
  const added = (p?.kits ?? []).filter((k) => !kept.includes(k));
  const next: CreateDraft = { ...d, profile: p?.name, kits: [...kept, ...added], filledBy: {} };
  if (added.length > 0) next.filledBy.kits = added;

  const describedByProfile = d.filledBy.description !== undefined;
  if (d.description === undefined || d.description === "" || describedByProfile) {
    next.description = p?.description;
    if (p) next.filledBy.description = p.name;
  }
  const runtimeByProfile = d.filledBy.runtime !== undefined;
  if (d.runtime === undefined || runtimeByProfile) {
    const r = p?.runtime === "local" && !opts.allowLocal ? undefined : p?.runtime;
    next.runtime = r;
    if (r && p) next.filledBy.runtime = p.name;
  }
  return next;
}

export const submitLabel = (d: Pick<CreateDraft, "handle">): string =>
  d.handle.trim() === "" ? "Create agent" : `Create @${d.handle.trim()}`;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The muted line under More options: the defaults it hides, and never a grant (DR2). Derived, never stored.
 * `credentials` are the names that exist; exactly one stands in when there is no default (§7.1).
 */
export function moreSummary(
  d: CreateDraft,
  ctx: {
    defaultCredential?: string;
    credentials: readonly string[];
    defaultRuntime: "docker" | "local";
  },
): string {
  const runtime = (d.runtime ?? ctx.defaultRuntime) === "local" ? "Local" : "Docker";
  const only = ctx.credentials.length === 1 ? ctx.credentials[0] : undefined;
  const credential = d.credential
    ? `Credential ${d.credential}`
    : ctx.defaultCredential
      ? "Factory default credential"
      : only
        ? `Credential ${only}`
        : "No default credential";
  const shownKits = d.kits.slice(0, 3).join(", ");
  const more = d.kits.length > 3 ? ` + ${d.kits.length - 3} more` : "";
  const kits = d.kits.length === 0 ? "default kit" : `default kit + ${shownKits}${more}`;
  const spawning =
    d.maySpawn.length === 0
      ? "spawning off"
      : `may spawn ${plural(d.maySpawn.length, "profile", "profiles")}`;
  return [
    runtime,
    credential,
    kits,
    spawning,
    ...(d.projects.length > 0 ? [plural(d.projects.length, "project", "projects")] : []),
    ...(d.manageOrg ? ["manages the org"] : []),
  ].join(" · ");
}

/** The create body, leaving out every field still at its default or filled by the profile (the server applies it). */
export function toCreateBody(d: CreateDraft): CreateAgentBody {
  const name = d.displayName?.trim();
  const description = d.filledBy.description === undefined ? d.description?.trim() : undefined;
  const filled = d.filledBy.kits ?? [];
  const kitsAsProfileSet =
    d.kits.length === filled.length && d.kits.every((k) => filled.includes(k));
  return {
    handle: d.handle,
    reportsTo: d.managerRef,
    ...(d.profile ? { profile: d.profile } : {}),
    ...(name ? { displayName: name } : {}),
    ...(description ? { description } : {}),
    ...(d.runtime && d.filledBy.runtime === undefined ? { runtime: d.runtime } : {}),
    ...(d.credential ? { credential: d.credential } : {}),
    ...(d.kits.length > 0 && !kitsAsProfileSet ? { kits: d.kits } : {}),
    ...(d.maySpawn.length > 0 ? { maySpawn: d.maySpawn } : {}),
    ...(d.projects.length > 0 ? { projects: d.projects } : {}),
    ...(d.manageOrg ? { manageOrg: true } : {}),
  };
}
