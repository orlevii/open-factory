import {
  ApiError,
  type CreateAgentBody,
  type CredentialSummary,
  createAgentBodySchema,
  handleSchema,
  MSG,
  type ProfileConfig,
} from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { type RefObject, useEffect, useRef, useState } from "react";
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
/** What a draft holds: the values and the fields the user made theirs. */
type Stored = Values & { touched: Touched };
export type SubmitResult = "ok" | "invalid" | "failed" | "nothing";
/** A profile `secrets:` entry whose key names no secret: the env name it sets, and the key to create. */
export type MissingSecret = { env: string; key: string };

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
 * New agent's form state (§6.1): values live in the sheet draft; validation timing, server field errors and focus
 * belong to `useFieldErrors` over `form`, and the form-level line to `useOutcome`. The chosen profile fills the fields
 * the user hasn't edited, and an unpicked credential is the factory default (spec §13.1): without one, a credential
 * has to be picked unless there is exactly one. An existing agent is changed on Configure, not here.
 */
export function useAgentFormState({
  draftKey,
  prefill,
  handleFor,
  form,
}: {
  draftKey: DraftKey;
  prefill?: { profile?: string };
  /** New agent: the address derived from the display name, used until the user edits the handle (§6.3). */
  handleFor?: (displayName: string) => string;
  /** The form root: `useFieldErrors` focuses the first invalid field in it. */
  form: RefObject<HTMLElement | null>;
}) {
  const draft = useSheetDraft<Stored>(draftKey, () => blank(prefill));
  // The start values are read once; a prefill applies to a draft that has no profile yet.
  const [values, setValues] = useState<Stored>(() => {
    const v = draft.start;
    return !v.profile && prefill?.profile ? { ...v, profile: prefill.profile } : v;
  });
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
    saveDraft(next);
  };

  const [restored, setRestored] = useState(draft.restored);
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

  const profiles = useQuery(profilesQueryOptions);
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
  const credentialsQuery = useQuery(credentialsQueryOptions);
  const credentials: CredentialSummary[] | undefined = credentialsQuery.data;
  // New agent: an unpicked credential is the factory default (spec §13.1); with none, the only credential.
  const factory = useQuery(factorySettingsQueryOptions).data;
  const factoryCredential = factory?.defaultCredential;
  const localAllowed = factory?.allowLocalRuntime === true;
  const projectList = useQuery(projectsQueryOptions);
  const secrets = useQuery(secretsQueryOptions);
  const me = useQuery(sessionQueryOptions).data?.user.ref;
  const handleTaken = useHandleTaken(undefined);
  const users = useQuery(usersQueryOptions);

  // References a restored draft holds that no longer point at anything read as empty, with the reason under the field.
  const staleNotes: Partial<Record<Field, string>> = {};
  // A manager is a live agent or an enabled user. Without the users list (loading, failed) a handle that is no agent
  // can't be judged, so it stands.
  if (
    values.reportsTo &&
    values.reportsTo !== me &&
    activeAgents.data &&
    users.data &&
    !activeAgents.data.some(
      (a) =>
        a.ref === values.reportsTo && a.kind === "persistent" && !a.archivedAt && !a.terminatedAt,
    ) &&
    !users.data.some((u) => u.ref === values.reportsTo && !u.disabledAt)
  )
    staleNotes.reportsTo = FORM_MSG.agentEnded;
  if (values.credential && credentials && !credentials.some((c) => c.name === values.credential))
    staleNotes.credential = MSG.credentialDeleted;
  const goneProjects =
    values.touched.projects && projectList.data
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
    values.touched.displayName || !profilePrefill ? base0.displayName : profilePrefill.displayName;
  const shown: Values = {
    ...base0,
    displayName,
    description:
      values.touched.description || !profilePrefill
        ? base0.description
        : profilePrefill.description,
    // The signed-in human manages it unless another manager was picked.
    reportsTo: base0.reportsTo || me || "",
    credential: base0.credential || onlyCredential,
    runtime: base0.runtime || profilePrefill?.runtime || factory?.defaultRuntime || "docker",
    handle: values.touched.handle || !handleFor ? base0.handle : handleFor(displayName),
  };
  // The detail lands asynchronously, so a field the user enters while it is still on the way is theirs as it stands:
  // filling it would mix the prefill into what they are about to type.
  const awaitingPrefill = values.profile !== "" && !config;
  const claim = (f: "displayName" | "description") => {
    if (!awaitingPrefill || latest.current.touched[f]) return;
    update({ touched: { ...latest.current.touched, [f]: true }, [f]: shown[f] });
  };

  function check(f: Field, v: Values): string | undefined {
    switch (f) {
      case "profile": {
        if (v.profile === "") return FORM_MSG.chooseProfile;
        const p = profiles.data?.profiles.find((x) => x.name === v.profile);
        // A name that isn't listed (a stale prefill) shows as unchosen, so it is.
        if (profiles.data && !p) return FORM_MSG.chooseProfile;
        if (p && p.errors > 0) return FORM_MSG.profileErrors;
        return undefined;
      }
      case "handle": {
        if (v.handle === "") return FORM_MSG.enterHandle;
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
        return v.credential === "" && !factoryCredential ? FORM_MSG.pickCredential : undefined;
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
      ...(!latest.current.touched[field]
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
      ...(!latest.current.touched.projects
        ? { touched: { ...latest.current.touched, projects: true } }
        : {}),
    });
    f.change("projects");
    o.clear();
  };

  function body(): CreateAgentBody {
    return {
      profile: shown.profile,
      handle: shown.handle,
      displayName: shown.displayName.trim(),
      description: shown.description.trim(),
      reportsTo: shown.reportsTo,
      ...(shown.credential ? { credential: shown.credential } : {}),
      ...(values.touched.projects ? { projects: shown.projects } : {}),
      ...(localAllowed && values.runtime ? { runtime: values.runtime } : {}),
      ...(shown.manageOrg ? { manageOrg: true } : {}),
    };
  }

  const noCredentials = credentials !== undefined && credentials.length === 0;
  // The profile's `secrets:` entries (ENV: key) whose key names no secret.
  const missingSecrets: MissingSecret[] =
    config && secrets.data
      ? Object.entries(config.secrets)
          .filter(([, key]) => !secrets.data.some((x) => x.key === key))
          .map(([env, key]) => ({ env, key }))
      : [];

  async function submit(onSubmit: (b: CreateAgentBody) => Promise<void>): Promise<SubmitResult> {
    // A ref, not `pending`: a second Enter can arrive before the first one's state has rendered.
    if (inFlight.current || noCredentials) return "nothing";
    o.clear();
    if (!f.submit()) return "invalid";
    inFlight.current = true;
    setPending(true);
    try {
      await onSubmit(body());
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
    // Unmounted (the sheet was dismissed while creating), the draft stays; the sheet host clears it when no sheet of
    // this kind is open, or toasts "Open form" on a late failure.
    // Only this instance's draft: after a dismiss the key may hold a draft the user reopened and edited since.
    if (mounted.current) clearDraft();
    return "ok";
  }

  /** Clears the draft and puts the fields back to where a fresh open starts (the context prefill). */
  function discard() {
    clearDraft();
    const fresh = blank(prefill);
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
  };
}

/** What a profile pick fills: its description, kits and runtime (from the profile's config, not its list summary). */
export type PickableProfile = {
  name: string;
  description: string;
  kits: string[];
  runtime?: "docker" | "local";
};

/**
 * The fast-create form's values. `displayName` undefined is derived from the handle, and every other optional field
 * undefined (or empty) is the default the server applies. `filledBy` records what the picked profile filled, so a
 * swap or a clear reverts only that: a field the user edits is theirs from then on.
 */
export type CreateDraft = {
  handle: string;
  displayName?: string;
  managerRef: string;
  profile?: string;
  runtime?: "docker" | "local";
  credential?: string;
  kits: string[];
  maySpawn: string[];
  projects: string[];
  description?: string;
  manageOrg: boolean;
  filledBy: {
    /** The profile's name when it filled the description. */
    description?: string;
    /** The profile's name when it filled the runtime. */
    runtime?: string;
    /** The kits the profile added, per item. */
    kits?: string[];
  };
};

/** The user edits the description: it is theirs now. */
export function setDescription(d: CreateDraft, description: string | undefined): CreateDraft {
  const { description: _, ...filledBy } = d.filledBy;
  return { ...d, description, filledBy };
}

/** The user picks a runtime: it is theirs now. */
export function setRuntime(d: CreateDraft, runtime: CreateDraft["runtime"]): CreateDraft {
  const { runtime: _, ...filledBy } = d.filledBy;
  return { ...d, runtime, filledBy };
}

/**
 * The user changes the kits. `filledBy.kits` stays as the profile set it: the body compares against it to tell
 * whether the profile's kits were changed, and a clear removes only the items the user didn't keep apart.
 */
export function setKits(d: CreateDraft, kits: string[]): CreateDraft {
  return { ...d, kits };
}

/**
 * Picks (or, with `undefined`, clears) the profile. Its description, kits and runtime fill only what is empty or was
 * filled by the previous pick; what that pick filled is taken back first. A profile's `local` runtime is ignored
 * when the factory disallows local.
 */
export function pickProfile(
  d: CreateDraft,
  p: PickableProfile | undefined,
  opts: { allowLocal: boolean },
): CreateDraft {
  const filledKits = d.filledBy.kits ?? [];
  const kept = d.kits.filter((k) => !filledKits.includes(k));
  const added = (p?.kits ?? []).filter((k) => !kept.includes(k));
  const next: CreateDraft = { ...d, profile: p?.name, kits: [...kept, ...added], filledBy: {} };
  if (added.length > 0) next.filledBy.kits = added;

  const describedByProfile = d.filledBy.description !== undefined;
  if (d.description === undefined || d.description === "" || describedByProfile) {
    next.description = p?.description;
    if (p) next.filledBy.description = p.name;
  }
  const runtimeByProfile = d.filledBy.runtime !== undefined;
  if (d.runtime === undefined || runtimeByProfile) {
    const r = p?.runtime === "local" && !opts.allowLocal ? undefined : p?.runtime;
    next.runtime = r;
    if (r && p) next.filledBy.runtime = p.name;
  }
  return next;
}

export const submitLabel = (d: Pick<CreateDraft, "handle">): string =>
  d.handle.trim() === "" ? "Create agent" : `Create @${d.handle.trim()}`;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The muted line under More options: the defaults it hides, and never a grant (DR2). Derived, never stored.
 * `credentials` are the names that exist; exactly one stands in when there is no default (§7.1).
 */
export function moreSummary(
  d: CreateDraft,
  ctx: {
    defaultCredential?: string;
    credentials: readonly string[];
    defaultRuntime: "docker" | "local";
  },
): string {
  const runtime = (d.runtime ?? ctx.defaultRuntime) === "local" ? "Local" : "Docker";
  const only = ctx.credentials.length === 1 ? ctx.credentials[0] : undefined;
  const credential = d.credential
    ? `Credential ${d.credential}`
    : ctx.defaultCredential
      ? "Factory default credential"
      : only
        ? `Credential ${only}`
        : "No default credential";
  const shownKits = d.kits.slice(0, 3).join(", ");
  const more = d.kits.length > 3 ? ` + ${d.kits.length - 3} more` : "";
  const kits = d.kits.length === 0 ? "default kit" : `default kit + ${shownKits}${more}`;
  const spawning =
    d.maySpawn.length === 0
      ? "spawning off"
      : `may spawn ${plural(d.maySpawn.length, "profile", "profiles")}`;
  return [
    runtime,
    credential,
    kits,
    spawning,
    ...(d.projects.length > 0 ? [plural(d.projects.length, "project", "projects")] : []),
    ...(d.manageOrg ? ["manages the org"] : []),
  ].join(" · ");
}

/** The create body, leaving out every field still at its default or filled by the profile (the server applies it). */
export function toCreateBody(d: CreateDraft): CreateAgentBody {
  const name = d.displayName?.trim();
  const description = d.filledBy.description === undefined ? d.description?.trim() : undefined;
  const filled = d.filledBy.kits ?? [];
  const kitsAsProfileSet =
    d.kits.length === filled.length && d.kits.every((k) => filled.includes(k));
  return {
    handle: d.handle,
    reportsTo: d.managerRef,
    ...(d.profile ? { profile: d.profile } : {}),
    ...(name ? { displayName: name } : {}),
    ...(description ? { description } : {}),
    ...(d.runtime && d.filledBy.runtime === undefined ? { runtime: d.runtime } : {}),
    ...(d.credential ? { credential: d.credential } : {}),
    ...(d.kits.length > 0 && !kitsAsProfileSet ? { kits: d.kits } : {}),
    ...(d.maySpawn.length > 0 ? { maySpawn: d.maySpawn } : {}),
    ...(d.projects.length > 0 ? { projects: d.projects } : {}),
    ...(d.manageOrg ? { manageOrg: true } : {}),
  };
}
