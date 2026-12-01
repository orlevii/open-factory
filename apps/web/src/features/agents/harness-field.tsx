import type { HarnessId } from "@open-factory/shared";
import { cn } from "cn";
import { RadioGroup } from "radix-ui";
import { useId } from "react";
import { ReadOnlyLine } from "@/components/read-only-line";
import { SEGMENT_TRACK_WRAP, SEGMENT_WRAP } from "@/components/ui/segmented-control";

type Option = { id: HarnessId; label: string };

/**
 * The harness (spec §17.1): a radiogroup of the installed harnesses (roving tabindex, arrows move and select), first in
 * the form because it scopes everything below. One installed harness is no choice: the read-only line
 * "Harness · Claude Code" (§17.0). The label is plain muted Geist, never a logo or a hue.
 */
export function HarnessField({
  value,
  onChange,
  harnesses,
  disabled,
  describedBy,
}: {
  value: HarnessId | undefined;
  onChange(id: HarnessId): void;
  harnesses: readonly Option[];
  /** Locked (e.g. while a sign-in is in progress); `describedBy` names the note that says why. */
  disabled?: boolean;
  describedBy?: string;
}) {
  const legend = useId();
  const [only] = harnesses;
  if (harnesses.length === 0) return null;
  if (harnesses.length === 1 && only)
    return <ReadOnlyLine label="Harness">{only.label}</ReadOnlyLine>;
  return (
    <div data-field="" className="grid min-w-0 gap-1.5">
      <p id={legend} className="text-[0.8125rem] leading-none font-medium">
        Harness
      </p>
      <RadioGroup.Root
        id="field-harness"
        aria-labelledby={legend}
        aria-describedby={describedBy}
        disabled={disabled}
        value={value ?? ""}
        onValueChange={(v) => {
          const next = harnesses.find((h) => h.id === v);
          if (next) onChange(next.id);
        }}
        className={SEGMENT_TRACK_WRAP}
      >
        {harnesses.map((h) => (
          <RadioGroup.Item
            key={h.id}
            value={h.id}
            className={cn(
              SEGMENT_WRAP,
              "disabled:cursor-not-allowed",
              "data-[state=checked]:border-border data-[state=checked]:bg-card data-[state=checked]:text-foreground dark:data-[state=checked]:bg-accent",
            )}
          >
            {h.label}
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>
    </div>
  );
}
