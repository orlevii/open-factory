import { type ChatRow, type InboxItem, inboxPageSchema } from "@open-factory/shared";
import type { AgentService } from "../agents/agent-service.ts";
import type { EventStore, UnreadChat } from "../agents/event-store.ts";

/** The chat rows carry their agent's summary fields (I1 §6.7), built in one batch. */
export async function enrichChats(agents: AgentService, chats: UnreadChat[]): Promise<ChatRow[]> {
  const summaries = await agents.summaries(chats.map((c) => c.ref));
  return chats.map(({ ref: _ref, ...row }, i) => {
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
      },
    };
  });
}

/** What a user is notified about: the notifier's query (unread chats and the unread items that notify), in API shape. */
export async function notifyPage(
  d: { store: EventStore; agents: AgentService },
  userId: string,
): Promise<{ chats: ChatRow[]; items: InboxItem[] }> {
  const raw = await d.store.inboxPage(userId, undefined, 200, { unread: true, notify: true });
  const { chats, ...rest } = raw;
  const page = inboxPageSchema.parse({
    ...rest,
    ...(chats ? { chats: await enrichChats(d.agents, chats) } : {}),
  });
  return { chats: page.chats ?? [], items: page.items };
}
