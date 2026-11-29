import { ENV_NAME, isReservedEnvName } from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { type KeyboardEvent, memo, useCallback, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { FieldShell } from "@/components/field-shell";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboOption } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { secretsQueryOptions } from "@/features/settings/api";
import { openSheetForResult, returnFocusAfterChild } from "@/features/sheets/sheet-store";
import { IssueIcon } from "@/components/code-editor/issue-list";
import { cn } from "@/lib/utils";
import type { RowNote } from "./config-list";
import { FIELD_PATHS } from "./fields";
import { CONFIG_COPY, CONFIG_FIELD_MSG } from "./messages";
import { pickEmpty } from "./pick-add";
import { entryFor, placeNotes, withRest } from "./row-notes";
import { useConfigScope, useFieldNote } from "./scope";
import { Section, WrongType } from "./section";
import { isRec, readAt, readList } from "./tolerant";

const ENV = FIELD_PATHS.env;
const SECRETS = FIELD_PATHS.envSecrets;
const NONE: readonly string[] = [];
const INDEX = /^\d+$/;
const SECRET_PICKER_ID = "field-envSecrets";

/** An env name's rule for a human (spec §7.4 tier 1, §13.0 copy): the syntax first, then the reserved names. */
export function envNameError(name: string): string | undefined {
  if (!ENV_NAME.test(name)) return CONFIG_FIELD_MSG.envSyntax;
  if (isReservedEnvName(name)) return CONFIG_FIELD_MSG.reservedEnv;
  return undefined;
}

/** Appends a secret name to agent.yaml's `secrets`, once. */
const withSecret = (name: string) => (prev: unknown) =>
  Array.isArray(prev) ? (prev.includes(name) ? prev : [...prev, name]) : [name];

/**
 * Spec §13.3 "Environment and secrets": one namespace of env names, this agent's own as one group. Literals are
 * agent.yaml's `env` (the value shown only inside its own input), secret names its `secrets`. A name is set once here:
 * as a literal or as a secret.
 */
export function EnvironmentSection() {
  return (
    <Section title="Environment and secrets">
      <EnvField />
    </Section>
  );
}

function EnvField() {
  const s = useConfigScope();
  const envNote = useFieldNote("env");
  const secretsNote = useFieldNote("envSecrets");
  const { update } = s.actions;
  const { fieldErrors, readOnly } = s.meta;
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const nameEl = useRef<HTMLInputElement>(null);
  const listEl = useRef<HTMLUListElement>(null);
  const groupId = useId();

  const envRead = readAt(s.state.doc, ENV);
  const envRec =
    envRead.ok && (envRead.value === undefined || isRec(envRead.value)) ? envRead.value : null;
  const envEntries = useMemo(() => (isRec(envRec) ? Object.entries(envRec) : []), [envRec]);
  const secretsRead = readList(readAt(s.state.doc, SECRETS));
  const secrets = secretsRead.ok ? secretsRead.items : NONE;
  const taken = useMemo(
    () => new Set([...envEntries.map(([n]) => n), ...secrets]),
    [envEntries, secrets],
  );

  const envItems = s.state.byField.get("env")?.items;
  const secretItems = s.state.byField.get("envSecrets")?.items;
  // A server issue goes to its row: a literal by name (the longest it starts with), a secret by index. One with no
  // row goes to the field's note. A client rule on a row's name wins over a server note there.
  const { envNotes, secretNotes, envRest, secretRest } = useMemo(() => {
    const names = envEntries.map(([n]) => n).sort((a, b) => b.length - a.length);
    const e = placeNotes(envItems, (k) => entryFor(k, names));
    const sc = placeNotes(secretItems, (k) =>
      INDEX.test(k) && Number(k) < secrets.length ? Number(k) : undefined,
    );
    for (const [n] of envEntries) {
      const bad = envNameError(n);
      if (bad) e.rows.set(n, { message: bad, severity: "error" });
    }
    secrets.forEach((n, i) => {
      const bad = envNameError(n);
      if (bad) sc.rows.set(i, { message: bad, severity: "error" });
    });
    return { envNotes: e.rows, secretNotes: sc.rows, envRest: e.rest, secretRest: sc.rest };
  }, [envEntries, secrets, envItems, secretItems]);
  // One note for the group: the literals' first, then the secrets'.
  const env = withRest(envNote, envRest);
  const sec = withRest(secretsNote, secretRest);
  const shown = { error: env.error ?? sec.error, warning: env.warning ?? sec.warning };

  const setOne = useCallback((n: string, v: string) => update([...ENV, n], () => v), [update]);
  // After a removal the next row sits at the removed one's index: focus its remove, else the previous row's, else the
  // name input.
  const focusAfterRemove = useCallback((index: number) => {
    const rows = listEl.current?.children;
    const row = rows?.[index] ?? rows?.[index - 1];
    (row?.querySelector<HTMLElement>("button[data-remove]") ?? nameEl.current)?.focus();
  }, []);
  const removeEnv = useCallback(
    (n: string, index: number) => {
      flushSync(() => update([...ENV, n], () => undefined));
      focusAfterRemove(index);
    },
    [update, focusAfterRemove],
  );
  const removeSecret = useCallback(
    (_n: string, index: number) => {
      // By position: a hand-edited repeated name keeps its other row.
      const at = index - envEntries.length;
      flushSync(() =>
        update(SECRETS, (prev) => (Array.isArray(prev) ? prev.filter((_, i) => i !== at) : prev)),
      );
      focusAfterRemove(index);
    },
    [update, focusAfterRemove, envEntries.length],
  );
  const addSecret = useCallback(
    (n: string) => {
      const bad = envNameError(n) ?? (taken.has(n) ? CONFIG_FIELD_MSG.alreadySetHere : undefined);
      if (bad) {
        fieldErrors.set("env", bad);
        return;
      }
      fieldErrors.change("env");
      update(SECRETS, withSecret(n));
    },
    [taken, fieldErrors, update],
  );

  if (envRec === null) return <WrongType field="env" label="Env" />;
  if (!secretsRead.ok) return <WrongType field="envSecrets" label="Secrets" />;

  const add = () => {
    const n = name.trim();
    if (!n) return;
    const bad = envNameError(n) ?? (taken.has(n) ? CONFIG_FIELD_MSG.alreadySetHere : undefined);
    if (bad) {
      fieldErrors.set("env", bad);
      return;
    }
    flushSync(() => {
      setOne(n, value);
      setName("");
      setValue("");
    });
    nameEl.current?.focus();
  };
  const onEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    add();
  };

  return (
    <FieldShell
      name="env"
      label="Env and secrets"
      legend
      error={shown.error}
      warning={shown.warning}
    >
      {({ id, describedBy, invalid }) => (
        <div className="grid gap-2">
          <div className="grid gap-1">
            <p id={`${groupId}-own`} className="text-[0.8125rem] text-muted-foreground">
              {CONFIG_COPY.thisAgent} · {envEntries.length + secrets.length}
            </p>
            <ul ref={listEl} aria-labelledby={`${groupId}-own`} className="grid">
              {envEntries.map(([n, v], i) => (
                <EnvRow
                  key={`e:${n}`}
                  name={n}
                  value={v}
                  index={i}
                  note={envNotes.get(n)}
                  readOnly={readOnly}
                  onValue={setOne}
                  onRemove={removeEnv}
                />
              ))}
              {secrets.map((n, i) => (
                <SecretRow
                  // biome-ignore lint/suspicious/noArrayIndexKey: a name repeated by a hand edit keeps its own row
                  key={`s:${n}:${i}`}
                  name={n}
                  index={envEntries.length + i}
                  note={secretNotes.get(i)}
                  readOnly={readOnly}
                  onRemove={removeSecret}
                />
              ))}
            </ul>
          </div>
          {readOnly ? null : (
            <>
              <div className="grid gap-2 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] md:items-center">
                <Input
                  ref={nameEl}
                  id={id}
                  value={name}
                  placeholder="NAME"
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono"
                  aria-label="Add variable name"
                  aria-describedby={describedBy}
                  aria-invalid={invalid || undefined}
                  onChange={(e) => {
                    setName(e.target.value);
                    fieldErrors.change("env");
                  }}
                  onKeyDown={onEnter}
                />
                <Input
                  value={value}
                  placeholder="value"
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono"
                  aria-label="Add variable value"
                  onChange={(e) => setValue(e.target.value)}
                  onKeyDown={onEnter}
                />
                <Button type="button" variant="ghost" inForm onClick={add}>
                  Add
                </Button>
              </div>
              <SecretPicker taken={taken} describedBy={describedBy} onPick={addSecret} />
            </>
          )}
        </div>
      )}
    </FieldShell>
  );
}

function ItemNote({ note, id, className }: { note: RowNote; id?: string; className?: string }) {
  return (
    <p
      id={id}
      className={cn(
        "flex items-start gap-1.5 pb-1 text-[0.8125rem]",
        note.severity === "error" ? "text-destructive" : "text-foreground",
        className,
      )}
    >
      <IssueIcon severity={note.severity} />
      <span className="min-w-0 [overflow-wrap:anywhere]">{note.message}</span>
    </p>
  );
}

const ROW =
  "grid gap-1 px-2 py-1 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] md:items-start md:gap-2";
const NAME = "min-w-0 py-1.5 font-mono text-[0.8125rem] [overflow-wrap:anywhere]";

function RemoveButton({
  label,
  noteId,
  onClick,
}: {
  label: string;
  noteId?: string;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="justify-self-end"
      data-remove=""
      aria-label={label}
      aria-describedby={noteId}
      onClick={onClick}
    >
      <X aria-hidden="true" />
    </Button>
  );
}

/** A literal: its name, then its value in its own input (the only place a value shows). */
const EnvRow = memo(function EnvRow({
  name,
  value,
  index,
  note,
  readOnly,
  onValue,
  onRemove,
}: {
  name: string;
  value: unknown;
  index: number;
  note?: RowNote;
  readOnly: boolean;
  onValue: (name: string, value: string) => void;
  onRemove: (name: string, index: number) => void;
}) {
  const noteId = useId();
  return (
    <li className={ROW}>
      <span className={NAME}>{name}</span>
      {typeof value === "string" ? (
        <Input
          value={value}
          readOnly={readOnly}
          autoComplete="off"
          spellCheck={false}
          className="font-mono"
          aria-label={`Value of ${name}`}
          aria-describedby={note ? noteId : undefined}
          onChange={(e) => onValue(name, e.target.value)}
        />
      ) : (
        <span className="py-1.5 text-[0.8125rem] text-muted-foreground">
          {CONFIG_FIELD_MSG.editInRaw}
        </span>
      )}
      {readOnly ? null : (
        <RemoveButton
          label={`Remove variable ${name}`}
          noteId={note ? noteId : undefined}
          onClick={() => onRemove(name, index)}
        />
      )}
      {note ? <ItemNote id={noteId} note={note} className="pb-0 md:col-span-3" /> : null}
    </li>
  );
});

/** A secret: its name and "Secret"; the value never leaves the server. */
const SecretRow = memo(function SecretRow({
  name,
  index,
  note,
  readOnly,
  onRemove,
}: {
  name: string;
  index: number;
  note?: RowNote;
  readOnly: boolean;
  onRemove: (name: string, index: number) => void;
}) {
  const noteId = useId();
  return (
    <li className={ROW}>
      <span className={NAME}>{name}</span>
      <span className="py-1.5 text-[0.8125rem] text-muted-foreground">{CONFIG_COPY.secret}</span>
      {readOnly ? null : (
        <RemoveButton
          label={`Remove secret ${name}`}
          noteId={note ? noteId : undefined}
          onClick={() => onRemove(name, index)}
        />
      )}
      {note ? <ItemNote id={noteId} note={note} className="pb-0 md:col-span-3" /> : null}
    </li>
  );
});

/** Add secret: a Combobox of the factory's secrets not already set here, and New secret (the add-secret sheet). */
function SecretPicker({
  taken,
  describedBy,
  onPick,
}: {
  taken: ReadonlySet<string>;
  describedBy?: string;
  onPick: (name: string) => void;
}) {
  const q = useQuery(secretsQueryOptions);
  const options = useMemo(
    () =>
      (q.data ?? [])
        .filter((x) => !taken.has(x.name))
        .map((x): ComboOption => ({ value: x.name, label: x.name })),
    [q.data, taken],
  );
  const newSecret = () =>
    openSheetForResult({ kind: "add-secret", name: "" }, (name) => {
      onPick(name);
      returnFocusAfterChild(() => document.getElementById(SECRET_PICKER_ID));
    });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="min-w-0 flex-1 basis-56">
        <Combobox
          id={SECRET_PICKER_ID}
          value=""
          onValueChange={onPick}
          options={options}
          placeholder="Pick a secret"
          emptyText={pickEmpty(q, "No more secrets.")}
          aria-label={CONFIG_COPY.addSecret}
          aria-describedby={describedBy}
        />
      </div>
      <Button type="button" variant="ghost" inForm onClick={newSecret}>
        {CONFIG_COPY.newSecret}
      </Button>
    </div>
  );
}
