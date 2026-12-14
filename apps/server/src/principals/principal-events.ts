import { type Db, schema } from "@brownie/db";
import type { PrincipalItem } from "@brownie/shared";
import { and, eq, inArray, type SQL } from "drizzle-orm";
import type { AgentConfigStore } from "../agents/config-store.ts";
import type { EventBus } from "../agents/event-bus.ts";
import { deletedFlag, isDeleted, plainHandle, redactedByRefs } from "./principal-store.ts";
import { SYSTEM, type Viewer, visiblePrincipals } from "./viewer.ts";

/** Which principals to load: everyone, these refs (by-ref, so a hidden Chief of Staff comes redacted), or one id. */
export type PrincipalFilter = { refs: readonly string[] } | { id: string };

/**
 * The principals `viewer` may see (all of them, or those the filter names) as the API shows them. With `refs`, a Chief
 * of Staff the viewer can't see comes as the redacted item (vis §5); a list never holds it. `GET /api/principals` and
 * `principal_updated` both read through here, so the two shapes can't drift.
 */
export async function loadPrincipalItems(
  db: Db,
  configs: Pick<AgentConfigStore, "avatarVersion">,
  viewer: Viewer,
  filter?: PrincipalFilter,
): Promise<PrincipalItem[]> {
  const where: SQL | undefined = !filter
    ? undefined
    : "refs" in filter
      ? inArray(schema.principals.ref, [...filter.refs])
      : eq(schema.principals.id, filter.id);
  const rows = await db
    .select({
      id: schema.principals.id,
      ref: schema.principals.ref,
      kind: schema.principals.kind,
      // B3 §8.5, B4 Q117: a deleted session's stored name, flagged `deleted`, never its `~<ref>` handle.
      handle: plainHandle(schema.principals),
      deleted: isDeleted(schema.principals),
      userName: schema.users.name,
      disabledAt: schema.users.disabledAt,
      displayName: schema.agents.displayName,
      color: schema.agents.color,
      agentKind: schema.agents.kind,
      reportsTo: schema.agents.reportsTo,
      archivedAt: schema.agents.archivedAt,
      terminatedAt: schema.agents.terminatedAt,
      deletedAt: schema.agents.deletedAt,
    })
    .from(schema.principals)
    .leftJoin(schema.users, eq(schema.users.id, schema.principals.id))
    .leftJoin(schema.agents, eq(schema.agents.id, schema.principals.id))
    .where(and(visiblePrincipals(viewer), where));

  // A session looks like its parent (read time, like the agent summaries): its parent's avatar and colour.
  const sessionParentIds = [
    ...new Set(
      rows.filter((r) => r.agentKind === "session" && r.reportsTo).map((r) => r.reportsTo),
    ),
  ].filter((id): id is string => !!id);
  const parentOf = new Map<string, { ref: string; color: number | null }>();
  if (sessionParentIds.length > 0)
    for (const p of await db
      .select({ id: schema.agents.id, ref: schema.principals.ref, color: schema.agents.color })
      .from(schema.agents)
      .innerJoin(schema.principals, eq(schema.principals.id, schema.agents.id))
      .where(inArray(schema.agents.id, sessionParentIds)))
      parentOf.set(p.id, p);
  const parentOfRow = (r: (typeof rows)[number]) =>
    r.agentKind === "session" && r.reportsTo ? parentOf.get(r.reportsTo) : undefined;
  const lookOf = (r: (typeof rows)[number]) => parentOfRow(r) ?? r;

  // Each agent's own config/avatar.svg, live from disk like the agent summaries.
  const avatarOf = new Map(
    await Promise.all(
      rows
        .filter((r) => r.kind === "agent")
        .map(async (r) => [r.id, await configs.avatarVersion(lookOf(r).ref)] as const),
    ),
  );

  const found = new Set(rows.map((r) => r.ref));
  const redacted =
    filter && "refs" in filter
      ? await redactedByRefs(
          db,
          filter.refs.filter((r) => !found.has(r)),
          viewer,
        )
      : [];

  const items = rows.map((r): PrincipalItem => {
    const base = { id: r.id, ref: r.ref, kind: r.kind, handle: r.handle };
    if (r.kind === "human")
      return {
        ...base,
        name: r.userName ?? r.handle,
        state: r.disabledAt ? "disabled" : "live",
        avatar: null,
      };
    const parent = parentOfRow(r);
    return {
      ...base,
      ...deletedFlag(r.deleted),
      // B5 Q134: the generated face's seed on the web, so a chip of a session no cache holds still wears its parent's.
      ...(parent ? { parentRef: parent.ref } : {}),
      name: r.deletedAt ? r.handle : (r.displayName ?? r.handle),
      state: r.terminatedAt ? "terminated" : r.archivedAt ? "archived" : "live",
      avatar: { avatarVersion: avatarOf.get(r.id) ?? null, color: lookOf(r).color },
    };
  });
  return [...items, ...redacted];
}

export type PrincipalPublisherDeps = {
  bus: Pick<EventBus, "publishAll" | "publishToUser">;
  db: Db;
  configs: Pick<AgentConfigStore, "avatarVersion">;
};

/**
 * Tells every browser a principal was created or changed (handle, name, state): the full item as `principal_updated`.
 * Call it after the change has committed, never inside a transaction, so a rollback never leaks a frame. Read as the
 * system, then addressed by who may see it (vis §5, §7):
 * - a Chief of Staff's full item goes to its owner only;
 * - a human's goes to all, and (their name is in their Chief of Staff's label) a fresh redacted item for each of their
 *   Chiefs of Staff follows to all, so open pages relabel. The owner's own sockets then get the full item again, last,
 *   so the redacted one never replaces what the owner sees.
 */
export async function publishPrincipal(d: PrincipalPublisherDeps, id: string): Promise<void> {
  const [principal] = await loadPrincipalItems(d.db, d.configs, SYSTEM, { id });
  if (!principal) return;
  const [chief] = await d.db
    .select({ owner: schema.agents.reportsTo })
    .from(schema.agents)
    .where(and(eq(schema.agents.id, id), eq(schema.agents.chiefOfStaff, true)));
  if (chief) return d.bus.publishToUser(chief.owner, { type: "principal_updated", principal });
  const chiefs =
    principal.kind === "human"
      ? await d.db
          .select({ id: schema.agents.id, ref: schema.principals.ref })
          .from(schema.agents)
          .innerJoin(schema.principals, eq(schema.principals.id, schema.agents.id))
          .where(and(eq(schema.agents.reportsTo, id), eq(schema.agents.chiefOfStaff, true)))
      : [];
  // Everything is loaded before anything is published: no await sits between the redacted frames and the owner's
  // full ones, so no socket of the owner reads the redacted item in between.
  const refs = chiefs.map((c) => c.ref);
  const redacted = refs.length
    ? await loadPrincipalItems(d.db, d.configs, { kind: "human", userId: "" }, { refs })
    : [];
  const full = refs.length ? await loadPrincipalItems(d.db, d.configs, SYSTEM, { refs }) : [];
  d.bus.publishAll({ type: "principal_updated", principal });
  for (const r of redacted) d.bus.publishAll({ type: "principal_updated", principal: r });
  for (const c of full) d.bus.publishToUser(id, { type: "principal_updated", principal: c });
}

/** What services take: publishes the principal `id`, and logs rather than throws, because the change is already committed. */
export type PublishPrincipal = (id: string) => Promise<void>;
