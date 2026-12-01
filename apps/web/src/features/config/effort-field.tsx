import { EFFORTS } from "@open-factory/shared";
import { FieldShell } from "@/components/field-shell";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StaticValue } from "@/features/agents/identity";
import { RUN_SETTINGS_COPY } from "./messages";
import { useFieldNote } from "./scope";
import { WrongType } from "./section";
import { readString } from "./tolerant";
import { INHERIT, useScalar } from "./use-scalar";

/** Effort (spec §12.3): the unset item when there is one (a profile's "Claude Code default"), then today's efforts. */
export function EffortField({
  unsetLabel,
  efforts = EFFORTS,
}: {
  unsetLabel?: string;
  /** What the harness's model accepts (its own model list, spec §13.6); today's efforts when it names none. */
  efforts?: readonly string[];
}) {
  const { scope, own, set } = useScalar("effort");
  const note = useFieldNote("effort");
  const r = readString(own);
  // An effort the picker can't show (a typo in Raw JSON) is edited there.
  if (!r.ok || (r.value !== undefined && !efforts.includes(r.value)))
    return <WrongType field="effort" label="Effort" />;
  const { readOnly, disabledReason: help } = scope.meta;
  if (scope.meta.asText)
    return (
      <StaticValue
        label="Effort"
        name="effort"
        muted={r.value === undefined}
        error={note.error}
        warning={note.warning}
      >
        {r.value ?? unsetLabel ?? RUN_SETTINGS_COPY.none}
      </StaticValue>
    );

  return (
    <FieldShell name="effort" label="Effort" help={help} error={note.error} warning={note.warning}>
      {({ id, describedBy, invalid }) => (
        <Select
          value={r.value ?? (unsetLabel ? INHERIT : "")}
          onValueChange={(v) => set(v === INHERIT ? undefined : v)}
          disabled={readOnly}
        >
          <SelectTrigger id={id} aria-describedby={describedBy} aria-invalid={invalid || undefined}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {unsetLabel ? <SelectItem value={INHERIT}>{unsetLabel}</SelectItem> : null}
            {efforts.map((e) => (
              <SelectItem key={e} value={e}>
                {e}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </FieldShell>
  );
}
