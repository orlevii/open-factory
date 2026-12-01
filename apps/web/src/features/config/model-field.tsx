import { type HarnessModel, MODEL_ALIASES, MODEL_IDS, MODEL_MSG } from "@open-factory/shared";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { FieldShell } from "@/components/field-shell";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StaticValue } from "@/features/agents/identity";
import { CONFIG_COPY, RUN_SETTINGS_COPY } from "./messages";
import { useFieldNote } from "./scope";
import { WrongType } from "./section";
import { readString } from "./tolerant";
import { INHERIT, useScalar } from "./use-scalar";

const CUSTOM = "__custom";
/** `customAt.draft` once something was typed: the model value alone then says whether Custom still applies. */
const TYPED = Symbol("typed");
const KNOWN: ReadonlySet<string> = new Set<string>([...MODEL_ALIASES, ...MODEL_IDS]);

/**
 * The model picker (spec §12.3): the unset item when there is one (a profile's "Claude Code default"), the aliases,
 * the model ids, then Custom… with a checked mono input.
 */
export function ModelField({
  unsetLabel,
  models,
  pending,
}: {
  unsetLabel?: string;
  /** The harness's own model list (a harness that has one, spec §13.6): listed in place of the aliases and ids. */
  models?: readonly HarnessModel[];
  /** The harness's list hasn't landed: a set model isn't Custom yet (nothing shifts when it does). */
  pending?: boolean;
}) {
  const { scope, own, set } = useScalar("model");
  const note = useFieldNote("model");
  // Where Custom… was opened: the model then (or as last typed), and, until something is typed, the draft itself.
  // Custom stays shown only while the draft still matches, so a Discard or a raw edit closes it, with no effect to
  // sync.
  const [customAt, setCustomAt] = useState<{ model: string | undefined; draft: unknown } | null>(
    null,
  );
  const trigger = useRef<HTMLButtonElement>(null);
  const custom = useRef<HTMLInputElement>(null);
  // Set when Custom… is picked: the Select's close then focuses the new input instead of its trigger.
  const focusCustom = useRef(false);

  const r = readString(own);
  if (!r.ok) return <WrongType field="model" label="Model" />;
  const model = r.value;
  const known = models ? new Set(models.map((m) => m.id)) : KNOWN;
  const showCustom =
    (model !== undefined && !pending && !known.has(model)) ||
    (customAt !== null &&
      customAt.model === model &&
      (customAt.draft === TYPED || customAt.draft === scope.state.doc));
  // With no unset item, an unset model shows the trigger empty: the row's own line says what applies.
  const selected = showCustom ? CUSTOM : (model ?? (unsetLabel ? INHERIT : ""));
  const { fieldErrors, readOnly, disabledReason: help } = scope.meta;
  if (scope.meta.asText)
    return (
      <StaticValue
        label="Model"
        name="model"
        mono={model !== undefined}
        muted={model === undefined}
        error={note.error}
        warning={note.warning}
      >
        {model ?? unsetLabel ?? RUN_SETTINGS_COPY.none}
      </StaticValue>
    );

  const choose = (v: string) => {
    fieldErrors.change("model");
    if (v === CUSTOM) {
      focusCustom.current = true;
      flushSync(() => setCustomAt({ model, draft: scope.state.doc }));
      return;
    }
    setCustomAt(null);
    set(v === INHERIT ? undefined : v);
  };

  return (
    <div className="grid gap-2">
      <FieldShell
        name="model"
        label="Model"
        help={help}
        error={showCustom ? undefined : note.error}
        warning={note.warning}
      >
        {({ id, describedBy, invalid }) => (
          <Select value={selected} onValueChange={choose} disabled={readOnly}>
            <SelectTrigger
              ref={trigger}
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid || undefined}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent
              onCloseAutoFocus={(e) => {
                if (!focusCustom.current) return;
                focusCustom.current = false;
                e.preventDefault();
                custom.current?.focus();
              }}
            >
              {unsetLabel ? <SelectItem value={INHERIT}>{unsetLabel}</SelectItem> : null}
              {models ? (
                models.map((m) => (
                  <SelectItem key={m.id} value={m.id} textValue={m.label ?? m.id}>
                    {m.label ?? m.id}
                  </SelectItem>
                ))
              ) : (
                <>
                  <SelectGroup>
                    <SelectLabel>{CONFIG_COPY.aliases}</SelectLabel>
                    {MODEL_ALIASES.map((m) => (
                      <SelectItem key={m} value={m}>
                        {m}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                  <SelectGroup>
                    <SelectLabel>{CONFIG_COPY.modelIds}</SelectLabel>
                    {MODEL_IDS.map((m) => (
                      <SelectItem key={m} value={m}>
                        {m}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </>
              )}
              <SelectItem value={CUSTOM}>{CONFIG_COPY.custom}</SelectItem>
            </SelectContent>
          </Select>
        )}
      </FieldShell>
      {showCustom ? (
        <FieldShell
          name="model-custom"
          label="Custom model"
          hideLabel
          help={MODEL_MSG.chars}
          error={note.error}
        >
          {({ id, describedBy, invalid }) => (
            <Input
              ref={custom}
              id={id}
              value={model ?? ""}
              readOnly={readOnly}
              spellCheck={false}
              autoComplete="off"
              aria-describedby={describedBy}
              aria-invalid={invalid || undefined}
              className="font-mono"
              onChange={(e) => {
                const next = e.target.value === "" ? undefined : e.target.value;
                fieldErrors.change("model");
                setCustomAt({ model: next, draft: TYPED });
                set(next);
              }}
              onBlur={(e) => fieldErrors.blur("model", e)}
            />
          )}
        </FieldShell>
      ) : null}
    </div>
  );
}
