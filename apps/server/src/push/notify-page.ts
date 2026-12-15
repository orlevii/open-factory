import { type Db, schema } from "@brownie/db";
import {
  type ChatRow,
  inboxPageSchema,
  mentionRefs,
  type NotifyPage,
  refOf,
} from "@brownie/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { AgentService } from "../agents/agent-service.ts";
import type { InboxStore, UnreadChat } from "../inbox/inbox-store.ts";
import { principalsByRefs, redactedByRefs } from "../principals/principal-store.ts";
import { type Viewer, visibleAgents } from "../principals/viewer.ts";

/** The chat rows carry their agent's summary fields (I1 §6.7), built in one batch. The push copy's `body` stays on the server. */
export async function enrichChats(
  agents: AgentService,
  chats: UnreadChat[],
  viewer: Viewer,
): Promise<ChatRow[]> {
  const summaries = await agents.summaries(
    chats.map((c) => c.ref),
    viewer,
  );
  return chats.map(({ ref: _ref, body: _body, ...row }, i) => {
    const a = summaries[i] as (typeof summaries)[number];
    return {
      ...row,
      agent: {
        ref: a.ref,
        handle: a.handle,
        displayName: a.displayName,
        avatarVersion: a.avatarVersion,
        color: a.color,
        kind: a.kind,
        status: a.status,
        archivedAt: a.archivedAt,
        ...(a.kind === "session" && a.session
          ? {
              session: {
                name: a.session.name,
                nameRepeats: a.session.nameRepeats,
                parentRef: a.session.parentRef,
              },
            }
          : {}),
      },
    };
  });
}

/**
 * What a user is notified about: the notifier's query (unread chats and the unread items that notify), in API shape,
 * with each chat's newest markdown body and the handles the copy's text mentions (one lookup for the whole page).
 */
export async function notifyPage(
  d: { db: Db; inbox: InboxStore; agents: AgentService },
  userId: string,
): Promise<NotifyPage> {
  const viewer: Viewer = { kind: "human", userId };
  const raw = await d.inbox.inboxPage(userId, undefined, 200, { unread: true, notify: true });
  const { chats, ...rest } = raw;
  const page = inboxPageSchema.parse({
    ...rest,
    ...(chats ? { chats: await enrichChats(d.agents, chats, viewer) } : {}),
  });
  const bodies = new Map((chats ?? []).map((c) => [c.ref, c.body]));
  const texts = [
    ...bodies.values(),
    ...page.items.flatMap((i) => [i.preview, ...(i.handoff ? [i.handoff.reason] : [])]),
  ];
  // A Chief of Staff the user can't see has no handle here; it reads as its owner label, mentioned or as the sender
  // (vis §5.1, §7).
  const refs = mentionRefs(texts);
  // A form request's notice is Brownie's, about its requester (spec §9.3): the requester titles its push.
  const senders = page.items.flatMap((i) =>
    i.from.kind === "agent"
      ? [i.from.ref]
      : i.form && i.link.kind === "session"
        ? [i.link.agentRef]
        : [],
  );
  const [principals, hidden] = await Promise.all([
    principalsByRefs(d.db, refs, viewer),
    redactedByRefs(d.db, [...new Set([...refs, ...senders])], viewer),
  ]);
  // A Chief of Staff the user can see is their own: its title reads its display name (vis §7, design §10.5).
  const hiddenRefs = new Set(hidden.map((p) => p.ref));
  const chiefs = await visibleChiefNames(
    d.db,
    senders.filter((r) => !hiddenRefs.has(r)),
    viewer,
  );
  return {
    chats: (page.chats ?? []).map((c) => {
      const body = bodies.get(c.agent.ref);
      return body === undefined ? c : { ...c, body };
    }),
    items: page.items,
    handles: new Map([...principals].map(([ref, p]) => [ref, p.handle])),
    chiefNames: chiefs,
    labels: new Map(hidden.map((p) => [p.ref, p.private.ownerLabel])),
    // A user is a principal with the same id, and every principal's ref is `refOf(id)`: no query.
    recipient: refOf(userId),
  };
}

/** By ref, the display name of each Chief of Staff among `refs` that `viewer` can see (only ever their own). */
async function visibleChiefNames(
  db: Db,
  refs: readonly string[],
  viewer: Viewer,
): Promise<Map<string, string>> {
  const visible = visibleAgents(viewer);
  if (!refs.length || !visible) return new Map();
  const rows = await db
    .select({ ref: schema.principals.ref, name: schema.agents.displayName })
    .from(schema.principals)
    .innerJoin(schema.agents, eq(schema.agents.id, schema.principals.id))
    .where(
      and(
        inArray(schema.principals.ref, [...new Set(refs)]),
        eq(schema.agents.chiefOfStaff, true),
        visible,
      ),
    );
  return new Map(rows.map((r) => [r.ref, r.name]));
}
