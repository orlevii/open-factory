import type { AgentConfigResponse, AgentSummary } from "@open-factory/shared";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Archive, ChevronRight } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { restartAgentNow, useRestartPending } from "@/features/agents/lifecycle";
import { instantOnKeyboard } from "@/features/session/quiet-line";
import {
  archivedLine,
  CONFIG_PAGE_COPY,
  CONFIG_PAGE_MSG,
  renamedLine,
  undoRenameLabel,
} from "./messages";

const LINK =
  "text-foreground underline underline-offset-4 decoration-muted-foreground hover:decoration-ring";

/** A persistent block above the form: a plate with a rule, its icon, a line and its actions. */
function Block({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-border bg-card p-3 text-sm leading-5 [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0">
      {icon}
      <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-1 [overflow-wrap:anywhere]">
        {children}
      </div>
    </div>
  );
}

/** "@ana is archived. Changes apply when it's restored." The form stays editable. */
export function ArchivedBlock({ handle }: { handle: string }) {
  return (
    <Block icon={<Archive aria-hidden="true" className="text-muted-foreground" />}>
      <p>{archivedLine(handle)}</p>
    </Block>
  );
}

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
 * edit on the host. The region is always mounted and changes only with its lines, so each is announced once. Restart
 * and "What changed" are its siblings, never inside.
 */
export function ConfigStatusLine({
  agent,
  status,
  changes,
  rename,
  onUndo,
}: {
  agent: Pick<AgentSummary, "ref" | "handle">;
  status: AgentConfigResponse["status"];
  changes: readonly string[];
  rename?: RenameStatus | null;
  onUndo?: () => void;
}) {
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
        {rename ? <RenameLine rename={rename} onUndo={onUndo} /> : null}
        {restartLine ? <p>{restartLine}</p> : null}
      </div>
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

/** A spawned agent's configuration is read-only (spec §13.3): its spawner's limits apply on top. */
export function SpawnedNote({ agent }: { agent: AgentSummary }) {
  const spawner = agent.reportsTo.kind === "agent" ? agent.reportsTo : null;
  return (
    <p className="text-sm leading-5">
      {CONFIG_PAGE_COPY.spawnedLead}
      {spawner ? (
        <>
          {" "}
          <Link to="/agents/$ref/chat" params={{ ref: spawner.ref }} className={LINK}>
            @{spawner.handle}
          </Link>
          {CONFIG_PAGE_COPY.spawnedLimits}
        </>
      ) : null}
    </p>
  );
}
