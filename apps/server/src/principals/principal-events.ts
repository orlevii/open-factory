import { type Db, schema } from "@open-factory/db";
import type { PrincipalItem } from "@open-factory/shared";
import { eq, type SQL } from "drizzle-orm";
import type { AgentConfigStore } from "../agents/config-store.ts";
import type { EventBus } from "../agents/event-bus.ts";

/**
 * The principals matching `where` (all of them without one) as the API shows them. `GET /api/principals` and
 * `principal_updated` both read through here, so the two shapes can't drift.
 */
export async function loadPrincipalItems(
  db: Db,
  configs: Pick<AgentConfigStore, "avatarVersion">,
  where?: SQL,
): Promise<PrincipalItem[]> {
  const rows = await db
    .select({
      id: schema.principals.id,
      ref: schema.principals.ref,
      kind: schema.principals.kind,
      handle: schema.principals.handle,
      userName: schema.users.name,
      disabledAt: schema.users.disabledAt,
      displayName: schema.agents.displayName,
      color: schema.agents.color,
      archivedAt: schema.agents.archivedAt,
      terminatedAt: schema.agents.terminatedAt,
    })
    .from(schema.principals)
    .leftJoin(schema.users, eq(schema.users.id, schema.principals.id))
    .leftJoin(schema.agents, eq(schema.agents.id, schema.principals.id))
    .where(where);

  // Each agent's own config/avatar.svg, live from disk like the agent summaries.
  const avatarOf = new Map(
    await Promise.all(
      rows
        .filter((r) => r.kind === "agent")
        .map(async (r) => [r.id, await configs.avatarVersion(r.ref)] as const),
    ),
  );

  return rows.map((r): PrincipalItem => {
    const base = { id: r.id, ref: r.ref, kind: r.kind, handle: r.handle };
    if (r.kind === "human")
      return {
        ...base,
        name: r.userName ?? r.handle,
        state: r.disabledAt ? "disabled" : "live",
        avatar: null,
      };
    return {
      ...base,
      name: r.displayName ?? r.handle,
      state: r.terminatedAt ? "terminated" : r.archivedAt ? "archived" : "live",
      avatar: { avatarVersion: avatarOf.get(r.id) ?? null, color: r.color },
    };
  });
}

export type PrincipalPublisherDeps = {
  bus: Pick<EventBus, "publishAll">;
  db: Db;
  configs: Pick<AgentConfigStore, "avatarVersion">;
};

/**
 * Tells every browser a principal was created or changed (handle, name, state): the full item as `principal_updated`.
 * Call it after the change has committed, never inside a transaction, so a rollback never leaks a frame.
 */
export async function publishPrincipal(d: PrincipalPublisherDeps, id: string): Promise<void> {
  const [principal] = await loadPrincipalItems(d.db, d.configs, eq(schema.principals.id, id));
  if (principal) d.bus.publishAll({ type: "principal_updated", principal });
}

/** What services take: publishes the principal `id`, and logs rather than throws, because the change is already committed. */
export type PublishPrincipal = (id: string) => Promise<void>;
