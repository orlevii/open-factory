import { EFFORTS } from "@open-factory/shared";
import type { ReactNode } from "react";
import { FieldShell } from "@/components/field-shell";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useFieldNote } from "./scope";
import { WrongType } from "./section";
import { readString } from "./tolerant";
import { INHERIT, useScalar } from "./use-scalar";

const KNOWN: ReadonlySet<string> = new Set<string>(EFFORTS);

/** Effort (spec §12.3): the unset item when there is one (a template's "Claude Code default"), then today's efforts. */
export function EffortField({ unsetLabel, action }: { unsetLabel?: string; action?: ReactNode }) {
  const { scope, own, set } = useScalar("effort");
  const note = useFieldNote("effort");
  const r = readString(own);
  // An effort the picker can't show (a typo in Raw JSON) is edited there.
  if (!r.ok || (r.value !== undefined && !KNOWN.has(r.value)))
    return <WrongType field="effort" label="Effort" />;
  const { readOnly, disabledReason: help } = scope.meta;

  return (
    <FieldShell
      name="effort"
      label="Effort"
      help={help}
      error={note.error}
      warning={note.warning}
      action={action}
    >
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
            {EFFORTS.map((e) => (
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
