import {
  type AgentSummary,
  ApiError,
  type CreateAgentBody,
  type PatchAgentBody,
} from "@open-factory/shared";
import {
  useQueries,
  useQuery,
  useQueryClient,
  useSuspenseQueries,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { MentionTextarea } from "@/components/composer/mention-field";
import { FieldShell } from "@/components/field-shell";
import { FormField } from "@/components/form-field";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SheetBody } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { notify } from "@/components/ui/toaster";
import { AddressLine } from "@/features/agents/address-line";
import { useAgentFormState } from "@/features/agents/agent-form-state";
import { agentsListQueryOptions, createAgent } from "@/features/agents/api";
import { deriveHandle, useTakenNames } from "@/features/agents/derive-handle";
import { MANAGE_ORG_HELP } from "@/features/agents/manage-org-help";
import { ManagerCombobox } from "@/features/agents/manager-combobox";
import {
  MissingSecretLine,
  ProfileField,
  type ProfileOption,
  ProfileSummary,
} from "@/features/agents/profile-field";
import { ProjectGrantPicker } from "@/features/agents/project-grant-picker";
import { FIELD_MENTION_NOTE, useMentionSource } from "@/features/mentions/mention-source";
import { profileQueryOptions, profilesQueryOptions } from "@/features/profiles/api";
import {
  credentialsQueryOptions,
  factorySettingsQueryOptions,
  projectsQueryOptions,
  secretsQueryOptions,
  usersQueryOptions,
} from "@/features/settings/api";
import { AddCredentialForm } from "@/features/settings/forms/add-credential-form";
import { AddProjectForm } from "@/features/settings/forms/add-project-form";
import { AddSecretForm } from "@/features/settings/forms/add-secret-form";
import { setupQueryOptions } from "@/features/setup/api";
import { withItem, withSecret } from "@/features/sheets/add-to-list";
import {
  clearDraft,
  clearDraftIf,
  clearInlineDrafts,
  draftGeneration,
  inlineKey,
  peekDraft,
} from "@/features/sheets/drafts";
import { SheetFormFooter } from "@/features/sheets/form-footer";
import {
  InlineAddTrigger,
  useInlineAdd,
  usePrerequisiteGuards,
} from "@/features/sheets/inline-add";
import { MoreOptions } from "@/features/sheets/more-options";
import type { BodyProps } from "@/features/sheets/sheet-bodies";
import {
  closeSheet,
  getSheetState,
  openChildSheet,
  openSheet,
  returnFocusAfterChild,
} from "@/features/sheets/sheet-store";
import { isMobileNow } from "@/hooks/use-mobile";
import { FORM_MSG, NO_CREDENTIAL_HELP } from "@/lib/form-messages.ts";

type Spec = { kind: "new-agent"; profile?: string };

const KIND_LABEL = { oauth_token: "OAuth token", api_key: "API key" } as const;
/** The Credential select's item for "no credential sent": never a credential name (names have no colon). */
const FACTORY_DEFAULT = ":factory-default";
const RUNTIMES = [
  { value: "docker", label: "Docker" },
  { value: "local", label: "Local" },
] as const;
const EMPTY: ReadonlySet<string> = new Set();
/** A spawned agent never manages. */
const SHEET_CONTENT = "[data-slot=sheet-content], [data-slot=drawer-content]";
// biome-ignore lint/suspicious/noThenProperty: ChildSpec's field, not a thenable
const NEW_PROFILE = { kind: "new-profile", then: "return" } as const;
const TAKEN_LISTS = [
  agentsListQueryOptions("exclude"),
  agentsListQueryOptions("only"),
  usersQueryOptions,
] as const;

/**
 * The New agent sheet body (§6.2, spec §13.1). It renders once the credentials, profiles and factory settings have
 * answered (the default credential and whether local is allowed decide its fields; the host's skeleton
 * holds until then, so More options' state is final at first paint); the other lists were prefetched with them.
 * Each open is a fresh form instance over the `new-agent` draft.
 */
export default function NewAgentSheet(props: BodyProps<Spec>) {
  useSuspenseQueries({
    queries: [credentialsQueryOptions, profilesQueryOptions, factorySettingsQueryOptions],
  });
  return <NewAgentForm key={props.sheetId} {...props} />;
}

function NewAgentForm({ spec, sheetId }: BodyProps<Spec>) {
  // Read here, not passed down: a stacked New profile writes the list and sets Profile in one flushSync that
  // re-renders only this form, so the picker must see the new item in that same commit (§7).
  const profiles: ProfileOption[] = useSuspenseQuery(profilesQueryOptions).data.profiles;
  const qc = useQueryClient();
  const router = useRouter();
  const at = useMentionSource({ note: FIELD_MENTION_NOTE });
  const taken = useTakenNames(true);
  // A list that failed can't hold the submit forever: it goes ahead without the suffix (the server still refuses).
  const takenFailed = useQueries({
    queries: TAKEN_LISTS,
    combine: (r) => r.some((q) => q.isError),
  });
  const handleFor = useCallback((name: string) => deriveHandle(name, taken ?? EMPTY), [taken]);
  const form = useRef<HTMLFormElement>(null);
  const s = useAgentFormState({
    mode: "create",
    draftKey: "new-agent",
    prefill: spec.profile ? { profile: spec.profile } : undefined,
    handleFor,
    form,
  });
  const { values, shown, errors, set, blur, claim, pending, config } = s;
  const { missingSecrets, noCredentials, credentials, staleNotes, factoryCredential } = s;
  const detail = useQuery({
    ...profileQueryOptions(values.profile),
    enabled: values.profile !== "",
    retry: false,
  });
  const projects = useQuery(projectsQueryOptions);
  const secrets = useQuery(secretsQueryOptions);
  // The latest shown values, for an inline form's result that lands after this render.
  const latestShown = useRef(shown);
  useLayoutEffect(() => {
    latestShown.current = shown;
  });

  // A stacked child's result (§7): the served field takes the value and scrolls into view (instantly) before the child
  // exits, and focus lands on it after the child closes. Phones focus the drawer content, so the keyboard doesn't rise.
  // `onDone` never runs once this sheet instance has closed (the store drops it), so it writes no closed form's draft.
  const serve = (write: () => void, find: () => HTMLElement | null | undefined) => {
    flushSync(write);
    find()?.scrollIntoView({ block: "nearest", behavior: "instant" });
    returnFocusAfterChild(() =>
      isMobileNow()
        ? (form.current?.closest<HTMLElement>("[data-slot=drawer-content]") ?? null)
        : (find() ?? null),
    );
  };
  const guards = usePrerequisiteGuards();
  const credentialAdd = useInlineAdd({
    draftKey: inlineKey("new-agent", "credential"),
    guards,
    noun: "credential",
  });
  const projectAdd = useInlineAdd({
    draftKey: inlineKey("new-agent", "project"),
    guards,
    noun: "project",
  });
  const secretAdd = useInlineAdd({
    draftKey: inlineKey("new-agent", "secret"),
    guards,
    noun: "secret",
  });
  // "Added <name>." under Credential, until the pick changes.
  const [credentialNote, setCredentialNote] = useState<string>();
  const byId = (id: string) => () => form.current?.querySelector<HTMLElement>(`#${id}`);
  const onNewProfile = () =>
    openChildSheet(NEW_PROFILE, (name) => serve(() => set("profile", name), byId("field-profile")));
  const addCredential = <InlineAddTrigger add={credentialAdd}>Add credential</InlineAddTrigger>;
  const credentialForm = credentialAdd.open && (
    <AddCredentialForm
      key={credentialAdd.round}
      frame="embedded"
      embed={credentialAdd.embed}
      existing={(credentials ?? []).map((c) => c.name)}
      onCancel={credentialAdd.cancel}
      onDone={(c) =>
        void credentialAdd.finish(
          credentialsQueryOptions.queryKey,
          withItem(c),
          () => {
            set("credential", c.name);
            setCredentialNote(`Added ${c.name}.`);
          },
          byId("field-credential"),
        )
      }
    />
  );
  const projectForm = projectAdd.open && (
    <AddProjectForm
      key={projectAdd.round}
      frame="embedded"
      embed={projectAdd.embed}
      existing={(projects.data ?? []).map((p) => p.name)}
      onCancel={projectAdd.cancel}
      onDone={(p) =>
        void projectAdd.finish(
          projectsQueryOptions.queryKey,
          withItem(p),
          // Joins the grant set as an override (setProjects).
          () =>
            s.setProjects([...latestShown.current.projects.filter((x) => x !== p.name), p.name]),
          () => form.current?.querySelector<HTMLElement>(`[data-project="${CSS.escape(p.name)}"]`),
        )
      }
    />
  );
  const secretKeys = (secrets.data ?? []).map((x) => x.key);
  const secretForm = secretAdd.open && (
    <AddSecretForm
      key={secretAdd.round}
      frame="embedded"
      embed={secretAdd.embed}
      initialName={secretAdd.embed.start.name ?? ""}
      existing={secretKeys}
      onCancel={secretAdd.cancel}
      // The warning goes with the secrets cache; Profile is the field it served.
      onDone={(x) =>
        void secretAdd.finish(
          secretsQueryOptions.queryKey,
          withSecret(x),
          () => {},
          byId("field-profile"),
        )
      }
    />
  );

  // An unknown or broken profile name counts as none (the field shows it unchosen).
  const chosen = profiles.some((p) => p.name === values.profile && p.errors === 0);
  // The sheet's own focus on open isn't the user entering Display name: it doesn't claim the field from the prefill.
  const focusingOnOpen = useRef(false);
  // Focus on open: phones the drawer content (the keyboard doesn't rise mid-slide); desktop Profile when none is
  // chosen, else Display name. Not when focus is already somewhere in the sheet (the user moved it while the skeleton
  // showed). Once, on mount.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the body mounts
  useEffect(() => {
    const el = form.current;
    const content = el?.closest<HTMLElement>(SHEET_CONTENT);
    const at = document.activeElement;
    // The host parks focus on the panel itself until the body mounts; only focus elsewhere inside it is kept.
    if (!el || (at && at !== content && content?.contains(at))) return;
    if (isMobileNow()) {
      content?.focus({ preventScroll: true });
      return;
    }
    const target =
      (chosen ? null : el.querySelector<HTMLElement>("#field-profile")) ??
      el.querySelector<HTMLElement>("#field-displayName");
    focusingOnOpen.current = true;
    target?.focus({ preventScroll: true });
    focusingOnOpen.current = false;
  }, []);

  // The address field opens itself, focused, when Display name is left with a name that derives nothing.
  const [forceHandle, setForceHandle] = useState(false);
  const onHandleOpened = useCallback(() => setForceHandle(false), []);

  // More options opens itself, once per reason, and says why (§6.2); the user can fold it again.
  const several = (credentials?.length ?? 0) > 1;
  let reason: ReactNode;
  let reasonKey = "";
  // §13.1: none picked, no factory default, several to choose from. The long form is the help; once Create flags the
  // field, the short error takes the note line and the long form stays beneath it.
  const credentialHelp =
    several && !factoryCredential && shown.credential === "" ? NO_CREDENTIAL_HELP : undefined;
  const longFormBelow = Boolean(errors.credential && credentialHelp);
  if (noCredentials) {
    reason = "No Claude credential yet.";
    reasonKey = "no-credential";
  } else if (several && !factoryCredential && shown.credential === "") {
    reason = FORM_MSG.pickCredential;
    reasonKey = "choose-credential";
  } else if (missingSecrets.length === 1) {
    reason = <MissingSecretLine env={missingSecrets[0]?.env ?? ""} />;
    reasonKey = `secrets:${missingSecrets.map((m) => m.env).join(",")}`;
  } else if (missingSecrets.length > 1) {
    reason = `${missingSecrets.length} secrets aren't set.`;
    reasonKey = `secrets:${missingSecrets.map((m) => m.env).join(",")}`;
  }
  // While a field inside has an error, every focus request (a failing submit, a mapped server error) reopens it, even
  // over the user's fold (§6.5).
  const inner = (["description", "runtime", "credential", "projects"] as const).filter(
    (f) => errors[f],
  );
  // An open inline form lives in here: it keeps it open, and brings it back open with a restored draft.
  const inlineOpen = credentialAdd.open || projectAdd.open;
  const autoKey = [
    reasonKey,
    inlineOpen ? "inline" : "",
    staleNotes.credential || staleNotes.projects ? "stale" : "",
    inner.length > 0 ? `errors:${inner.join(",")}` : "",
    inner.length > 0 ? `attempt:${s.attempt}` : "",
  ]
    .filter(Boolean)
    .join("|");
  const [moreOpen, setMoreOpen] = useState(false);
  const [openedFor, setOpenedFor] = useState("");
  if (autoKey && autoKey !== openedFor) {
    setOpenedFor(autoKey);
    setMoreOpen(true);
  }

  const stillOpen = () => getSheetState().parent?.id === sheetId;
  async function create(body: CreateAgentBody | PatchAgentBody) {
    // A create body always names its profile; a patch never does.
    if (!("profile" in body)) return;
    // A late result is judged against what was submitted (the draft now) and the session it was sent in.
    const snapshot = peekDraft("new-agent");
    const generation = draftGeneration();
    let agent: AgentSummary;
    try {
      agent = await createAgent(body);
    } catch (err) {
      // Dismissed while creating: the error has no form to land in. The draft is kept for "Open form". Nothing is
      // said after a sign-out: the result belongs to the old session.
      if (!stillOpen() && draftGeneration() === generation)
        notify({
          text:
            err instanceof ApiError
              ? err.message
              : "Couldn't create the agent: can't reach the server.",
          action: { label: "Open form", run: () => openSheet({ kind: "new-agent" }) },
        });
      throw err;
    }
    if (draftGeneration() !== generation) return;
    // The lists refetch in the background; the session view needn't wait for them.
    void qc.invalidateQueries({ queryKey: ["agents"] });
    // An agent exists now: the first-run answer can't change back, so a cached one is flipped without a request.
    // An in-flight refetch must not land after this and put the stale `false` back.
    void qc.cancelQueries({ queryKey: setupQueryOptions.queryKey });
    qc.setQueryData(setupQueryOptions.queryKey, (d) => d && { ...d, hasAgent: true });
    const open = stillOpen();
    // A late success clears the draft only if it still holds the submitted values; a New agent reopened on those
    // untouched values closes, so the same agent can't be created twice. Edits made since are kept.
    if (open) {
      clearDraft("new-agent");
      clearInlineDrafts("new-agent");
    } else if (
      clearDraftIf("new-agent", snapshot) &&
      getSheetState().parent?.kind === "new-agent" &&
      !getSheetState().child // a stacked child the user opened on it (and its input) stays
    )
      closeSheet();
    const go = () => void router.navigate({ to: "/agents/$ref/chat", params: { ref: agent.ref } });
    const created = `Created @${agent.handle}.`;
    if (open) {
      closeSheet();
      go();
    } else {
      notify({ text: created, action: { label: "Open", run: go } });
    }
  }

  // Until the taken names have answered the derivation has no suffix, so submit waits for them (§6.3).
  const [queued, setQueued] = useState(false);
  const waitForTaken = !values.touched.handle && !taken && !takenFailed;
  const run = () => void s.submit(create);
  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (pending || queued) return;
    // An open inline form with input in it takes focus first: the agent isn't created behind it.
    if (guards.block()) return;
    if (waitForTaken) setQueued(true);
    else run();
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs the queued submit once the names have answered
  useEffect(() => {
    if (!queued || waitForTaken) return;
    setQueued(false);
    run();
  }, [queued, waitForTaken]);
  const busy = pending || queued;

  return (
    <form ref={form} onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
      <SheetBody className="field-stack">
        <fieldset disabled={pending} className="field-stack">
          <legend className="sr-only">New agent</legend>
          <ProfileField
            value={values.profile}
            onChange={(v) => set("profile", v)}
            onBlur={(e) => blur("profile", e)}
            profiles={profiles}
            error={errors.profile}
            onNewProfile={onNewProfile}
            describedBy={config ? "profile-summary" : undefined}
          >
            {config && (
              <ProfileSummary
                config={config}
                issues={detail.data?.issues ?? []}
                missingSecrets={missingSecrets}
                addSecret={secretAdd}
                secretForm={secretForm}
              />
            )}
          </ProfileField>
          <div className="field-stack">
            <FormField
              name="displayName"
              label="Display name"
              error={errors.displayName}
              value={shown.displayName}
              onChange={(e) => set("displayName", e.target.value)}
              onFocus={() => {
                if (!focusingOnOpen.current) claim("displayName");
              }}
              onBlur={(e) => {
                blur("displayName", e);
                if (!values.touched.handle && shown.displayName.trim() !== "" && !shown.handle)
                  setForceHandle(true);
              }}
              autoComplete="off"
            />
            <AddressLine
              name={shown.displayName}
              handle={values.handle}
              handleTouched={Boolean(values.touched.handle)}
              onHandle={(v) => set("handle", v)}
              onBlur={(e) => blur("handle", e)}
              error={errors.handle}
              forceOpen={forceHandle}
              onOpened={onHandleOpened}
            />
          </div>
          <FieldShell
            name="reportsTo"
            label="Manager"
            error={errors.reportsTo}
            help={staleNotes.reportsTo}
          >
            {(a) => (
              <ManagerCombobox
                id={a.id}
                aria-label="Manager"
                value={shown.reportsTo}
                aria-invalid={a.invalid || undefined}
                aria-describedby={a.describedBy}
                onValueChange={(v) => set("reportsTo", v)}
              />
            )}
          </FieldShell>
          <MoreOptions open={moreOpen} onOpenChange={setMoreOpen} reason={reason}>
            <FieldShell name="description" label="Description" error={errors.description}>
              {(a) => (
                <MentionTextarea
                  id={a.id}
                  name="description"
                  rows={3}
                  data-vaul-no-drag=""
                  source={at}
                  aria-invalid={a.invalid || undefined}
                  aria-describedby={a.describedBy}
                  value={shown.description}
                  onValueChange={(next) => set("description", next)}
                  onFocus={() => claim("description")}
                  onBlur={(e) => blur("description", e)}
                />
              )}
            </FieldShell>
            {s.localAllowed ? (
              // Humans only (the web is a human's): an agent can't create a local agent. Fixed from then on.
              <FieldShell
                name="runtime"
                label="Runtime"
                plainLabel
                help="Can't be changed later."
                error={errors.runtime}
              >
                {(a) => (
                  <SegmentedControl
                    legend="Runtime"
                    id={a.id}
                    invalid={a.invalid}
                    name="runtime"
                    value={shown.runtime || "docker"}
                    describedBy={a.describedBy}
                    options={RUNTIMES}
                    onChange={(v) => set("runtime", v)}
                  />
                )}
              </FieldShell>
            ) : null}
            {noCredentials ? (
              // More options' summary says "No Claude credential yet."; the field offers to add one.
              <div>
                <div className="flex min-h-7 items-center justify-between gap-2">
                  <p className="text-[0.8125rem] font-medium">Credential</p>
                  {addCredential}
                </div>
                {credentialForm}
              </div>
            ) : (
              <FieldShell
                name="credential"
                label="Credential"
                error={errors.credential}
                help={staleNotes.credential ?? credentialNote ?? credentialHelp}
                action={addCredential}
                describedBy={longFormBelow ? "field-credential-more" : undefined}
                below={
                  <>
                    {longFormBelow ? (
                      <p
                        id="field-credential-more"
                        className="text-[0.8125rem] leading-[1.125rem] text-muted-foreground"
                      >
                        {NO_CREDENTIAL_HELP}
                      </p>
                    ) : null}
                    {credentialForm}
                  </>
                }
              >
                {(a) => (
                  <Select
                    value={shown.credential || (factoryCredential ? FACTORY_DEFAULT : "")}
                    onValueChange={(v) => {
                      set("credential", v === FACTORY_DEFAULT ? "" : v);
                      setCredentialNote(undefined);
                    }}
                  >
                    <SelectTrigger
                      id={a.id}
                      aria-invalid={a.invalid || undefined}
                      aria-describedby={a.describedBy}
                      onBlur={(e) => blur("credential", e)}
                    >
                      <SelectValue placeholder="Choose a credential" />
                    </SelectTrigger>
                    <SelectContent>
                      {factoryCredential ? (
                        <SelectItem value={FACTORY_DEFAULT}>
                          {`Factory default (${factoryCredential})`}
                        </SelectItem>
                      ) : null}
                      {credentials?.map((c) => (
                        <SelectItem key={c.name} value={c.name}>
                          {`${c.name}: ${KIND_LABEL[c.kind]}`}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </FieldShell>
            )}
            <ProjectGrantPicker
              projects={projects.data}
              value={shown.projects}
              error={errors.projects}
              help={staleNotes.projects}
              onChange={s.setProjects}
              add={
                <div className="grid gap-0">
                  <div className="flex flex-wrap gap-2">
                    <InlineAddTrigger add={projectAdd}>Add project</InlineAddTrigger>
                  </div>
                  {projectForm}
                </div>
              }
            />
          </MoreOptions>
          <FieldShell name="manageOrg" label="Can manage the org" help={MANAGE_ORG_HELP}>
            {(a) => (
              <Switch
                id={a.id}
                className="justify-self-start"
                checked={shown.manageOrg}
                aria-describedby={a.describedBy}
                onCheckedChange={(v) => set("manageOrg", v)}
              />
            )}
          </FieldShell>
        </fieldset>
      </SheetBody>
      <SheetFormFooter
        submitLabel="Create agent"
        pendingLabel="Creating…"
        pending={busy}
        restored={s.restored}
        onDiscard={() => {
          s.discard();
          clearInlineDrafts("new-agent");
        }}
        submitClassName="min-w-32"
        outcome={s.outcome}
      />
    </form>
  );
}
