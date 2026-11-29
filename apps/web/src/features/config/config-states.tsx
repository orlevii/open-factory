import type { AgentConfigResponse, AgentSummary, ReportsTo } from "@open-factory/shared";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { restartAgentNow, restoreAgent, useRestartPending } from "@/features/agents/lifecycle";
import { usePrincipal } from "@/features/principals/use-principal";
import { instantOnKeyboard } from "@/features/session/quiet-line";
import {
  CONFIG_PAGE_COPY,
  CONFIG_PAGE_MSG,
  renamedLine,
  SPAWNED_LINE,
  terminatedLine,
  undoRenameLabel,
} from "./messages";

const LINK =
  "text-foreground underline underline-offset-4 decoration-muted-foreground hover:decoration-ring";

/** The status region's rename line after a save that renamed the agent (spec §13.3a), with its Undo. */
export type RenameStatus = {
  from: string;
  to: string;
  /** Undo is in flight. */
  pending: boolean;
  /** Undo's failure ("Handle taken."), shown on the line. */
  error?: string;
};

/**
 * The status region under the header (spec §13.3, §13.3a), in the note-slot style: one polite live region holding the
 * rename line ("@dev is now @builder · Undo") after a save that renamed the agent, then the restart state:
 * "Restarting when idle." after a factory write (passive), "Changes apply at next start" with Restart after a hand
 * edit on the host. An archived agent's page reads "Unarchive to change it" there, with Unarchive (spec §13.3a). The
 * region is always mounted and changes only with its lines, so each is announced once. Restart, Unarchive and "What
 * changed" are its siblings, never inside.
 */
export function ConfigStatusLine({
  agent,
  status,
  changes,
  rename,
  onUndo,
  archived,
}: {
  agent: Pick<AgentSummary, "ref" | "handle">;
  status: AgentConfigResponse["status"];
  changes: readonly string[];
  rename?: RenameStatus | null;
  onUndo?: () => void;
  archived?: boolean;
}) {
  // Unarchive's failure, on its own line in the region.
  const [unarchiveError, setUnarchiveError] = useState<string>();
  const restartLine =
    status === "restarting"
      ? CONFIG_PAGE_MSG.restartingWhenIdle
      : status === "next_start"
        ? CONFIG_PAGE_COPY.nextStart
        : null;
  return (
    // The region is always a child, so `empty:` never matches: the row hides while the region is empty.
    <div className="flex min-h-7 flex-wrap items-center gap-x-2 has-[[data-slot=config-status]:empty]:hidden">
      <div
        role="status"
        data-slot="config-status"
        className="grid gap-1 text-[0.8125rem] leading-[1.125rem] text-muted-foreground"
      >
        {archived ? <p className="text-foreground">{CONFIG_PAGE_COPY.unarchiveToChange}</p> : null}
        {archived && unarchiveError ? <p className="text-destructive">{unarchiveError}</p> : null}
        {rename ? <RenameLine rename={rename} onUndo={onUndo} /> : null}
        {restartLine ? <p>{restartLine}</p> : null}
      </div>
      {archived ? <UnarchiveButton agent={agent} onError={setUnarchiveError} /> : null}
      {status === "next_start" ? <RestartButton agent={agent} /> : null}
      {status && changes.length > 0 ? <WhatChanged changes={changes} /> : null}
    </div>
  );
}

/** "@dev is now @builder · Undo", and Undo's failure after it. */
function RenameLine({ rename, onUndo }: { rename: RenameStatus; onUndo?: () => void }) {
  return (
    <p
      data-slot="rename-line"
      className="flex flex-wrap items-center gap-x-1 [overflow-wrap:anywhere]"
    >
      <span className="text-foreground">{renamedLine(rename.from, rename.to)}</span>
      <span aria-hidden="true">·</span>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        aria-label={undoRenameLabel(rename.to)}
        aria-disabled={rename.pending || undefined}
        onClick={() => {
          if (!rename.pending) onUndo?.();
        }}
      >
        {CONFIG_PAGE_COPY.undo}
      </Button>
      {rename.error ? <span className="text-destructive">{rename.error}</span> : null}
    </p>
  );
}

/** "▸ What changed": a disclosure whose list takes the row below the status line. Closed by default. */
function WhatChanged({ changes }: { changes: readonly string[] }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        aria-expanded={open}
        aria-controls={listId}
        onClick={(e) => {
          instantOnKeyboard(e);
          setOpen((o) => !o);
        }}
      >
        <ChevronRight
          aria-hidden="true"
          data-open={open || undefined}
          className="size-3.5 text-muted-foreground transition-transform duration-150 ease-(--ease-out) data-open:rotate-90 motion-reduce:transition-none"
        />
        {CONFIG_PAGE_COPY.whatChanged}
      </Button>
      <ul
        id={listId}
        hidden={!open}
        className="basis-full border-l border-border pl-3 text-[0.8125rem] leading-[1.125rem] text-muted-foreground [overflow-wrap:anywhere]"
      >
        {changes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
    </>
  );
}

/** The status line's Restart: the agent's Restart now (its latch, lost-work confirm and toast). */
function RestartButton({ agent }: { agent: Pick<AgentSummary, "ref" | "handle"> }) {
  const qc = useQueryClient();
  const pending = useRestartPending(agent.ref);
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      aria-disabled={pending || undefined}
      onClick={() => {
        if (!pending) void restartAgentNow(agent, qc);
      }}
    >
      {pending ? CONFIG_PAGE_COPY.restarting : CONFIG_PAGE_COPY.restart}
    </Button>
  );
}

/**
 * The status line's Unarchive: the agent's restore, inline (no toast, this page shows the outcome). Success refetches
 * the agent, and the page turns editable; a failure goes to `onError`.
 */
function UnarchiveButton({
  agent,
  onError,
}: {
  agent: Pick<AgentSummary, "ref" | "handle">;
  onError: (text: string | undefined) => void;
}) {
  const qc = useQueryClient();
  const [pending, setPending] = useState(false);
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      aria-disabled={pending || undefined}
      onClick={async () => {
        if (pending) return;
        setPending(true);
        onError(undefined);
        const failed = await restoreAgent(agent, qc, { inline: true });
        setPending(false);
        onError(failed);
      }}
    >
      {pending ? CONFIG_PAGE_COPY.unarchiving : CONFIG_PAGE_COPY.unarchive}
    </Button>
  );
}

/**
 * A spawned agent's read-only line (spec §13.3a): "Spawned by @cto from profile designer. Its settings are fixed." The
 * spawner is named by its ref through the principals lookup, so a renamed or terminated spawner reads as it is now.
 */
export function SpawnedNote({ spawner, profile }: { spawner: ReportsTo; profile: string | null }) {
  const handle = usePrincipal(spawner.ref).principal?.handle ?? spawner.handle;
  return (
    <p className="text-sm leading-5 [overflow-wrap:anywhere]">
      {SPAWNED_LINE.lead}{" "}
      <Link to="/agents/$ref/chat" params={{ ref: spawner.ref }} className={LINK}>
        @{handle}
      </Link>
      {profile ? SPAWNED_LINE.fromProfile(profile) : "."} {SPAWNED_LINE.fixed}
    </p>
  );
}

/** A terminated agent's page (spec §13.3a): no form and no tabs, only the line and a link to the session, which stays. */
export function TerminatedNote({ agentRef, handle }: { agentRef: string; handle: string }) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm leading-5 [overflow-wrap:anywhere]">
      <span>{terminatedLine(handle)}</span>
      <Link to="/agents/$ref/session" params={{ ref: agentRef }} className={LINK}>
        {CONFIG_PAGE_COPY.openSession}
      </Link>
    </p>
  );
}
