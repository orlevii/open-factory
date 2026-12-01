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
  /** The picked profile's own kits, in order, once its detail landed: the body sends `kits` only when they differ. */
  profileKits?: string[];
  filledBy: {
    /** The profile's name when it filled the description. */
    description?: string;
    /** The profile's name when it filled the runtime. */
    runtime?: string;
    /** The kits the profile added, per item. */
    kits?: string[];
    /** The profile's name when it named `local` and the factory disallows it: the body says docker explicitly. */
    localRefused?: string;
  };
};

/** The user edits the description: it is theirs now. */
export function setDescription(d: CreateDraft, description: string | undefined): CreateDraft {
  const { description: _, ...filledBy } = d.filledBy;
  return { ...d, description, filledBy };
}

/** The user picks a runtime: it is theirs now. */
export function setRuntime(d: CreateDraft, runtime: CreateDraft["runtime"]): CreateDraft {
  const { runtime: _, localRefused: __, ...filledBy } = d.filledBy;
  return { ...d, runtime, filledBy };
}

/**
 * The user changes the kits. `filledBy.kits` stays as the profile set it, so a clear removes only the items the
 * profile added; the body compares against `profileKits` to tell whether the profile's kits were changed.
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
  const { profileKits: _, ...rest } = d;
  const next: CreateDraft = {
    ...rest,
    profile: p?.name,
    kits: [...kept, ...added],
    ...(p ? { profileKits: [...p.kits] } : {}),
    filledBy: {},
  };
  if (added.length > 0) next.filledBy.kits = added;

  const describedByProfile = d.filledBy.description !== undefined;
  if (d.description === undefined || d.description === "" || describedByProfile) {
    next.description = p?.description;
    if (p) next.filledBy.description = p.name;
  }
  const runtimeByProfile = d.filledBy.runtime !== undefined;
  if (d.runtime === undefined || runtimeByProfile) {
    const refused = p?.runtime === "local" && !opts.allowLocal;
    const r = refused ? undefined : p?.runtime;
    next.runtime = r;
    if (r && p) next.filledBy.runtime = p.name;
    if (refused && p) next.filledBy.localRefused = p.name;
  }
  return next;
}

/** The longest handle the primary names: past it the label would take more than two lines (DESIGN "Buttons"). */
const NAMED_LABEL_MAX = 24;

export function submitLabel(d: Pick<CreateDraft, "handle">): string {
  const h = d.handle.trim();
  return h === "" || h.length > NAMED_LABEL_MAX ? "Create agent" : `Create @${h}`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The muted line under More options: the defaults it hides, and never a grant (DR2). Derived, never stored.
 * `credentials` are the names that exist: none reads "No credential yet", exactly one stands in when there is no
 * default (§7.1), and several with no default read "No default credential" (plain, never an error).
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
    : ctx.credentials.length === 0
      ? "No credential yet"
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

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * The create body, leaving out every field still at its default or filled by the profile (the server applies it).
 * With a profile picked, the server reads an omitted field as "the profile's", so what differs from it is sent:
 * `kits` whenever the list isn't the profile's own (`[]` for none), and `runtime: "docker"` when the profile named
 * local and the factory disallows it (else the server would honour the profile's local).
 */
export function toCreateBody(d: CreateDraft): CreateAgentBody {
  const name = d.displayName?.trim();
  // Limitation: the body can't say "no description" over a profile's (an omitted or empty one is the profile's), so a
  // description the user emptied falls back to the profile's. Any other edit is the user's text and is sent.
  const description = d.filledBy.description === undefined ? d.description?.trim() : undefined;
  const runtime =
    d.runtime && d.filledBy.runtime === undefined
      ? d.runtime
      : d.filledBy.localRefused !== undefined
        ? "docker"
        : undefined;
  const kitsDiffer = d.profile
    ? d.profileKits
      ? !sameList(d.kits, d.profileKits)
      : d.kits.length > 0
    : d.kits.length > 0;
  return {
    handle: d.handle,
    reportsTo: d.managerRef,
    ...(d.profile ? { profile: d.profile } : {}),
    ...(name ? { displayName: name } : {}),
    ...(description ? { description } : {}),
    ...(runtime ? { runtime } : {}),
    ...(d.credential ? { credential: d.credential } : {}),
    ...(kitsDiffer ? { kits: d.kits } : {}),
    ...(d.maySpawn.length > 0 ? { maySpawn: d.maySpawn } : {}),
    ...(d.projects.length > 0 ? { projects: d.projects } : {}),
    ...(d.manageOrg ? { manageOrg: true } : {}),
  };
}
