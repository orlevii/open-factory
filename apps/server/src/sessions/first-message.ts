import { type Db, schema } from "@brownie/db";
import { and, asc, eq, inArray } from "drizzle-orm";

/** A session's derived first message (spec §3.1.1, PL2): the earliest message to it, from whoever wrote first. */
export type FirstMessage = {
  id: string;
  fromId: string;
  fromKind: string;
  body: string;
  at: Date;
};

/**
 * The first message (`kind = 'message'`, by `created_at` then `id`) to each of `ids`; a session with none is absent.
 * Read from committed rows, never from a column written after delivery.
 */
export async function firstMessagesOf(
  db: Pick<Db, "selectDistinctOn">,
  ids: string[],
): Promise<Map<string, FirstMessage>> {
  const out = new Map<string, FirstMessage>();
  if (ids.length === 0) return out;
  const { messages, principals } = schema;
  const rows = await db
    .selectDistinctOn([messages.toId], {
      to: messages.toId,
      id: messages.id,
      fromId: messages.fromId,
      fromKind: principals.kind,
      body: messages.body,
      at: messages.createdAt,
    })
    .from(messages)
    .innerJoin(principals, eq(principals.id, messages.fromId))
    .where(and(inArray(messages.toId, ids), eq(messages.kind, "message")))
    .orderBy(messages.toId, asc(messages.createdAt), asc(messages.id));
  for (const r of rows)
    if (r.fromId && r.to)
      out.set(r.to, { id: r.id, fromId: r.fromId, fromKind: r.fromKind, body: r.body, at: r.at });
  return out;
}
