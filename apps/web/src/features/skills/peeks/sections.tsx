import { ApiError } from "@open-factory/shared";
import { Link } from "@tanstack/react-router";
import { Copy } from "lucide-react";
import type { ReactNode } from "react";
import { CopyFailed, CopyIcon, useCopy } from "@/components/copy-feedback";
import { Elapsed } from "@/components/elapsed";
import { InlineOutcome } from "@/components/inline-outcome";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AgentHandleLink } from "@/features/agents/agent-handle-link";
import { chiefsOfStaffOf } from "@/features/principals/hidden-carriers";
import { LINK } from "../helpers";

/** A peek section: separated from the one above by a rule and spacing, never a card. `action` sits in the label row. */
export function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="border-t border-border pt-4 first:border-t-0 first:pt-0">
      <div className="mb-2 flex min-h-6 items-center justify-between gap-2">
        <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** The pin as a copy button: the short sha, the full commit copied and carried in the tooltip and the accessible name. */
export function PinButton({ sha }: { sha: string }) {
  const { state, instant, copy } = useCopy();
  return (
    <span className="inline-flex items-center gap-1">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="xs"
            aria-label={`${state === "copied" ? "Copied" : "Copy commit"} ${sha}`}
            onClick={(e) => void copy(sha, e.detail === 0)}
            className="font-mono"
          >
            {sha.slice(0, 7)}
            <CopyIcon
              state={state}
              instant={instant}
              idle={<Copy aria-hidden="true" className="size-3" />}
            />
          </Button>
        </TooltipTrigger>
        <TooltipContent className="font-mono">{sha}</TooltipContent>
      </Tooltip>
      {state === "failed" && <CopyFailed />}
    </span>
  );
}

/** `n` static rows at a real row's height, so a section doesn't jump when its content arrives. */
export function SkeletonRows({ n }: { n: number }) {
  return (
    <div aria-hidden="true" className="space-y-2">
      {Array.from({ length: n }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
        <Skeleton key={i} className="h-5 w-full" />
      ))}
    </div>
  );
}

/** "kit github, profile dev, @ana and 2 more": at most three named, each a link to its page (where the fix is made). */
function UsersLine({
  kits,
  profiles,
  agents,
  labels,
}: {
  kits: string[];
  profiles: string[];
  agents: string[];
  /** Users the viewer can't see (another human's Chief of Staff), by their owners' labels: plain text (vis §8). */
  labels: string[];
}) {
  const all = [
    ...kits.map((k) => ({
      id: `k:${k}`,
      node: (
        <span>
          kit{" "}
          <Link to="/kits/$name" params={{ name: k }} className={LINK}>
            {k}
          </Link>
        </span>
      ),
    })),
    ...profiles.map((p) => ({ id: `p:${p}`, node: <ProfileLink name={p} /> })),
    ...agents.map((a) => ({
      id: `a:${a}`,
      node: (
        <AgentHandleLink handle={a} to="/agents/$ref" className={LINK}>
          @{a}
        </AgentHandleLink>
      ),
    })),
    ...labels.map((l) => ({ id: `l:${l}`, node: <span>{l}</span> })),
  ];
  const named = all.slice(0, 3);
  return (
    <>
      {named.map((u, i) => (
        <span key={u.id}>
          {i > 0 && ", "}
          {u.node}
        </span>
      ))}
      {all.length > 3 && ` and ${all.length - 3} more`}
    </>
  );
}

function ProfileLink({ name }: { name: string }) {
  return (
    <span>
      profile{" "}
      <Link to="/profiles/$name" params={{ name }} className={LINK}>
        {name}
      </Link>
    </span>
  );
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

/** An action's failure as one line: a refusal for users names them as links, anything else is the server's sentence. */
export function failure(err: unknown, fallback: string): ReactNode {
  if (!(err instanceof ApiError)) return fallback;
  const kits = strings(err.body.kits);
  const profiles = strings(err.body.profiles);
  const agents = strings(err.body.agents);
  const skills = strings(err.body.skills);
  const labels = chiefsOfStaffOf(err.body);
  if (err.code === "in_use")
    return (
      <>
        Used by <UsersLine kits={kits} profiles={profiles} agents={agents} labels={labels} />.
      </>
    );
  if (err.code === "update_drops_used")
    return (
      <>
        Update would remove {skills.length === 1 ? "skill" : "skills"} {skills.join(", ")}, used by{" "}
        <UsersLine kits={kits} profiles={profiles} agents={agents} labels={labels} />.
      </>
    );
  return err.message;
}

export type Line = { tone: "success" | "error"; node: React.ReactNode } | undefined;

/** One inline outcome line (both live regions stay mounted so it is announced when it appears). */
export function Outcome({ line }: { line: Line }) {
  return <InlineOutcome tone={line?.tone}>{line?.node}</InlineOutcome>;
}

/** The pending label of a running action: a spinner, and the elapsed time after 10 s. */
export function Pending({ label, since }: { label: string; since: number }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Spinner size="text" />
      {label}
      <span aria-hidden="true">
        <Elapsed since={new Date(since).toISOString()} hideUnderMs={10_000} />
      </span>
    </span>
  );
}
