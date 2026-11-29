import {
  type DefaultInheritor,
  EFFORTS,
  type FactorySettingsDto,
  type InheritedDefault,
  MODEL_ALIASES,
  MODEL_IDS,
  MODEL_MSG,
} from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { FieldNote, noteDescribedBy } from "@/components/field-note";
import { FieldShell } from "@/components/field-shell";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { credentialsQueryOptions } from "./api";
import { AgentLinks, smallClass } from "./shared";

/** The "Defaults for agents" fields of Settings → Factory (spec §13.2); the form and its state live in factory-section. */

/** Exact copy (spec §13.2). The help covers the five defaults only: the warm window stays live without a restart. */
export const DEFAULTS_COPY = {
  title: "Defaults for agents",
  help: "Agents that don't set their own follow these. Changing one restarts those agents when idle.",
  runtimeNote: "Applies to new agents only.",
  imageHelp: "Empty uses the server's image.",
  claudeDefault: "Claude Code default",
  none: "None",
  custom: "Custom…",
  aliases: "Aliases",
  modelIds: "Model ids",
  inUseList: "Agents using the default credential",
} as const;
const agents = (n: number) => `${n} agent${n === 1 ? "" : "s"}`;
export const inUseNote = (n: number) => `In use by ${agents(n)}.`;
/** The field's help, then "Used by N agents." for the agents inheriting it (spec §13.2); nobody adds nothing. */
export const withUsedBy = (help: string | undefined, heirs: DefaultInheritor[]) =>
  [help, heirs.length ? `Used by ${agents(heirs.length)}.` : undefined].filter(Boolean).join(" ") ||
  undefined;

/**
 * The footer's outcome line (spec §13.0): the live agents that inherit any changed default, each once. Archived agents
 * don't restart; the runtime applies to new agents only and the warm window stays live, so neither counts.
 */
export function restartLine(
  inheritors: FactorySettingsDto["inheritors"],
  changed: readonly InheritedDefault[],
): string | undefined {
  const live = new Set(
    changed.flatMap((k) => inheritors[k].filter((h) => !h.archived).map((h) => h.handle)),
  );
  return live.size ? `Restarts ${agents(live.size)} when idle.` : undefined;
}

/** A Select item's value for "unset": Radix Select refuses an empty one. */
export const NONE = "__none";
export const CUSTOM = "__custom";
export const KNOWN_MODELS: ReadonlySet<string> = new Set<string>([...MODEL_ALIASES, ...MODEL_IDS]);

export type InUse = { usedBy: string[]; archived: string[] };
/** The default model (the Configure picker's list): unset, the aliases, the model ids, then Custom… with a mono input. */
export function ModelDefault({
  value,
  help,
  custom,
  error,
  onPick,
  onType,
  onBlur,
}: {
  value: string;
  help: string | undefined;
  custom: boolean;
  error: string | undefined;
  onPick(v: string): void;
  onType(v: string): void;
  onBlur(e: { relatedTarget: EventTarget | null }): void;
}) {
  return (
    <div className="grid gap-2">
      <FieldShell name="defaultModel-pick" label="Model" help={help}>
        {(a) => (
          <Select value={custom ? CUSTOM : value || NONE} onValueChange={onPick}>
            <SelectTrigger id={a.id} aria-describedby={a.describedBy}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{DEFAULTS_COPY.claudeDefault}</SelectItem>
              <SelectGroup>
                <SelectLabel>{DEFAULTS_COPY.aliases}</SelectLabel>
                {MODEL_ALIASES.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectGroup>
              <SelectGroup>
                <SelectLabel>{DEFAULTS_COPY.modelIds}</SelectLabel>
                {MODEL_IDS.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectGroup>
              <SelectItem value={CUSTOM}>{DEFAULTS_COPY.custom}</SelectItem>
            </SelectContent>
          </Select>
        )}
      </FieldShell>
      {custom ? (
        <FieldShell
          name="defaultModel"
          label="Custom model"
          hideLabel
          help={MODEL_MSG.chars}
          error={error}
        >
          {(a) => (
            <Input
              id={a.id}
              name="defaultModel"
              aria-invalid={a.invalid || undefined}
              aria-describedby={a.describedBy}
              spellCheck={false}
              autoComplete="off"
              className="font-mono"
              value={value}
              onChange={(e) => onType(e.target.value)}
              onBlur={onBlur}
            />
          )}
        </FieldShell>
      ) : null}
    </div>
  );
}

export function EffortDefault({
  value,
  help,
  error,
  onChange,
}: {
  value: string;
  help: string | undefined;
  error: string | undefined;
  onChange(v: string): void;
}) {
  return (
    <FieldShell name="defaultEffort" label="Effort" help={help} error={error}>
      {(a) => (
        <Select value={value || NONE} onValueChange={(e) => onChange(e === NONE ? "" : e)}>
          <SelectTrigger
            id={a.id}
            aria-describedby={a.describedBy}
            aria-invalid={a.invalid || undefined}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>{DEFAULTS_COPY.claudeDefault}</SelectItem>
            {EFFORTS.map((e) => (
              <SelectItem key={e} value={e}>
                {e}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </FieldShell>
  );
}

/** Local is offered only when the factory allows it (or is already the default). The one non-live default. */
export function RuntimeDefault({
  value,
  allowLocal,
  error,
  onChange,
}: {
  value: string;
  allowLocal: boolean;
  error: string | undefined;
  onChange(v: "docker" | "local"): void;
}) {
  const options =
    allowLocal || value === "local"
      ? ([
          { value: "docker", label: "Docker" },
          { value: "local", label: "Local" },
        ] as const)
      : ([{ value: "docker", label: "Docker" }] as const);
  const id = "field-defaultRuntime";
  return (
    <div data-field="" className="grid min-w-0 gap-1.5">
      <SegmentedControl
        id={id}
        legend="Runtime"
        legendVisible
        name="defaultRuntime"
        value={value === "local" ? "local" : "docker"}
        options={options}
        describedBy={noteDescribedBy(id, { help: DEFAULTS_COPY.runtimeNote, error })}
        invalid={Boolean(error)}
        onChange={onChange}
      />
      <FieldNote id={id} help={DEFAULTS_COPY.runtimeNote} error={error} />
    </div>
  );
}

/**
 * The default credential: None or one of the factory's credentials, by name (never a value). A name that no longer
 * exists stays shown. A refused clear lists the agents relying on it in place, archived ones marked.
 */
export function CredentialDefault({
  value,
  help,
  error,
  inUse,
  onChange,
}: {
  value: string;
  help: string | undefined;
  error: string | undefined;
  inUse: InUse | undefined;
  onChange(v: string): void;
}) {
  const names = useQuery(credentialsQueryOptions).data?.map((c) => c.name) ?? [];
  const options = value && !names.includes(value) ? [value, ...names] : names;
  return (
    <FieldShell
      name="defaultCredential"
      label="Default credential"
      help={help}
      error={error}
      below={inUse && error ? <InUseList inUse={inUse} /> : null}
    >
      {(a) => (
        <Select value={value || NONE} onValueChange={(c) => onChange(c === NONE ? "" : c)}>
          <SelectTrigger
            id={a.id}
            aria-describedby={a.describedBy}
            aria-invalid={a.invalid || undefined}
            className="font-mono"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>{DEFAULTS_COPY.none}</SelectItem>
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

function InUseList({ inUse }: { inUse: InUse }) {
  return (
    <ul aria-label={DEFAULTS_COPY.inUseList} className={`${smallClass} grid gap-0.5`}>
      {inUse.usedBy.map((h) => (
        <li key={h}>
          <AgentLinks handles={[h]} />
        </li>
      ))}
      {inUse.archived.map((h) => (
        <li key={`archived-${h}`}>
          <AgentLinks handles={[h]} />
          {" (archived)"}
        </li>
      ))}
    </ul>
  );
}
