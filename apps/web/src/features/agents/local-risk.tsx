import { useId } from "react";
import { Checkbox } from "@/components/ui/checkbox";

/**
 * What choosing Local says when the harness has a `localRisk` (spec §17.1a), by the harness label. The paragraph and
 * the announcement are the same wherever the choice is made; the checkbox label and the submit error name the act.
 */
export const localRiskCopy = (label: string) => ({
  paragraph: `${label} will run directly on this machine with full access. It has no approval prompts and no sandbox. Forbidden commands are a guard against mistakes, not a boundary. Choose Docker unless you trust everything this agent will read and run.`,
  /** Create and Configure. */
  checkbox:
    "I understand this agent can read and change anything on this machine that the factory's user can.",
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
}: {
  label: string;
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
          {copy.checkbox}
        </label>
      </div>
    </div>
  );
}
