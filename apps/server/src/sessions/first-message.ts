import { type Db, schema } from "@brownie/db";
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { conversationWindow, inWindow } from "./conversation-window.ts";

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
 * An ex-main's is main's earliest message inside its window (Start over leaves the messages with main); every other
 * session's is the earliest row to it. Read from committed rows, never from a column written after delivery.
 */
export async function firstMessagesOf(
  db: Pick<Db, "selectDistinctOn" | "select">,
  ids: string[],
): Promise<Map<string, FirstMessage>> {
  const out = new Map<string, FirstMessage>();
  if (ids.length === 0) return out;
  const { messages, principals, agents } = schema;
  const exMains = await db
    .select({
      id: agents.id,
      kind: agents.kind,
      reportsTo: agents.reportsTo,
      wasMainUntil: agents.wasMainUntil,
    })
    .from(agents)
    .where(and(inArray(agents.id, ids), isNotNull(agents.wasMainUntil)));
  const columns = {
    id: messages.id,
    fromId: messages.fromId,
    fromKind: principals.kind,
    body: messages.body,
    at: messages.createdAt,
  };
  for (const ex of exMains) {
    const w = await conversationWindow(db, ex);
    const [r] = await db
      .select(columns)
      .from(messages)
      .innerJoin(principals, eq(principals.id, messages.fromId))
      .where(
        and(
          eq(messages.toId, w.ownerId),
          eq(messages.kind, "message"),
          inWindow(w, {
            at: messages.createdAt,
            state: messages.state,
            seq: messages.deliveredEventSeq,
          }),
        ),
      )
      .orderBy(asc(messages.createdAt), asc(messages.id))
      .limit(1);
    if (r?.fromId) out.set(ex.id, { ...r, fromId: r.fromId });
  }
  const own = ids.filter((id) => !out.has(id) && !exMains.some((e) => e.id === id));
  if (own.length === 0) return out;
  const rows = await db
    .selectDistinctOn([messages.toId], { to: messages.toId, ...columns })
    .from(messages)
    .innerJoin(principals, eq(principals.id, messages.fromId))
    .where(and(inArray(messages.toId, own), eq(messages.kind, "message")))
    .orderBy(messages.toId, asc(messages.createdAt), asc(messages.id));
  for (const r of rows)
    if (r.fromId && r.to)
      out.set(r.to, { id: r.id, fromId: r.fromId, fromKind: r.fromKind, body: r.body, at: r.at });
  return out;
}
