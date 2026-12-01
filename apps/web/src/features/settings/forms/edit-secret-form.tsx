import { ApiError, type SecretSummary } from "@open-factory/shared";
import { useRef, useState } from "react";
import { FormField } from "@/components/form-field";
import { useOutcome } from "@/components/forms/form-outcome";
import { useFieldErrors } from "@/components/forms/use-field-errors";
import { usePatchSecret } from "@/features/settings/api";
import { monoClass } from "@/features/settings/shared";
import { FORM_MSG } from "@/lib/form-messages.ts";
import { FormFrame } from "./form-frame";
import { checkDisplayName } from "./secret-key";

const FIELDS = ["displayName"] as const;

/** Edit secret (spec §13.7): the display name only. The key is a read-only line, and the value has its own action
 *  (Replace value), so it is never shown here, let alone prefilled. */
export function EditSecretForm({
  secret,
  onDone,
  onCancel,
}: {
  secret: SecretSummary;
  onDone(s: SecretSummary): void;
  onCancel(): void;
}) {
  const [displayName, setDisplayName] = useState(secret.displayName);
  const o = useOutcome();
  const patch = usePatchSecret();
  const formRef = useRef<HTMLElement>(null);

  const f = useFieldErrors({
    form: formRef,
    fields: FIELDS,
    checks: {
      displayName: () => checkDisplayName(displayName),
    },
  });

  async function submit() {
    o.clear();
    if (!f.submit()) return;
    try {
      onDone(await patch.mutateAsync({ key: secret.key, displayName: displayName.trim() }));
    } catch (err) {
      if (!(err instanceof ApiError)) return o.fail(FORM_MSG.saveSecretFailed);
      if (!f.server(err.body.fields as Record<string, string> | undefined)) o.fail(err.message);
    }
  }

  return (
    <FormFrame
      frame="sheet"
      label={`Edit ${secret.displayName}`}
      onSubmit={() => void submit()}
      onCancel={onCancel}
      submitLabel="Save"
      pendingLabel="Saving…"
      pending={patch.isPending}
      outcome={o.outcome}
      ref={formRef}
    >
      <FormField
        name="secret-edit-display-name"
        label="Display name"
        error={f.errors.displayName}
        value={displayName}
        onChange={(e) => {
          setDisplayName(e.target.value);
          f.change("displayName");
        }}
        onBlur={(e) => f.blur("displayName", e)}
        autoComplete="off"
      />
      <p className={`${monoClass} min-w-0 [overflow-wrap:anywhere]`}>Key {secret.key}</p>
    </FormFrame>
  );
}
