import type { TaskAgent } from "@open-factory/shared";
import { AttributedSender } from "@/components/attributed-sender";
import type { ComboOption } from "@/components/ui/combobox";
import { AgentCombobox } from "@/features/agents/agent-combobox";
import { DeletedName } from "@/features/branches/deleted-name";

/** Never an agent's ref (refs are 8 base32 characters), so it matches no option: nothing is checked. */
const ENDED = "\u0000ended";
const UNASSIGNED: ComboOption[] = [{ value: "", label: "Unassigned", fixed: true }];
const chooseAgent = () => "Choose an agent…";

/**
 * The detail page's Assignee: a searchable picker that commits only on Enter or a click (a native select
 * would assign and wake agents on each arrow key). An ended assignee shows above the trigger, muted, and
 * the trigger reads "Choose an agent…".
 */
export function AssigneeMenu({
  value,
  onCommit,
  disabled,
  pending,
}: {
  value: TaskAgent | null;
  /** An agent's ref, or null to unassign. */
  onCommit(next: string | null): void;
  disabled?: boolean;
  /** The last pick is saving: the picker won't open again yet, but keeps focus. */
  pending?: boolean;
}) {
  // A deleted branch is as gone as a terminated one: nothing to keep as the live value.
  const gone = !!value && !("private" in value) && !!value.deleted;
  const ended = value?.ended ?? (gone ? "deleted" : undefined);
  const current = value && !ended ? value.ref : null;
  const text = ended
    ? "Choose an agent…"
    : value
      ? "private" in value
        ? value.private.ownerLabel
        : `@${value.handle}`
      : "Unassigned";
  // A Chief of Staff the viewer can't see: its owner label, never the unlisted stub (spec §8).
  const hidden = value && "private" in value ? value : null;
  const renderValue = ended
    ? chooseAgent
    : hidden
      ? () => (
          <AttributedSender
            principalRef={hidden.ref}
            ownerLabel={hidden.private.ownerLabel}
            size="row"
          />
        )
      : undefined;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
      {value && ended && (
        <p className="text-[0.8125rem] leading-[1.125rem] text-muted-foreground">
          {gone && value.handle ? (
            <DeletedName name={value.handle} />
          ) : (
            <>
              <span className="font-mono">@{value.handle}</span> · {ended}
            </>
          )}
        </p>
      )}
      <AgentCombobox
        aria-label={`Assignee: ${text}`}
        scope="live"
        fixed={UNASSIGNED}
        disabled={disabled}
        pending={pending}
        triggerClassName="w-full min-w-0"
        value={ended ? ENDED : current}
        renderValue={renderValue}
        onValueChange={(next) => {
          // An ended assignee has no live current value, so Unassigned (null) is a real change.
          if (!ended && next === current) return;
          onCommit(next);
        }}
      />
    </div>
  );
}
