import type { AgentConfigResponse, AgentSummary } from "@open-factory/shared";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Archive } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { restartAgentNow, useRestartPending } from "@/features/agents/lifecycle";
import { archivedLine, CONFIG_PAGE_COPY, CONFIG_PAGE_MSG } from "./messages";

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

/**
 * The status line under the header (spec §13.3), in the note-slot style: "Restarting when idle." after a factory write
 * (passive), "Changes apply at next start" with Restart after a hand edit on the host. The line is always mounted and
 * changes only with the status, so a polite region announces each status once; Restart is its sibling, never inside.
 */
export function ConfigStatusLine({
  agent,
  status,
}: {
  agent: Pick<AgentSummary, "ref" | "handle">;
  status: AgentConfigResponse["status"];
}) {
  return (
    <div className="flex min-h-7 flex-wrap items-center gap-x-2 empty:hidden">
      <p
        role="status"
        data-slot="config-status"
        className="text-[0.8125rem] leading-[1.125rem] text-muted-foreground"
      >
        {status === "restarting"
          ? CONFIG_PAGE_MSG.restartingWhenIdle
          : status === "next_start"
            ? CONFIG_PAGE_COPY.nextStart
            : null}
      </p>
      {status === "next_start" ? <RestartButton agent={agent} /> : null}
    </div>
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
