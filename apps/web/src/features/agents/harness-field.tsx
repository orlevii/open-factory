import type { HarnessId } from "@open-factory/shared";
import { cn } from "cn";
import { RadioGroup } from "radix-ui";
import { useId } from "react";
import { ReadOnlyLine } from "@/components/read-only-line";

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
}: {
  value: HarnessId | undefined;
  onChange(id: HarnessId): void;
  harnesses: readonly Option[];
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
        value={value ?? ""}
        onValueChange={(v) => {
          const next = harnesses.find((h) => h.id === v);
          if (next) onChange(next.id);
        }}
        className="inline-flex max-w-full flex-wrap gap-0.5 rounded-lg bg-muted p-0.5 dark:bg-background"
      >
        {harnesses.map((h) => (
          <RadioGroup.Item
            key={h.id}
            value={h.id}
            className={cn(
              "flex min-h-8 min-w-0 items-center justify-center rounded-md border border-transparent px-2.5 py-1 text-sm text-muted-foreground transition-[background-color,color,border-color] duration-150 ease-(--ease-out) [overflow-wrap:anywhere] hover:text-foreground pointer-coarse:min-h-10",
              "data-[state=checked]:border-border data-[state=checked]:bg-card data-[state=checked]:text-foreground dark:data-[state=checked]:bg-accent",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            )}
          >
            {h.label}
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>
    </div>
  );
}
