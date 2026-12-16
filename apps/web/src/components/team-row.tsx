import { ChevronsUpDown } from "lucide-react";
import { DefaultIcon } from "@/components/default-icon";
import { useSidebar } from "@/components/ui/sidebar";
import { useEmbedded, useEmbeddedSend } from "@/lib/embedded";
import { useTeamIdentity } from "@/lib/team-identity";

/**
 * The sidebar header's team row in embedded mode (design §3.2): the team's icon (28px) and name. On a phone it is
 * the switcher: a button that asks the shell to open it, with the other workspaces' unread count before the
 * chevron when there is any. On a desktop, where the shell's rail is, it is a plain row.
 */
export function TeamRow({ onOpenSwitcher }: { onOpenSwitcher?: () => void }) {
  const team = useTeamIdentity();
  const shell = useEmbedded();
  const send = useEmbeddedSend();
  const { isMobile } = useSidebar();
  const unread = shell?.othersUnread ?? 0;
  const identity = (
    <>
      {team.iconUrl ? (
        <img
          src={team.iconUrl}
          alt=""
          width={28}
          height={28}
          className="size-7 shrink-0 rounded-lg"
        />
      ) : (
        <DefaultIcon size={28} className="rounded-lg" />
      )}
      <span className="min-w-0 flex-1 truncate text-left font-heading text-[0.9375rem] font-semibold group-data-[collapsible=icon]:hidden">
        {team.name}
      </span>
    </>
  );
  if (!isMobile) {
    return (
      <div className="flex items-center gap-2 group-data-[collapsible=icon]:justify-center">
        {identity}
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={() => {
        onOpenSwitcher?.();
        send?.({ type: "open-switcher" });
      }}
      className="-mx-1.5 flex min-h-10 w-[calc(100%+0.75rem)] items-center gap-2 rounded-md px-1.5 focus-visible:outline-offset-[-2px] active:bg-sidebar-accent"
    >
      {identity}
      <span className="sr-only">, switch workspace</span>
      {unread > 0 && (
        <span className="text-[0.8125rem] text-muted-foreground tabular-nums">
          {unread > 99 ? "99+" : unread}
          <span className="sr-only"> unread in other workspaces</span>
        </span>
      )}
      <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}
