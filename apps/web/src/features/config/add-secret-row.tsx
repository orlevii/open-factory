import { useQuery } from "@tanstack/react-query";
import { type KeyboardEvent, useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboOption } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { secretsQueryOptions } from "@/features/settings/api";
import { AddSecretForm } from "@/features/settings/forms/add-secret-form";
import { withSecret } from "@/features/sheets/add-to-list";
import { InlineAddTrigger, useInlineAdd } from "@/features/sheets/inline-add";
import { useViewerIsHuman } from "@/lib/session";
import { EnvRowShell, ItemNote } from "./env-row-shell";
import { CONFIG_COPY, CONFIG_FIELD_MSG } from "./messages";
import { pickEmpty } from "./pick-add";

/** The env name a picked key may pre-fill, as editable typed text (spec §13.0): `acme-bot-token` → `ACME_BOT_TOKEN`. */
export const envNameFromKey = (key: string): string => key.toUpperCase().replace(/-/g, "_");

/** The secret picker's option: the display name first, the key in mono as the second line. */
const renderSecret = (o: ComboOption) => (
  <span className="grid min-w-0">
    <span className="whitespace-normal [overflow-wrap:anywhere]">{o.label}</span>
    <span className="font-mono text-xs whitespace-normal text-muted-foreground [overflow-wrap:anywhere]">
      {o.value}
    </span>
  </span>
);

/**
 * Add secret (spec §13.0 "The `ENV: key` row"): the env name (mono, typed; never derived, though a picked key may
 * pre-fill it as editable text), then the secret, then the note slot. Picking a secret with a name typed adds
 * `secrets.<NAME>: <key>`; with none, the name is pre-filled and Add confirms it. A human also gets "New secret" under
 * the Secret field: it creates the secret inline, then picks it.
 */
export function AddSecretRow({
  inputId,
  taken,
  check,
  upstreamNote,
  onAdd,
}: {
  /** The field's id (its errors focus here). */
  inputId: string;
  /** The env names this file already sets, as a literal or a secret. */
  taken: ReadonlySet<string>;
  /** The env-name rule (syntax, reserved names). */
  check: (name: string) => string | undefined;
  /** The muted note when a kit already sets the name (spec §13.0): "Overrides kit github.". Not an error. */
  upstreamNote?: (name: string) => string | undefined;
  onAdd: (env: string, key: string) => void;
}) {
  const q = useQuery(secretsQueryOptions);
  const human = useViewerIsHuman();
  const create = useInlineAdd({ noun: "secret" });
  const [env, setEnv] = useState("");
  const [picked, setPicked] = useState("");
  const [note, setNote] = useState<string>();
  const noteId = useId();
  const pickerId = useId();

  const info = note ? undefined : upstreamNote?.(env.trim());
  const options = useMemo(
    () => (q.data ?? []).map((s): ComboOption => ({ value: s.key, label: s.displayName })),
    [q.data],
  );

  const add = (name: string, key: string) => {
    const n = name.trim();
    const bad = !n
      ? CONFIG_FIELD_MSG.enterName
      : (check(n) ??
        (taken.has(n) ? CONFIG_FIELD_MSG.alreadySetHere : undefined) ??
        (key ? undefined : CONFIG_FIELD_MSG.pickSecret));
    if (bad) {
      setNote(bad);
      return;
    }
    onAdd(n, key);
    setEnv("");
    setPicked("");
    setNote(undefined);
  };
  const pick = (key: string) => {
    setPicked(key);
    if (env.trim()) return add(env, key);
    setEnv(envNameFromKey(key));
    setNote(undefined);
  };
  const onEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    add(env, picked);
  };

  return (
    <EnvRowShell
      as="div"
      note={
        note || info || create.open ? (
          <div className="grid gap-2">
            {note ? <ItemNote id={noteId} note={{ message: note, severity: "error" }} /> : null}
            {info ? (
              <p id={noteId} className="text-[0.8125rem] text-muted-foreground">
                {info}
              </p>
            ) : null}
            {create.open ? (
              <AddSecretForm
                key={create.round}
                frame="embedded"
                embed={create.embed}
                initialName=""
                existing={(q.data ?? []).map((s) => s.key)}
                onCancel={create.cancel}
                onDone={(s) =>
                  void create.finish(
                    secretsQueryOptions.queryKey,
                    withSecret(s),
                    () => pick(s.key),
                    () => document.getElementById(pickerId),
                  )
                }
              />
            ) : null}
          </div>
        ) : null
      }
    >
      <Input
        id={inputId}
        value={env}
        placeholder="NAME"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        className="font-mono"
        aria-label={CONFIG_COPY.envName}
        aria-describedby={note || info ? noteId : undefined}
        aria-invalid={note ? true : undefined}
        onChange={(e) => {
          setEnv(e.target.value);
          setNote(undefined);
        }}
        onKeyDown={onEnter}
      />
      <div className="min-w-0">
        <Combobox
          id={pickerId}
          value={picked}
          onValueChange={pick}
          options={options}
          renderOption={renderSecret}
          placeholder="Pick a secret"
          emptyText={pickEmpty(q, CONFIG_COPY.noSecrets)}
          aria-label={CONFIG_COPY.secret}
          aria-describedby={note ? noteId : undefined}
        />
      </div>
      {/* Under the picker, off the row's line, so the picker and Add (and from md the name) stay centred on one line. */}
      {human ? (
        <div className="col-start-1 row-start-3 justify-self-start md:col-start-2 md:row-start-2">
          <InlineAddTrigger add={create}>{CONFIG_COPY.newSecret}</InlineAddTrigger>
        </div>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        inForm
        aria-label={CONFIG_COPY.addSecret}
        onClick={() => add(env, picked)}
      >
        Add
      </Button>
    </EnvRowShell>
  );
}
