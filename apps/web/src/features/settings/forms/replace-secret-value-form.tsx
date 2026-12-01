import { ApiError, type SecretSummary } from "@open-factory/shared";
import { useRef, useState } from "react";
import { useOutcome } from "@/components/forms/form-outcome";
import { useFieldErrors } from "@/components/forms/use-field-errors";
import { useReplaceSecretValue } from "@/features/settings/api";
import { FORM_MSG } from "@/lib/form-messages.ts";
import { FormFrame } from "./form-frame";
import { ValueField } from "./shared";

const FIELDS = ["value"] as const;

/** Replace value: its own action, a blank masked field. The old value is never read, so there is nothing to prefill. */
export function ReplaceSecretValueForm({
  secret,
  onDone,
  onCancel,
}: {
  secret: SecretSummary;
  onDone(s: SecretSummary): void;
  onCancel(): void;
}) {
  const [value, setValue] = useState("");
  const o = useOutcome();
  const replace = useReplaceSecretValue();
  const formRef = useRef<HTMLElement>(null);
  const f = useFieldErrors({
    form: formRef,
    fields: FIELDS,
    checks: { value: () => (value === "" ? FORM_MSG.enterValue : undefined) },
  });

  async function submit() {
    o.clear();
    if (!f.submit()) return;
    try {
      onDone(await replace.mutateAsync({ key: secret.key, value }));
    } catch (err) {
      if (!(err instanceof ApiError)) return o.fail(FORM_MSG.replaceValueFailed);
      if (!f.server(err.body.fields as Record<string, string> | undefined)) o.fail(err.message);
    } finally {
      replace.reset(); // the mutation's `variables` hold the value; let go of it (`gcTime: 0` then drops it)
    }
  }

  return (
    <FormFrame
      frame="sheet"
      label={`Replace value of ${secret.displayName}`}
      onSubmit={() => void submit()}
      onCancel={onCancel}
      submitLabel="Replace value"
      pendingLabel="Replacing…"
      pending={replace.isPending}
      outcome={o.outcome}
      ref={formRef}
    >
      <ValueField
        name={`secret-replace-${secret.key}`}
        label="New value"
        value={value}
        error={f.errors.value}
        onChange={(v) => {
          setValue(v);
          f.change("value");
        }}
        onBlur={(e) => f.blur("value", e)}
      />
    </FormFrame>
  );
}
