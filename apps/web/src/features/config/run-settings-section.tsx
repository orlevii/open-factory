import { HARNESSES, type HarnessId, harnessIdSchema } from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CircleAlert } from "lucide-react";
import { useState } from "react";
import { flushSync } from "react-dom";
import { FieldNote } from "@/components/field-note";
import { FieldShell } from "@/components/field-shell";
import { MiddleTruncate } from "@/components/middle-truncate";
import { ReadOnlyLine } from "@/components/read-only-line";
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
import { LocalFullAccessBadge, LocalRiskBlock, localRiskCopy } from "@/features/agents/local-risk";
import {
  credentialsQueryOptions,
  factorySettingsQueryOptions,
  harnessesQueryOptions,
  harnessModelsQueryOptions,
} from "@/features/settings/api";
import { useChiefLock } from "./chief-lock";
import { EffortField } from "./effort-field";
import { FIELD_PATHS } from "./fields";
import { RUN_SETTINGS_COPY, RUNTIME_COPY } from "./messages";
import { ModelField } from "./model-field";
import { NumberField } from "./number-field";
import {
  type RuntimeRisk,
  runtimeNeedsAck,
  useRuntimeRiskContext,
  useRuntimeRiskState,
} from "./runtime-risk";
import { ReadOnlyScope, useConfigScope, useFieldNote } from "./scope";
import { Section, WrongType } from "./section";
import { isRec, readString } from "./tolerant";
import { useScalar } from "./use-scalar";

/** A profile has no credential (spec §13.5): the agent created from it picks its own. */
type Row = "model" | "effort" | "credential" | "image" | "warmWindowMinutes";
/** The rows in the spec's order (§13.3); Runtime follows them. */
const ROWS: readonly Row[] = ["model", "effort", "credential", "image", "warmWindowMinutes"];
const PROFILE_ROWS = ROWS.filter((k) => k !== "credential");

/**
 * How a harness words its unset model and effort (spec §13.6, §17.1). Each harness offers its own model list, with
 * its default's label in the unset item.
 */
const HARNESS_MODELS: Record<HarnessId, { unset: string; unsetEffort: string }> = {
  claude: { unset: RUN_SETTINGS_COPY.claudeDefault, unsetEffort: RUN_SETTINGS_COPY.claudeDefault },
  codex: { unset: RUN_SETTINGS_COPY.codexDefault, unsetEffort: RUN_SETTINGS_COPY.modelDefault },
};

/**
 * The model and effort rows' labels and options for a harness. A slow or failed list reads as no list: the harness's
 * default label, no spinner, nothing shifts when it lands.
 */
export function useModelRows(harness: HarnessId | null, model: string | undefined) {
  const query = useQuery({
    ...harnessModelsQueryOptions(harness ?? "claude"),
    enabled: Boolean(harness),
  });
  if (!harness)
    return {
      unsetModel: RUN_SETTINGS_COPY.claudeDefault,
      unsetEffort: RUN_SETTINGS_COPY.claudeDefault,
    };
  const meta = HARNESS_MODELS[harness];
  const models = query.data ?? [];
  // The list is on its way: a model that is set may well be in it, so nothing reads it as custom yet.
  const pending = query.isPending;
  const def = models.find((m) => m.default);
  const chosen = model === undefined ? def : models.find((m) => m.id === model);
  return {
    models,
    pending,
    efforts: chosen?.efforts ?? def?.efforts ?? HARNESSES[harness].efforts,
    unsetModel: def ? `${meta.unset} (${def.id})` : meta.unset,
    unsetEffort: meta.unsetEffort,
  };
}

const WARM_LABEL = "Warm window";
const RUNTIME_LABEL: Record<string, string> = { docker: "Docker", local: "Local" };
const RUNTIME_OPTIONS = [
  { value: "docker", label: "Docker" },
  { value: "local", label: "Local" },
] as const;
const OVERRIDE_ID = "run-setting-override-warmWindowMinutes";
const WARM_KEY = FIELD_PATHS.warmWindow[1] as string;

/**
 * Run settings (spec §13.3): Model, Effort, Credential and Image are the agent's own, set in agent.yaml (empty removes
 * the key; the placeholder says what applies). Only the warm window inherits the factory's setting: its value with
 * "Factory setting" linked to Settings and a ghost Override, or "Set here" with its editor and "Use default", which
 * removes the key. Runtime is the agent's own: a human changes it with "Change" (spec §7.1a); read-only for a spawned
 * agent, whose configuration can't be edited.
 */
export function RunSettingsSection({ harness }: { harness: HarnessId | null }) {
  return (
    <RunSettings
      rows={ROWS}
      harness={harness}
      file="agent.yaml"
      fixYaml={RUN_SETTINGS_COPY.fixYaml}
    />
  );
}

/** A profile's Run settings (spec §13.5): the same rows over profile.yaml, without the credential. */
export function ProfileRunSettingsSection() {
  const { yaml } = useConfigScope().state.doc;
  const parsed = harnessIdSchema.safeParse(isRec(yaml) ? yaml.harness : undefined);
  return (
    <RunSettings
      rows={PROFILE_ROWS}
      harness={parsed.success ? parsed.data : null}
      file="profile.yaml"
      fixYaml={RUN_SETTINGS_COPY.fixProfileYaml}
    />
  );
}

function RunSettings({
  rows,
  harness,
  file,
  fixYaml,
}: {
  rows: readonly Row[];
  /** The agent's harness; null when it can't be known (an agent.yaml that doesn't parse): shown as Unknown, never guessed. */
  harness: HarnessId | null;
  /** The file the harness is read from: named in the note when it can't be read. */
  file: "agent.yaml" | "profile.yaml";
  /** What the rows say when the yaml file doesn't parse: the file tab to fix it in. */
  fixYaml: string;
}) {
  const s = useConfigScope();
  const factory = useQuery(factorySettingsQueryOptions).data;
  // Override of the warm window: the editor shows with nothing written until a number is typed.
  const [warmOpened, setWarmOpened] = useState(false);
  const { yaml } = s.state.doc;
  const { effective } = s.state;
  const { update } = s.actions;
  const { readOnly, fieldErrors } = s.meta;
  // agent.yaml that doesn't parse (a hand edit): nothing to write into, so the rows show what applies, no actions.
  const readable = isRec(yaml);
  // The page's acknowledgement of a switch to Local (a harness with a `localRisk`); a form on its own keeps its own.
  const ownRisk = useRuntimeRiskState();
  const risk = useRuntimeRiskContext() ?? ownRisk;
  const harnessMeta = useQuery(harnessesQueryOptions).data?.find((h) => h.id === harness);
  const [announce, setAnnounce] = useState("");
  const modelRows = useModelRows(
    harness,
    readable && typeof yaml.model === "string" ? yaml.model : undefined,
  );

  // The factory's warm window follows the draft; `effective` stands in while the settings haven't loaded.
  const inheritedWarm = factory
    ? factory.warmWindowMinutes
    : effective?.sources.warmWindowMinutes === "factory"
      ? effective.values.warmWindowMinutes
      : undefined;
  const warmSet = readable && (yaml[WARM_KEY] !== undefined || warmOpened);

  function overrideWarm() {
    flushSync(() => {
      if (inheritedWarm !== undefined) update(FIELD_PATHS.warmWindow, () => inheritedWarm);
      else setWarmOpened(true);
    });
    document.getElementById("field-warmWindow")?.focus();
  }

  function inheritWarm() {
    fieldErrors.change("warmWindow");
    flushSync(() => {
      update(FIELD_PATHS.warmWindow, () => undefined);
      setWarmOpened(false);
    });
    document.getElementById(OVERRIDE_ID)?.focus();
  }

  const runtimeValue =
    (readable && typeof yaml.runtime === "string" ? yaml.runtime : undefined) ??
    effective?.values.runtime ??
    "docker";

  const savedRuntime = s.state.savedYaml?.runtime;
  // A Chief of Staff's runtime, image and warm window are built in (CoS spec §3.4); its owner may still move a Local one
  // to Docker, the one runtime change the server takes for it.
  const chief = useChiefLock();
  const runtimeEditable =
    readable && !readOnly && (!chief || (chief.owner && savedRuntime === "local"));
  const builtInRow = (k: Row) => chief !== null && (k === "image" || k === "warmWindowMinutes");
  const needsAck = runtimeNeedsAck(harnessMeta?.localRisk, savedRuntime, runtimeValue);

  /**
   * A human's runtime change (spec §7.1a). Bypass needs Docker, so a switch to Local takes it back to Auto. Choosing
   * Docker puts the acknowledgement back (choosing Local again asks again); a switch that needs it is announced.
   */
  function chooseRuntime(v: "docker" | "local") {
    update(FIELD_PATHS.runtime, () => v);
    if (v === "local" && readable && yaml.permission_mode === "bypass")
      update(FIELD_PATHS.permissionMode, () => "auto");
    if (v === "docker") {
      risk.reset();
      setAnnounce("");
    } else if (runtimeNeedsAck(harnessMeta?.localRisk, savedRuntime, v))
      setAnnounce(localRiskCopy(harnessMeta?.label ?? "").announce);
  }

  function renderRow(k: Row) {
    const row = renderEditableRow(k, readOnly || builtInRow(k));
    return builtInRow(k) ? <ReadOnlyScope>{row}</ReadOnlyScope> : row;
  }

  function renderEditableRow(k: Row, readOnly: boolean) {
    // The harness can't be read, so what its model and effort default to isn't known either: never guessed.
    if (harness === null && (k === "model" || k === "effort"))
      return <UnknownRow name={k} label={k === "model" ? "Model" : "Effort"} />;
    switch (k) {
      case "model":
        return (
          <ModelField
            unsetLabel={modelRows.unsetModel}
            models={modelRows.models}
            pending={modelRows.pending}
          />
        );
      case "effort":
        return (
          <EffortField
            unsetLabel={modelRows.unsetEffort}
            {...(modelRows.efforts?.length ? { efforts: modelRows.efforts } : {})}
          />
        );
      case "credential":
        return <CredentialField harness={harness} />;
      case "image":
        return (
          // What this scope would run with the field empty: an agent's resolved image, else the server's default (a
          // profile has no effective config); nothing until either is known, never prose drawn as a reference.
          <ImageField placeholder={effective?.values.image ?? s.state.host?.defaultImage} />
        );
      default:
        return warmSet ? (
          <NumberField
            field="warmWindow"
            label={WARM_LABEL}
            help={RUN_SETTINGS_COPY.minutes}
            unit={RUN_SETTINGS_COPY.minutes}
            fallback={inheritedWarm}
            action={readOnly ? undefined : <SetHere onUseDefault={inheritWarm} />}
            onClear={() => setWarmOpened(true)}
          />
        ) : (
          <InheritedWarmRow
            value={inheritedWarm}
            onOverride={readable && !readOnly ? overrideWarm : undefined}
          />
        );
    }
  }

  return (
    <Section id="run-settings" title={RUN_SETTINGS_COPY.title}>
      <div data-run-setting="harness" className="grid gap-0.5">
        <ReadOnlyLine label="Harness">
          {harness === null ? RUN_SETTINGS_COPY.unknownHarness : HARNESSES[harness].label}
        </ReadOnlyLine>
        {harness === null ? (
          <UnreadableHarnessNote file={file} />
        ) : (
          <p className="text-[0.8125rem] leading-[1.125rem] text-muted-foreground">
            {RUN_SETTINGS_COPY.fixed}
          </p>
        )}
      </div>
      <div data-run-setting="runtime">
        {/* The row's own FieldNote is the one reserved note line (18px; an error shows there): no second blank slot. */}
        <RuntimeRow
          value={runtimeValue}
          editable={runtimeEditable}
          builtIn={chief !== null}
          localRefused={factory?.allowLocalRuntime === false}
          onChange={chooseRuntime}
          riskLabel={harnessMeta?.localRisk ? harnessMeta.label : undefined}
          askRisk={needsAck}
          risk={risk}
          forProfile={file === "profile.yaml"}
          announce={announce}
        />
      </div>
      {rows.map((k) => (
        <div key={k} data-run-setting={k}>
          {renderRow(k)}
        </div>
      ))}
      {readable ? null : <p className="text-[0.8125rem] text-muted-foreground">{fixYaml}</p>}
    </Section>
  );
}

/** A row whose value can't be known (agent.yaml unreadable): a disabled select reading a muted Unknown, as Credential does. */
function UnknownRow({ name, label }: { name: string; label: string }) {
  return (
    <FieldShell name={name} label={label}>
      {({ id, describedBy }) => (
        <Select disabled>
          <SelectTrigger id={id} aria-describedby={describedBy}>
            <SelectValue placeholder={RUN_SETTINGS_COPY.unknownHarness} />
          </SelectTrigger>
          <SelectContent />
        </Select>
      )}
    </FieldShell>
  );
}

/** The Harness row's note when the file can't be read: the alert and the words, the file name a link to its tab. */
function UnreadableHarnessNote({ file }: { file: "agent.yaml" | "profile.yaml" }) {
  const { onShowRaw } = useConfigScope().meta;
  const [before, after] = RUN_SETTINGS_COPY.unreadableHarness.split("{file}");
  return (
    <p className="flex items-start gap-1.5 text-[0.8125rem] leading-[1.125rem] text-destructive">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0">
        {before}
        {onShowRaw ? (
          <button
            type="button"
            className="rounded-sm underline underline-offset-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => onShowRaw({ file })}
          >
            {file}
          </button>
        ) : (
          file
        )}
        {after}
      </span>
    </p>
  );
}

function InheritedWarmRow({
  value,
  onOverride,
}: {
  value: number | undefined;
  onOverride?: () => void;
}) {
  return (
    <FieldShell
      name="run-warmWindowMinutes"
      label={WARM_LABEL}
      plainLabel
      action={
        onOverride ? (
          <Button
            id={OVERRIDE_ID}
            type="button"
            variant="ghost"
            size="xs"
            aria-label={`${RUN_SETTINGS_COPY.override} warm window`}
            onClick={onOverride}
          >
            {RUN_SETTINGS_COPY.override}
          </Button>
        ) : undefined
      }
    >
      {() => (
        <p className="flex flex-wrap items-baseline gap-x-3 text-sm leading-5 [overflow-wrap:anywhere]">
          <span>{value === undefined ? "" : `${value} ${RUN_SETTINGS_COPY.minutes}`}</span>
          <Link
            to="/settings/factory"
            className="text-[0.8125rem] text-muted-foreground underline-offset-4 hover:underline"
          >
            {RUN_SETTINGS_COPY.factorySetting}
          </Link>
        </p>
      )}
    </FieldShell>
  );
}

/** The warm window's label-row action when set: "Set here" and a ghost "Use default". */
function SetHere({ onUseDefault }: { onUseDefault: () => void }) {
  return (
    <span className="flex items-center gap-2">
      <span className="text-[0.8125rem] text-muted-foreground">{RUN_SETTINGS_COPY.setHere}</span>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        aria-label={`${RUN_SETTINGS_COPY.useDefault} warm window`}
        onClick={onUseDefault}
      >
        {RUN_SETTINGS_COPY.useDefault}
      </Button>
    </span>
  );
}

/**
 * The agent's own credential: one of the factory's credentials for its harness (a name it holds that no longer exists,
 * or is for another harness, stays shown; the server refuses saving it). An unknown harness offers none.
 */
function CredentialField({ harness }: { harness: HarnessId | null }) {
  const { scope, own, set } = useScalar("credential");
  const { effective, doc } = useConfigScope().state;
  const note = useFieldNote("credential");
  const names =
    useQuery(credentialsQueryOptions)
      .data?.filter((c) => c.harness === harness)
      .map((c) => c.name) ?? [];
  const r = readString(own);
  if (!r.ok) return <WrongType field="credential" label="Credential" />;
  const value = r.value ?? "";
  // A spawned agent has no credential of its own (agent.yaml has none): the one shown is its spawner's.
  const shown = effective?.values.credential || value;
  if (scope.meta.asText)
    return (
      <StaticValue
        label="Credential"
        name="credential"
        mono={shown !== ""}
        muted={shown === ""}
        error={note.error}
        warning={note.warning}
      >
        {shown || RUN_SETTINGS_COPY.none}
      </StaticValue>
    );
  const options = value && !names.includes(value) ? [value, ...names] : names;
  return (
    <FieldShell
      name="credential"
      label="Credential"
      error={note.error}
      warning={note.warning}
      help={RUN_SETTINGS_COPY.credentialNote}
    >
      {({ id, describedBy, invalid }) => (
        <Select value={value} onValueChange={(v) => set(v)} disabled={scope.meta.readOnly}>
          <SelectTrigger
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            className="font-mono"
          >
            <SelectValue
              placeholder={
                isRec(doc.yaml)
                  ? RUN_SETTINGS_COPY.credentialPlaceholder
                  : RUN_SETTINGS_COPY.unknownHarness
              }
            />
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
function ImageField({ placeholder }: { placeholder: string | undefined }) {
  const { scope, own, set } = useScalar("image");
  const note = useFieldNote("image");
  const r = readString(own);
  if (!r.ok) return <WrongType field="image" label="Image" />;
  const { fieldErrors, readOnly } = scope.meta;
  if (scope.meta.asText)
    return (
      <StaticValue
        label="Image"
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
      label="Image"
      error={note.error}
      warning={note.warning}
      help={RUN_SETTINGS_COPY.imageNote}
    >
      {({ id, describedBy, invalid }) => (
        // An empty field shows what this scope would run. A native placeholder can only cut its end, so it stays for
        // assistive tech but is drawn transparent, and the reference shows middle-truncated over it, full in the tooltip.
        <div className="relative min-w-0">
          <Input
            id={id}
            value={r.value ?? ""}
            placeholder={placeholder}
            title={r.value === undefined ? placeholder : undefined}
            readOnly={readOnly}
            autoComplete="off"
            spellCheck={false}
            className="font-mono placeholder:text-transparent"
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            onChange={(e) => {
              fieldErrors.change("image");
              set(e.target.value === "" ? undefined : e.target.value);
            }}
            onBlur={(e) => fieldErrors.blur("image", e)}
          />
          {r.value === undefined && placeholder !== undefined && (
            <span
              aria-hidden="true"
              data-image-placeholder=""
              className="pointer-events-none absolute inset-y-0 inset-x-[calc(0.625rem+1px)] flex items-center font-mono text-sm text-muted-foreground pointer-coarse:text-base forced-colors:hidden"
            >
              <MiddleTruncate text={placeholder} keepEnd />
            </span>
          )}
        </div>
      )}
    </FieldShell>
  );
}

/**
 * The Runtime row: the agent's runtime, with a ghost "Change" for a human that opens Docker | Local. Local is
 * `aria-disabled` (focusable, described) while the factory refuses it. The change is saved with the rest: the footer
 * says the agent restarts when idle, on the same session.
 *
 * A harness with a local risk (spec §17.1a): a saved Local reads with the "Local · full access" badge and its note; a
 * pending switch to Local from something else opens the risk block under the control, validated by Save in this row's
 * note line. The block is derived from the saved and pending runtimes: Docker or Discard removes it, with no effect.
 */
function RuntimeRow({
  value,
  editable,
  localRefused,
  onChange,
  riskLabel,
  askRisk,
  risk,
  forProfile,
  announce,
  builtIn = false,
}: {
  value: string;
  editable: boolean;
  /** A Chief of Staff's: Local always reads "Local · full access". */
  builtIn?: boolean;
  localRefused: boolean;
  onChange: (v: "docker" | "local") => void;
  /** The harness's label when running it locally widens what an agent can touch; undefined otherwise. */
  riskLabel: string | undefined;
  /** The pending runtime is a switch to Local that needs the acknowledgement. */
  askRisk: boolean;
  risk: RuntimeRisk;
  /** The profile editor's wording (a profile's agents, not this agent). */
  forProfile: boolean;
  announce: string;
}) {
  const [open, setOpen] = useState(false);
  const { identity } = useConfigScope();
  const note = useFieldNote("runtime");
  const text = RUNTIME_LABEL[value] ?? value;
  const copy = localRiskCopy(riskLabel ?? "");
  const refused =
    askRisk && risk.refused && !risk.checked
      ? forProfile
        ? copy.profileError
        : copy.switchError(identity?.saved.handle ?? "")
      : undefined;
  const error = refused ?? note.error;
  // A Local Chief of Staff always carries the badge, whatever its harness, as onboarding showed it (step-meet).
  const standing = value === "local" && (riskLabel !== undefined || builtIn);
  // A switch to Local that needs the acknowledgement (here or from the raw tab) always shows its block.
  if (!open && !askRisk)
    return (
      <div data-field="" className="grid min-w-0 gap-1.5">
        <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3">
            <ReadOnlyLine label="Runtime">{text}</ReadOnlyLine>
            {standing ? <LocalFullAccessBadge /> : null}
          </div>
          {editable && (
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
          )}
        </div>
        <FieldNote
          id="field-runtime"
          error={error}
          help={standing ? RUN_SETTINGS_COPY.runsLocally : undefined}
        />
      </div>
    );
  return (
    <FieldShell
      name="runtime"
      label="Runtime"
      plainLabel
      error={error}
      help={localRefused ? RUNTIME_COPY.localDisabled : undefined}
    >
      {({ id, describedBy, invalid }) => (
        <>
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
          {askRisk ? (
            <LocalRiskBlock
              label={riskLabel ?? ""}
              variant={forProfile ? "profile" : "agent"}
              checked={risk.checked}
              onChange={risk.setChecked}
              invalid={Boolean(refused)}
              describedBy={refused ? `${id}-error` : undefined}
            />
          ) : null}
          <p role="status" aria-live="polite" className="sr-only">
            {askRisk ? announce : ""}
          </p>
        </>
      )}
    </FieldShell>
  );
}
