import { useSuspenseQuery } from "@tanstack/react-query";
import { CircleAlert, X } from "lucide-react";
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
import {
  DescriptionField,
  DisplayNameField,
  HandleField,
  ManageOrgField,
  ManagerField,
} from "@/features/agents/identity";
import {
  MissingSecretLine,
  ProfileField,
  type ProfileOption,
  ProfileSummary,
} from "@/features/agents/profile-field";
import { ProjectGrantPicker } from "@/features/agents/project-grant-picker";
import type { CreateAgentState } from "@/features/agents/use-create-agent-state";
import { KitPicker } from "@/features/config/kits-section";
import { KITS_COPY } from "@/features/config/messages";
import { SpawnPicker, validOf } from "@/features/config/spawning-section";
import { profilesQueryOptions } from "@/features/profiles/api";
import {
  credentialsQueryOptions,
  projectsQueryOptions,
  secretsQueryOptions,
} from "@/features/settings/api";
import { AddCredentialForm } from "@/features/settings/forms/add-credential-form";
import { AddProjectForm } from "@/features/settings/forms/add-project-form";
import { AddSecretForm } from "@/features/settings/forms/add-secret-form";
import { withItem, withSecret } from "@/features/sheets/add-to-list";
import { InlineAddTrigger } from "@/features/sheets/inline-add";
import { MoreOptions } from "@/features/sheets/more-options";
import { NO_CREDENTIAL_HELP } from "@/lib/form-messages.ts";

const KIND_LABEL = { oauth_token: "OAuth token", api_key: "API key" } as const;
/** The Credential select's item for "no credential sent": never a credential name (names have no colon). */
const FACTORY_DEFAULT = ":factory-default";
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
 * and shares the state; `.Handle`, `.Manager`, `.Profile` and `.More` are the pieces a sheet composes, in order.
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

/** First field; the sheet focuses it on open (phones focus the drawer instead). */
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
  const profiles: ProfileOption[] = useSuspenseQuery(profilesQueryOptions).data.profiles;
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
  const valid = useMemo(() => validOf(profiles.data.profiles), [profiles.data]);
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
        <SpawnPicker slot={slot} valid={valid} picked={picked} isPending={false} isError={false} />
      </div>
      {picked.length === 0 ? (
        <p className="px-2 text-sm text-muted-foreground">Off</p>
      ) : (
        <ul aria-label="May spawn" className="grid">
          {picked.map((name) => (
            <li key={name} className="flex min-h-9 items-center gap-2 px-2">
              <span className="min-w-0 flex-1 font-mono text-[0.8125rem] [overflow-wrap:anywhere]">
                {name}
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
      key={s.credentialAdd.round}
      frame="embedded"
      embed={s.credentialAdd.embed}
      existing={s.credentialNames}
      onCancel={s.credentialAdd.cancel}
      onDone={(c) =>
        void s.credentialAdd.finish(
          credentialsQueryOptions.queryKey,
          withItem(c),
          () => {
            s.set.credential(c.name);
            setAdded(`Added ${c.name}.`);
          },
          byId("field-credential"),
        )
      }
    />
  );
  if (s.noCredentials)
    // Nothing to pick: the field offers to add one, and Create opens it for you, saying why above it (D3).
    return (
      <div data-field="">
        <div className="flex min-h-7 items-center justify-between gap-2">
          <p className="text-[0.8125rem] font-medium">Credential</p>
          {trigger}
        </div>
        {s.credentialError ? (
          <p
            id="field-credential-error"
            role="alert"
            className="mt-1 flex items-start gap-1.5 text-[0.8125rem] leading-[1.125rem] text-destructive"
          >
            <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0">{s.credentialError}</span>
          </p>
        ) : null}
        {form}
      </div>
    );
  // §13.1: none picked, no factory default, several to choose from. The long form is the help; once Create flags the
  // field, the short error takes the note line and the long form stays beneath it.
  const longHelp = !s.credentialUsable;
  const longBelow = Boolean(s.errors.credential && longHelp);
  return (
    <FieldShell
      name="credential"
      label="Credential"
      error={s.errors.credential}
      help={s.notes.credential ?? added ?? (longHelp ? NO_CREDENTIAL_HELP : undefined)}
      action={trigger}
      describedBy={longBelow ? "field-credential-more" : undefined}
      below={
        <>
          {longBelow ? (
            <p
              id="field-credential-more"
              className="text-[0.8125rem] leading-[1.125rem] text-muted-foreground"
            >
              {NO_CREDENTIAL_HELP}
            </p>
          ) : null}
          {form}
        </>
      }
    >
      {(a) => (
        <Select
          value={s.d.credential || (s.defaultCredential ? FACTORY_DEFAULT : "")}
          onValueChange={(v) => {
            s.set.credential(v === FACTORY_DEFAULT ? "" : v);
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
            {s.defaultCredential ? (
              <SelectItem value={FACTORY_DEFAULT}>
                {`Factory default (${s.defaultCredential})`}
              </SelectItem>
            ) : null}
            {s.credentials?.map((c) => (
              <SelectItem key={c.name} value={c.name}>
                {`${c.name}: ${KIND_LABEL[c.kind]}`}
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

/**
 * More options: the toggle, then one muted line summarising the defaults it hides (derived, never stored), then
 * Display name, Description, Runtime, Credential, Kits, May spawn, Projects and Can manage the org.
 */
function More() {
  const s = useCreate();
  const missing = s.missingSecrets;
  // Opened because of a credential error: the line under the toggle says so (D3).
  const reason: ReactNode =
    s.credentialError || s.errors.credential ? (
      <span className="inline-flex items-start gap-1 text-destructive">
        <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
        Needs a credential
      </span>
    ) : missing.length === 1 ? (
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
      {s.allowLocal ? (
        // Humans only (the web is a human's): an agent can't create a local agent. Fixed from then on.
        <FieldShell
          name="runtime"
          label="Runtime"
          plainLabel
          help="Can't be changed later."
          error={s.errors.runtime}
        >
          {(a) => (
            <SegmentedControl
              legend="Runtime"
              id={a.id}
              invalid={a.invalid}
              name="runtime"
              value={s.d.runtime ?? s.defaultRuntime}
              describedBy={a.describedBy}
              options={RUNTIMES}
              onChange={(v) => s.set.runtime(v === "local" ? "local" : "docker")}
            />
          )}
        </FieldShell>
      ) : null}
      <Credential />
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
  Handle,
  Manager,
  Profile,
  More,
});
