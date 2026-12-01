import { ENV_NAME, isReservedEnvName } from "@open-factory/shared";
import { type KeyboardEvent, memo, useCallback, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { FieldShell } from "@/components/field-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AddSecretRow } from "./add-secret-row";
import type { RowNote } from "./config-list";
import { EnvName, EnvRowShell, ItemNote, RemoveButton } from "./env-row-shell";
import { FIELD_PATHS } from "./fields";
import { CONFIG_COPY, CONFIG_FIELD_MSG } from "./messages";
import { entryFor, placeNotes, withRest } from "./row-notes";
import { useConfigScope, useFieldNote } from "./scope";
import { SecretRow } from "./secret-row";
import { Section, WrongType } from "./section";
import { isRec, readAt, readStringMap } from "./tolerant";

const ENV = FIELD_PATHS.env;
const SECRETS = FIELD_PATHS.envSecrets;
const SECRET_INPUT_ID = "field-envSecrets";

/** An env name's rule for a human (spec §7.4 tier 1, §13.0 copy): the syntax first, then the reserved names. */
export function envNameError(name: string): string | undefined {
  if (!ENV_NAME.test(name)) return CONFIG_FIELD_MSG.envSyntax;
  if (isReservedEnvName(name)) return CONFIG_FIELD_MSG.reservedEnv;
  return undefined;
}

type Rec = Record<string, unknown>;
/** A copy of a map with `name` set last, or removed (`undefined`). fromEntries keeps "__proto__" a plain key. */
const withEntry = (prev: unknown, name: string, value: string | undefined): Rec =>
  Object.fromEntries([
    ...Object.entries(isRec(prev) ? prev : {}).filter(([k]) => k !== name),
    ...(value === undefined ? [] : [[name, value] as const]),
  ]);

/**
 * Spec §13.3 "Environment and secrets": one namespace of env names, this agent's own as one group. Literals are the
 * yaml's `env` (the value shown only inside its own input); secrets its `secrets` map, `ENV: key` (spec §7.2). A name
 * is set once here: as a literal or as a secret.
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
  const secretsRead = readStringMap(readAt(s.state.doc, SECRETS));
  const secretsMap = secretsRead.ok ? secretsRead.map : null;
  const secretEntries = useMemo(() => Object.entries(secretsMap ?? {}), [secretsMap]);
  const taken = useMemo(
    () => new Set([...envEntries.map(([n]) => n), ...secretEntries.map(([n]) => n)]),
    [envEntries, secretEntries],
  );

  const envItems = s.state.byField.get("env")?.items;
  const secretItems = s.state.byField.get("envSecrets")?.items;
  // A server issue goes to its row by name (`env.LOG`, `secrets.GH_TOKEN`: the longest name it starts with). One with
  // no row goes to the field's note. A client rule on a row's name wins over a server note there.
  const { envNotes, secretNotes, envRest, secretRest } = useMemo(() => {
    const longestFirst = (entries: [string, unknown][]) =>
      entries.map(([n]) => n).sort((a, b) => b.length - a.length);
    const envNames = longestFirst(envEntries);
    const secretNames = longestFirst(secretEntries);
    const e = placeNotes(envItems, (k) => entryFor(k, envNames));
    const sc = placeNotes(secretItems, (k) => entryFor(k, secretNames));
    for (const [n] of envEntries) {
      const bad = envNameError(n);
      if (bad) e.rows.set(n, { message: bad, severity: "error" });
    }
    for (const [n] of secretEntries) {
      const bad = envNameError(n);
      if (bad) sc.rows.set(n, { message: bad, severity: "error" });
    }
    return { envNotes: e.rows, secretNotes: sc.rows, envRest: e.rest, secretRest: sc.rest };
  }, [envEntries, secretEntries, envItems, secretItems]);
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
    (n: string, index: number) => {
      flushSync(() => update(SECRETS, (prev) => withEntry(prev, n, undefined)));
      focusAfterRemove(index);
    },
    [update, focusAfterRemove],
  );
  // Keeps the entry where it is (withEntry would move it last).
  const assignSecret = useCallback(
    (n: string, key: string) =>
      update(SECRETS, (prev) =>
        Object.fromEntries(
          Object.entries(isRec(prev) ? prev : {}).map(([k, v]) => [k, k === n ? key : v]),
        ),
      ),
    [update],
  );
  const addSecret = useCallback(
    (n: string, key: string) => update(SECRETS, (prev) => withEntry(prev, n, key)),
    [update],
  );

  if (envRec === null) return <WrongType field="env" label="Env" />;
  if (secretsMap === null) return <WrongType field="envSecrets" label="Secrets" />;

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
              {CONFIG_COPY.thisAgent} · {envEntries.length + secretEntries.length}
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
              {secretEntries.map(([n, key], i) => (
                <SecretRow
                  key={`s:${n}`}
                  env={n}
                  secretKey={key}
                  index={envEntries.length + i}
                  note={secretNotes.get(n)}
                  readOnly={readOnly}
                  onRemove={removeSecret}
                  onAssign={assignSecret}
                />
              ))}
            </ul>
          </div>
          {readOnly ? null : (
            <>
              <div className="grid gap-2 px-2 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] md:items-center">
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
              <AddSecretRow
                inputId={SECRET_INPUT_ID}
                taken={taken}
                check={envNameError}
                onAdd={addSecret}
              />
            </>
          )}
        </div>
      )}
    </FieldShell>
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
  note?: RowNote | undefined;
  readOnly: boolean;
  onValue: (name: string, value: string) => void;
  onRemove: (name: string, index: number) => void;
}) {
  const noteId = useId();
  return (
    <EnvRowShell note={note ? <ItemNote id={noteId} note={note} /> : null}>
      <EnvName>{name}</EnvName>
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
    </EnvRowShell>
  );
});
