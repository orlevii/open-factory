import { ENV_NAME, isReservedEnvName, type LayerSource } from "@brownie/shared";
import { Link } from "@tanstack/react-router";
import {
  type KeyboardEvent,
  memo,
  type ReactNode,
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { IssueIcon } from "@/components/code-editor/issue-list";
import { FieldShell } from "@/components/field-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { linkClass } from "@/features/settings/shared";
import { cn } from "@/lib/utils";
import { AddSecretRow } from "./add-secret-row";
import {
  FromKits,
  type KitWinner,
  type LayerValue,
  SectionTotals,
  useKitGroup,
  type ValueOf,
} from "./capability-groups";
import { CapabilityRow, KitRowMenu, SourceLabel } from "./capability-row";
import type { RowNote } from "./config-list";
import {
  ENV_ROWS,
  ENV_SUBGRID,
  EnvName,
  EnvRowShell,
  ItemNote,
  RemoveButton,
} from "./env-row-shell";
import { FIELD_PATHS } from "./fields";
import { CAPABILITY_COPY, CONFIG_COPY, CONFIG_FIELD_MSG, secretNotSet } from "./messages";
import { OverrideDisclosure, overridesNote } from "./override-disclosure";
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

type EnvValue = ValueOf<"env">;
const OWN: LayerSource = { kind: "own" };

/** A layer's value in the collision disclosure: a literal as is, a secret by its key (never its value). A literal that
 *  replaced a secret says so ("was a secret", spec §13.0). */
function envLine(v: EnvValue, winnerIsLiteral: boolean): ReactNode {
  if (v.kind === "literal") return <span className="font-mono">{v.value}</span>;
  return (
    <>
      secret <span className="font-mono">{v.key}</span>
      {winnerIsLiteral ? <> · {CAPABILITY_COPY.wasSecret}</> : null}
    </>
  );
}

/** An own row's line 2 when it overrides kits: "this agent · overrides kit github ▸". */
function ownOverrides(
  name: string,
  layers: readonly LayerValue<EnvValue>[] | undefined,
  literal: boolean,
  ownGroup: string,
): ReactNode {
  if (!layers?.length) return null;
  return (
    <OverrideDisclosure
      subject={name}
      source={OWN}
      sourceLabel={ownGroup.toLowerCase()}
      ownGroup={ownGroup}
      overridden={layers.map((l) => ({ source: l.source, value: envLine(l.value, literal) }))}
    />
  );
}

/**
 * Spec §13.3 "Environment and secrets": one namespace of env names, in two groups. This agent's own come first and are
 * edited here: literals are the yaml's `env` (the value shown only inside its own input); secrets its `secrets` map,
 * `ENV: key` (spec §7.2). A name is set once here: as a literal or as a secret. Then, read-only, the names a kit sets
 * and this agent doesn't, each with its source and what it overrides.
 */
export function EnvironmentSection() {
  return <EnvField />;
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
  const group = useKitGroup("env", taken);
  const { ownGroup } = s.meta;
  const upstreamNote = useCallback(
    (n: string) => {
      const layers = group?.upstream.get(n);
      return layers ? overridesNote(layers.map((l) => l.source)) : undefined;
    },
    [group],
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
  // "Override in this agent": the kit's value as an own row (last wins), which then takes focus.
  const override = (e: KitWinner<EnvValue>) => {
    flushSync(() =>
      e.value.kind === "literal" ? setOne(e.key, e.value.value) : addSecret(e.key, e.value.key),
    );
    return listEl.current?.querySelector<HTMLElement>(`[data-env-row="${CSS.escape(e.key)}"]`);
  };

  const totals = <SectionTotals own={envEntries.length + secretEntries.length} group={group} />;
  if (envRec === null)
    return (
      <Section id="env" title="Environment and secrets">
        <WrongType field="env" label="Env" />
      </Section>
    );
  if (secretsMap === null)
    return (
      <Section id="env" title="Environment and secrets">
        <WrongType field="envSecrets" label="Secrets" />
      </Section>
    );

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

  const nameNote = upstreamNote(name.trim());
  return (
    <Section id="env" title="Environment and secrets" totals={totals}>
      <FieldShell
        name="env"
        label="Env and secrets"
        legend
        // The heading names the section and the group row counts it: no second visible label.
        hideLabel
        error={shown.error}
        warning={shown.warning}
      >
        {({ id, describedBy, invalid }) => (
          // Every row, listed or add, shares this grid's columns (see ENV_ROWS).
          <div className={cn("grid gap-2", ENV_ROWS)}>
            <div className={cn("grid gap-y-1", ENV_SUBGRID)}>
              <p
                id={`${groupId}-own`}
                className="text-[0.8125rem] text-muted-foreground md:col-span-3"
              >
                {s.meta.ownGroup} · {envEntries.length + secretEntries.length}
              </p>
              <ul
                ref={listEl}
                aria-labelledby={`${groupId}-own`}
                className={cn("grid", ENV_SUBGRID)}
              >
                {envEntries.map(([n, v], i) => (
                  <EnvRow
                    key={`e:${n}`}
                    name={n}
                    value={v}
                    index={i}
                    note={envNotes.get(n)}
                    source={ownOverrides(n, group?.upstream.get(n), true, ownGroup)}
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
                    source={ownOverrides(n, group?.upstream.get(n), false, ownGroup)}
                    readOnly={readOnly}
                    onRemove={removeSecret}
                    onAssign={assignSecret}
                  />
                ))}
              </ul>
            </div>
            {readOnly ? null : (
              <>
                <EnvRowShell
                  as="div"
                  note={
                    nameNote ? (
                      <p
                        id={`${groupId}-upstream`}
                        className="text-[0.8125rem] text-muted-foreground"
                      >
                        {nameNote}
                      </p>
                    ) : null
                  }
                >
                  <Input
                    ref={nameEl}
                    id={id}
                    value={name}
                    placeholder="NAME"
                    autoComplete="off"
                    spellCheck={false}
                    className="font-mono"
                    aria-label="Add variable name"
                    aria-describedby={
                      [describedBy, nameNote ? `${groupId}-upstream` : undefined]
                        .filter(Boolean)
                        .join(" ") || undefined
                    }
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
                </EnvRowShell>
                <AddSecretRow
                  inputId={SECRET_INPUT_ID}
                  taken={taken}
                  check={envNameError}
                  upstreamNote={upstreamNote}
                  onAdd={addSecret}
                />
              </>
            )}
          </div>
        )}
      </FieldShell>
      {group ? (
        <FromKits entries={group.fromKits} pending={group.pending}>
          {(e) => (
            <EnvKitRow
              key={e.key}
              entry={e}
              ownGroup={ownGroup}
              onOverride={readOnly ? undefined : () => override(e)}
            />
          )}
        </FromKits>
      ) : null}
    </Section>
  );
}

/**
 * A name a kit sets (spec §13.0): the name, then a literal's value or a secret's display name and key; line 2 its source
 * and what it overrides. A secret the vault lacks is the crimson missing-reference row.
 */
function EnvKitRow({
  entry: e,
  ownGroup,
  onOverride,
}: {
  entry: KitWinner<EnvValue>;
  ownGroup: string;
  onOverride?: () => HTMLElement | null | undefined;
}) {
  const literal = e.value.kind === "literal";
  return (
    <CapabilityRow
      rowKey={e.key}
      line1={
        <span className="flex flex-wrap items-baseline gap-x-3">
          <span className="font-mono text-[0.8125rem]">{e.key}</span>
          {e.value.kind === "literal" ? (
            <span>{e.value.value}</span>
          ) : e.value.displayName === null ? (
            <span className="flex min-w-0 items-start gap-1.5 text-[0.8125rem] text-destructive">
              <IssueIcon severity="error" />
              <span className="min-w-0">
                {secretNotSet(e.key)}
                {" · "}
                <Link to="/settings/secrets" className={linkClass}>
                  {CONFIG_COPY.openSecrets}
                </Link>
              </span>
            </span>
          ) : (
            <span>
              {e.value.displayName}{" "}
              <span className="font-mono text-[0.8125rem] text-muted-foreground">
                {e.value.key}
              </span>
            </span>
          )}
        </span>
      }
      line2={
        <OverrideDisclosure
          subject={e.key}
          source={e.source}
          sourceLabel={
            <SourceLabel source={e.source} param="env" subject={e.key} ownGroup={ownGroup} />
          }
          ownGroup={ownGroup}
          overridden={e.overridden.map((o) => ({
            source: o.source,
            value: envLine(o.value, literal),
          }))}
        />
      }
      menu={
        <KitRowMenu
          subject={e.key}
          source={e.source}
          param="env"
          ownGroup={ownGroup}
          onOverride={onOverride}
        />
      }
    />
  );
}

/** A literal: its name, then its value in its own input (the only place a value shows). */
const EnvRow = memo(function EnvRow({
  name,
  value,
  index,
  note,
  source,
  readOnly,
  onValue,
  onRemove,
}: {
  name: string;
  value: unknown;
  index: number;
  note?: RowNote | undefined;
  /** Line 2 when this value overrides a kit's. */
  source?: ReactNode;
  readOnly: boolean;
  onValue: (name: string, value: string) => void;
  onRemove: (name: string, index: number) => void;
}) {
  const noteId = useId();
  return (
    <EnvRowShell
      envName={name}
      source={source}
      note={note ? <ItemNote id={noteId} note={note} /> : null}
    >
      <EnvName>{name}</EnvName>
      {typeof value === "string" && readOnly ? (
        <span
          className="min-w-0 py-1.5 font-mono text-[0.8125rem] [overflow-wrap:anywhere]"
          aria-describedby={note ? noteId : undefined}
        >
          {value}
        </span>
      ) : typeof value === "string" ? (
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
