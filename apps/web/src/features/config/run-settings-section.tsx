import type { FactorySettingsDto, RunSettingKey } from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { flushSync } from "react-dom";
import { FieldShell } from "@/components/field-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StaticValue } from "@/features/agents/identity";
import { credentialsQueryOptions, factorySettingsQueryOptions } from "@/features/settings/api";
import { EffortField } from "./effort-field";
import { type ConfigField, FIELD_PATHS } from "./fields";
import { RUN_SETTINGS_COPY, RUNTIME_COPY } from "./messages";
import { ModelField } from "./model-field";
import { NumberField } from "./number-field";
import { useConfigScope, useFieldNote } from "./scope";
import { Section, WrongType } from "./section";
import { isRec, readString } from "./tolerant";
import { useScalar } from "./use-scalar";

/** The rows in the spec's order (§13.3); Runtime follows them. */
const SETTINGS = ["model", "effort", "credential", "image", "warmWindowMinutes"] as const;
type Setting = (typeof SETTINGS)[number] & RunSettingKey;
/** A profile has no credential (spec §13.5): the agent created from it picks its own. */
const PROFILE_SETTINGS = SETTINGS.filter((k) => k !== "credential");

const FIELD: Record<Setting, ConfigField> = {
  model: "model",
  effort: "effort",
  credential: "credential",
  image: "image",
  warmWindowMinutes: "warmWindow",
};
const LABEL: Record<Setting, string> = {
  model: "Model",
  effort: "Effort",
  credential: "Credential",
  image: "Image",
  warmWindowMinutes: "Warm window",
};
/** The factory setting each row inherits (Settings → Factory, spec §13.2). */
const DEFAULT_OF = {
  model: "defaultModel",
  effort: "defaultEffort",
  credential: "defaultCredential",
  image: "defaultImage",
  warmWindowMinutes: "warmWindowMinutes",
} as const satisfies Record<Setting, keyof FactorySettingsDto>;
const RUNTIME_LABEL: Record<string, string> = { docker: "Docker", local: "Local" };
const RUNTIME_OPTIONS = [
  { value: "docker", label: "Docker" },
  { value: "local", label: "Local" },
] as const;
const NONE: ReadonlySet<Setting> = new Set();

const overrideId = (k: Setting) => `run-setting-override-${k}`;
const yamlKey = (k: Setting) => FIELD_PATHS[FIELD[k]][1] as string;

/**
 * Run settings (spec §13.3): each row either inherits the factory default (its value, "Factory default" linked to
 * Settings, and a ghost Override) or is set in agent.yaml ("Set here" with its editor, and "Use default", which removes
 * the key). Runtime is the agent's own: a human changes it with "Change" (spec §7.1a); read-only for a spawned agent,
 * whose configuration can't be edited. Inherited values come from the factory settings, so they follow the draft
 * (a "Use default" shows the default at once); `effective` stands in while those haven't loaded.
 */
export function RunSettingsSection() {
  return <RunSettings settings={SETTINGS} fixYaml={RUN_SETTINGS_COPY.fixYaml} />;
}

/** A profile's Run settings (spec §13.5): the same rows over profile.yaml, without the credential. */
export function ProfileRunSettingsSection() {
  return <RunSettings settings={PROFILE_SETTINGS} fixYaml={RUN_SETTINGS_COPY.fixProfileYaml} />;
}

function RunSettings({
  settings,
  fixYaml,
}: {
  settings: readonly Setting[];
  /** What the rows say when the yaml file doesn't parse: the file tab to fix it in. */
  fixYaml: string;
}) {
  const s = useConfigScope();
  const factory = useQuery(factorySettingsQueryOptions).data;
  // Override of a setting the factory doesn't set: the editor shows with nothing written until a pick.
  const [opened, setOpened] = useState<ReadonlySet<Setting>>(NONE);
  const { yaml } = s.state.doc;
  const { effective } = s.state;
  const { update } = s.actions;
  const { readOnly, fieldErrors } = s.meta;
  // agent.yaml that doesn't parse (a hand edit): nothing to write into, so the rows show what applies, no actions.
  const readable = isRec(yaml);

  const inherited = (k: Setting): string | number | undefined =>
    factory
      ? factory[DEFAULT_OF[k]]
      : effective?.sources[k] === "factory"
        ? effective.values[k]
        : undefined;
  const isSet = (k: Setting) => readable && (yaml[yamlKey(k)] !== undefined || opened.has(k));

  function override(k: Setting) {
    const v = inherited(k);
    flushSync(() => {
      if (v !== undefined) update(FIELD_PATHS[FIELD[k]], () => v);
      else setOpened((prev) => new Set(prev).add(k));
    });
    document.getElementById(`field-${FIELD[k]}`)?.focus();
  }

  /** An editor emptied (the key removed) keeps its row open while it is retyped. */
  const keepOpen = (k: Setting) => setOpened((prev) => new Set(prev).add(k));

  function inheritDefault(k: Setting) {
    fieldErrors.change(FIELD[k]);
    flushSync(() => {
      update(FIELD_PATHS[FIELD[k]], () => undefined);
      setOpened((prev) => {
        const next = new Set(prev);
        next.delete(k);
        return next;
      });
    });
    document.getElementById(overrideId(k))?.focus();
  }

  const runtimeValue =
    (readable && typeof yaml.runtime === "string" ? yaml.runtime : undefined) ??
    effective?.values.runtime ??
    "docker";

  /** A human's runtime change (spec §7.1a). Bypass needs Docker, so a switch to Local takes it back to Auto. */
  function chooseRuntime(v: "docker" | "local") {
    update(FIELD_PATHS.runtime, () => v);
    if (v === "local" && readable && yaml.permission_mode === "bypass")
      update(FIELD_PATHS.permissionMode, () => "auto");
  }

  return (
    <Section id="run-settings" title={RUN_SETTINGS_COPY.title}>
      {settings.map((k) => (
        <div key={k} data-run-setting={k}>
          {isSet(k) ? (
            <SetRow
              setting={k}
              fallback={inherited(k)}
              onClear={keepOpen}
              action={readOnly ? undefined : <SetHere setting={k} onUseDefault={inheritDefault} />}
            />
          ) : (
            <InheritedRow
              setting={k}
              value={inherited(k)}
              onOverride={readable && !readOnly ? override : undefined}
            />
          )}
        </div>
      ))}
      <div data-run-setting="runtime">
        <RuntimeRow
          value={runtimeValue}
          editable={readable && !readOnly}
          localRefused={factory?.allowLocalRuntime === false}
          onChange={chooseRuntime}
        />
      </div>
      {readable ? null : <p className="text-[0.8125rem] text-muted-foreground">{fixYaml}</p>}
    </Section>
  );
}

/** What an inherited row reads: the default's value, or what applies when the factory sets none. */
function inheritedText(k: Setting, v: string | number | undefined): string {
  if (k === "warmWindowMinutes") return v === undefined ? "" : `${v} ${RUN_SETTINGS_COPY.minutes}`;
  if (v !== undefined && v !== "") return String(v);
  return k === "model" || k === "effort" ? RUN_SETTINGS_COPY.claudeDefault : RUN_SETTINGS_COPY.none;
}

function InheritedRow({
  setting,
  value,
  onOverride,
}: {
  setting: Setting;
  value: string | number | undefined;
  onOverride?: (k: Setting) => void;
}) {
  const label = LABEL[setting];
  return (
    <FieldShell
      name={`run-${setting}`}
      label={label}
      plainLabel
      action={
        onOverride ? (
          <Button
            id={overrideId(setting)}
            type="button"
            variant="ghost"
            size="xs"
            aria-label={`${RUN_SETTINGS_COPY.override} ${label.toLowerCase()}`}
            onClick={() => onOverride(setting)}
          >
            {RUN_SETTINGS_COPY.override}
          </Button>
        ) : undefined
      }
    >
      {() => (
        <p className="flex flex-wrap items-baseline gap-x-3 text-sm leading-5 [overflow-wrap:anywhere]">
          <span
            className={value === undefined || setting === "warmWindowMinutes" ? "" : "font-mono"}
          >
            {inheritedText(setting, value)}
          </span>
          <Link
            to="/settings/factory"
            search={{ default: setting }}
            // Every row's link reads "Factory default": the name says which, as the Override names do.
            aria-label={`${RUN_SETTINGS_COPY.factoryDefault} for ${label.toLowerCase()}`}
            className="text-[0.8125rem] text-muted-foreground underline-offset-4 hover:underline"
          >
            {RUN_SETTINGS_COPY.factoryDefault}
          </Link>
        </p>
      )}
    </FieldShell>
  );
}

/** A set row's label-row action: "Set here" and a ghost "Use default". */
function SetHere({
  setting,
  onUseDefault,
}: {
  setting: Setting;
  onUseDefault: (k: Setting) => void;
}) {
  return (
    <span className="flex items-center gap-2">
      <span className="text-[0.8125rem] text-muted-foreground">{RUN_SETTINGS_COPY.setHere}</span>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        aria-label={`${RUN_SETTINGS_COPY.useDefault} ${LABEL[setting].toLowerCase()}`}
        onClick={() => onUseDefault(setting)}
      >
        {RUN_SETTINGS_COPY.useDefault}
      </Button>
    </span>
  );
}

/** A set row: the setting's own editor, with "Set here" on its label row. */
function SetRow({
  setting,
  fallback,
  action,
  onClear: clear,
}: {
  setting: Setting;
  fallback: string | number | undefined;
  action: ReactNode;
  onClear: (k: Setting) => void;
}) {
  const onClear = () => clear(setting);
  switch (setting) {
    case "model":
      return <ModelField action={action} onClear={onClear} />;
    case "effort":
      return <EffortField action={action} />;
    case "credential":
      return <CredentialField action={action} />;
    case "image":
      return <ImageField action={action} onClear={onClear} />;
    case "warmWindowMinutes":
      return (
        <NumberField
          field="warmWindow"
          label={LABEL.warmWindowMinutes}
          help={RUN_SETTINGS_COPY.minutes}
          unit={RUN_SETTINGS_COPY.minutes}
          fallback={typeof fallback === "number" ? fallback : undefined}
          action={action}
          onClear={onClear}
        />
      );
  }
}

/** The agent's own credential: one of the factory's credentials (a name it holds that no longer exists stays shown). */
function CredentialField({ action }: { action: ReactNode }) {
  const { scope, own, set } = useScalar("credential");
  const note = useFieldNote("credential");
  const names = useQuery(credentialsQueryOptions).data?.map((c) => c.name) ?? [];
  const r = readString(own);
  if (!r.ok) return <WrongType field="credential" label={LABEL.credential} />;
  const value = r.value ?? "";
  if (scope.meta.asText)
    return (
      <StaticValue
        label={LABEL.credential}
        name="credential"
        mono={value !== ""}
        muted={value === ""}
        error={note.error}
        warning={note.warning}
      >
        {value || RUN_SETTINGS_COPY.none}
      </StaticValue>
    );
  const options = value && !names.includes(value) ? [value, ...names] : names;
  return (
    <FieldShell
      name="credential"
      label={LABEL.credential}
      error={note.error}
      warning={note.warning}
      action={action}
    >
      {({ id, describedBy, invalid }) => (
        <Select value={value} onValueChange={(v) => set(v)} disabled={scope.meta.readOnly}>
          <SelectTrigger
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            className="font-mono"
          >
            <SelectValue placeholder={RUN_SETTINGS_COPY.credentialPlaceholder} />
          </SelectTrigger>
          <SelectContent>
            {options.map((n) => (
              <SelectItem key={n} value={n} className="font-mono">
                {n}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </FieldShell>
  );
}

/** The agent's own image: a Docker reference, checked when the field is left. Empty removes the key. */
function ImageField({ action, onClear }: { action: ReactNode; onClear: () => void }) {
  const { scope, own, set } = useScalar("image");
  const note = useFieldNote("image");
  const r = readString(own);
  if (!r.ok) return <WrongType field="image" label={LABEL.image} />;
  const { fieldErrors, readOnly } = scope.meta;
  if (scope.meta.asText)
    return (
      <StaticValue
        label={LABEL.image}
        name="image"
        mono={r.value !== undefined}
        muted={r.value === undefined}
        error={note.error}
        warning={note.warning}
      >
        {r.value ?? RUN_SETTINGS_COPY.none}
      </StaticValue>
    );
  return (
    <FieldShell
      name="image"
      label={LABEL.image}
      error={note.error}
      warning={note.warning}
      action={action}
    >
      {({ id, describedBy, invalid }) => (
        <Input
          id={id}
          value={r.value ?? ""}
          readOnly={readOnly}
          autoComplete="off"
          spellCheck={false}
          className="font-mono"
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          onChange={(e) => {
            fieldErrors.change("image");
            if (e.target.value === "") onClear();
            set(e.target.value === "" ? undefined : e.target.value);
          }}
          onBlur={(e) => fieldErrors.blur("image", e)}
        />
      )}
    </FieldShell>
  );
}

/**
 * The Runtime row: the agent's runtime, with a ghost "Change" for a human that opens Docker | Local. Local is
 * `aria-disabled` (focusable, described) while the factory refuses it. The change is saved with the rest: the footer
 * says the agent restarts when idle, on the same session.
 */
function RuntimeRow({
  value,
  editable,
  localRefused,
  onChange,
}: {
  value: string;
  editable: boolean;
  localRefused: boolean;
  onChange: (v: "docker" | "local") => void;
}) {
  const [open, setOpen] = useState(false);
  const note = useFieldNote("runtime");
  const text = RUNTIME_LABEL[value] ?? value;
  return (
    <FieldShell
      name="runtime"
      label="Runtime"
      plainLabel
      error={note.error}
      help={open && localRefused ? RUNTIME_COPY.localDisabled : undefined}
      action={
        editable && !open ? (
          <Button
            id="run-setting-change-runtime"
            type="button"
            variant="ghost"
            size="xs"
            aria-label={`${RUN_SETTINGS_COPY.change} runtime`}
            onClick={() => setOpen(true)}
          >
            {RUN_SETTINGS_COPY.change}
          </Button>
        ) : undefined
      }
    >
      {({ id, describedBy, invalid }) =>
        open ? (
          <SegmentedControl
            id={id}
            invalid={invalid}
            legend="Runtime"
            name="runtime"
            value={value === "local" ? "local" : "docker"}
            describedBy={describedBy}
            options={RUNTIME_OPTIONS.map((o) =>
              o.value === "local" && localRefused
                ? { ...o, unavailable: true, describedBy: `${id}-help` }
                : o,
            )}
            onChange={onChange}
          />
        ) : (
          <p className="flex flex-wrap items-baseline gap-x-3 text-sm leading-5">
            <span>{text}</span>
          </p>
        )
      }
    </FieldShell>
  );
}
