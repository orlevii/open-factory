import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { FieldNote, noteDescribedBy } from "@/components/field-note";
import { FieldShell } from "@/components/field-shell";
import { ReadOnlyLine } from "@/components/read-only-line";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox, type ComboOption } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { StaticValue } from "@/features/agents/identity";
import { secretsQueryOptions } from "@/features/settings/api";
import { AddSecretForm } from "@/features/settings/forms/add-secret-form";
import { withSecret } from "@/features/sheets/add-to-list";
import { InlineAddTrigger, useInlineAdd } from "@/features/sheets/inline-add";
import { useViewerIsHuman } from "@/lib/session";
import { useBuiltIn } from "./chief-lock";
import { type ConfigField, FIELD_PATHS } from "./fields";
import { CONFIG_COPY, BROWSER_SETTING_COPY as COPY } from "./messages";
import { pickEmpty } from "./pick-add";
import { useConfigScope, useFieldNote } from "./scope";
import { Section, WrongType } from "./section";
import { isRec, readAt, readString } from "./tolerant";

const BROWSER = ["yaml", "browser"] as const;
const PROXY = ["yaml", "browser", "proxy"] as const;
/** The Password picker's fixed first item: no password (a proxy without one). */
const NO_SECRET = "__none";
const ADD_PROXY_ID = "browser-add-proxy";
const PROXY_FIELDS_ID = "browser-proxy-fields";

/** The Browser setting as the draft holds it, read leniently: `bad` when Raw made `browser:` something else. */
function useBrowserDoc() {
  const s = useConfigScope();
  const at = readAt(s.state.doc, BROWSER);
  const saved = s.state.savedYaml?.browser;
  const browser = at.ok && isRec(at.value) ? at.value : undefined;
  return {
    bad: !at.ok || (at.value !== undefined && !isRec(at.value)),
    enabled: browser?.enabled === true,
    wasOn: isRec(saved) && saved.enabled === true,
    proxy: browser?.proxy,
  };
}

/**
 * The Browser setting (browser spec §8.7, design B10): a graphite checkbox "Browser" with its note, then, while it is
 * on, the proxy behind the 1px left rule (a choice's own settings). Humans only (P7): an agent viewer never sees the
 * section, as it never gets controls for it. A read-only page shows it as text, a Chief of Staff's as one line.
 */
export function BrowserSection() {
  const human = useViewerIsHuman();
  const { asText } = useConfigScope().meta;
  const builtIn = useBuiltIn();
  if (!human) return null;
  return (
    <Section id="browser" title={COPY.title}>
      {builtIn ? <BrowserLine /> : asText ? <BrowserAsText /> : <BrowserForm />}
    </Section>
  );
}

/** A Chief of Staff's: "Browser · Off", a read-only line under the section's note, with no Change (CoS spec §8). */
function BrowserLine() {
  const { enabled } = useBrowserDoc();
  return <ReadOnlyLine label={COPY.label}>{enabled ? COPY.on : COPY.off}</ReadOnlyLine>;
}

function BrowserAsText() {
  const { enabled, proxy } = useBrowserDoc();
  const server = isRec(proxy) && typeof proxy.server === "string" ? proxy.server : undefined;
  return (
    <>
      <StaticValue label={COPY.label}>{enabled ? COPY.on : COPY.off}</StaticValue>
      {enabled && server ? (
        <StaticValue label={COPY.server} mono>
          {server}
        </StaticValue>
      ) : null}
    </>
  );
}

function BrowserForm() {
  const doc = useBrowserDoc();
  const [adding, setAdding] = useState(false);
  if (doc.bad) return <WrongType field="browserEnabled" label={COPY.label} />;
  if (!doc.enabled)
    return (
      <>
        <EnabledField />
        <ProxyErrorWhileOff />
      </>
    );
  if (doc.proxy !== undefined && !isRec(doc.proxy))
    return (
      <>
        <EnabledField />
        <WrongType field="proxyServer" label={COPY.server} />
      </>
    );
  const open = doc.proxy !== undefined || adding;
  return (
    <>
      <EnabledField />
      <div id={PROXY_FIELDS_ID} className="grid min-w-0 gap-3 border-l border-border pl-3">
        {open ? (
          <ProxyFields onRemoved={() => setAdding(false)} />
        ) : (
          <Button
            id={ADD_PROXY_ID}
            aria-expanded={false}
            aria-controls={PROXY_FIELDS_ID}
            type="button"
            variant="ghost"
            inForm
            className="justify-self-start"
            onClick={() => {
              flushSync(() => setAdding(true));
              document.getElementById("field-proxyServer")?.focus();
            }}
          >
            <Plus aria-hidden="true" data-icon="inline-start" />
            {COPY.addProxy}
          </Button>
        )}
      </div>
    </>
  );
}

/** The setting is off but its proxy (kept for when it is on again) has an error, from a check or a refused save: its
 *  fields are hidden, so the first error shows here under the checkbox, where it can still be read. */
function ProxyErrorWhileOff() {
  const message = [
    useFieldNote("proxyServer"),
    useFieldNote("proxyUsername"),
    useFieldNote("proxyPassword"),
  ]
    .map((n) => n.error)
    .find((e) => e !== undefined);
  return message ? <FieldNote id="field-proxyOff" error={message} /> : null;
}

/**
 * The checkbox and its one note: what it gives, or, while a saved setting is being turned off, what that does. A
 * setup that can't run the browser puts its config issue there in warning tone (saving it on stays allowed).
 */
function EnabledField() {
  const s = useConfigScope();
  const { enabled, wasOn } = useBrowserDoc();
  const note = useFieldNote("browserEnabled");
  const id = "field-browserEnabled";
  const help = wasOn && !enabled ? COPY.turningOff : COPY.note;
  const { readOnly } = s.meta;
  return (
    <div data-field="" className="grid min-w-0 gap-1.5">
      <div className="flex min-h-7 items-center gap-2">
        <Checkbox
          id={id}
          name="browserEnabled"
          checked={enabled}
          disabled={readOnly}
          aria-describedby={noteDescribedBy(id, { help, ...note })}
          aria-invalid={note.error ? true : undefined}
          onCheckedChange={(c) =>
            // Off removes the key (the default is off); a proxy below it stays for when it's on again.
            s.actions.update(FIELD_PATHS.browserEnabled, () => (c === true ? true : undefined))
          }
        />
        <label htmlFor={id} className="text-[0.8125rem] font-medium leading-none">
          {COPY.label}
        </label>
      </div>
      <FieldNote id={id} help={help} error={note.error} warning={note.warning} />
    </div>
  );
}

/** Server, username and password, then Remove proxy at the end: instant, with Discard as the undo. */
function ProxyFields({ onRemoved }: { onRemoved(): void }) {
  const { update } = useConfigScope().actions;
  return (
    <>
      <ProxyText
        field="proxyServer"
        label={COPY.server}
        help={COPY.serverNote}
        placeholder={COPY.serverPlaceholder}
      />
      <ProxyText field="proxyUsername" label={COPY.username} help={COPY.usernameNote} />
      <PasswordField />
      <Button
        type="button"
        variant="ghost"
        inForm
        className="justify-self-start"
        onClick={() => {
          flushSync(() => {
            update(PROXY, () => undefined);
            onRemoved();
          });
          document.getElementById(ADD_PROXY_ID)?.focus();
        }}
      >
        {COPY.removeProxy}
      </Button>
    </>
  );
}

/** A proxy text field: mono, no autocapitalize, autocorrect or spellcheck; its one rule checked on leave. */
function ProxyText({
  field,
  label,
  help,
  placeholder,
}: {
  field: Extract<ConfigField, "proxyServer" | "proxyUsername">;
  label: string;
  help: string;
  placeholder?: string;
}) {
  const s = useConfigScope();
  const note = useFieldNote(field);
  const r = readString(readAt(s.state.doc, FIELD_PATHS[field]));
  if (!r.ok) return <WrongType field={field} label={label} />;
  const { fieldErrors, readOnly } = s.meta;
  return (
    <FieldShell name={field} label={label} help={help} error={note.error} warning={note.warning}>
      {({ id, describedBy, invalid }) => (
        <Input
          id={id}
          value={r.value ?? ""}
          placeholder={placeholder}
          readOnly={readOnly}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          className="font-mono"
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          onChange={(e) => {
            fieldErrors.change(field);
            const v = e.target.value;
            s.actions.update(FIELD_PATHS[field], () => (v === "" ? undefined : v));
          }}
          onBlur={(e) => fieldErrors.blur(field, e)}
        />
      )}
    </FieldShell>
  );
}

/** The secret's option: its display name, then its key in mono. */
const renderSecret = (o: ComboOption) =>
  o.value === NO_SECRET ? (
    o.label
  ) : (
    <span className="grid min-w-0">
      <span className="whitespace-normal [overflow-wrap:anywhere]">{o.label}</span>
      <span className="font-mono text-xs whitespace-normal text-muted-foreground [overflow-wrap:anywhere]">
        {o.value}
      </span>
    </span>
  );

/**
 * The password: a factory secret, picked by name (never a value), with "New secret" creating one inline (Forms →
 * prerequisite). The value's @ / quote / space rule is the server's, at save, on this field.
 */
function PasswordField() {
  const s = useConfigScope();
  const q = useQuery(secretsQueryOptions);
  const create = useInlineAdd({ noun: "secret" });
  const note = useFieldNote("proxyPassword");
  const pickerId = useId();
  const r = readString(readAt(s.state.doc, FIELD_PATHS.proxyPassword));
  const options = useMemo(
    () => [
      { value: NO_SECRET, label: COPY.none, fixed: true },
      ...(q.data ?? []).map((x): ComboOption => ({ value: x.key, label: x.displayName })),
    ],
    [q.data],
  );
  if (!r.ok) return <WrongType field="proxyPassword" label={COPY.password} />;
  const set = (key: string) => {
    s.meta.fieldErrors.change("proxyPassword");
    s.actions.update(FIELD_PATHS.proxyPassword, () => (key === NO_SECRET ? undefined : key));
  };
  return (
    <FieldShell
      name="proxyPassword"
      label={COPY.password}
      plainLabel
      help={COPY.passwordNote}
      error={note.error}
      warning={note.warning}
      // On the label line, as a field's prerequisite add is: the note stays right under the picker.
      action={<InlineAddTrigger add={create}>{CONFIG_COPY.newSecret}</InlineAddTrigger>}
      below={
        create.open ? (
          <AddSecretForm
            key={create.round}
            frame="embedded"
            embed={create.embed}
            initialName=""
            existing={(q.data ?? []).map((x) => x.key)}
            onCancel={create.cancel}
            onDone={(secret) =>
              void create.finish(
                secretsQueryOptions.queryKey,
                withSecret(secret),
                () => set(secret.key),
                () => document.getElementById(pickerId),
              )
            }
          />
        ) : null
      }
    >
      {({ describedBy, invalid }) => (
        <Combobox
          id={pickerId}
          value={r.value ?? NO_SECRET}
          onValueChange={set}
          options={options}
          renderOption={renderSecret}
          placeholder={COPY.pickSecret}
          emptyText={pickEmpty(q, CONFIG_COPY.noSecrets)}
          aria-label={COPY.password}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
        />
      )}
    </FieldShell>
  );
}
