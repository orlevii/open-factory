import type { ChatRow } from "@brownie/shared";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useLocation } from "@tanstack/react-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { PageBody, PageHeader } from "@/components/page-header";
import {
  chatRefOf,
  inboxItemOptions,
  inboxQueryOptions,
  useLoadedItem,
} from "@/features/inbox/api";
import { InboxList } from "@/features/inbox/inbox-list";
import { InboxPane } from "@/features/inbox/inbox-pane";
import {
  MarkAllReadButton,
  MarkAllReadOutcome,
  useMarkAllRead,
} from "@/features/inbox/mark-all-read";
import { NarrowItem } from "@/features/inbox/narrow-item";
import { ShowReadToggle } from "@/features/inbox/show-read-toggle";
import { agentDetailQueryOptions } from "@/features/session/api";
import { useMedia, WIDE } from "@/lib/breakpoints";

export const Route = createFileRoute("/_app/inbox")({
  // `item` is the reading pane's selection at every width. No loaderDeps: selecting never re-runs the loader.
  // `read` is Show read: read items stay in the list (a push, so Back undoes it).
  validateSearch: z.object({
    item: z.string().min(1).optional().catch(undefined),
    read: z.boolean().optional().catch(undefined),
  }),
  // Only so the first load shows the route's pending mark; a failure is the list's own error line.
  loader: async ({ context }) => {
    await context.queryClient.ensureInfiniteQueryData(inboxQueryOptions).catch(() => undefined);
  },
  component: InboxPage,
});

/** The selected chat as a read row, for a chat with nothing unread (a reload, Back, a deep link): the list keeps
 *  it in view. It sits at the top, from when it was selected. */
function useSelectedChat(agentRef: string | undefined): ChatRow | undefined {
  const agent = useQuery({
    ...agentDetailQueryOptions(agentRef ?? ""),
    enabled: agentRef !== undefined,
    refetchOnWindowFocus: false,
    select: (d) => d.agent,
  }).data;
  // Stamped once per selection (adjusted during render on a change), so the row doesn't move when the agent changes.
  const [stamped, setStamped] = useState<{ agentRef: string | undefined; at: string }>();
  if (stamped?.agentRef !== agentRef) setStamped({ agentRef, at: new Date().toISOString() });
  const stamp = stamped && stamped.agentRef === agentRef ? stamped.at : undefined;
  return useMemo(() => {
    if (!agent || !stamp) return undefined;
    return {
      agent: {
        ref: agent.ref,
        handle: agent.handle,
        displayName: agent.displayName,
        avatarVersion: agent.avatarVersion,
        color: agent.color,
        kind: agent.kind,
        status: agent.status,
        archivedAt: agent.archivedAt,
      },
      unread: 0,
      firstUnreadId: "",
      latest: { messageId: "", preview: "", createdAt: stamp, urgent: false },
    };
  }, [agent, stamp]);
}

/** The history state an Inbox selection carries: whether a j/k sweep chose it. */
const sweptState = (swept: boolean) => ({ inboxSwept: swept }) as never;
const sweptFrom = (state: unknown): boolean =>
  typeof state === "object" && state !== null && "inboxSwept" in state && state.inboxSwept === true;

function InboxPage() {
  const button = useRef<HTMLButtonElement>(null);
  const lastReadAt = useRef<string>(undefined);
  const read = Route.useSearch({ select: (s) => s.read === true });
  const view = read ? "all" : "live";
  const state = useMarkAllRead(button, view);
  const wide = useMedia(WIDE);
  const itemId = Route.useSearch({ select: (s) => s.item });
  const navigate = Route.useNavigate();
  const chatRef = wide ? chatRefOf(itemId) : undefined;
  const item = useLoadedItem(chatRef === undefined ? itemId : undefined, view);
  const selectedChat = useSelectedChat(chatRef);
  // The list keeps the selected item as a row once a refetch drops it: the loaded row, else what the pane fetched
  // (read from the cache, never fetched here, so the pane's request is the only one).
  const cachedItem = useQuery({
    ...inboxItemOptions(itemId ?? ""),
    enabled: false,
  }).data;
  const selectedItem =
    chatRef === undefined && itemId !== undefined ? (item ?? cachedItem) : undefined;

  // A j/k sweep replace-selects; only a deliberate open (a click, Enter, Space, a deep link, the palette) lets the pane
  // take focus. How the entry was reached lives in its own history state, so Back, Forward and a jump from elsewhere
  // read that entry's answer, never the list's last action.
  const swept = useLocation({ select: (l) => sweptFrom(l.state) });
  const onSelect = useCallback(
    (id: string, replace: boolean) => {
      void navigate({ search: (s) => ({ ...s, item: id }), replace, state: sweptState(replace) });
    },
    [navigate],
  );

  // Below 1024 rows navigate to their target; a notice that lives only in the Inbox opens full-width.
  if (!wide && itemId !== undefined) return <NarrowItem id={itemId} view={view} />;

  const header = (
    <PageHeader
      wrap
      wrapActions
      title="Inbox"
      actions={
        <>
          <MarkAllReadButton state={state} buttonRef={button} />
          <ShowReadToggle pressed={read} />
        </>
      }
    />
  );
  // The live regions stay mounted (so the outcome is announced), but take room only with a line
  // in them: no empty strip above the list.
  const outcome = (
    <div className={state.outcome ? "pb-4" : undefined}>
      <MarkAllReadOutcome state={state} lastReadAt={lastReadAt} />
    </div>
  );
  if (wide)
    return (
      <div className="flex h-svh min-h-0 flex-col">
        {header}
        <div className="flex min-h-0 flex-1">
          <div className="relative w-[23.75rem] max-w-[45%] shrink-0 overflow-y-auto border-r border-border pb-[env(safe-area-inset-bottom)]">
            <div className="py-4">
              {outcome}
              <InboxList
                key={view}
                view={view}
                selectedId={itemId}
                selectedChat={selectedChat}
                selectedItem={selectedItem}
                onSelect={onSelect}
              />
            </div>
          </div>
          <InboxPane selectedId={itemId} item={item} autoFocus={!swept} />
        </div>
      </div>
    );
  return (
    <>
      {header}
      <PageBody>
        {outcome}
        <InboxList key={view} view={view} />
      </PageBody>
    </>
  );
}
