import {
  type AgentSummary,
  ApiError,
  type CreateAgentBody,
  type CredentialSummary,
  createAgentBodySchema,
  handleSchema,
  MSG,
  type PatchAgentBody,
  type ProfileConfig,
} from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { useOutcome } from "@/components/forms/form-outcome";
import { useFieldErrors } from "@/components/forms/use-field-errors";
import { agentsListQueryOptions } from "@/features/agents/api";
import { useHandleTaken } from "@/features/principals/use-handle-taken";
import { profileQueryOptions, profilesQueryOptions } from "@/features/profiles/api";
import {
  credentialsQueryOptions,
  factorySettingsQueryOptions,
  projectsQueryOptions,
  secretsQueryOptions,
  usersQueryOptions,
} from "@/features/settings/api";
import { type DraftKey, useSheetDraft } from "@/features/sheets/drafts";
import { mergeServer } from "@/features/sheets/merge-server";
import { FORM_MSG } from "@/lib/form-messages.ts";
import { sessionQueryOptions } from "@/lib/session";

export const FIELDS = [
  "profile",
  "handle",
  "displayName",
  "color",
  "description",
  "reportsTo",
  "credential",
  "projects",
  "runtime",
  "manageOrg",
] as const;
export type Field = (typeof FIELDS)[number];
export type Touched = Partial<Record<Field, boolean>>;
export type Values = {
  profile: string;
  handle: string;
  displayName: string;
  /** Identity colour 1..12, null is Auto. */
  color: number | null;
  description: string;
  /** The manager's ref, an agent's or a human's; "" until one is chosen. */
  reportsTo: string;
  /** New agent: the credential picked, "" for the factory default (or none picked when there is no default). */
  credential: string;
  projects: string[];
  /** New agent: the runtime picked, "" until one is (the profile's, else the factory default). */
  runtime: "" | "docker" | "local";
  manageOrg: boolean;
};
/** What a draft holds: the values and (New agent) the fields the user made theirs. */
type Stored = Values & { touched: Touched };
/** An edit draft also keeps the server copy it was edited against, so untouched fields follow the server later. */
type EditDraft = { values: Stored; base: Stored };
export type SubmitResult = "ok" | "invalid" | "failed" | "nothing";
/** A profile `secrets:` entry whose key names no secret: the env name it sets, and the key to create. */
export type MissingSecret = { env: string; key: string };

/** The fields an edit can send (identity only; configuration is Configure's), in the order a sentence names them. */
export const PATCH_FIELDS = [
  "displayName",
  "color",
  "description",
  "reportsTo",
  "manageOrg",
] as const satisfies readonly (keyof PatchAgentBody)[];
export type PatchField = (typeof PATCH_FIELDS)[number];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** An edit's server copy: identity only (the create-only fields stay empty). */
const storedOf = (a: AgentSummary): Stored => ({
  profile: "",
  handle: a.handle,
  displayName: a.displayName,
  color: a.color,
  description: a.description,
  reportsTo: a.reportsTo.ref,
  credential: "",
  projects: [],
  runtime: "",
  manageOrg: a.manageOrg,
  touched: {},
});

const blank = (prefill?: { profile?: string }): Stored => ({
  profile: prefill?.profile ?? "",
  handle: "",
  displayName: "",
  color: null,
  description: "",
  reportsTo: "",
  credential: "",
  projects: [],
  runtime: "",
  manageOrg: false,
  touched: {},
});

/**
 * The agent form's state (§6.1): values live in the sheet draft; validation timing, server field errors and focus
 * belong to `useFieldErrors` over `form`, and the form-level line to `useOutcome`. New agent: the chosen profile fills the fields the user hasn't
 * edited, and an unpicked credential is the factory default (spec §13.1): without one, a credential has to be picked
 * unless there is exactly one. Edit agent: an untouched field follows the
 * server (`mergeServer`, in render) and a touched one keeps the user's value; `submit` sends only the diff.
 */
export function useAgentFormState({
  mode,
  agent,
  draftKey,
  prefill,
  handleFor,
  form,
}: {
  mode: "create" | "edit";
  agent?: AgentSummary;
  draftKey: DraftKey;
  prefill?: { profile?: string };
  /** New agent: the address derived from the display name, used until the user edits the handle (§6.3). */
  handleFor?: (displayName: string) => string;
  /** The form root: `useFieldErrors` focuses the first invalid field in it. */
  form: RefObject<HTMLElement | null>;
}) {
  const create = mode === "create";

  // The server copy as stored values; a new identity only when the agent itself changed.
  const server = useMemo(() => (agent ? storedOf(agent) : undefined), [agent]);
  const draft = useSheetDraft<Stored | EditDraft>(draftKey, () =>
    server ? { values: server, base: server } : blank(prefill),
  );
  // The start values are read once. A restored edit draft starts from its values merged onto the server copy as it is
  // now; a prefill applies to a New agent draft that has no profile yet.
  const [start] = useState<{ values: Stored; base: Stored | undefined }>(() => {
    if (server) {
      const d = draft.start as EditDraft;
      return { values: mergeServer(d.values, d.base, server), base: server };
    }
    const v = draft.start as Stored;
    return {
      values: !v.profile && prefill?.profile ? { ...v, profile: prefill.profile } : v,
      base: undefined,
    };
  });
  const [values, setValues] = useState<Stored>(start.values);
  /** The server copy the values were edited against; a field equal to it is untouched. */
  const [base, setBase] = useState<Stored | undefined>(start.base);
  // Live: a refreshed agent updates the fields the user hasn't touched; edited fields are kept. Adjusted while rendering
  // (a new server copy is a new prop), so the form never paints the stale merge.
  const [seen, setSeen] = useState(server);
  if (server && base && server !== seen) {
    setValues(mergeServer(values, base, server));
    setBase(server);
    setSeen(server);
  }
  /** The latest values for handlers: two updates in one event must both land, and the draft never lags a render. */
  const latest = useRef(values);
  useEffect(() => {
    latest.current = values;
  });
  const { save: saveDraft, clear: clearDraft } = draft;
  const update = (patch: Partial<Stored>) => {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setValues(next);
    saveDraft(base ? { values: next, base } : next);
  };

  // No banner when the restored draft holds nothing the server copy doesn't (a later refetch caught up with it).
  const [restored, setRestored] = useState(
    draft.restored && !(start.base && same(start.values, start.base)),
  );
  const o = useOutcome();
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const profiles = useQuery({ ...profilesQueryOptions, enabled: create });
  const detail = useQuery({
    ...profileQueryOptions(values.profile),
    enabled: values.profile !== "",
    retry: false,
  });
  const config: ProfileConfig | undefined = detail.data?.config;
  // The last profile that landed keeps prefilling while the next one loads, so switching
  // profiles doesn't blank the fields in between.
  const [landed, setLanded] = useState(config);
  if (config && config !== landed) setLanded(config);
  const profilePrefill = config ?? landed;
  const activeAgents = useQuery(agentsListQueryOptions("exclude"));
  // New agent only: Edit is identity (name, description, manager), so it reads neither credentials nor projects.
  const credentialsQuery = useQuery({ ...credentialsQueryOptions, enabled: create });
  const credentials: CredentialSummary[] | undefined = credentialsQuery.data;
  // New agent: an unpicked credential is the factory default (spec §13.1); with none, the only credential.
  const factory = useQuery({ ...factorySettingsQueryOptions, enabled: create }).data;
  const factoryCredential = create ? factory?.defaultCredential : undefined;
  const localAllowed = create && factory?.allowLocalRuntime === true;
  const projectList = useQuery({ ...projectsQueryOptions, enabled: create });
  const secrets = useQuery({ ...secretsQueryOptions, enabled: create });
  const me = useQuery(sessionQueryOptions).data?.user.ref;
  const handleTaken = useHandleTaken(agent?.ref);
  const users = useQuery(usersQueryOptions);

  // References a restored draft (or an edit made earlier) holds that no longer point at anything read as empty, with
  // the reason under the field. Edit leaves a value alone while it is still the saved one: an archived manager stays.
  const staleNotes: Partial<Record<Field, string>> = {};
  // Compares with `base`, the server copy the values were edited against (possibly stale until the next refetch merges).
  const changed = (f: keyof Values) => create || !base || !same(values[f], base[f]);
  // A manager is a live agent or an enabled user. Without the users list (loading, failed) a handle that is no agent
  // can't be judged, so it stands.
  if (
    values.reportsTo &&
    values.reportsTo !== me &&
    changed("reportsTo") &&
    activeAgents.data &&
    users.data &&
    !activeAgents.data.some(
      (a) =>
        a.ref === values.reportsTo &&
        a.kind === "persistent" &&
        !a.archivedAt &&
        !a.terminatedAt &&
        a.ref !== agent?.ref,
    ) &&
    !users.data.some((u) => u.ref === values.reportsTo && !u.disabledAt)
  )
    staleNotes.reportsTo = FORM_MSG.agentEnded;
  if (
    values.credential &&
    changed("credential") &&
    credentials &&
    !credentials.some((c) => c.name === values.credential)
  )
    staleNotes.credential = MSG.credentialDeleted;
  const goneProjects =
    create && values.touched.projects && projectList.data
      ? values.projects.filter((p) => !projectList.data?.some((x) => x.name === p))
      : [];
  if (goneProjects.length > 0) staleNotes.projects = FORM_MSG.projectsRemoved;

  // What the form shows and submits. New agent: the chosen profile fills the fields the user
  // hasn't edited, and the runtime shows what the create would use.
  const base0: Values = {
    ...values,
    reportsTo: staleNotes.reportsTo ? "" : values.reportsTo,
    credential: staleNotes.credential ? "" : values.credential,
    projects:
      goneProjects.length > 0
        ? values.projects.filter((p) => !goneProjects.includes(p))
        : values.projects,
  };
  // "" with a factory default is that default (the create sends no credential); without one, only a single
  // credential is picked for the user.
  const onlyCredential =
    !factoryCredential && credentials?.length === 1 ? (credentials[0]?.name ?? "") : "";
  const displayName =
    !create || values.touched.displayName || !profilePrefill
      ? base0.displayName
      : profilePrefill.displayName;
  const shown: Values = !create
    ? base0
    : {
        ...base0,
        displayName,
        description:
          values.touched.description || !profilePrefill
            ? base0.description
            : profilePrefill.description,
        // New agent: the signed-in human manages it unless another manager was picked.
        reportsTo: base0.reportsTo || me || "",
        credential: base0.credential || onlyCredential,
        runtime: base0.runtime || profilePrefill?.runtime || factory?.defaultRuntime || "docker",
        handle: values.touched.handle || !handleFor ? base0.handle : handleFor(displayName),
      };
  // The detail lands asynchronously, so a field the user enters while it is still on the way is theirs as it stands:
  // filling it would mix the prefill into what they are about to type.
  const awaitingPrefill = create && values.profile !== "" && !config;
  const claim = (f: "displayName" | "description") => {
    if (!awaitingPrefill || latest.current.touched[f]) return;
    update({ touched: { ...latest.current.touched, [f]: true }, [f]: shown[f] });
  };

  function check(f: Field, v: Values): string | undefined {
    switch (f) {
      case "profile": {
        if (!create) return undefined;
        if (v.profile === "") return FORM_MSG.chooseProfile;
        const p = profiles.data?.profiles.find((x) => x.name === v.profile);
        // A name that isn't listed (a stale prefill) shows as unchosen, so it is.
        if (profiles.data && !p) return FORM_MSG.chooseProfile;
        if (p && p.errors > 0) return FORM_MSG.profileErrors;
        return undefined;
      }
      case "handle": {
        if (create && v.handle === "") return FORM_MSG.enterHandle;
        const r = handleSchema.safeParse(v.handle);
        return r.success ? handleTaken(v.handle) : r.error.issues[0]?.message;
      }
      case "displayName": {
        if (createAgentBodySchema.shape.displayName.safeParse(v.displayName).success) return;
        return v.displayName.trim() === "" ? FORM_MSG.enterDisplayName : FORM_MSG.displayNameLength;
      }
      case "description":
        return createAgentBodySchema.shape.description.safeParse(v.description).success
          ? undefined
          : FORM_MSG.descriptionLength;
      case "reportsTo":
        return v.reportsTo === "" ? FORM_MSG.chooseManager : undefined;
      case "credential":
        return create && v.credential === "" && !factoryCredential
          ? FORM_MSG.pickCredential
          : undefined;
      default:
        return undefined;
    }
  }
  const f = useFieldErrors<Field>({
    form,
    fields: FIELDS,
    checks: Object.fromEntries(FIELDS.map((x) => [x, () => check(x, shown)])),
  });

  const set = <K extends Field>(field: K, v: Values[K]) => {
    update({
      [field]: v,
      ...(create && !latest.current.touched[field]
        ? { touched: { ...latest.current.touched, [field]: true } }
        : {}),
    });
    f.change(field);
    // The line describes the last submit; an edit makes it stale, and a notice it hid comes back.
    o.clear();
  };

  const setProjects = (next: string[]) => {
    update({
      projects: next,
      ...(create && !latest.current.touched.projects
        ? { touched: { ...latest.current.touched, projects: true } }
        : {}),
    });
    f.change("projects");
    o.clear();
  };

  function body(): CreateAgentBody | PatchAgentBody | null {
    const displayName = shown.displayName.trim();
    const description = shown.description.trim();
    if (create) {
      return {
        profile: shown.profile,
        handle: shown.handle,
        displayName,
        description,
        reportsTo: shown.reportsTo,
        ...(shown.credential ? { credential: shown.credential } : {}),
        ...(values.touched.projects ? { projects: shown.projects } : {}),
        ...(localAllowed && values.runtime ? { runtime: values.runtime } : {}),
        ...(shown.manageOrg ? { manageOrg: true } : {}),
      };
    }
    const b = base as Stored;
    const patch: PatchAgentBody = {};
    if (displayName !== b.displayName) patch.displayName = displayName;
    if (shown.handle !== b.handle) patch.handle = shown.handle;
    if (shown.color !== b.color) patch.color = shown.color;
    if (description !== b.description) patch.description = description;
    if (shown.reportsTo && shown.reportsTo !== b.reportsTo) patch.reportsTo = shown.reportsTo;
    if (shown.manageOrg !== b.manageOrg) patch.manageOrg = shown.manageOrg;
    return Object.keys(patch).length > 0 ? patch : null;
  }

  // Edit: the fields a save would send now (the restart notice names them).
  const editPatch = create ? null : body();
  const changes: PatchField[] = editPatch
    ? PATCH_FIELDS.filter((f) => (editPatch as PatchAgentBody)[f] !== undefined)
    : [];

  const noCredentials = credentials !== undefined && credentials.length === 0;
  // The profile's `secrets:` entries (ENV: key) whose key names no secret.
  const missingSecrets: MissingSecret[] =
    create && config && secrets.data
      ? Object.entries(config.secrets)
          .filter(([, key]) => !secrets.data.some((x) => x.key === key))
          .map(([env, key]) => ({ env, key }))
      : [];

  /** `onSubmit` resolves to the saved agent on Edit (it becomes the new base); New agent's resolves to nothing. */
  async function submit(
    onSubmit: (
      b: CreateAgentBody | PatchAgentBody,
    ) => Promise<AgentSummary | undefined> | Promise<void>,
  ): Promise<SubmitResult> {
    // A ref, not `pending`: a second Enter can arrive before the first one's state has rendered.
    if (inFlight.current || (create && noCredentials)) return "nothing";
    o.clear();
    if (!f.submit()) return "invalid";
    const b = body();
    if (!b) {
      o.succeed("Nothing to save: no field changed.");
      return "nothing";
    }
    inFlight.current = true;
    setPending(true);
    let saved: AgentSummary | undefined;
    try {
      saved = (await onSubmit(b)) ?? undefined;
    } catch (err) {
      inFlight.current = false;
      // Re-enabled in the commit that focuses the field.
      setPending(false);
      if (!(err instanceof ApiError)) o.fail(FORM_MSG.unreachable);
      else if (!f.server(err.body.fields as Record<string, string> | undefined)) {
        o.fail(err.message);
      }
      return "failed";
    }
    inFlight.current = false;
    setPending(false);
    // New agent: unmounted (the sheet was dismissed while creating), the draft stays; the sheet host clears it when no
    // sheet of this kind is open, or toasts "Open form" on a late failure.
    // Edit: the saved copy is the new base; the fields stay as the user left them (they equal it). The sheet closes
    // and toasts the outcome, so there is no inline success line.
    if (saved && !create) setBase(storedOf(saved));
    // Only this instance's draft: after a dismiss the key may hold a draft the user reopened and edited since.
    if (mounted.current) clearDraft();
    return "ok";
  }

  /** Clears the draft and puts the fields back to where a fresh open starts (the saved agent, or the context prefill). */
  function discard() {
    clearDraft();
    const fresh = base ?? blank(prefill);
    latest.current = fresh;
    setValues(fresh);
    f.reset();
    o.clear();
    setRestored(false);
  }

  return {
    values,
    shown,
    errors: f.errors,
    attempt: f.attempt,
    touched: values.touched,
    set,
    blur: f.blur,
    claim,
    setProjects,
    submit,
    pending,
    outcome: o.outcome,
    config,
    missingSecrets,
    noCredentials,
    credentials,
    factoryCredential,
    localAllowed,
    restored,
    discard,
    staleNotes,
    changes,
  };
}
