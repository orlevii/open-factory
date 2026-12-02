import { HARNESSES, type HarnessId } from "@open-factory/shared";
import { cn } from "cn";
import { RadioGroup } from "radix-ui";
import { createContext, type ReactNode, use, useId } from "react";
import { HarnessLogo } from "@/components/harness-logo";
import { ReadOnlyLine } from "@/components/read-only-line";
import type { HarnessOption } from "@/features/harnesses/use-harness-options";

type PickerState = {
  /** The radiogroup's id (the field's anchor). */
  id: string;
  value: HarnessId | undefined;
  onChange(id: HarnessId): void;
  options: readonly HarnessOption[];
  /** The profile that fixes the harness; the other cards are disabled and the note says why. */
  lockedBy?: string;
  /** The id of the lock note, for the radiogroup's description. */
  lockNoteId: string;
  /** Locked by the form (not by a profile): the other cards are disabled. */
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

/**
 * One choice card: the mark, the name, a muted status line and a radio dot at the end. The edge is the field edge
 * (>= 3:1); the chosen card takes a 2px graphite edge. A locked card that is chosen keeps its full style and stays
 * focusable (aria-disabled) so its lock note can be reached; only the cards it excludes dim.
 */
function HarnessCard({ option, locked }: { option: HarnessOption; locked: boolean }) {
  const nameId = useId();
  const noteId = useId();
  const { value } = usePicker();
  const checked = value === option.id;
  return (
    <RadioGroup.Item
      value={option.id}
      disabled={option.status === "not-installed" || (locked && !checked)}
      aria-disabled={locked || undefined}
      aria-labelledby={nameId}
      aria-describedby={noteId}
      className={cn(
        "group flex min-h-10 min-w-0 items-center gap-2.5 rounded-lg border border-input px-3 py-2 text-left text-muted-foreground transition-colors duration-150",
        "hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        "disabled:cursor-not-allowed disabled:hover:text-muted-foreground disabled:data-[state=unchecked]:opacity-60",
        "data-[state=checked]:border-foreground data-[state=checked]:bg-card data-[state=checked]:text-foreground data-[state=checked]:ring-1 data-[state=checked]:ring-foreground data-[state=checked]:ring-inset dark:data-[state=checked]:bg-accent",
        locked && "cursor-default",
      )}
    >
      <HarnessLogo id={option.id} className="shrink-0" />
      <span className="grid min-w-0 flex-1">
        <span id={nameId} className="text-sm leading-5 font-medium">
          {option.label}
        </span>
        <span id={noteId} className="text-xs leading-4 text-muted-foreground">
          {statusNote(option)}
        </span>
      </span>
      <span
        aria-hidden="true"
        className="grid size-4 shrink-0 place-items-center rounded-full border border-input transition-colors duration-150 group-data-[state=checked]:border-foreground"
      >
        <span className="size-2 rounded-full bg-foreground opacity-0 transition-opacity duration-150 group-data-[state=checked]:opacity-100" />
      </span>
    </RadioGroup.Item>
  );
}

/** Several harnesses: a radiogroup of cards, arrows move and select. Reads the picker's context. */
function HarnessCards({ children }: { children?: ReactNode }) {
  const { id, value, onChange, options, lockedBy, lockNoteId, disabled, describedBy } = usePicker();
  const legend = useId();
  const locked = Boolean(lockedBy) || Boolean(disabled);
  return (
    <div className="grid min-w-0 gap-1.5">
      <p id={legend} className="text-[0.8125rem] leading-none font-medium">
        Harness
      </p>
      <RadioGroup.Root
        id={id}
        aria-labelledby={legend}
        aria-describedby={lockedBy ? lockNoteId : describedBy}
        value={value ?? ""}
        onValueChange={(v) => {
          if (locked) return;
          const next = options.find((o) => o.id === v);
          if (next && next.status !== "not-installed") onChange(next.id);
        }}
        className="grid grid-cols-2 gap-2 max-[22rem]:grid-cols-1"
      >
        {options.map((o) => (
          <HarnessCard key={o.id} option={o} locked={locked} />
        ))}
      </RadioGroup.Root>
      {/* The note slot: the lock note and the caller's note share it, so neither pushes the next field. */}
      <div className="grid min-h-[1.125rem] text-[0.8125rem] leading-[1.125rem] text-muted-foreground empty:hidden">
        {lockedBy ? (
          <p id={lockNoteId}>{`Set by profile ${lockedBy}. Choose Blank to change.`}</p>
        ) : null}
        {children}
      </div>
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
  id,
  children,
}: {
  value: HarnessId | undefined;
  onChange(id: HarnessId): void;
  options: readonly HarnessOption[];
  lockedBy?: string;
  disabled?: boolean;
  describedBy?: string;
  /** The radiogroup's id; a form with two pickers on one page gives each its own. */
  id?: string;
  children?: ReactNode;
}) {
  const lockNoteId = useId();
  const ownId = useId();
  const usable = options.filter((o) => o.status !== "not-installed");
  const only = usable[0];
  // One known harness and it is installed: nothing to choose. A known-but-missing harness still gets its card.
  const readOnly = options.length === 1 && usable.length === 1 && only !== undefined;
  return (
    <PickerContext
      value={{
        id: id ?? ownId,
        value,
        onChange,
        options,
        lockedBy,
        lockNoteId,
        disabled,
        describedBy,
      }}
    >
      {readOnly && only ? (
        <>
          <HarnessLine id={only.id} />
          {children}
        </>
      ) : (
        <HarnessCards>{children}</HarnessCards>
      )}
    </PickerContext>
  );
}

HarnessPicker.Line = HarnessLine;
