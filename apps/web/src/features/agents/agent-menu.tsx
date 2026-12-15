import type { AgentSummary } from "@brownie/shared";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { MoreHorizontal } from "lucide-react";
import { type ReactElement, useLayoutEffect, useRef, useState } from "react";
import {
  AdaptiveMenu,
  AdaptiveMenuContent,
  AdaptiveMenuItem,
  AdaptiveMenuSeparator,
  AdaptiveMenuShortcut,
  AdaptiveMenuTrigger,
} from "@/components/ui/adaptive-menu";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { archiveAgent, restartAgentNow, restoreAgent } from "@/features/agents/lifecycle";
import type { AgentView } from "@/features/agents/view-memory";
import { otherViews } from "@/features/agents/view-switch";
import {
  DELETE_SESSION,
  END_SESSION_LABEL,
  ENDED_NOTICE,
  NEW_SESSION_ITEM,
  SESSIONS_ITEM,
  UNAVAILABLE_REASON,
} from "@/features/sessions/copy";
import { showDeleteConfirm } from "@/features/sessions/delete-confirm";
import { displayLabel } from "@/features/sessions/label";
import { endSession } from "@/features/sessions/lifecycle";
import { sheetIntent } from "@/features/sheets/sheet-bodies";
import { openSheet } from "@/features/sheets/sheet-store";
import { cn } from "@/lib/utils";
import { CompactPopover } from "../session/compact-popover";
import type { StopCrons } from "../session/stop-crons";
import { TerminateButton } from "../session/terminate-button";
import { canConfigureAgent } from "./can-configure";
import { isTerminated } from "./is-terminated";
import { useRestartHold } from "./restart-hold";
import { isRunning, useAgent, useEndedAgent } from "./use-agent-index";

const newTaskIntent = sheetIntent("new-task");
const newScheduleIntent = sheetIntent("new-schedule");
const newAgentIntent = sheetIntent("new-agent");

/**
 * The one actions menu for an agent (U2 §8.4, U4 §6.5), in the session header, on a sidebar row and
 * on an Agents page row. Grouped: Configure, New session… · New task, New schedule · Usage, Open tasks, Agent details,
 * Compact…, Stop crons… · Archive…, Restore, Terminate….
 * Compact… and Terminate… open their own overlays from the menu's ⋯ button, so the menu hands
 * focus over instead of returning it. Stop crons state belongs to the session (`stop`), which
 * mounts the confirmation.
 */
export function AgentMenu({
  agent,
  context,
  stop,
  onOpenDetails,
  detailsTakeFocus = false,
  onTerminateStart = () => {},
  onTerminated = () => {},
  triggerClassName,
  anchored,
  onLifecycle,
  viewSwitch,
}: {
  agent: AgentSummary;
  context: "session" | "sidebar" | "list";
  stop?: StopCrons;
  onOpenDetails?: () => void;
  /** Agent details opens as a sheet that takes focus: the menu hands focus over, as for Compact…. */
  detailsTakeFocus?: boolean;
  onTerminateStart?: () => void;
  onTerminated?: (a: AgentSummary, ok: boolean) => void;
  triggerClassName?: string;
  /** After Archive, its Undo, Restore or Delete session: the session holds its own copy of the agent to refresh. */
  onLifecycle?: () => void;
  /** The header's views, at the top of the menu: every view but the current one, Browser always
   *  among them (viewport spec §8.1). The current view. */
  viewSwitch?: AgentView;
  /** One shared instance for a list (the sidebar tree): controlled, with no ⋯ of its own. It opens
   *  below the right edge of `anchor` (the row the caller names) and hands focus back with `onClose`. */
  anchored?: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    anchor: HTMLElement | null;
    /** A long-press's point (U4 §11.2): a dropdown hangs from it rather than the row. */
    point?: { x: number; y: number };
    onClose: () => void;
  };
}) {
  const agentRef = agent.ref;
  const trigger = useRef<HTMLButtonElement>(null);
  const [compactOpen, setCompactOpen] = useState(false);
  // An item that opens an overlay taking focus (Compact…, Agent details as a sheet) hands over
  // once the menu has gone, instead of returning focus to ⋯. Opening it while the menu still
  // fades out puts the overlay under the pointer: the item's pointer-leave then focuses the dying
  // menu, which reads as a focus outside and dismisses a popover at once.
  const handoff = useRef<(() => void) | null>(null);
  const [terminateOpen, setTerminateOpen] = useState(false);
  const qc = useQueryClient();
  // A store read, no request: the menu is on every list row.
  const parent = useAgent(agent.session?.parentRef ?? agentRef);
  const endedParent = useEndedAgent(agent.session?.parentRef ?? agentRef);
  // Never the session's own handle: a parent in neither list leaves a session with no sibling action.
  const parentHandle = agent.kind === "session" ? (parent ?? endedParent)?.handle : agent.handle;
  const session = context === "session";
  const archived = agent.archivedAt !== null;
  const terminated = isTerminated(agent);
  const live = !archived && !terminated;
  const spawned = agent.kind === "ephemeral";
  const isSession = agent.kind === "session";
  // On the Agents page a terminated agent, or an ended spawned one, has only Usage, Files and Open tasks.
  const endedInList = context === "list" && (terminated || (spawned && !live));
  const canCompact =
    session && live && agent.status !== "errored" && agent.harnessCapabilities?.compaction;
  // Configure is the one way to change an agent. Archived and spawned agents open it read-only;
  // a terminated agent has no entry point (its configuration is gone).
  // A live session's goes to its main's configuration, the one it uses (design §5.2).
  const canConfigure = !endedInList && canConfigureAgent(agent);
  const configureRef = isSession ? (agent.session?.parentRef ?? agentRef) : agentRef;
  // On a session the item names the main it opens ("Configure @dev"), as the Agent details strip does.
  const configureHandle = isSession
    ? (parentHandle ?? (agent.reportsTo?.kind === "agent" ? agent.reportsTo.handle : undefined))
    : undefined;
  // A live session to restart: not hibernated, queued or errored (an errored agent has the header's Restart).
  const canRestart = isRunning(agent) && !archived;
  // A taken-over agent can't restart until the browser is handed back: the item stays, held, with the reason.
  const restartHold = useRestartHold(agent);
  const canStopCrons =
    session && stop !== undefined && agent.harnessCapabilities?.crons && agent.crons.length > 0;
  const canTerminate = session && spawned && live;
  // A Chief of Staff is never archived from the web (spec §3.2, design §8).
  const canArchive = !spawned && !isSession && live && !agent.chiefOfStaff;
  const canEndSession = isSession && live;
  const canRestore = archived && !terminated && !endedInList;
  // A session whose parent is archived can't be restored until the parent is: the item stays, disabled, with the reason.
  const held = agent.session?.parentArchived === true;
  // The parent's handle: the stores when they hold it, else the manager link a session always carries. With none known
  // the item is held all the same, with a generic reason.
  const heldBy = held
    ? (parentHandle ?? (agent.reportsTo?.kind === "agent" ? agent.reportsTo.handle : undefined))
    : undefined;
  // Only an ended session is deleted, and only from a menu, never from its notice (design §5.5).
  const canDeleteSession = isSession && archived && !terminated;

  // An item that opens a sheet hands over once the menu has gone, as Compact… does. Focus goes back
  // to the ⋯ (or the row) first, so the sheet returns it there when it closes.
  const openAfterClose = (open: () => void) => {
    handoff.current = () => {
      if (anchored) anchored.onClose();
      else trigger.current?.focus();
      open();
    };
  };

  // The menu's first group (design §5.2): Configure, then New session….
  const head: ReactElement[] = [];
  if (canConfigure)
    head.push(
      <AdaptiveMenuItem key="configure" asChild>
        <Link to="/agents/$ref/config" params={{ ref: configureRef }}>
          {configureHandle ? `Configure @${configureHandle}` : "Configure"}
        </Link>
      </AdaptiveMenuItem>,
    );
  if (live && agent.sessions && parentHandle !== undefined)
    head.push(
      <AdaptiveMenuItem
        key="new-session"
        opensOverlay
        disabled={agent.sessions === "unavailable"}
        onSelect={() =>
          openAfterClose(() =>
            openSheet({
              kind: "new-session",
              sourceRef: agentRef,
              sourceHandle: agent.handle,
              parentRef: agent.session?.parentRef ?? agentRef,
              parentHandle,
            }),
          )
        }
      >
        {/* The reason goes under the label, never beside it: on a phone's sheet a row beside it would squeeze
                    the label into a column of its own. The space between them is for the accessible name only. */}
        <span className="flex min-w-0 flex-col">
          <span className="whitespace-nowrap">{NEW_SESSION_ITEM}</span>
          {agent.sessions === "unavailable" && (
            <>
              {" "}
              <span data-menu-reason="" className="text-[0.8125rem] text-muted-foreground">
                {UNAVAILABLE_REASON}
              </span>
            </>
          )}
        </span>
      </AdaptiveMenuItem>,
    );
  // The Sessions page belongs to a main and its sessions, so a session's item goes to its main's page. Offered on a live
  // agent the server drew `sessions` for (a main, or a session of one), which is a Chief of Staff, a spawned or an ended agent never.
  if (live && agent.sessions !== undefined)
    head.push(
      <AdaptiveMenuItem key="sessions" asChild>
        <Link to="/agents/$ref/sessions" params={{ ref: configureRef }}>
          {SESSIONS_ITEM}
        </Link>
      </AdaptiveMenuItem>,
    );
  const create: ReactElement[] = live
    ? [
        <AdaptiveMenuItem
          key="new-task"
          opensOverlay
          {...newTaskIntent}
          onSelect={() => openAfterClose(() => openSheet({ kind: "new-task", assignee: agentRef }))}
        >
          New task
        </AdaptiveMenuItem>,
        <AdaptiveMenuItem
          key="new-schedule"
          opensOverlay
          {...newScheduleIntent}
          onSelect={() =>
            openAfterClose(() => openSheet({ kind: "new-schedule", target: agentRef }))
          }
        >
          New schedule
        </AdaptiveMenuItem>,
        // Only a persistent agent can manage (a spawned one reports to nobody); a Chief of Staff manages no agents; a
        // session is one level deep, so it can't have a persistent report (the server refuses it too).
        ...(spawned || agent.chiefOfStaff || agent.kind === "session"
          ? []
          : [
              <AdaptiveMenuItem
                key="new-report"
                opensOverlay
                {...newAgentIntent}
                onSelect={() =>
                  openAfterClose(() => openSheet({ kind: "new-agent", manager: agentRef }))
                }
              >
                New report
              </AdaptiveMenuItem>,
            ]),
      ]
    : [];
  const views: ReactElement[] = [];
  if (context === "sidebar")
    views.push(
      <AdaptiveMenuItem key="open" asChild>
        <Link to="/agents/$ref/session" params={{ ref: agentRef }}>
          Open session
        </Link>
      </AdaptiveMenuItem>,
    );
  views.push(
    <AdaptiveMenuItem key="usage" asChild>
      <Link to="/agents/$ref/usage" params={{ ref: agentRef }}>
        Usage
      </Link>
    </AdaptiveMenuItem>,
    <AdaptiveMenuItem key="files" asChild>
      <Link to="/agents/$ref/files/$" params={{ ref: agentRef, _splat: "" }}>
        Files
      </Link>
    </AdaptiveMenuItem>,
    <AdaptiveMenuItem key="tasks" asChild>
      <Link to="/tasks" search={{ assignee: agentRef }}>
        Open tasks
      </Link>
    </AdaptiveMenuItem>,
  );
  if (session)
    views.push(
      <AdaptiveMenuItem
        key="details"
        opensOverlay={detailsTakeFocus}
        onSelect={() => {
          if (!detailsTakeFocus) return onOpenDetails?.();
          handoff.current = () => onOpenDetails?.();
        }}
      >
        Agent details
        <AdaptiveMenuShortcut>
          <Kbd keys={["]"]} />
        </AdaptiveMenuShortcut>
      </AdaptiveMenuItem>,
    );
  if (canCompact)
    views.push(
      <AdaptiveMenuItem
        key="compact"
        opensOverlay
        onSelect={() => {
          handoff.current = () => setCompactOpen(true);
        }}
      >
        Compact…
      </AdaptiveMenuItem>,
    );
  if (canStopCrons)
    views.push(
      <AdaptiveMenuItem
        key="stop-crons"
        opensOverlay
        onSelect={() => {
          // The confirmation places focus and returns it to ⋯ itself: the menu's close leaves it be.
          handoff.current = () => {};
          stop.openConfirm(trigger);
        }}
      >
        Stop crons…
      </AdaptiveMenuItem>,
    );
  if (canRestart)
    views.push(
      <AdaptiveMenuItem
        key="restart"
        disabled={restartHold !== undefined}
        onSelect={() => void restartAgentNow(agent, qc)}
      >
        Restart now
        {restartHold && <span className="text-muted-foreground"> · {restartHold}</span>}
      </AdaptiveMenuItem>,
    );
  const lifecycle: ReactElement[] = [];
  if (canArchive)
    lifecycle.push(
      <AdaptiveMenuItem
        key="archive"
        variant="destructive"
        onSelect={() => void archiveAgent(agent, qc, { onChanged: onLifecycle })}
      >
        Archive…
      </AdaptiveMenuItem>,
    );
  if (canEndSession)
    lifecycle.push(
      <AdaptiveMenuItem
        key="end-session"
        variant="destructive"
        onSelect={() => void endSession(agent, qc, { onChanged: onLifecycle })}
      >
        {END_SESSION_LABEL}
      </AdaptiveMenuItem>,
    );
  if (canRestore)
    lifecycle.push(
      <AdaptiveMenuItem
        key="restore"
        disabled={held}
        onSelect={() => void restoreAgent(agent, qc, { onChanged: onLifecycle })}
      >
        {held ? (
          <span className="flex min-w-0 flex-col">
            <span>Restore</span>{" "}
            <span data-menu-reason="" className="text-[0.8125rem] text-muted-foreground">
              {heldBy !== undefined
                ? ENDED_NOTICE.restoreFirst(heldBy)
                : "Restore its parent first."}
            </span>
          </span>
        ) : (
          "Restore"
        )}
      </AdaptiveMenuItem>,
    );
  if (canDeleteSession)
    lifecycle.push(
      <AdaptiveMenuItem
        key="delete-session"
        variant="destructive"
        opensOverlay
        onSelect={() => openAfterClose(() => showDeleteConfirm(agent, { onDeleted: onLifecycle }))}
      >
        {DELETE_SESSION.item}
      </AdaptiveMenuItem>,
    );
  if (canTerminate)
    lifecycle.push(
      <AdaptiveMenuItem
        key="terminate"
        variant="destructive"
        opensOverlay
        onSelect={() => {
          handoff.current = () => {}; // as Stop crons…: the confirmation owns focus
          setTerminateOpen(true);
        }}
      >
        Terminate…
      </AdaptiveMenuItem>,
    );
  const nav: ReactElement[] = [];
  if (viewSwitch)
    for (const target of otherViews(viewSwitch))
      nav.push(
        <AdaptiveMenuItem key={target.to} asChild>
          <Link to={target.to} params={{ ref: agentRef }}>
            {target.opens}
          </Link>
        </AdaptiveMenuItem>,
      );
  const groups = [head, nav, create, views, lifecycle].filter((g) => g.length > 0);

  // The row's box, measured when the menu opens and kept through the close, so the menu stays
  // over its row while it fades out (the page is scroll-locked while it is open).
  const [rect, setRect] = useState<{ top: number; left: number; width: number; height: number }>();
  const open = anchored?.open;
  const anchorEl = anchored?.anchor;
  useLayoutEffect(() => {
    if (!open || !anchorEl) return;
    const { top, left, width, height } = anchorEl.getBoundingClientRect();
    setRect({ top, left, width, height });
  }, [open, anchorEl]);
  return (
    <>
      <AdaptiveMenu
        open={anchored?.open}
        onOpenChange={anchored?.onOpenChange}
        title={displayLabel(agent)}
        anchor={anchored?.point}
      >
        <AdaptiveMenuTrigger asChild>
          {anchored ? (
            // A stand-in for the row: fixed over it, invisible and out of the way of pointers.
            <span
              aria-hidden="true"
              data-menu-stand-in=""
              className="pointer-events-none fixed"
              style={
                rect
                  ? { top: rect.top, left: rect.left, width: rect.width, height: rect.height }
                  : undefined
              }
            />
          ) : (
            <Button
              ref={trigger}
              variant="ghost"
              size="icon-sm"
              aria-label={`Actions for ${displayLabel(agent)}`}
              className={cn(triggerClassName)}
            >
              <MoreHorizontal aria-hidden="true" />
            </Button>
          )}
        </AdaptiveMenuTrigger>
        <AdaptiveMenuContent
          align={anchored?.point ? "start" : "end"}
          // Compact… opens a popover anchored on the ⋯ button, and Agent details may open a sheet:
          // focus belongs to them, not back here.
          onCloseAutoFocus={(e) => {
            const next = handoff.current;
            if (next) {
              e.preventDefault();
              handoff.current = null;
              next();
              return;
            }
            if (anchored) {
              e.preventDefault();
              anchored.onClose();
            }
          }}
        >
          {groups.flatMap((g, i) =>
            i === 0 ? g : [<AdaptiveMenuSeparator key={`sep-${g[0]?.key}`} />, ...g],
          )}
        </AdaptiveMenuContent>
      </AdaptiveMenu>
      {canCompact && (
        <CompactPopover
          agentRef={agentRef}
          open={compactOpen}
          onOpenChange={setCompactOpen}
          anchor={trigger}
        />
      )}
      {spawned && session && (
        <TerminateButton
          agent={agent}
          onStart={onTerminateStart}
          onTerminated={onTerminated}
          open={terminateOpen}
          onOpenChange={setTerminateOpen}
          returnFocusTo={trigger}
        />
      )}
    </>
  );
}
