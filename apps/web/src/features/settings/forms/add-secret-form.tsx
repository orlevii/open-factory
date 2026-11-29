import { ApiError, type SecretSummary, secretKeySchema } from "@open-factory/shared";
import { type ChangeEvent, useRef, useState } from "react";
import { FieldNote, noteDescribedBy } from "@/components/field-note";
import { FormField } from "@/components/form-field";
import { useOutcome } from "@/components/forms/form-outcome";
import { useFieldErrors } from "@/components/forms/use-field-errors";
import { useCreateSecret } from "@/features/settings/api";
import { linkClass } from "@/features/settings/shared";
import { FORM_MSG } from "@/lib/form-messages.ts";
import {
  type EmbedProps,
  FormFrame,
  type FormFrameKind,
  useEmbedDirty,
  useEmbedDraft,
} from "./form-frame";
import { keyFromDisplayName } from "./secret-key";
import { ValueField } from "./shared";

type Field = "displayName" | "key" | "value";
const FIELDS: readonly Field[] = ["displayName", "key", "value"];
const KEY_HELP = "Can't be changed later.";

export function AddSecretForm({
  frame,
  initialName,
  existing,
  embed,
  onDone,
  onCancel,
}: {
  frame: FormFrameKind;
  /** The display name the form opens with. */
  initialName: string;
  /** The keys already taken. */
  existing: string[];
  /** The frame `embedded` only: what its host gives an inline prerequisite. */
  embed?: EmbedProps;
  onDone(s: SecretSummary): void;
  onCancel(): void;
}) {
  const [displayName, setDisplayName] = useState(embed?.start.displayName ?? initialName);
  // The key follows the display name until the user types one of their own (`typedKey` set).
  const [typedKey, setTypedKey] = useState<string>();
  const [value, setValue] = useState("");
  const o = useOutcome();
  const create = useCreateSecret();
  const formRef = useRef<HTMLElement>(null);
  const key = typedKey ?? keyFromDisplayName(displayName);

  const f = useFieldErrors({
    form: formRef,
    fields: FIELDS,
    checks: {
      displayName: () => {
        const n = displayName.trim();
        if (n === "") return FORM_MSG.enterDisplayName;
        return n.length > 80 ? FORM_MSG.displayNameLength : undefined;
      },
      key: () => {
        const r = secretKeySchema.safeParse(key);
        if (!r.success) return r.error.issues[0]?.message;
        return existing.includes(key) ? FORM_MSG.keyTaken : undefined;
      },
      value: () => (value === "" ? FORM_MSG.enterValue : undefined),
    },
  });

  const onKey = (e: ChangeEvent<HTMLInputElement>) => {
    setTypedKey(e.target.value.toLowerCase());
    f.change("key");
  };

  useEmbedDraft(embed, { displayName });
  useEmbedDirty(embed, displayName !== initialName || value !== "");

  async function submit() {
    o.clear();
    if (!f.submit()) return;
    try {
      onDone(await create.mutateAsync({ key, displayName: displayName.trim(), value }));
    } catch (err) {
      if (!(err instanceof ApiError)) return o.fail(FORM_MSG.addSecretFailed);
      // Server field errors (a taken key, a bad name) land under their fields whatever the status.
      if (!f.server(err.body.fields as Record<string, string> | undefined)) o.fail(err.message);
    }
  }

  return (
    <FormFrame
      frame={frame}
      label="Add secret"
      onSubmit={() => void submit()}
      onCancel={onCancel}
      submitLabel="Add secret"
      pendingLabel="Adding…"
      pending={create.isPending}
      outcome={o.outcome}
      embed={embed}
      ref={formRef}
      autoFocusId={initialName ? "field-secret-value" : undefined}
      reveal={Boolean(initialName)}
    >
      <FormField
        name="secret-display-name"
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
      {typedKey === undefined ? (
        <div data-field="" className="grid min-w-0 gap-1.5">
          <p className="min-w-0 font-mono text-[0.8125rem] [overflow-wrap:anywhere]">
            Key {key || "—"} ·{" "}
            <button
              id="field-secret-key"
              type="button"
              className={linkClass}
              aria-invalid={f.errors.key ? true : undefined}
              aria-describedby={noteDescribedBy("field-secret-key", {
                help: KEY_HELP,
                error: f.errors.key,
              })}
              onClick={() => setTypedKey(key)}
            >
              Change
            </button>
          </p>
          <FieldNote id="field-secret-key" help={KEY_HELP} error={f.errors.key} />
        </div>
      ) : (
        <FormField
          name="secret-key"
          label="Key"
          help={KEY_HELP}
          error={f.errors.key}
          value={typedKey}
          onChange={onKey}
          onBlur={(e) => f.blur("key", e)}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className="font-mono"
        />
      )}
      <ValueField
        name="secret-value"
        label="Value"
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
