import { randomUUID } from "node:crypto";
import { type AgentRow, type Db, schema } from "@open-factory/db";
import { refOf } from "@open-factory/shared";
import { mentionOf } from "@open-factory/shared/mentions";
import {
  type AnyColumn,
  and,
  eq,
  getTableColumns,
  inArray,
  isNull,
  not,
  type SQL,
  sql,
} from "drizzle-orm";
import { ownerLabel } from "./owner-label.ts";
import { type Viewer, visibleAgents, visiblePrincipals } from "./viewer.ts";

/** An agent's row with its current handle and ref, which live on `principals` (the agent's id is its principal's id). */
export type AgentRecord = AgentRow & { handle: string; ref: string };
/** The columns that select an `AgentRecord` from `agents` inner-joined to `principals` on the id. */
export const agentRecordColumns = {
  ...getTableColumns(schema.agents),
  handle: schema.principals.handle,
  ref: schema.principals.ref,
};

/**
 * Every agent column plus its handle: `agents` inner-joined to `principals` on the shared id, limited to the agents
 * `viewer` may see (vis §4.3) and to `where`. The WHERE is set here, so a caller passes its condition rather than
 * chaining `.where` (which would replace the visibility condition).
 */
export const agentRecords = (tx: Tx, viewer: Viewer, where?: SQL) =>
  tx
    .select(agentRecordColumns)
    .from(schema.agents)
    .innerJoin(schema.principals, eq(schema.principals.id, schema.agents.id))
    .where(and(visibleAgents(viewer), where));

/** What `shownHandle` adds to a deleted branch's stored name. */
const DELETED_SUFFIX = " (deleted)";
/**
 * B3 §8.5 (Q112): the handle an agent reads for a principal (`principals` or an alias of it). A deleted branch's handle
 * is `~<ref>`, freed for a new branch and never shown: it reads as its stored display name with " (deleted)".
 */
export const shownHandle = (p: { id: AnyColumn; handle: AnyColumn }) =>
  sql<string>`case when left(${p.handle}, 1) = '~' then coalesce((select d.display_name || ${DELETED_SUFFIX} from agents d where d.id = ${p.id} and d.deleted_at is not null), ${p.handle}) else ${p.handle} end`;
/**
 * B4 Q117: the handle a web DTO carries for a principal. A deleted branch's is its stored display name, bare: the DTO
 * flags it with `deleted: true` (`isDeleted`) and the web marks it. Agent-facing text reads `shownHandle`.
 */
export const plainHandle = (p: { id: AnyColumn; handle: AnyColumn }) =>
  sql<string>`case when left(${p.handle}, 1) = '~' then coalesce((select d.display_name from agents d where d.id = ${p.id} and d.deleted_at is not null), ${p.handle}) else ${p.handle} end`;
/** Whether the principal is a deleted branch's tombstone (its `~<ref>` handle). */
export const isDeleted = (p: { handle: AnyColumn }) =>
  sql<boolean>`coalesce(left(${p.handle}, 1) = '~', false)`;
/** A `Principal`'s handle as a web DTO carries it (`plainHandle`): a deleted branch's shown label without the mark. */
export const webHandle = (p: { handle: string; deleted?: true }) =>
  p.deleted && p.handle.endsWith(DELETED_SUFFIX)
    ? p.handle.slice(0, -DELETED_SUFFIX.length)
    : p.handle;
/** `{ deleted: true }` for a deleted branch, nothing otherwise: what a web DTO spreads beside the handle. */
export const deletedFlag = (deleted: boolean | null | undefined): { deleted?: true } =>
  deleted ? { deleted: true } : {};

/** A database or a transaction on it. */
export type Tx = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

export type PrincipalKind = "agent" | "human";
/** `deleted`: a deleted branch, whose `handle` is then its shown label (`shownHandle`), never a mention's handle. */
export type Principal = {
  id: string;
  ref: string;
  kind: PrincipalKind;
  handle: string;
  deleted?: true;
};
/**
 * Vis §5: a Chief of Staff the viewer can't see, as a by-ref lookup for display gives it: the ref and the owner label,
 * never its id, handle or name.
 */
export type RedactedPrincipal = { ref: string; kind: "agent"; private: { ownerLabel: string } };
/** Asks a by-ref lookup to give a hidden Chief of Staff as a `RedactedPrincipal` (display only, vis §5). */
export type Redacted = { redacted: true };

/** The handle belongs to another principal (spec §4.1: one namespace for agents and humans). */
export class HandleTakenError extends Error {
  constructor(handle: string) {
    super(`The handle ${handle} is taken`);
  }
}

const REF_ATTEMPTS = 5;

/** A unique violation on the principals' handle index (not the ref index, not any other table's). */
export function isHandleTaken(e: unknown): boolean {
  for (let x = e as { code?: string; constraint_name?: string; cause?: unknown } | undefined; x; ) {
    if (x.code === "23505" && x.constraint_name === "principals_handle_unique") return true;
    x = x.cause as typeof x;
  }
  return false;
}

/**
 * Makes a principal: a UUID id and `ref = refOf(id)`. A taken handle throws `HandleTakenError`; a ref collision
 * retries with a new id up to 5 times. Conflicts are detected with ON CONFLICT DO NOTHING, never as an error, so a
 * surrounding transaction stays usable.
 */
export async function createPrincipal(
  tx: Tx,
  kind: PrincipalKind,
  handle: string,
  newId: () => string = randomUUID,
): Promise<Principal> {
  for (let attempt = 0; attempt < REF_ATTEMPTS; attempt++) {
    const id = newId();
    const ref = refOf(id);
    const rows = await tx
      .insert(schema.principals)
      .values({ id, kind, handle, ref })
      .onConflictDoNothing()
      .returning({ id: schema.principals.id });
    if (rows.length) return { id, ref, kind, handle };
    const [holder] = await tx
      .select({ id: schema.principals.id })
      .from(schema.principals)
      .where(eq(schema.principals.handle, handle));
    if (holder) throw new HandleTakenError(handle);
  }
  throw new Error("Couldn't find an unused ref for a new principal");
}

const toPrincipal = (
  r: Pick<typeof schema.principals.$inferSelect, "id" | "ref" | "kind" | "handle"> & {
    deleted?: boolean;
  },
): Principal => ({
  id: r.id,
  ref: r.ref,
  kind: r.kind,
  handle: r.handle,
  ...(r.deleted ? { deleted: true as const } : {}),
});

/** The mention of the principal `id`, read from `principals`; a missing principal is an error. */
export async function mentionOfPrincipal(tx: Tx, id: string): Promise<string> {
  const p = await principalById(tx, id);
  if (!p) throw new Error(`No principal ${id}`);
  return mentionOf(p.ref);
}

/** Who ended an agent as the `terminated` event and peer notices write it: a principal's mention, or `@factory` for the TTL (null). */
export async function terminatorMention(tx: Tx, terminatedBy: string | null): Promise<string> {
  return terminatedBy ? mentionOfPrincipal(tx, terminatedBy) : "@factory";
}

export async function principalById(tx: Tx, id: string): Promise<Principal | undefined> {
  const [row] = await tx.select().from(schema.principals).where(eq(schema.principals.id, id));
  return row && toPrincipal(row);
}

/**
 * The principals with these ids that `viewer` may see, keyed by id. A hidden Chief of Staff is absent, or with
 * `{ redacted: true }` (display of ids a row the viewer may read already holds) a `RedactedPrincipal`.
 */
export async function principalsByIds(
  tx: Tx,
  ids: readonly string[],
  viewer: Viewer,
): Promise<Map<string, Principal>>;
export async function principalsByIds(
  tx: Tx,
  ids: readonly string[],
  viewer: Viewer,
  opts: Redacted,
): Promise<Map<string, Principal | RedactedPrincipal>>;
export async function principalsByIds(
  tx: Tx,
  ids: readonly string[],
  viewer: Viewer,
  opts?: Redacted,
): Promise<Map<string, Principal | RedactedPrincipal>> {
  if (!ids.length) return new Map();
  const rows = await visiblePrincipalRows(tx, viewer, inArray(schema.principals.id, [...ids]));
  const found = new Map<string, Principal | RedactedPrincipal>(
    rows.map((r) => [r.id, toPrincipal(r)]),
  );
  const missing = ids.filter((id) => !found.has(id));
  if (opts?.redacted && missing.length) {
    // The rows hold these ids, so their refs are the viewer's to know; the predicate's negation picks the hidden ones.
    const held = await tx
      .select({ id: schema.principals.id, ref: schema.principals.ref })
      .from(schema.principals)
      .where(inArray(schema.principals.id, missing));
    const hidden = new Map(
      (
        await redactedByRefs(
          tx,
          held.map((h) => h.ref),
          viewer,
        )
      ).map((p) => [p.ref, p]),
    );
    for (const h of held) {
      const p = hidden.get(h.ref);
      if (p) found.set(h.id, p);
    }
  }
  return found;
}

/** `principals` left-joined to `agents`, limited to what `viewer` may see and to `where`. */
function visiblePrincipalRows(tx: Tx, viewer: Viewer, where: SQL) {
  return tx
    .select({
      id: schema.principals.id,
      ref: schema.principals.ref,
      kind: schema.principals.kind,
      handle: shownHandle(schema.principals),
      deleted: isDeleted(schema.principals),
    })
    .from(schema.principals)
    .leftJoin(schema.agents, eq(schema.agents.id, schema.principals.id))
    .where(and(visiblePrincipals(viewer), where));
}

/**
 * The Chiefs of Staff among `refs` that `viewer` can't see, as redacted principals: the predicate's negation in SQL,
 * never a filter over fetched rows (vis §1 condition a). Nothing for the system, which sees every agent.
 */
export async function redactedByRefs(
  tx: Tx,
  refs: readonly string[],
  viewer: Viewer,
): Promise<RedactedPrincipal[]> {
  const visible = visibleAgents(viewer);
  if (!refs.length || !visible) return [];
  const rows = await tx
    .select({ ref: schema.principals.ref, owner: schema.agents.reportsTo })
    .from(schema.principals)
    .innerJoin(schema.agents, eq(schema.agents.id, schema.principals.id))
    .where(and(inArray(schema.principals.ref, [...refs]), not(visible)));
  const labels = new Map<string, string>();
  for (const r of rows)
    if (!labels.has(r.owner)) labels.set(r.owner, await ownerLabel(tx, r.owner));
  return rows.map((r) => ({
    ref: r.ref,
    kind: "agent",
    private: { ownerLabel: labels.get(r.owner) as string },
  }));
}

/**
 * Keyed by ref: the principals `viewer` may see. A hidden Chief of Staff is absent, or with `{ redacted: true }` (only
 * for display: `?refs=` and mention rendering) a `RedactedPrincipal`.
 */
export async function principalsByRefs(
  tx: Tx,
  refs: readonly string[],
  viewer: Viewer,
): Promise<Map<string, Principal>>;
export async function principalsByRefs(
  tx: Tx,
  refs: readonly string[],
  viewer: Viewer,
  opts: Redacted,
): Promise<Map<string, Principal | RedactedPrincipal>>;
export async function principalsByRefs(
  tx: Tx,
  refs: readonly string[],
  viewer: Viewer,
  opts?: Redacted,
): Promise<Map<string, Principal | RedactedPrincipal>> {
  if (!refs.length) return new Map();
  const rows = await visiblePrincipalRows(tx, viewer, inArray(schema.principals.ref, [...refs]));
  const found = new Map<string, Principal | RedactedPrincipal>(
    rows.map((r) => [r.ref, toPrincipal(r)]),
  );
  if (opts?.redacted) {
    const missing = refs.filter((r) => !found.has(r));
    for (const p of await redactedByRefs(tx, missing, viewer)) found.set(p.ref, p);
  }
  return found;
}

/**
 * The agent row whose principal has this ref (already normalised), if `viewer` may see it; else undefined. A deleted
 * branch is none (B3 §8.5): every route by ref is 404 for it.
 */
export async function agentRowByRef(
  tx: Tx,
  ref: string,
  viewer: Viewer,
): Promise<AgentRecord | undefined> {
  const [found] = await agentRecords(
    tx,
    viewer,
    and(eq(schema.principals.ref, ref), isNull(schema.agents.deletedAt)),
  );
  return found;
}

/** Keyed by handle: the principals `viewer` may see. A hidden Chief of Staff is absent (never redacted). */
export async function principalsByHandles(
  tx: Tx,
  handles: readonly string[],
  viewer: Viewer,
): Promise<Map<string, Principal>> {
  if (!handles.length) return new Map();
  const rows = await visiblePrincipalRows(
    tx,
    viewer,
    inArray(schema.principals.handle, [...handles]),
  );
  return new Map(rows.map((r) => [r.handle, toPrincipal(r)]));
}
