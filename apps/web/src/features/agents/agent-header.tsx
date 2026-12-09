import { type AgentSummary, backgroundCounts } from "@open-factory/shared";
import { mentionOf } from "@open-factory/shared/mentions";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Lock, PanelRight, SlidersHorizontal } from "lucide-react";
import { memo, type ReactNode, useCallback, useRef, useState } from "react";
import { AgentAvatar } from "@/components/agent-avatar";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AgentMenu } from "@/features/agents/agent-menu";
import { AgentName } from "@/features/agents/agent-tree";
import { LocalFullAccessBadge, useLocalRiskLabel } from "@/features/agents/local-risk";
import { CONFIG_PAGE_COPY } from "@/features/config/messages";
import {
  AGENT_DETAILS_ID,
  AGENT_DETAILS_TOGGLE_ID,
  type AgentDetailsPanel,
} from "@/features/session/agent-details";
import { BackgroundTasks } from "@/features/session/background-tasks";
import {
  BrowserLine,
  backgroundHead,
  backgroundSrCounts,
  canPin,
  type LiveFact,
  LiveLine,
  liveFact,
  PinButton,
  type PinOutcome,
  TasksLineText,
} from "@/features/session/live-line";
import { RecoveryActions } from "@/features/session/recovery-actions";
import { RestartNowButton } from "@/features/session/restart-now-button";
import {
  type Holder,
  holderOf,
  StatusBadge,
  StatusBadgeTrigger,
  statusLabel,
} from "@/features/session/status-badge";
import type { StopCrons } from "@/features/session/stop-crons";
import { useViewportOptional } from "@/features/viewport/viewport-context";
import { sessionQueryOptions } from "@/lib/session";
import { cn } from "@/lib/utils";
import { isTerminated } from "./is-terminated";
import type { AgentView } from "./view-memory";
import { hasThreeViews, ViewNav, ViewSwitch } from "./view-switch";

const VIEW_TITLE: Record<AgentView, string> = {
  chat: "Chat",
  session: "Session",
  browser: "Browser",
};

/** The header both views share (U3 §11.4, M1): memoized on the agent and stable handlers, so a live
 *  frame, a chat refetch or a `?event=` change (none of which touch these props) never re-renders it. */
const toUserRef = (s: { user: { ref: string } } | null) => s?.user.ref;
const toChiefRef = (s: { user: { chiefOfStaff: { ref: string } | null } } | null) =>
  s?.user.chiefOfStaff?.ref;

export const AgentHeader = memo(function AgentHeader({
  agent,
  view,
  panel,
  stop,
  onPinOutcome,
  onAgent,
  onTerminateStart,
  onTerminated,
  onLifecycle,
}: {
  agent: AgentSummary;
  view: AgentView;
  panel: AgentDetailsPanel;
  stop: StopCrons;
  onPinOutcome(o: PinOutcome | undefined): void;
  onAgent(a: AgentSummary): void;
  onTerminateStart(): void;
  onTerminated(a: AgentSummary, ok: boolean): void;
  /** Archive, its Undo, or Restore from the menu: the agent refetches. */
  onLifecycle(): void;
}) {
  const selfRef = useQuery({ ...sessionQueryOptions, select: toUserRef }).data;
  const ownChief = useQuery({ ...sessionQueryOptions, select: toChiefRef }).data === agent.ref;
  const holder = holderOf(agent.takeover, selfRef ? mentionOf(selfRef) : undefined);
  const archived = agent.archivedAt !== null;
  const fact = liveFact(agent, { now: new Date() });
  // One popover, one trigger (the badge, which carries the tasks line from 640px). It is open for one
  // agent: the header isn't remounted when the route's agent changes, and the next agent starts closed.
  const [openFor, setOpenFor] = useState<string | null>(null);
  const open = openFor === agent.ref;
  const setOpen = useCallback((o: boolean) => setOpenFor(o ? agent.ref : null), [agent.ref]);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const terminated = isTerminated(agent);
  // A terminated agent's trigger is gone: it closes (focus goes to the header's details toggle).
  if (open && terminated) setOpen(false);
  const triggered = !terminated && (agent.background.tasks.length > 0 || open);
  const tasks = agent.background.tasks;
  const triggerTitle =
    tasks.length === 0
      ? undefined
      : fact?.kind === "tasks"
        ? fact.text
        : backgroundHead(agent.status, backgroundCounts(tasks));
  // Both sizes only when they differ (rate-limited carries its reset time in the long one).
  const longLabel = statusLabel(agent.status, "long", { ...agent, holder });
  // Outside the Browser view the live line of a Paused agent names who has the browser: the badge stays short
  // beside it. An error or a pending restart is the line's fact instead, with the badge it always had.
  const browserLine = holder !== undefined && view !== "browser" && browserFirst(agent, fact);
  const sameLabel = browserLine || longLabel === statusLabel(agent.status, "short", agent);
  // With the three views the header is full: the long label ("Paused · Ada Lovelace has its browser")
  // shows only from a 60rem header (1280px with Agent details closed), and even there it may truncate,
  // its full text in a title, rather than paint over the view switch.
  const threeViews = hasThreeViews(agent, view);
  const badges = sameLabel ? (
    <StatusBadge status={agent.status} size="short" />
  ) : (
    <>
      <span
        className={threeViews ? "flex min-w-0 @max-[60rem]:hidden" : "max-md:hidden"}
        title={threeViews ? longLabel : undefined}
      >
        <StatusBadge
          status={agent.status}
          rateLimitedUntil={agent.rateLimitedUntil}
          rateLimitExact={agent.rateLimitExact}
          holder={holder}
          size="long"
          {...(threeViews ? { className: "min-w-0 shrink", labelClassName: "truncate" } : {})}
        />
      </span>
      <span className={threeViews ? "@min-[60rem]:hidden" : "md:hidden"}>
        <StatusBadge status={agent.status} size="short" />
      </span>
    </>
  );
  // A third header action (Restart / Start a new session, or Pin) beside Agent details and ⋯, each a 40px box on
  // touch: below a 22rem header the avatar gives way so the row stays one line. 22rem is 352px at 100% text and
  // 704px at 200%: a phone at either. The view switch, Configure and the details toggle give way earlier (see
  // AgentActions).
  return (
    <PageHeader
      title={agent.displayName}
      titleFromData
      leading={
        <span data-header-avatar className={"contents @max-[22rem]:hidden"}>
          <AgentAvatar
            agentRef={agent.ref}
            avatarVersion={agent.avatarVersion}
            color={agent.color}
            size={24}
          />
        </span>
      }
      heading={<AgentName agent={agent} />}
      // The title keeps 12ch (and a 4rem floor) before the badges give way; a Chief of Staff's short name keeps its
      // own width instead, so its lock sits right after the name (design §5.3), not out by the status.
      titleClassName={cn(
        "max-w-[45%]",
        ownChief && agent.displayName.length < 12 ? "min-w-0 shrink-0" : "min-w-[12ch]",
      )}
      headerRef={headerRef}
      documentTitle={`${statusLabel(agent.status, "short")} · ${agent.displayName} · ${VIEW_TITLE[view]}`}
      meta={
        <>
          {ownChief && <ChiefLock />}
          {triggered ? (
            <StatusBadgeTrigger
              ref={triggerRef}
              open={open}
              onToggle={() => setOpen(!open)}
              title={triggerTitle}
              counts={backgroundSrCounts(agent)}
              line={fact?.kind === "tasks" ? <TasksLineText fact={fact} /> : undefined}
            >
              {badges}
            </StatusBadgeTrigger>
          ) : (
            // The short badge never shrinks; from 60rem the long one may, its words truncating.
            <span
              className={
                threeViews ? "flex shrink-0 @min-[60rem]:min-w-0 @min-[60rem]:shrink" : "shrink-0"
              }
            >
              {badges}
            </span>
          )}
          <LocalRiskSubtitle agent={agent} />
          <HeaderLiveLine
            agentRef={agent.ref}
            view={view}
            fact={fact}
            holder={browserFirst(agent, fact) ? holder : undefined}
            pausing={agent.takeover?.phase === "pausing"}
          />
          <BackgroundTasks
            key={agent.ref}
            agent={agent}
            open={open}
            onOpenChange={setOpen}
            trigger={triggerRef}
            anchor={headerRef}
            fallbackFocusId={AGENT_DETAILS_TOGGLE_ID}
          />
          {/* A sibling of the status line, never inside its role="status". */}
          {fact?.kind === "restart" && (
            <RestartNowButton agent={agent} className="shrink-0 max-sm:hidden" />
          )}
        </>
      }
      actions={
        <AgentActions
          agent={agent}
          archived={archived}
          panel={panel}
          view={view}
          onPinOutcome={onPinOutcome}
          onAgent={onAgent}
          actionsMenu={
            <AgentMenu
              agent={agent}
              context="session"
              stop={stop}
              onOpenDetails={() => panel.setOpen(true)}
              detailsTakeFocus={panel.mode !== "inflow"}
              onTerminateStart={onTerminateStart}
              onTerminated={onTerminated}
              onLifecycle={onLifecycle}
              viewSwitch={view}
            />
          }
        />
      }
    />
  );
});

const LOCK_LABEL = "Only you can message this agent";

/**
 * Design §5.3: your Chief of Staff's 12px muted lock right after its name, saying why nobody else is in its chat. The tooltip shows on
 * hover on fine pointers; on touch a tap shows it (a 40px hit area), as touch has no hover.
 */
function ChiefLock() {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: a touch tap target; the label is already its accessible name */}
        <span
          role="img"
          aria-label={LOCK_LABEL}
          data-chief-lock
          // Close to the name it qualifies, set apart from the status that follows.
          className="hit-40 relative -ml-1 mr-1 inline-flex shrink-0 items-center text-muted-foreground"
          // The trigger's own click closes the tooltip: a tap opens it instead.
          onClick={(e) => {
            e.preventDefault();
            setOpen(true);
          }}
        >
          <Lock aria-hidden="true" className="size-3" />
        </span>
      </TooltipTrigger>
      <TooltipContent>{LOCK_LABEL}</TooltipContent>
    </Tooltip>
  );
}

/** "Codex · Local ⚠ full access" for a local run that widens access (spec §17.1a): plain Geist, a standing fact. */
function LocalRiskSubtitle({ agent }: { agent: AgentSummary }) {
  const label = useLocalRiskLabel(agent.harness, agent.runtime);
  if (!label) return null;
  return (
    <span className="min-w-0 truncate text-[0.8125rem] text-muted-foreground">
      {label} · <LocalFullAccessBadge inline />
    </span>
  );
}

function AgentActions({
  agent,
  archived,
  panel,
  view,
  actionsMenu,
  onPinOutcome,
  onAgent,
}: {
  agent: AgentSummary;
  archived: boolean;
  panel: AgentDetailsPanel;
  view: AgentView;
  actionsMenu: ReactNode;
  onPinOutcome(o: PinOutcome | undefined): void;
  onAgent(a: AgentSummary): void;
}) {
  // Compact, Stop crons and Terminate are in the ⋯ menu (U2 §8.2); the header keeps what
  // can't wait (Pin, Restart) and Configure, the one way to change the agent. Stop sits in the composer, where the turn is (U3 §6.1, §14). A
  // terminated agent's session is read-only for good.
  const live = !archived && agent.status !== "terminated";
  const threeViews = hasThreeViews(agent, view);
  // Beside the name (its 12ch floor), the badge and ⋯, the view switch, Configure and Agent details need about 28rem
  // of header on touch, the three-view group about 34rem: below 30rem (36rem with the group) they give way and the ⋯
  // menu carries them, so the row never pushes a 390px phone sideways. An errored agent's header also holds the live
  // line ("Open session") and Restart, about 11rem more: everything gives way that much earlier, and Configure drops its
  // label earlier too. A literal per case, for Tailwind.
  const errored = live && agent.status === "errored";
  const giveWay = threeViews
    ? errored
      ? "@max-[47rem]:hidden"
      : "@max-[36rem]:hidden"
    : errored
      ? "@max-[41rem]:hidden"
      : "@max-[30rem]:hidden";
  return (
    <>
      {agent.status === "terminated" && canPin(agent) && (
        <PinButton agent={agent} onAgent={onAgent} onOutcome={onPinOutcome} header />
      )}
      {live && <RecoveryActions agent={agent} />}
      {view === "browser" || threeViews ? (
        <ViewNav agentRef={agent.ref} view={view} />
      ) : (
        <ViewSwitch agentRef={agent.ref} view={view} inMenu />
      )}
      {!isTerminated(agent) && (
        <ConfigureButton agent={agent} giveWay={giveWay} iconOnlyEarly={errored} />
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            id={AGENT_DETAILS_TOGGLE_ID}
            variant="ghost"
            size="icon"
            className={giveWay}
            aria-label="Agent details"
            aria-expanded={panel.open}
            aria-controls={AGENT_DETAILS_ID}
            onClick={panel.toggle}
          >
            <PanelRight aria-hidden="true" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Agent details</TooltipContent>
      </Tooltip>
      {actionsMenu}
    </>
  );
}

/**
 * Configure (§13.3a, DA6): the same ghost in the same slot in the Chat and the Session header, since both share this
 * header. Icon and label; below a 36rem header only the icon shows (its name and tooltip say "Configure @dev"); below
 * `giveWay` it leaves and the ⋯ menu carries Configure. Spawned and archived agents open it read-only; a terminated
 * agent has none.
 */
function ConfigureButton({
  agent,
  giveWay,
  iconOnlyEarly,
}: {
  agent: AgentSummary;
  giveWay: string;
  /** Below a 47rem header instead of 36rem: an errored agent's header holds Restart and the live line too. */
  iconOnlyEarly: boolean;
}) {
  const name = `${CONFIG_PAGE_COPY.configure} @${agent.handle}`;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          asChild
          variant="ghost"
          size="default"
          className={cn(
            iconOnlyEarly
              ? "@max-[47rem]:px-0 @max-[47rem]:w-8"
              : "@max-[36rem]:px-0 @max-[36rem]:w-8",
            giveWay,
          )}
        >
          <Link
            data-configure
            to="/agents/$ref/config"
            params={{ ref: agent.ref }}
            aria-label={name}
          >
            <SlidersHorizontal aria-hidden="true" />
            <span className={iconOnlyEarly ? "@max-[47rem]:sr-only" : "@max-[36rem]:sr-only"}>
              {CONFIG_PAGE_COPY.configure}
            </span>
          </Link>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{name}</TooltipContent>
    </Tooltip>
  );
}

/** Whether a Paused agent's live line names who has its browser: errored and restart facts win (spec §8.1). */
const browserFirst = (agent: AgentSummary, fact: LiveFact | null) =>
  agent.status === "paused" && fact?.kind !== "restart" && fact?.kind !== "queued";

/** The header's live line. While a human has the agent's browser (`holder`, given only when that line
 *  wins) it says who, outside the Browser view (spec §8.1): "You have the browser · Return" while this
 *  window drives, "Taking the browser · Open browser" while your takeover is pausing, else "<name> has the
 *  browser · Open browser". Its own component, so a viewport state change renders only this line, never
 *  the header. */
function HeaderLiveLine({
  agentRef,
  view,
  fact,
  holder,
  pausing,
}: {
  agentRef: string;
  view: AgentView;
  fact: LiveFact | null;
  holder: Holder | undefined;
  /** The takeover hasn't paused the agent yet. */
  pausing: boolean;
}) {
  const vp = useViewportOptional();
  const own = vp?.state.you === "driver";
  if (view !== "browser" && holder) {
    if (own && vp.state.phase === "driving")
      return <BrowserLine agentRef={agentRef} text="You have the browser" link="Return" />;
    // This window's own phase when it is the driver; the agent's takeover for your other window.
    const taking = own ? vp.state.phase === "pausing" : pausing;
    return (
      <BrowserLine
        agentRef={agentRef}
        text={
          !holder.self
            ? `${holder.name} has the browser`
            : taking
              ? "Taking the browser"
              : "You have the browser"
        }
        link="Open browser"
      />
    );
  }
  return <LiveLine fact={fact} sessionOf={view === "chat" ? agentRef : undefined} />;
}
