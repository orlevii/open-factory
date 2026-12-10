import { type Db, schema } from "@open-factory/db";
import { HANDLE_PATTERN, RESERVED_HANDLES } from "@open-factory/shared";
import { eq } from "drizzle-orm";
import { principalsByHandles } from "../principals/principal-store.ts";
import { SYSTEM } from "../principals/viewer.ts";
import { HANDLE_MAX, randomSuffix } from "../spawning/handle.ts";

/** The longest branch name, in characters (spec §5). */
export const BRANCH_NAME_MAX = 24;
const SUFFIX_LENGTH = 5;
const TRIES = 5;

export type BranchHandleFailure =
  | { ok: false; code: "name_unusable"; message: string }
  | { ok: false; code: "name_too_long"; limit: number; message: string }
  | { ok: false; code: "handle_taken"; state: "live" | "archived"; ref: string; message: string };

/** What holds a handle already: the agent's lifecycle state and ref. */
export type HandleHolder = { state: "live" | "archived"; ref: string };

/** The longest name that fits after `<parent handle>-` (at most 24); below 1 only an unnamed branch is possible. */
export const branchNameLimit = (parentHandle: string): number =>
  Math.min(BRANCH_NAME_MAX, HANDLE_MAX - parentHandle.length - 1);

const slugOf = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const valid = (h: string) =>
  h.length <= HANDLE_MAX &&
  HANDLE_PATTERN.test(h) &&
  !(RESERVED_HANDLES as readonly string[]).includes(h);

/** No name, or only whitespace: the branch is unnamed. */
const isUnnamed = (name: string | undefined): name is undefined => !name?.trim();

/**
 * A branch's handle. Named: `<parent>-<slug(name)>`, never cut and never suffixed (Q65): a name over
 * `branchNameLimit` is refused. Unnamed: `<parent>-<suffix>`; when that doesn't fit, the parent part is cut, never the
 * suffix. Taken handles are the caller's concern (`resolveBranchHandle`).
 */
export function branchHandle(
  parentHandle: string,
  name: string | undefined,
  suffix: string = randomSuffix(),
): { ok: true; handle: string } | Exclude<BranchHandleFailure, { code: "handle_taken" }> {
  if (isUnnamed(name)) {
    const room = HANDLE_MAX - SUFFIX_LENGTH - 1;
    const parent = parentHandle.slice(0, room).replace(/-+$/, "");
    const handle = `${parent}-${suffix}`;
    return valid(handle)
      ? { ok: true, handle }
      : { ok: false, code: "name_unusable", message: `@${handle} isn't a valid name.` };
  }
  const limit = branchNameLimit(parentHandle);
  if (name.length > limit)
    return {
      ok: false,
      code: "name_too_long",
      limit: Math.max(limit, 0),
      message:
        limit < 1
          ? "This agent's name leaves no room for a branch name; start the branch without one."
          : `A branch name can be at most ${limit} characters here.`,
    };
  const slug = slugOf(name);
  const handle = `${parentHandle}-${slug}`;
  if (!slug || !valid(handle))
    return {
      ok: false,
      code: "name_unusable",
      message: "A branch name needs at least one letter or digit.",
    };
  return { ok: true, handle };
}

/**
 * `branchHandle` plus the taken check. `holder` says who has a handle (live or archived), for any state. A taken named
 * handle is refused with its holder; an unnamed one retries with a new suffix (5 tries).
 */
export async function resolveBranchHandle(
  parentHandle: string,
  name: string | undefined,
  holder: (handle: string) => Promise<HandleHolder | undefined>,
  random: () => string = randomSuffix,
): Promise<{ ok: true; handle: string } | BranchHandleFailure> {
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const made = branchHandle(parentHandle, name, random());
    if (!made.ok) return made;
    const taken = await holder(made.handle);
    if (!taken) return made;
    if (!isUnnamed(name))
      return {
        ok: false,
        code: "handle_taken",
        ...taken,
        message:
          taken.state === "archived"
            ? `There's an archived branch called ${name}: @${made.handle}.`
            : `There's already a branch called ${name}: @${made.handle}.`,
      };
  }
  return {
    ok: false,
    code: "name_unusable",
    message: "Couldn't find a free name for the branch; try again.",
  };
}

/** `<parent display name> · <branchName or suffix>`: stored on the branch's principal, rewritten when the parent is renamed. */
export const branchDisplayName = (
  parentDisplayName: string,
  branchName: string | null,
  handle: string,
): string => `${parentDisplayName} · ${branchName ?? handle.slice(-SUFFIX_LENGTH)}`;

/**
 * The sheet's blur check: the handle the name would give, the real name limit and who holds that handle. A blank or
 * unusable name shows the bare `<parent>-` prefix; a name over the limit shows its uncut handle (the client reports
 * the limit), and neither has a conflict.
 */
export async function previewBranchHandle(
  parentHandle: string,
  name: string | undefined,
  holder: (handle: string) => Promise<HandleHolder | undefined>,
): Promise<{ handle: string; nameLimit: number; conflict?: HandleHolder }> {
  const nameLimit = Math.max(branchNameLimit(parentHandle), 0);
  const prefix = `${parentHandle}-`;
  if (isUnnamed(name)) return { handle: prefix, nameLimit };
  const made = branchHandle(parentHandle, name, "00000");
  if (!made.ok)
    return {
      handle: made.code === "name_too_long" ? `${prefix}${slugOf(name)}` : prefix,
      nameLimit,
    };
  const conflict = await holder(made.handle);
  return { handle: made.handle, nameLimit, ...(conflict ? { conflict } : {}) };
}

/** Who holds `handle`, as the system (a handle is taken whoever holds it, vis §8): live or archived. */
export const handleHolderOf =
  (db: Db) =>
  async (handle: string): Promise<HandleHolder | undefined> => {
    const p = (await principalsByHandles(db, [handle], SYSTEM)).get(handle);
    if (!p) return undefined;
    const [a] = await db
      .select({ archivedAt: schema.agents.archivedAt })
      .from(schema.agents)
      .where(eq(schema.agents.id, p.id));
    // A human or another kind of principal holding the handle: taken, and as live as it gets.
    return { state: a?.archivedAt ? "archived" : "live", ref: p.ref };
  };
