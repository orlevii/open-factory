import { type Db, schema } from "@brownie/db";
import { HANDLE_PATTERN, RESERVED_HANDLES } from "@brownie/shared";
import { eq } from "drizzle-orm";
import { principalsByHandles } from "../principals/principal-store.ts";
import { SYSTEM } from "../principals/viewer.ts";
import { HANDLE_MAX, randomSuffix } from "../spawning/handle.ts";

/** The longest session name, in characters (spec §5). */
export const SESSION_NAME_MAX = 24;
const SUFFIX_LENGTH = 5;
const TRIES = 5;

export type SessionHandleFailure =
  | { ok: false; code: "name_unusable"; message: string }
  | { ok: false; code: "name_too_long"; limit: number; message: string }
  | {
      ok: false;
      code: "handle_taken";
      state: "live" | "archived";
      ref: string;
      /** Whether the holder is a session: only an archived session can be restored instead (Q92). */
      session: boolean;
      message: string;
    };

/** What holds a handle already: the agent's lifecycle state and ref. */
export type HandleHolder = { state: "live" | "archived"; ref: string };
/** A holder as the server sees it: also whether it is a session (the refusal's wording, M6). */
export type HeldHandle = HandleHolder & { session?: boolean };

/** The longest name that fits after `<parent handle>-` (at most 24); below 1 only an unnamed session is possible. */
export const sessionNameLimit = (parentHandle: string): number =>
  Math.min(SESSION_NAME_MAX, HANDLE_MAX - parentHandle.length - 1);

const slugOf = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const valid = (h: string) =>
  h.length <= HANDLE_MAX &&
  HANDLE_PATTERN.test(h) &&
  !(RESERVED_HANDLES as readonly string[]).includes(h);

/** No name, or only whitespace: the session is unnamed. */
const isUnnamed = (name: string | undefined): name is undefined => !name?.trim();

/**
 * A session's handle. Named: `<parent>-<slug(name)>`, never cut and never suffixed (Q65): a name over
 * `sessionNameLimit` is refused. Unnamed: `<parent>-<suffix>`; when that doesn't fit, the parent part is cut, never the
 * suffix. Taken handles are the caller's concern (`resolveSessionHandle`).
 */
export function sessionHandle(
  parentHandle: string,
  name: string | undefined,
  suffix: string = randomSuffix(),
): { ok: true; handle: string } | Exclude<SessionHandleFailure, { code: "handle_taken" }> {
  if (isUnnamed(name)) {
    const room = HANDLE_MAX - SUFFIX_LENGTH - 1;
    const parent = parentHandle.slice(0, room).replace(/-+$/, "");
    const handle = `${parent}-${suffix}`;
    return valid(handle)
      ? { ok: true, handle }
      : { ok: false, code: "name_unusable", message: `@${handle} isn't a valid name.` };
  }
  const limit = sessionNameLimit(parentHandle);
  if (name.trim().length > limit)
    return {
      ok: false,
      code: "name_too_long",
      limit: Math.max(limit, 0),
      message:
        limit < 1
          ? "This agent's name leaves no room for a session name; start the session without one."
          : `A session name can be at most ${limit} characters here.`,
    };
  const slug = slugOf(name);
  const handle = `${parentHandle}-${slug}`;
  if (!slug || !valid(handle))
    return {
      ok: false,
      code: "name_unusable",
      message: "A session name needs at least one letter or digit.",
    };
  return { ok: true, handle };
}

/**
 * `sessionHandle` plus the taken check. `holder` says who has a handle (live or archived), for any state. A taken named
 * handle is refused with its holder; an unnamed one retries with a new suffix (5 tries).
 */
export async function resolveSessionHandle(
  parentHandle: string,
  name: string | undefined,
  holder: (handle: string) => Promise<HeldHandle | undefined>,
  random: () => string = randomSuffix,
): Promise<{ ok: true; handle: string } | SessionHandleFailure> {
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const made = sessionHandle(parentHandle, name, random());
    if (!made.ok) return made;
    const taken = await holder(made.handle);
    if (!taken) return made;
    if (!isUnnamed(name)) return takenBy(name.trim(), made.handle, taken);
  }
  return NO_FREE_NAME;
}

const NO_FREE_NAME: SessionHandleFailure = {
  ok: false,
  code: "name_unusable",
  message: "Couldn't find a free name for the session; try again.",
};

/** The `handle_taken` refusal (the CPO's copy, Q92): a session holding it is named as one; any other holder only as taken. */
function takenBy(name: string, handle: string, taken: HeldHandle): SessionHandleFailure {
  const archived = taken.state === "archived";
  const session = taken.session === true;
  return {
    ok: false,
    code: "handle_taken",
    state: taken.state,
    ref: taken.ref,
    session,
    message: session
      ? archived
        ? `There's an archived session called ${name}: @${handle}.`
        : `There's already a session called ${name}: @${handle}.`
      : archived
        ? `@${handle} belongs to an archived agent. Choose another name.`
        : `@${handle} is already taken. Choose another name.`,
  };
}

/**
 * `resolveSessionHandle`, then `claim` (the insert, which returns undefined when another start took the handle in
 * between). M6: an unnamed session that loses that race tries a new suffix (5 races at most); a named one is refused
 * as a taken name.
 */
export async function claimSessionHandle<T>(
  parentHandle: string,
  name: string | undefined,
  holder: (handle: string) => Promise<HeldHandle | undefined>,
  claim: (handle: string) => Promise<T | undefined>,
  random: () => string = randomSuffix,
): Promise<{ ok: true; handle: string; claimed: T } | SessionHandleFailure> {
  for (let race = 0; race < TRIES; race++) {
    const r = await resolveSessionHandle(parentHandle, name, holder, random);
    if (!r.ok) return r;
    const claimed = await claim(r.handle);
    if (claimed !== undefined) return { ok: true, handle: r.handle, claimed };
    if (isUnnamed(name)) continue;
    const taken = await holder(r.handle);
    if (taken) return takenBy(name.trim(), r.handle, taken);
  }
  return NO_FREE_NAME;
}

/** `<parent display name> · <sessionName or suffix>`: stored on the session's principal, rewritten when the parent is renamed. */
export const sessionDisplayName = (
  parentDisplayName: string,
  sessionName: string | null,
  handle: string,
): string => `${parentDisplayName} · ${sessionName ?? handle.slice(-SUFFIX_LENGTH)}`;

/**
 * The sheet's blur check: the handle the name would give, the real name limit and who holds that handle. A blank or
 * unusable name shows the bare `<parent>-` prefix; a name over the limit shows its uncut handle (the client reports
 * the limit), and neither has a conflict.
 */
export async function previewSessionHandle(
  parentHandle: string,
  name: string | undefined,
  holder: (handle: string) => Promise<HeldHandle | undefined>,
): Promise<{ handle: string; nameLimit: number; conflict?: HandleHolder }> {
  const nameLimit = Math.max(sessionNameLimit(parentHandle), 0);
  const prefix = `${parentHandle}-`;
  if (isUnnamed(name)) return { handle: prefix, nameLimit };
  const made = sessionHandle(parentHandle, name, "00000");
  if (!made.ok)
    return {
      handle: made.code === "name_too_long" ? `${prefix}${slugOf(name)}` : prefix,
      nameLimit,
    };
  const held = await holder(made.handle);
  const conflict = held && { state: held.state, ref: held.ref };
  return { handle: made.handle, nameLimit, ...(conflict ? { conflict } : {}) };
}

/** Who holds `handle`, as the system (a handle is taken whoever holds it, vis §8): live or archived. */
export const handleHolderOf =
  (db: Db) =>
  async (handle: string): Promise<HeldHandle | undefined> => {
    const p = (await principalsByHandles(db, [handle], SYSTEM)).get(handle);
    if (!p) return undefined;
    const [a] = await db
      .select({ archivedAt: schema.agents.archivedAt, kind: schema.agents.kind })
      .from(schema.agents)
      .where(eq(schema.agents.id, p.id));
    // A human or another kind of principal holding the handle: taken, and as live as it gets.
    return {
      state: a?.archivedAt ? "archived" : "live",
      ref: p.ref,
      session: a?.kind === "session",
    };
  };
