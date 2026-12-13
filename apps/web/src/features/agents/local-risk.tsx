import { useQuery } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { useId } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { harnessesQueryOptions } from "@/features/settings/api";

/**
 * What choosing Local says when the harness has a `localRisk` (spec §17.1a), by the harness label. The paragraph and
 * the announcement are the same wherever the choice is made; the checkbox label and the submit error name the act.
 */
export const localRiskCopy = (label: string) => ({
  paragraph: `${label} will run directly on this machine with full access. It has no approval prompts and no sandbox. Forbidden commands are a guard against mistakes, not a boundary. Choose Docker unless you trust everything this agent will read and run.`,
  /** Create and Configure. */
  checkbox:
    "I understand this agent can read and change anything on this machine that the user running Brownie can.",
  /** The profile editor: the profile's agents, not this one. */
  profileCheckbox:
    "I understand agents from this profile can read and change anything on this machine that the user running Brownie can.",
  /** Configure: saving the switch on an agent. */
  switchError: (handle: string) =>
    `Confirm that you understand before switching @${handle} to the local runtime.`,
  /** The profile editor's save. */
  profileError: `Confirm that you understand before saving a local ${label} profile.`,
  /** Create. */
  createError: `Confirm that you understand before creating a local ${label} agent.`,
  announce: "Local runtime needs your confirmation below.",
});

/**
 * The inline risk block under the Runtime control: behind a 1px left rule, no box, no modal. One paragraph and one real
 * checkbox (40px target on touch, a freely wrapping label). Its error is the Runtime row's note line, not shown here;
 * `invalid` flags the box's edge and `describedBy` names that note.
 */
export function LocalRiskBlock({
  label,
  checked,
  onChange,
  invalid,
  describedBy,
  variant = "agent",
}: {
  label: string;
  /** The profile editor's checkbox names the profile's agents. */
  variant?: "agent" | "profile";
  checked: boolean;
  onChange(v: boolean): void;
  invalid?: boolean;
  describedBy?: string;
}) {
  const id = `field-ack-${useId()}`;
  const copy = localRiskCopy(label);
  return (
    <div data-local-risk="" className="mt-1 grid min-w-0 gap-2 border-l border-border pl-3">
      <p className="text-[0.8125rem] leading-[1.125rem] [overflow-wrap:anywhere]">
        {copy.paragraph}
      </p>
      <div className="flex min-h-7 items-start gap-2 pointer-coarse:min-h-10 pointer-coarse:items-center">
        <Checkbox
          id={id}
          checked={checked}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          onCheckedChange={(c) => onChange(c === true)}
          className="mt-0.5 pointer-coarse:mt-0"
        />
        <label htmlFor={id} className="text-[0.8125rem] leading-[1.125rem]">
          {variant === "profile" ? copy.profileCheckbox : copy.checkbox}
        </label>
      </div>
    </div>
  );
}

/**
 * The persistent badge of a local run that widens what an agent can touch (spec §17.1a): plain Geist, a warning icon
 * (accessible name "Warning") and words, never colour alone and not crimson: it is a standing fact, not an error.
 */
export function LocalFullAccessBadge({ inline }: { inline?: boolean } = {}) {
  const icon = (
    <TriangleAlert role="img" aria-label="Warning" className="size-3.5 shrink-0 text-warning" />
  );
  // In a subtitle that already names the harness, the runtime reads first: "Codex · Local ⚠ full access".
  if (inline)
    return <span className="inline-flex items-center gap-1">Local {icon} full access</span>;
  return (
    <span className="inline-flex items-center gap-1 text-[0.8125rem]">
      {icon}
      Local · full access
    </span>
  );
}

/**
 * The harness a local run widens access for (spec §17.1a): its label when the server says this harness's Local runtime
 * carries a `localRisk` and the runtime is local, else undefined. Read from the harness list, never from an id.
 */
export function useLocalRiskLabel(
  harness: string | null | undefined,
  runtime: string | null | undefined,
): string | undefined {
  const list = useQuery(harnessesQueryOptions).data;
  if (runtime !== "local") return undefined;
  const meta = list?.find((h) => h.id === harness);
  return meta?.localRisk ? meta.label : undefined;
}

/**
 * Whether a profile runs locally on a harness whose Local runtime widens access (spec §17.1a): read from the harness
 * list, like `useLocalRiskLabel`, so the Profiles list and the pickers mark the same profiles.
 */
export function useFullAccess(): (p: {
  harness?: string | undefined;
  runtime?: string | undefined;
}) => boolean {
  const list = useQuery(harnessesQueryOptions).data;
  return (p) =>
    p.runtime === "local" && Boolean(list?.some((h) => h.id === p.harness && h.localRisk));
}
