import {
  ApiError,
  type EFFORTS,
  type FactorySettingsDto,
  type InheritedDefault,
  type PatchFactorySettings,
  patchFactorySettingsSchema,
} from "@open-factory/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  type FormEvent,
  type ReactNode,
  type TransitionEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { CodeText } from "@/components/code-text";
import { ErrorLine } from "@/components/error-line";
import { FieldShell } from "@/components/field-shell";
import { FormOutcome, useOutcome } from "@/components/forms/form-outcome";
import { useFieldErrors } from "@/components/forms/use-field-errors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { FORM_MSG } from "@/lib/form-messages.ts";
import { type Arrival, arrive, useArrivalTint } from "@/lib/use-arrival";
import { factorySettingsQueryOptions, patchFactorySettings } from "./api";
import {
  CredentialDefault,
  CUSTOM,
  DEFAULTS_COPY,
  EffortDefault,
  type InUse,
  inUseNote,
  KNOWN_MODELS,
  ModelDefault,
  NONE,
  RuntimeDefault,
  restartLine,
  withUsedBy,
} from "./defaults-group";
import { SettingsSection, smallClass } from "./shared";

/** The rows `?default=` arrives at: the run settings a Configure row's "Factory default" link names (spec §13.3). */
export const FACTORY_ARRIVALS = [
  "model",
  "effort",
  "credential",
  "image",
  "warmWindowMinutes",
] as const;
export type FactoryArrival = (typeof FACTORY_ARRIVALS)[number];

const FIELDS = [
  "warmWindowMinutes",
  "memberUpdateDebounceSeconds",
  "loopGuardMessages",
  "loopGuardWindowMinutes",
] as const;
type Field = (typeof FIELDS)[number];
/** The defaults for agents (spec §13.2). "" is unset: the PATCH sends null for it. */
const DEFAULTS = [
  "defaultModel",
  "defaultEffort",
  "defaultRuntime",
  "defaultImage",
  "defaultCredential",
] as const;
type DefaultField = (typeof DEFAULTS)[number];
type Key = Field | DefaultField;
/** The form's defaults whose change restarts the agents inheriting them. */
const INHERITED: Partial<Record<DefaultField, InheritedDefault>> = {
  defaultModel: "model",
  defaultEffort: "effort",
  defaultImage: "image",
  defaultCredential: "credential",
};
const KEYS: readonly Key[] = [...FIELDS, ...DEFAULTS];
type Values = Record<Key, string>;

const valuesOf = (s: FactorySettingsDto): Values => ({
  warmWindowMinutes: String(s.warmWindowMinutes),
  memberUpdateDebounceSeconds: String(s.memberUpdateDebounceSeconds),
  loopGuardMessages: String(s.loopGuardMessages),
  loopGuardWindowMinutes: String(s.loopGuardWindowMinutes),
  defaultModel: s.defaultModel ?? "",
  defaultEffort: s.defaultEffort ?? "",
  defaultRuntime: s.defaultRuntime,
  defaultImage: s.defaultImage,
  defaultCredential: s.defaultCredential ?? "",
});
const same = (a: Values, b: Values) => KEYS.every((k) => a[k] === b[k]);
const toNumber = (s: string) => (s.trim() === "" ? Number.NaN : Number(s));
const isNumberField = (k: Key): k is Field => (FIELDS as readonly string[]).includes(k);

/** The shared PATCH schema's sentence for the field ("Enter a whole number from 1 to 1440."). */
function check(f: Field, raw: string): string | undefined {
  const r = patchFactorySettingsSchema.shape[f].safeParse(toNumber(raw));
  return r.success ? undefined : r.error.issues[0]?.message;
}
function checkModel(raw: string): string | undefined {
  if (raw === "") return "Enter a model.";
  const r = patchFactorySettingsSchema.shape.defaultModel.safeParse(raw);
  return r.success ? undefined : r.error.issues[0]?.message;
}

/** One changed key as the PATCH sends it: an emptied optional default is null (cleared). */
function patchOf(body: PatchFactorySettings, k: Key, raw: string) {
  if (isNumberField(k)) body[k] = toNumber(raw);
  else if (k === "defaultRuntime") body.defaultRuntime = raw === "local" ? "local" : "docker";
  else if (k === "defaultEffort")
    body.defaultEffort = raw === "" ? null : (raw as (typeof EFFORTS)[number]);
  else body[k] = raw === "" ? null : raw;
}

const HINTS: Record<Field, string> = {
  warmWindowMinutes:
    "How long an idle agent stays running before it hibernates (1–1440 min). Agents and profiles can set their own with warm_window_minutes.",
  memberUpdateDebounceSeconds:
    "How long to collect status changes from an agent's reports before telling it (0–86400 seconds). 0 delivers each update at once.",
  loopGuardMessages:
    "Two agents that each send the other more than this many messages within the window, with no human in between, are held until someone resumes them in the Inbox (2–1000).",
  loopGuardWindowMinutes:
    "How far back the limit counts. A human message to either agent starts a new window (1–1440 min).",
};
const LABELS: Record<Field, string> = {
  warmWindowMinutes: "Default warm window",
  memberUpdateDebounceSeconds: "Member-update debounce",
  loopGuardMessages: "Loop guard limit",
  loopGuardWindowMinutes: "Loop guard window",
};

const strings = (x: unknown): string[] =>
  Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : [];

/** Settings → Factory (spec §12.4, §13.2): one form, validated on blur and on Save. `arriveAt` is `?default=`. */
export function FactorySection({ arriveAt }: { arriveAt?: FactoryArrival }) {
  const query = useQuery(factorySettingsQueryOptions);
  const navigate = useNavigate();
  const { arrival, start, onArrivedEnd } = useArrivalTint();
  const [arrived, setArrived] = useState<FactoryArrival>();

  // Arrive once per `?default=` value, after the settings loaded; the param is cleared either way. The row's own
  // scroll is instant (no smooth scrolling), and the tint's fade is opacity only, so reduced motion keeps it.
  const loaded = query.isSuccess || query.isError;
  useEffect(() => {
    if (!arriveAt || !loaded) return;
    const row = document.querySelector<HTMLElement>(`[data-default="${arriveAt}"]`);
    if (row) {
      row.scrollIntoView({ block: "center" }); // arrive() focuses without scrolling
      arrive(row);
      setArrived(arriveAt);
      start();
    }
    void navigate({ to: "/settings/factory", search: {}, replace: true });
  }, [arriveAt, loaded, navigate, start]);

  return (
    <SettingsSection id="factory" title="Factory">
      {!query.data && query.isError ? (
        <ErrorLine text="Couldn't load factory settings." onRetry={() => void query.refetch()} />
      ) : null}
      {query.data ? (
        <FactoryForm
          server={query.data}
          arrived={arrival ? arrived : undefined}
          arrival={arrival}
          onArrivedEnd={onArrivedEnd}
        />
      ) : null}
    </SettingsSection>
  );
}

type ArrivalProps = {
  arrived: FactoryArrival | undefined;
  arrival: Arrival | undefined;
  onArrivedEnd(): void;
};

/** A row `?default=` can arrive at: focusable, and tinted while it is the arrived one. */
function ArrivalRow({
  name,
  arrived,
  arrival,
  onArrivedEnd,
  children,
}: ArrivalProps & { name: FactoryArrival; children: ReactNode }) {
  const on = arrived === name && arrival !== undefined;
  return (
    <div
      data-default={name}
      data-default-row=""
      tabIndex={-1}
      data-arrived={on ? (arrival === "fading" ? "fading" : "") : undefined}
      onTransitionEnd={(e: TransitionEvent) => {
        if (!on || e.target !== e.currentTarget || arrival !== "fading") return;
        if (e.propertyName && e.propertyName !== "opacity") return;
        onArrivedEnd();
      }}
      className="-mx-2 rounded-md px-2 py-1"
    >
      {children}
    </div>
  );
}

function FactoryForm({
  server,
  ...arrivalProps
}: ArrivalProps & {
  server: FactorySettingsDto;
}) {
  const qc = useQueryClient();
  const [v, setV] = useState<Values>(() => valuesOf(server));
  // The values the form was loaded with (or last saved): edits and conflicts compare against them.
  const base = useRef<Values>(valuesOf(server));
  const [pending, setPending] = useState(false);
  const o = useOutcome();
  const [conflict, setConflict] = useState(false);
  // Custom… picked for the model; a model the list doesn't know shows the input on its own.
  const [customModel, setCustomModel] = useState(false);
  // The last refused credential clear (409 credential_in_use): the agents that rely on the default.
  const [inUse, setInUse] = useState<InUse>();
  const form = useRef<HTMLFormElement>(null);

  const changed = (k: Key) => v[k] !== base.current[k];
  const dirty = KEYS.some(changed);
  const heirs = server.inheritors;
  const restarts = restartLine(
    heirs,
    DEFAULTS.filter(changed).flatMap((k) => INHERITED[k] ?? []),
  );
  const showCustomModel =
    customModel || (v.defaultModel !== "" && !KNOWN_MODELS.has(v.defaultModel));

  const f = useFieldErrors<Key>({
    form,
    fields: KEYS,
    checks: {
      warmWindowMinutes: () => check("warmWindowMinutes", v.warmWindowMinutes),
      memberUpdateDebounceSeconds: () =>
        check("memberUpdateDebounceSeconds", v.memberUpdateDebounceSeconds),
      loopGuardMessages: () => check("loopGuardMessages", v.loopGuardMessages),
      loopGuardWindowMinutes: () => check("loopGuardWindowMinutes", v.loopGuardWindowMinutes),
      defaultModel: () => (showCustomModel ? checkModel(v.defaultModel) : undefined),
    },
  });

  // A `settings_changed` frame refetches the settings (the app shell invalidates them). Clean, the
  // form takes the new values; dirty, it keeps the edits and says so. Our own save's echo equals
  // `base`, so it is no conflict. No concurrency token exists: last write wins.
  const serverValues = valuesOf(server);
  const serverKey = JSON.stringify(serverValues);
  // While our own save is in flight its echo may land first (the server publishes before it
  // answers): the save's answer sets `base`, and this runs again once it has.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a change on the server (or a clean form) counts
  useEffect(() => {
    if (pending) return;
    // Back to what we loaded (someone reverted their change): nothing to warn about any more.
    if (same(serverValues, base.current)) {
      setConflict(false);
      return;
    }
    if (dirty) {
      setConflict(true);
      return;
    }
    base.current = serverValues;
    setV(serverValues);
    setConflict(false);
  }, [serverKey, dirty, pending]);

  function reload() {
    base.current = serverValues;
    setV(serverValues);
    setCustomModel(false);
    setInUse(undefined);
    f.reset();
    o.clear();
    setConflict(false);
  }

  function edit(k: Key, value: string) {
    setV((x) => ({ ...x, [k]: value }));
    f.change(k);
    o.clear();
    if (k === "defaultCredential") setInUse(undefined);
  }

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (pending) return;
    o.clear();
    const changedKeys = KEYS.filter(changed);
    if (!f.submit(changedKeys) || !dirty) return;
    const body: PatchFactorySettings = {};
    for (const k of changedKeys) patchOf(body, k, v[k]);
    setPending(true);
    try {
      const saved = await patchFactorySettings(body);
      const next = valuesOf(saved);
      // `base` first: the cache update below must not read as someone else's change.
      base.current = next;
      setV(next);
      setCustomModel(false);
      setInUse(undefined);
      setConflict(false);
      qc.setQueryData(factorySettingsQueryOptions.queryKey, saved);
      setPending(false);
      o.succeed("Saved.");
    } catch (err) {
      setPending(false);
      if (err instanceof ApiError && err.code === "credential_in_use") {
        const refused = {
          usedBy: strings(err.body.usedBy),
          archived: strings(err.body.archivedUsedBy),
        };
        setInUse(refused);
        f.set("defaultCredential", inUseNote(refused.usedBy.length + refused.archived.length), {
          focus: true,
        });
        return;
      }
      const fields =
        err instanceof ApiError ? (err.body.fields as Record<string, string>) : undefined;
      if (!f.server(fields)) o.fail(FORM_MSG.saveFailed);
    }
  }

  const numberField = (k: Field, suffix: string) => (
    <FieldShell name={k} label={LABELS[k]} error={f.errors[k]} help={HINTS[k]}>
      {(a) => (
        <div className="flex items-center gap-2">
          <Input
            id={a.id}
            name={k}
            type="number"
            inputMode="numeric"
            aria-invalid={a.invalid || undefined}
            aria-describedby={a.describedBy}
            className="h-9 w-28 tabular-nums"
            value={v[k]}
            onChange={(e) => edit(k, e.target.value)}
            onBlur={(e) => f.blur(k, e)}
          />
          <span aria-hidden="true" className={`${smallClass} text-muted-foreground`}>
            {suffix}
          </span>
        </div>
      )}
    </FieldShell>
  );

  return (
    <form ref={form} noValidate onSubmit={submit} className="field-stack max-w-xl">
      {conflict && dirty ? (
        <div role="status" className={`${smallClass} flex items-center gap-2`}>
          <span>These settings were changed elsewhere.</span>
          <Button type="button" variant="ghost" size="sm" onClick={reload}>
            Reload
          </Button>
        </div>
      ) : null}
      <fieldset disabled={pending} className="field-stack">
        <ArrivalRow name="warmWindowMinutes" {...arrivalProps}>
          {numberField("warmWindowMinutes", "min")}
        </ArrivalRow>
        {numberField("memberUpdateDebounceSeconds", "seconds")}
        {numberField("loopGuardMessages", "messages")}
        {numberField("loopGuardWindowMinutes", "min")}
        <div className="grid gap-0.5">
          <p className="text-[0.8125rem] font-medium">
            {`Local runtime: ${server.allowLocalRuntime ? "Allowed" : "Not allowed"}`}
          </p>
          <p className={`${smallClass} text-muted-foreground`}>
            <CodeText text="Set `FACTORY_ALLOW_LOCAL_RUNTIME` on the server and restart to change it." />
          </p>
        </div>
        <fieldset aria-describedby="factory-defaults-help" className="field-stack min-w-0">
          <legend className="text-sm font-medium">{DEFAULTS_COPY.title}</legend>
          <p id="factory-defaults-help" className={`${smallClass} -mt-2 text-muted-foreground`}>
            {DEFAULTS_COPY.help}
          </p>
          <ArrivalRow name="model" {...arrivalProps}>
            <ModelDefault
              value={v.defaultModel}
              help={withUsedBy(undefined, heirs.model)}
              custom={showCustomModel}
              error={f.errors.defaultModel}
              onPick={(picked) => {
                setCustomModel(picked === CUSTOM);
                if (picked !== CUSTOM) edit("defaultModel", picked === NONE ? "" : picked);
              }}
              onType={(typed) => edit("defaultModel", typed)}
              onBlur={(e) => f.blur("defaultModel", e)}
            />
          </ArrivalRow>
          <ArrivalRow name="effort" {...arrivalProps}>
            <EffortDefault
              value={v.defaultEffort}
              help={withUsedBy(undefined, heirs.effort)}
              error={f.errors.defaultEffort}
              onChange={(e) => edit("defaultEffort", e)}
            />
          </ArrivalRow>
          <RuntimeDefault
            value={v.defaultRuntime}
            allowLocal={server.allowLocalRuntime}
            error={f.errors.defaultRuntime}
            onChange={(r) => edit("defaultRuntime", r)}
          />
          <ArrivalRow name="image" {...arrivalProps}>
            <FieldShell
              name="defaultImage"
              label="Image"
              help={withUsedBy(DEFAULTS_COPY.imageHelp, heirs.image)}
              error={f.errors.defaultImage}
            >
              {(a) => (
                <Input
                  id={a.id}
                  name="defaultImage"
                  aria-invalid={a.invalid || undefined}
                  aria-describedby={a.describedBy}
                  spellCheck={false}
                  autoComplete="off"
                  className="font-mono"
                  value={v.defaultImage}
                  onChange={(e) => edit("defaultImage", e.target.value)}
                />
              )}
            </FieldShell>
          </ArrivalRow>
          <ArrivalRow name="credential" {...arrivalProps}>
            <CredentialDefault
              value={v.defaultCredential}
              help={withUsedBy(undefined, heirs.credential)}
              error={f.errors.defaultCredential}
              inUse={inUse}
              onChange={(c) => edit("defaultCredential", c)}
            />
          </ArrivalRow>
        </fieldset>
        {restarts ? <p className={`${smallClass} text-muted-foreground`}>{restarts}</p> : null}
        <FormOutcome outcome={o.outcome} pending={pending ? "Saving…" : undefined} />
        <div>
          <Button type="submit" aria-disabled={pending || undefined}>
            {pending ? <Spinner /> : null}
            Save
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
