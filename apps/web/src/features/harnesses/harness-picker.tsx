import { HARNESSES, type HarnessId } from "@open-factory/shared";
import { cn } from "cn";
import { RadioGroup } from "radix-ui";
import { createContext, type ReactNode, use, useId } from "react";
import { HarnessLogo } from "@/components/harness-logo";
import { ReadOnlyLine } from "@/components/read-only-line";
import type { HarnessOption } from "@/features/harnesses/use-harness-options";

type PickerState = {
  value: HarnessId | undefined;
  onChange(id: HarnessId): void;
  options: readonly HarnessOption[];
  /** The profile that fixes the harness; every card is disabled and the note says why. */
  lockedBy?: string;
  /** The id of the lock note, for the radiogroup's description. */
  lockNoteId: string;
  /** Locked by the form (not by a profile): every card is disabled. */
  disabled?: boolean;
  /** The note that says why the form is locked, for the radiogroup's description. */
  describedBy?: string;
};

const PickerContext = createContext<PickerState | null>(null);

function usePicker(): PickerState {
  const state = use(PickerContext);
  if (!state) throw new Error("HarnessPicker.Cards must render inside HarnessPicker.");
  return state;
}

function statusNote(o: HarnessOption): string {
  if (o.status === "not-installed") return "Not installed";
  if (o.status === "signed-out") return "Not signed in";
  return `${o.credentialCount} credential${o.credentialCount === 1 ? "" : "s"}`;
}

/** One choice card: the mark, the name and a muted status line. Its name and status are its accessible name and description. */
function HarnessCard({ option }: { option: HarnessOption }) {
  const nameId = useId();
  const noteId = useId();
  return (
    <RadioGroup.Item
      value={option.id}
      disabled={option.status === "not-installed"}
      aria-labelledby={nameId}
      aria-describedby={noteId}
      className={cn(
        "flex min-h-10 min-w-0 items-center gap-2.5 rounded-lg border border-transparent px-3 py-2 text-left text-muted-foreground transition-colors duration-150",
        "hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        "disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:text-muted-foreground",
        "data-[state=checked]:border-border data-[state=checked]:bg-card data-[state=checked]:text-foreground dark:data-[state=checked]:bg-accent",
      )}
    >
      <HarnessLogo id={option.id} className="shrink-0" />
      <span className="grid min-w-0">
        <span id={nameId} className="text-sm leading-5 font-medium text-foreground">
          {option.label}
        </span>
        <span id={noteId} className="text-xs leading-4 text-muted-foreground">
          {statusNote(option)}
        </span>
      </span>
    </RadioGroup.Item>
  );
}

/** Several harnesses: a radiogroup of cards, arrows move and select. Reads the picker's context. */
function HarnessCards() {
  const { value, onChange, options, lockedBy, lockNoteId, disabled, describedBy } = usePicker();
  const legend = useId();
  return (
    <div className="grid min-w-0 gap-1.5">
      <p id={legend} className="text-[0.8125rem] leading-none font-medium">
        Harness
      </p>
      <RadioGroup.Root
        id="field-harness"
        aria-labelledby={legend}
        aria-describedby={lockedBy ? lockNoteId : describedBy}
        disabled={Boolean(lockedBy) || disabled}
        value={value ?? ""}
        onValueChange={(v) => {
          const next = options.find((o) => o.id === v);
          if (next && next.status !== "not-installed") onChange(next.id);
        }}
        className="grid grid-cols-2 gap-2 max-[22rem]:grid-cols-1"
      >
        {options.map((o) => (
          <HarnessCard key={o.id} option={o} />
        ))}
      </RadioGroup.Root>
      {lockedBy ? (
        <p id={lockNoteId} className="text-sm text-muted-foreground">
          {`Set by profile ${lockedBy}. Choose Blank to change.`}
        </p>
      ) : null}
    </div>
  );
}

/** One harness that can't be changed: "Harness · [mark] Claude Code", read-only. */
function HarnessLine({ id }: { id: HarnessId }) {
  return (
    <ReadOnlyLine label="Harness">
      <HarnessLogo id={id} className="mr-1.5 inline-block align-text-bottom" />
      {HARNESSES[id].label}
    </ReadOnlyLine>
  );
}

/**
 * The harness choice shared by every form that picks one. A single harness on this factory is the read-only line,
 * with nothing to choose; otherwise it is a radiogroup of cards, one per known harness, each with its credential
 * status. `children` sits under the picker for its switch note or inline error.
 */
export function HarnessPicker({
  value,
  onChange,
  options,
  lockedBy,
  disabled,
  describedBy,
  children,
}: {
  value: HarnessId | undefined;
  onChange(id: HarnessId): void;
  options: readonly HarnessOption[];
  lockedBy?: string;
  disabled?: boolean;
  describedBy?: string;
  children?: ReactNode;
}) {
  const lockNoteId = useId();
  const usable = options.filter((o) => o.status !== "not-installed");
  const only = usable[0];
  // One known harness and it is installed: nothing to choose. A known-but-missing harness still gets its card.
  const readOnly = options.length === 1 && usable.length === 1 && only !== undefined;
  return (
    <PickerContext
      value={{ value, onChange, options, lockedBy, lockNoteId, disabled, describedBy }}
    >
      {readOnly && only ? <HarnessLine id={only.id} /> : <HarnessCards />}
      {children}
    </PickerContext>
  );
}

HarnessPicker.Line = HarnessLine;
