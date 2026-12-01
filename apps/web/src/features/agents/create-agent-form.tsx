import { EFFORTS, MODEL_ALIASES, MODEL_IDS } from "@open-factory/shared";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import {
  createContext,
  type FormEvent,
  type ReactNode,
  type RefObject,
  useContext,
  useMemo,
  useState,
} from "react";
import { FieldNote, noteDescribedBy } from "@/components/field-note";
import { FieldShell } from "@/components/field-shell";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { HarnessField } from "@/features/agents/harness-field";
import {
  DescriptionField,
  DisplayNameField,
  HandleField,
  ManageOrgField,
  ManagerField,
} from "@/features/agents/identity";
import { LocalRiskBlock, useFullAccess } from "@/features/agents/local-risk";
import {
  MissingSecretLine,
  ProfileField,
  type ProfileOption,
  ProfileSummary,
} from "@/features/agents/profile-field";
import { ProjectGrantPicker } from "@/features/agents/project-grant-picker";
import { SoleHarnessLine } from "@/features/agents/sole-harness-line";
import type { CreateAgentState } from "@/features/agents/use-create-agent-state";
import { effortLabel } from "@/features/config/effort-field";
import { KitPicker } from "@/features/config/kits-section";
import { KITS_COPY, RUNTIME_COPY } from "@/features/config/messages";
import { RefusalNote, refusalOf, SpawnPicker, validOf } from "@/features/config/spawning-section";
import { profilesQueryOptions } from "@/features/profiles/api";
import {
  credentialsQueryOptions,
  harnessesQueryOptions,
  projectsQueryOptions,
  secretsQueryOptions,
} from "@/features/settings/api";
import { AddCredentialForm } from "@/features/settings/forms/add-credential-form";
import { AddProjectForm } from "@/features/settings/forms/add-project-form";
import { AddSecretForm } from "@/features/settings/forms/add-secret-form";
import { withItem, withSecret } from "@/features/sheets/add-to-list";
import { InlineAddTrigger } from "@/features/sheets/inline-add";
import { MoreOptions } from "@/features/sheets/more-options";

const KIND_LABEL = {
  oauth_token: "OAuth token",
  api_key: "API key",
  chatgpt: "ChatGPT account",
} as const;
/** An option's second line: the kind, then any state that matters (spec §17.1). */
const credentialLine = (c: {
  kind: keyof typeof KIND_LABEL;
  rejected: boolean;
  rateLimit: unknown;
}) =>
  [KIND_LABEL[c.kind], c.rejected ? "Rejected" : c.rateLimit ? "Rate limited" : undefined]
    .filter(Boolean)
    .join(" · ");
/** The zero-credential state: its own action, which opens the inline New credential form. */
const ZERO_CREDENTIALS = "Add a credential";
const RUNTIMES = [
  { value: "docker", label: "Docker" },
  { value: "local", label: "Local" },
] as const;

const Ctx = createContext<CreateAgentState | null>(null);
function useCreate(): CreateAgentState {
  const s = useContext(Ctx);
  if (!s) throw new Error("CreateAgentForm parts render inside <CreateAgentForm>");
  return s;
}
const byId = (id: string) => () => document.getElementById(id);

/**
 * The create form as one compound form (composition: explicit parts, no boolean variants): the root owns the <form>
 * and shares the state; `.Harness`, `.Handle`, `.Manager`, `.Profile` and `.More` are the pieces a sheet composes, in order.
 */
function CreateAgentFormRoot({
  state,
  formRef,
  onSubmit,
  children,
}: {
  state: CreateAgentState;
  formRef: RefObject<HTMLFormElement | null>;
  onSubmit(e: FormEvent): void;
  children: ReactNode;
}) {
  return (
    <Ctx.Provider value={state}>
      <form ref={formRef} onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
        {children}
      </form>
    </Ctx.Provider>
  );
}

/**
 * The harness, first (it scopes every field below it): a radiogroup of the installed harnesses, or the read-only line
 * while only one is (or none can be shown). A polite region says when a change cleared what it scopes.
 */
function Harness() {
  const s = useCreate();
  return (
    <div className="grid gap-1.5">
      {s.harnesses.length > 1 ? (
        <HarnessField value={s.harnessId} onChange={s.pickHarness} harnesses={s.harnesses} />
      ) : (
        <SoleHarnessLine attempted={s.harnessAttempted} />
      )}
      <span role="status" aria-label="Harness changes" aria-live="polite" className="sr-only">
        {s.announced.reset}
      </span>
    </div>
  );
}

/** The first field to type in; the sheet focuses it on open (phones focus the drawer instead). */
function Handle() {
  const s = useCreate();
  return (
    <HandleField
      mode="create"
      value={s.d.handle}
      onChange={s.set.handle}
      onBlur={() => s.blur("handle")}
      error={s.errors.handle}
    />
  );
}

/** Defaults to you, or to the agent whose menu opened the sheet. Every live principal is a valid manager. */
function Manager() {
  const s = useCreate();
  return (
    <ManagerField
      value={s.d.managerRef}
      onChange={s.set.manager}
      error={s.errors.reportsTo}
      help={s.notes.reportsTo}
    />
  );
}

/** From profile: not rendered when no profile exists. The chosen profile's summary, and its missing secrets, sit below. */
function Profile() {
  const s = useCreate();
  // This harness's profiles only; one that doesn't parse (no harness) still lists, with its errors.
  const profiles: ProfileOption[] = useSuspenseQuery(profilesQueryOptions).data.profiles.filter(
    (p) => !p.harness || !s.harnessId || p.harness === s.harnessId,
  );
  // A local run on a harness with a `localRisk` (the server's list) is marked on its option (spec §17.1a).
  const harnessList = useQuery(harnessesQueryOptions).data;
  const fullAccess = new Set(
    useSuspenseQuery(profilesQueryOptions)
      .data.profiles.filter(
        (p) => p.runtime === "local" && harnessList?.some((h) => h.id === p.harness && h.localRisk),
      )
      .map((p) => p.name),
  );
  const secretForm = s.secretAdd.open && (
    <AddSecretForm
      key={s.secretAdd.round}
      frame="embedded"
      embed={s.secretAdd.embed}
      initialName={s.secretAdd.embed.start.name ?? ""}
      existing={(s.secrets ?? []).map((x) => x.key)}
      onCancel={s.secretAdd.cancel}
      // The warning goes with the secrets cache; From profile is the field it served.
      onDone={(x) =>
        void s.secretAdd.finish(
          secretsQueryOptions.queryKey,
          withSecret(x),
          () => {},
          byId("field-profile"),
        )
      }
    />
  );
  return (
    <ProfileField
      value={s.d.profile ?? ""}
      onChange={s.setProfile}
      profiles={profiles}
      describedBy={s.config ? "profile-summary" : undefined}
      fullAccess={fullAccess}
    >
      {s.config && (
        <ProfileSummary
          config={s.config}
          issues={s.profileIssues}
          missingSecrets={s.missingSecrets}
          addSecret={s.secretAdd}
          secretForm={secretForm}
        />
      )}
    </ProfileField>
  );
}

function Kits() {
  const s = useCreate();
  const [said, setSaid] = useState("");
  const kits = s.d.kits;
  // A server refusal (a kit a local agent carries) is the field's note, as on Configure's Kits.
  const error = s.errors.kits;
  return (
    <div data-field="" className="grid min-w-0 gap-1.5">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <p className="text-[0.8125rem] font-medium">Kits</p>
        <KitPicker
          kits={kits}
          data={s.kits.data?.kits}
          isPending={s.kits.isPending}
          isError={s.kits.isError && !s.kits.data}
          describedBy={noteDescribedBy("field-kits", { error })}
          invalid={Boolean(error)}
          onAdd={(name) => s.set.kits(kits.includes(name) ? kits : [...kits, name])}
          announce={setSaid}
        />
      </div>
      <ol aria-label="Kits" className="grid">
        <li className="flex min-h-9 items-center gap-2 px-2">
          <span className="min-w-0 flex-1 font-mono text-[0.8125rem]">default</span>
          <span className="shrink-0 text-[0.8125rem] text-muted-foreground">
            {KITS_COPY.alwaysFirst}
          </span>
        </li>
        {kits.map((name) => (
          <li key={name} data-kit={name} className="flex min-h-9 items-center gap-2 px-2">
            <span className="min-w-0 flex-1 font-mono text-[0.8125rem] [overflow-wrap:anywhere]">
              {name}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`${KITS_COPY.remove} ${name}`}
              onClick={() => s.set.kits(kits.filter((k) => k !== name))}
            >
              <X aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ol>
      <FieldNote id="field-kits" error={error} />
      <span role="status" className="sr-only">
        {said}
      </span>
    </div>
  );
}

function Spawning() {
  const s = useCreate();
  const profiles = useSuspenseQuery(profilesQueryOptions);
  const valid = useMemo(
    () => validOf(profiles.data.profiles, s.credentialsAll),
    [profiles.data, s.credentialsAll],
  );
  const fullAccess = useFullAccess();
  // The agent being created is the spawner: its harness (once known) and its runtime, docker unless it says local.
  const spawner = s.harnessId
    ? { harness: s.harnessId, runtime: s.d.runtime ?? "docker", allowLocal: s.allowLocal }
    : undefined;
  const picked = s.d.maySpawn;
  const error = s.errors.maySpawn;
  const slot = {
    id: "field-maySpawn",
    invalid: Boolean(error),
    describedBy: noteDescribedBy("field-maySpawn", { error }),
    add: (v: string) => s.set.maySpawn(picked.includes(v) ? picked : [...picked, v]),
    reveal: () => {},
    remove: (v: string) => s.set.maySpawn(picked.filter((p) => p !== v)),
  };
  return (
    <div data-field="" className="grid min-w-0 gap-1.5">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <p className="text-[0.8125rem] font-medium">May spawn</p>
        <SpawnPicker
          slot={slot}
          valid={valid}
          spawner={spawner}
          fullAccess={fullAccess}
          picked={picked}
          isPending={false}
          isError={false}
        />
      </div>
      {picked.length === 0 ? (
        <p className="px-2 text-sm text-muted-foreground">Off</p>
      ) : (
        <ul aria-label="May spawn" className="grid">
          {picked.map((name) => (
            <li key={name} className="flex min-h-9 items-center gap-2 px-2">
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="font-mono text-[0.8125rem] [overflow-wrap:anywhere]">{name}</span>
                {(() => {
                  const p = valid.get(name);
                  const refusal = p && refusalOf(p, spawner);
                  return refusal ? <RefusalNote refusal={refusal} link /> : null;
                })()}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Remove ${name}`}
                onClick={() => slot.remove(name)}
              >
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <FieldNote id="field-maySpawn" error={error} />
    </div>
  );
}

function Credential() {
  const s = useCreate();
  const [added, setAdded] = useState<string>();
  const trigger = <InlineAddTrigger add={s.credentialAdd}>New credential</InlineAddTrigger>;
  const form = s.credentialAdd.open && (
    <AddCredentialForm
      key={`${s.credentialAdd.round}-${s.harnessId}`}
      frame="embedded"
      harness={s.harness}
      embed={s.credentialAdd.embed}
      existing={s.credentialNames}
      onCancel={s.credentialAdd.cancel}
      onDone={(c) =>
        void s.credentialAdd.finish(
          credentialsQueryOptions.queryKey,
          withItem(c),
          () => {
            s.set.credential(c.name);
            // A ChatGPT sign-in toasts "Added <name>" itself: no second line.
            if (c.kind !== "chatgpt") setAdded(`Added ${c.name}.`);
          },
          byId("field-credential"),
        )
      }
    />
  );
  if (s.noCredentials)
    // Nothing to pick: the field is the action that adds one; it opens itself, and Create stays off until one exists.
    return (
      <div data-field="" className="grid min-w-0 gap-1.5">
        <p className="text-[0.8125rem] leading-none font-medium">Credential</p>
        <div>
          <InlineAddTrigger add={s.credentialAdd}>{ZERO_CREDENTIALS}</InlineAddTrigger>
        </div>
        {form}
      </div>
    );
  return (
    <FieldShell
      name="credential"
      label="Credential"
      error={s.errors.credential}
      help={
        s.notes.credential ??
        added ??
        (s.credentialFromProfile ? `From profile ${s.credentialFromProfile}.` : undefined)
      }
      action={trigger}
      below={form}
    >
      {(a) => (
        <Select
          value={s.d.credential ?? ""}
          onValueChange={(v) => {
            s.set.credential(v);
            setAdded(undefined);
          }}
        >
          <SelectTrigger
            id={a.id}
            aria-invalid={a.invalid || undefined}
            aria-describedby={a.describedBy}
            onBlur={() => s.blur("credential")}
          >
            <SelectValue placeholder="Choose a credential" />
          </SelectTrigger>
          <SelectContent>
            {s.credentials?.map((c) => (
              // A rejected credential isn't pickable: it stays listed, said on its second line.
              <SelectItem
                key={c.name}
                value={c.name}
                disabled={c.rejected}
                textValue={c.name}
                description={credentialLine(c)}
              >
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </FieldShell>
  );
}

function Projects() {
  const s = useCreate();
  const form = s.projectAdd.open && (
    <AddProjectForm
      key={s.projectAdd.round}
      frame="embedded"
      embed={s.projectAdd.embed}
      existing={(s.projects ?? []).map((p) => p.name)}
      onCancel={s.projectAdd.cancel}
      onDone={(p) =>
        void s.projectAdd.finish(
          projectsQueryOptions.queryKey,
          withItem(p),
          () => s.set.projects([...s.d.projects.filter((x) => x !== p.name), p.name]),
          () => document.querySelector<HTMLElement>(`[data-project="${CSS.escape(p.name)}"]`),
        )
      }
    />
  );
  return (
    <ProjectGrantPicker
      projects={s.projects}
      value={s.d.projects}
      error={s.errors.projects}
      help={s.notes.projects}
      onChange={s.set.projects}
      add={
        <div className="grid gap-0">
          <div className="flex flex-wrap gap-2">
            <InlineAddTrigger add={s.projectAdd}>Add project</InlineAddTrigger>
          </div>
          {form}
        </div>
      }
    />
  );
}

/** Runtime, and the risk block of a Local run the harness gates (§17.1a), under the control. */
function RuntimeRow() {
  const s = useCreate();
  // A harness that runs nowhere but Docker has no runtime to choose.
  if (s.harness && !s.harness.runtimes.includes("local")) return null;
  const note = s.errors.runtime;
  const refused = !s.allowLocal;
  return (
    <FieldShell
      name="runtime"
      label="Runtime"
      plainLabel
      help={refused ? RUNTIME_COPY.localDisabled : "You can change this later in Configure."}
      error={note}
    >
      {(a) => (
        <>
          <SegmentedControl
            legend="Runtime"
            wrap
            id={a.id}
            invalid={a.invalid}
            name="runtime"
            value={s.d.runtime ?? "docker"}
            describedBy={a.describedBy}
            options={RUNTIMES.map((o) =>
              o.value === "local" && refused
                ? { ...o, unavailable: true, describedBy: `${a.id}-help` }
                : o,
            )}
            onChange={(v) => s.set.runtime(v === "local" ? "local" : "docker")}
          />
          {s.riskOpen && (
            <LocalRiskBlock
              label={s.harnessLabel ?? ""}
              checked={s.d.acknowledged === true}
              onChange={s.set.acknowledged}
              invalid={Boolean(note)}
              describedBy={note ? "field-runtime-error" : undefined}
            />
          )}
        </>
      )}
    </FieldShell>
  );
}

const UNSET = "__unset";

/** Model and Effort (spec §17.1): the harness's own model list, the effort list of the chosen (else default) model. */
function ModelEffort() {
  const s = useCreate();
  const { models, efforts, unsetModel, unsetEffort } = s.modelRows;
  const claudeModels = [...MODEL_ALIASES, ...MODEL_IDS];
  return (
    <>
      <FieldShell name="model" label="Model">
        {(a) => (
          <Select
            value={s.d.model ?? UNSET}
            onValueChange={(v) => s.set.model(v === UNSET ? undefined : v)}
          >
            <SelectTrigger id={a.id} aria-describedby={a.describedBy}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={UNSET}>{unsetModel}</SelectItem>
              {models
                ? models.map((m) => (
                    <SelectItem key={m.id} value={m.id} textValue={m.label ?? m.id}>
                      {m.label ?? m.id}
                    </SelectItem>
                  ))
                : claudeModels.map((m) => (
                    <SelectItem key={m} value={m}>
                      {m}
                    </SelectItem>
                  ))}
            </SelectContent>
          </Select>
        )}
      </FieldShell>
      <FieldShell name="effort" label="Effort">
        {(a) => (
          <Select
            value={s.d.effort ?? UNSET}
            onValueChange={(v) => s.set.effort(v === UNSET ? undefined : v)}
          >
            <SelectTrigger id={a.id} aria-describedby={a.describedBy}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={UNSET}>{unsetEffort}</SelectItem>
              {(efforts ?? EFFORTS).map((e) => (
                <SelectItem key={e} value={e}>
                  {effortLabel(e)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </FieldShell>
    </>
  );
}

/**
 * More options: the toggle, then one muted line summarising the defaults it hides (derived, never stored), then
 * Display name, Description, Runtime, Credential, Kits, May spawn, Projects and Can manage the org.
 */
function More() {
  const s = useCreate();
  const missing = s.missingSecrets;
  // Opened because a secret is missing: the line under the toggle says so (D3).
  const reason: ReactNode =
    missing.length === 1 ? (
      <MissingSecretLine env={missing[0]?.env ?? ""} />
    ) : missing.length > 1 ? (
      `${missing.length} secrets aren't set.`
    ) : undefined;
  return (
    <MoreOptions
      open={s.more.open}
      onOpenChange={s.more.setOpen}
      reason={reason}
      summary={s.summary}
    >
      <DisplayNameField
        value={s.d.displayName ?? ""}
        onChange={s.set.displayName}
        onBlur={() => s.blur("displayName")}
        error={s.errors.displayName}
        derivedFrom={s.d.handle.trim() || undefined}
      />
      <DescriptionField
        value={s.d.description ?? ""}
        onChange={s.set.description}
        onBlur={() => s.blur("description")}
        error={s.errors.description}
        title={s.d.description || undefined}
      />
      <RuntimeRow />
      <span role="status" aria-label="Runtime changes" aria-live="polite" className="sr-only">
        {s.announced.runtime}
      </span>
      <ModelEffort />
      <Kits />
      <Spawning />
      <Projects />
      <ManageOrgField
        variant={{ kind: "create" }}
        value={s.d.manageOrg}
        onChange={s.set.manageOrg}
      />
    </MoreOptions>
  );
}

export const CreateAgentForm = Object.assign(CreateAgentFormRoot, {
  Harness,
  Credential,
  Handle,
  Manager,
  Profile,
  More,
});
