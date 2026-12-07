import type { Me } from "@open-factory/shared";
import { type QueryClient, useQuery } from "@tanstack/react-query";
import { Link, type UseNavigateResult } from "@tanstack/react-router";
import { AgentAvatar } from "@/components/agent-avatar";
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
  useSidebar,
} from "@/components/ui/sidebar";
import { useAgent } from "@/features/agents/use-agent-index";
import { useUnreadByAgent } from "@/features/inbox/api";
import { statusLabel } from "@/features/session/status-badge";
import { type Session, sessionQueryOptions } from "@/lib/session";
import { cn } from "@/lib/utils";

/** The slot, the Inbox line and the palette entry while the human has no Chief of Staff (design §6). */
export const MEET_CHIEF = "Meet your Chief of Staff";
/** The palette's entry and the shortcuts sheet's row once it exists. */
export const CHIEF_LABEL = "Chief of Staff";

export type ChiefOfStaff = NonNullable<Me["chiefOfStaff"]>;

const selectChief = (s: Session | null) => s?.user.chiefOfStaff;

/** The signed-in human's own Chief of Staff from `/api/me`: undefined while the session is unknown, null before it
 *  exists (skipped, or not met yet). A rename refetches `/api/me` through `principal_updated`. */
export function useChiefOfStaff(): ChiefOfStaff | null | undefined {
  return useQuery({ ...sessionQueryOptions, select: selectChief }).data;
}

/** The same, read once from the cache (a shortcut's press). */
export const chiefOfStaffOf = (qc: QueryClient): ChiefOfStaff | null | undefined =>
  selectChief(qc.getQueryData(sessionQueryOptions.queryKey) ?? null);

/** Its chat, or onboarding's step 2 when there is none: where the slot, `g c` and the palette go. */
export function goToChief(
  navigate: UseNavigateResult<string>,
  chief: ChiefOfStaff | null | undefined,
): Promise<void> {
  return chief
    ? navigate({ to: "/agents/$ref/chat", params: { ref: chief.ref } })
    : navigate({ to: "/onboarding", search: { step: 2 } });
}

// A 6px gap after the 20px avatar (the nav's 16px icons take 10px): its name starts where the nav labels do.
const ROW =
  "relative gap-1.5 transition-colors duration-150 data-active:bg-sidebar-selected data-active:hover:bg-sidebar-selected group-data-[collapsible=icon]:p-1.5!";

/**
 * The Chief of Staff, pinned under Search and above the nav with a rule beneath (design §6): its avatar, display name,
 * the tooth while it works and its unread count, active on its agent pages and its Usage (`matchChiefPage`). Without one it reads
 * "Meet your Chief of Staff" and opens step 2. The rail shows the avatar alone; the drawer shares this content.
 */
export function ChiefSlot({
  activeRef,
  onNavigate,
}: {
  activeRef: string | undefined;
  /** Closes the mobile drawer (the shadcn sheet doesn't close itself on a followed link). */
  onNavigate: () => void;
}) {
  const { isMobile } = useSidebar();
  const chief = useChiefOfStaff();
  // Signed out for a moment (sign-out): nothing to show.
  if (chief === undefined) return null;
  const height = isMobile ? "h-9" : "h-8";
  return (
    <>
      <SidebarGroup className="shrink-0 pb-0">
        <SidebarMenu>
          <SidebarMenuItem>
            {chief ? (
              <ChiefRow
                chief={chief}
                active={activeRef === chief.ref}
                className={height}
                onNavigate={onNavigate}
              />
            ) : (
              <SidebarMenuButton asChild tooltip={MEET_CHIEF} className={cn(ROW, height)}>
                <Link to="/onboarding" search={{ step: 2 }} onClick={onNavigate}>
                  {/* An outlined circle: no dot, no badge, no colour (nothing is working). */}
                  <span
                    aria-hidden="true"
                    className="size-5 shrink-0 rounded-full border border-muted-foreground"
                  />
                  <span className="truncate">{MEET_CHIEF}</span>
                </Link>
              </SidebarMenuButton>
            )}
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>
      <SidebarSeparator className="group-data-[collapsible=icon]:mx-auto group-data-[collapsible=icon]:w-6" />
    </>
  );
}

function ChiefRow({
  chief,
  active,
  className,
  onNavigate,
}: {
  chief: ChiefOfStaff;
  active: boolean;
  className: string;
  onNavigate: () => void;
}) {
  // The live status and avatar come from the agents list (the owner sees its own Chief of Staff there).
  const agent = useAgent(chief.ref);
  const unread = useUnreadByAgent(chief.ref);
  const name = chief.displayName;
  const status = agent ? statusLabel(agent.status, "short").toLowerCase() : undefined;
  const label = [name, status, unread > 0 ? `${unread} unread` : undefined]
    .filter(Boolean)
    .join(", ");
  return (
    <SidebarMenuButton asChild isActive={active} tooltip={name} className={cn(ROW, className)}>
      <Link
        to="/agents/$ref/chat"
        params={{ ref: chief.ref }}
        onClick={onNavigate}
        aria-current={active ? "page" : undefined}
        aria-label={label}
      >
        <span className="relative flex shrink-0">
          <AgentAvatar
            agentRef={chief.ref}
            avatarVersion={agent?.avatarVersion ?? null}
            color={agent?.color ?? null}
            size={20}
          />
          {unread > 0 && (
            <span
              aria-hidden="true"
              className="absolute -top-0.5 -right-0.5 hidden size-1.5 rounded-full bg-foreground group-data-[collapsible=icon]:block"
            />
          )}
        </span>
        <span className="truncate">{name}</span>
        {agent?.status === "working" && (
          <span
            aria-hidden="true"
            className="of-tooth shrink-0 scale-75 group-data-[collapsible=icon]:hidden"
          />
        )}
        {unread > 0 && (
          // Muted, never orange: the count is information, not "live".
          <span
            aria-hidden="true"
            className="ml-auto text-[0.8125rem] text-muted-foreground tabular-nums group-data-[collapsible=icon]:hidden"
          >
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </Link>
    </SidebarMenuButton>
  );
}
