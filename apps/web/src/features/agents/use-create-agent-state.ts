import {
  ApiError,
  type CreateAgentBody,
  createAgentBodySchema,
  type HarnessId,
  handleSchema,
  MSG,
  type ProfileConfig,
} from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { type RefObject, useEffect, useRef, useState } from "react";
import { useOutcome } from "@/components/forms/form-outcome";
import { useFieldErrors } from "@/components/forms/use-field-errors";
import {
  type CreateDraft,
  moreSummary,
  type PickableProfile,
  pickProfile,
  setDescription,
  setHarness,
  setKits,
  setRuntime,
  submitLabel,
  toCreateBody,
} from "@/features/agents/agent-form-state";
import { agentsListQueryOptions } from "@/features/agents/api";
import { localRiskCopy } from "@/features/agents/local-risk";
import type { MissingSecret } from "@/features/agents/profile-field";
import { useSoleHarness } from "@/features/agents/sole-harness-line";
import { fieldForPath } from "@/features/config/fields";
import { useModelRows } from "@/features/config/run-settings-section";
import { kitsQueryOptions } from "@/features/kits/api";
import { useHandleTaken } from "@/features/principals/use-handle-taken";
import { profileQueryOptions, profilesQueryOptions } from "@/features/profiles/api";
import {
  credentialsQueryOptions,
  factorySettingsQueryOptions,
  harnessesQueryOptions,
  projectsQueryOptions,
  secretsQueryOptions,
  usersQueryOptions,
} from "@/features/settings/api";
import { inlineKey, useSheetDraft } from "@/features/sheets/drafts";
import { useInlineAdd, usePrerequisiteGuards } from "@/features/sheets/inline-add";
import { FORM_MSG } from "@/lib/form-messages.ts";
import { sessionQueryOptions } from "@/lib/session";

/** The New agent copy that is this form's own. */
export const CREATE_MSG = {
  addHandle: "Add a handle.",
} as const;

export const HARNESS_RESET = "Credential, model and effort were reset.";

export const FIELDS = [
  "handle",
  "reportsTo",
  "displayName",
  "description",
  "credential",
  "projects",
  "runtime",
  "kits",
  "maySpawn",
] as const;
export type Field = (typeof FIELDS)[number];
export type SubmitResult = "ok" | "invalid" | "failed" | "nothing";

type Issue = { severity?: string; file?: string; path?: string; message?: string };

/**
 * A refused create's errors by field: the body's `fields` (a schema failure names the top-level key: `kits`,
 * `maySpawn`, `runtime`) and the `agent.yaml` errors a `config_invalid` lists (`kits.N`, `may_spawn`, `runtime`), read
 * the way Configure reads them (`fieldForPath`). A field the form doesn't show (Runtime when local is disallowed) is
 * left out, so its message goes to the outcome line instead.
 */
export function createFieldErrors(
  body: Record<string, unknown>,
  shown: (f: Field) => boolean,
): Record<string, string> {
  const out: Record<string, string> = {};
  const put = (f: string | undefined, m: unknown) => {
    const field = FIELDS.find((x) => x === f);
    if (field && shown(field) && typeof m === "string" && !out[field]) out[field] = m;
  };
  const fields = (body?.fields ?? {}) as Record<string, unknown>;
  for (const [k, m] of Object.entries(fields)) put(k.split(".")[0], m);
  const issues = Array.isArray(body?.issues) ? (body.issues as Issue[]) : [];
  for (const i of issues)
    if (i.severity === "error" && i.file === "agent.yaml" && i.path)
      put(fieldForPath(`yaml.${i.path}`)?.field, i.message);
  return out;
}

const blank = (): CreateDraft => ({
  handle: "",
  managerRef: "",
  kits: [],
  maySpawn: [],
  projects: [],
  manageOrg: false,
  filledBy: {},
});

/** What the opener asked for lands on the draft it reopened: an explicit manager replaces the draft's, the rest stays. */
const startFrom = (
  start: CreateDraft,
  spec: { profile?: string; manager?: string },
): CreateDraft => ({
  ...start,
  ...(spec.manager ? { managerRef: spec.manager } : {}),
  ...(spec.profile && start.profile !== spec.profile ? { profile: spec.profile } : {}),
});

/**
 * The fast-create form's state (spec §13.1, DR3–DR9): one `CreateDraft` kept as the sheet draft, validation timing and
 * server field errors from `useFieldErrors`, and everything the form shows derived from the draft and the queries (the
 * summary, the stale notes, the manager that stands in). A profile named in the draft fills its fields once its detail
 * lands; clearing it takes back exactly what it filled (`pickProfile`).
 */
export function useCreateAgentState({
  form,
  spec,
}: {
  /** The form root: `useFieldErrors` focuses the first invalid field in it. */
  form: RefObject<HTMLElement | null>;
  spec: { profile?: string; manager?: string };
}) {
  const draft = useSheetDraft<CreateDraft>("new-agent", blank);
  const [d, setD] = useState<CreateDraft>(() => startFrom(draft.start, spec));
  /** The latest draft for handlers: two updates in one event must both land, and the stored draft never lags. */
  const latest = useRef(d);
  useEffect(() => {
    latest.current = d;
  });
  const { save: saveDraft, clear: clearDraft, rebase } = draft;
  /** A fresh open as the opener asked for it, until its profile fills in: applying that prefill is not an edit. */
  const prefill = useRef<CreateDraft | undefined>(draft.restored ? undefined : d);
  const update = (next: CreateDraft) => {
    latest.current = next;
    setD(next);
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

  const factory = useQuery(factorySettingsQueryOptions).data;
  const credentials = useQuery(credentialsQueryOptions).data;
  const agents = useQuery(agentsListQueryOptions("exclude"));
  const users = useQuery(usersQueryOptions);
  const me = useQuery(sessionQueryOptions).data?.user.ref;
  const projects = useQuery(projectsQueryOptions);
  const secrets = useQuery(secretsQueryOptions);
  const kits = useQuery(kitsQueryOptions);
  const harness = useSoleHarness();
  const harnessList = useQuery(harnessesQueryOptions).data;
  const profileList = useQuery(profilesQueryOptions).data?.profiles;
  const [harnessAttempted, setHarnessAttempted] = useState(false);
  const handleTaken = useHandleTaken(undefined);
  const allowLocal = factory?.allowLocalRuntime === true;

  // A profile named in the draft fills its fields once its detail lands (the opener's prefill, or a pick).
  const detail = useQuery({
    ...profileQueryOptions(d.profile ?? ""),
    enabled: Boolean(d.profile),
    retry: false,
  });
  const config: ProfileConfig | undefined = d.profile ? detail.data?.config : undefined;
  // The harness scopes every field below it: a picked profile's own, else the user's pick, else the first installed.
  const installed = (harnessList ?? []).filter((h) => h.installed);
  const profileHarness = profileList?.find((p) => p.name === d.profile)?.harness ?? config?.harness;
  const pickedId = [profileHarness, d.harness, harness.id].find((id) =>
    installed.some((h) => h.id === id),
  );
  const harnessId: HarnessId | undefined = pickedId ?? installed[0]?.id;
  const current = harnessList?.find((h) => h.id === harnessId);
  const localRisk = current?.localRisk;
  const [announced, setAnnounced] = useState({ reset: "", runtime: "" });
  /** How many times the reset was said: the same words are announced again only when the text differs. */
  const resets = useRef(0);
  const applied = useRef(draft.start.profile);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the named profile or its detail changes
  useEffect(() => {
    const name = latest.current.profile;
    if (!name || name === applied.current || !config) return;
    applied.current = name;
    const p: PickableProfile = {
      name,
      description: config.description,
      kits: config.kits,
      ...(config.runtime ? { runtime: config.runtime } : {}),
      harness: config.harness,
      ...(config.credential ? { credential: config.credential } : {}),
    };
    const next = pickProfile(latest.current, p, { allowLocal, credentials: credentials ?? [] });
    // Untouched since the open, the filled form is the new baseline, so closing it now leaves no draft.
    if (prefill.current && JSON.stringify(latest.current) === JSON.stringify(prefill.current))
      rebase(next);
    prefill.current = undefined;
    update(next);
  }, [d.profile, config]);
  const setProfile = (name: string) => {
    if (name === "") {
      applied.current = undefined;
      update(pickProfile(latest.current, undefined, { allowLocal }));
    } else update({ ...latest.current, profile: name });
    o.clear();
  };

  // The credentials this harness can use: another harness's are never offered.
  const harnessCredentials = credentials?.filter((c) => !harnessId || c.harness === harnessId);

  // References a restored draft holds that no longer point at anything read as empty, with the reason under the field.
  const notes: Partial<Record<"reportsTo" | "credential" | "projects", string>> = {};
  if (
    d.managerRef &&
    d.managerRef !== me &&
    agents.data &&
    users.data &&
    !agents.data.some(
      (a) => a.ref === d.managerRef && a.kind === "persistent" && !a.archivedAt && !a.terminatedAt,
    ) &&
    !users.data.some((u) => u.ref === d.managerRef && !u.disabledAt)
  )
    notes.reportsTo = FORM_MSG.agentEnded;
  if (
    d.credential &&
    harnessCredentials &&
    !harnessCredentials.some((c) => c.name === d.credential)
  )
    notes.credential = MSG.credentialDeleted;
  const goneProjects = projects.data
    ? d.projects.filter((p) => !projects.data?.some((x) => x.name === p))
    : [];
  if (goneProjects.length > 0) notes.projects = FORM_MSG.projectsRemoved;

  /** What the form shows and submits: the signed-in human manages it unless another manager was picked. */
  const eff: CreateDraft = {
    ...d,
    managerRef: notes.reportsTo ? (me ?? "") : d.managerRef || me || "",
    ...(notes.credential ? { credential: undefined } : {}),
    projects: d.projects.filter((p) => !goneProjects.includes(p)),
  };
  const credentialNames = (harnessCredentials ?? []).map((c) => c.name);
  // The only credential is preselected: shown and sent without being stored in the draft (it is not an edit).
  if (!eff.credential && credentialNames.length === 1) eff.credential = credentialNames[0];
  // The credential the From profile named, still the one picked: the form says where it came from.
  const credentialFromProfile =
    d.profile && config?.credential && d.credential === config.credential ? d.profile : undefined;
  const noCredentials = harnessCredentials !== undefined && harnessCredentials.length === 0;
  // Unpicked, the only credential stands in; none or several need a pick.
  const credentialUsable = Boolean(eff.credential) || credentialNames.length === 1;
  const riskOpen = Boolean(localRisk) && eff.runtime === "local";
  const summary = moreSummary(eff, { localRisk: Boolean(localRisk) });
  const modelRows = useModelRows(harnessId ?? null, eff.model);

  function check(f: Field, v: CreateDraft): string | undefined {
    switch (f) {
      case "handle": {
        if (v.handle.trim() === "") return CREATE_MSG.addHandle;
        const r = handleSchema.safeParse(v.handle);
        return r.success ? handleTaken(v.handle) : FORM_MSG.handleSyntax;
      }
      case "reportsTo":
        return v.managerRef === "" ? FORM_MSG.chooseManager : undefined;
      case "displayName": {
        if (v.displayName === undefined) return undefined;
        if (createAgentBodySchema.shape.displayName.safeParse(v.displayName.trim()).success)
          return undefined;
        return v.displayName.trim() === "" ? FORM_MSG.enterDisplayName : FORM_MSG.displayNameLength;
      }
      case "description":
        return createAgentBodySchema.shape.description.safeParse(v.description?.trim()).success
          ? undefined
          : FORM_MSG.descriptionLength;
      case "credential":
        return credentialUsable || noCredentials
          ? undefined
          : `Pick a credential: there are ${credentialNames.length} (${[...credentialNames].sort().join(", ")}).`;
      case "runtime":
        return localRisk && v.runtime === "local" && !v.acknowledged
          ? localRiskCopy(current?.label ?? "").createError
          : undefined;
      default:
        return undefined;
    }
  }
  const f = useFieldErrors<Field>({
    form,
    fields: FIELDS,
    checks: Object.fromEntries(FIELDS.map((x) => [x, () => check(x, eff)])),
  });

  const patch = (field: Field, next: CreateDraft) => {
    update(next);
    f.change(field);
    // The line describes the last submit; an edit makes it stale.
    o.clear();
  };
  /**
   * Picking another harness: what it scopes clears here, in the handler, and is announced every time. A harness with no
   * credential opens Add credential (nothing takes focus); one that has some closes a form opened for the other.
   */
  const pickHarness = (id: HarnessId) => {
    if (id === harnessId) return;
    applied.current = undefined;
    const next = setHarness(latest.current, id, { allowLocal });
    update(next);
    f.change("runtime");
    o.clear();
    resets.current += 1;
    // An alternating no-break space: the same words read as a new announcement.
    setAnnounced({
      reset: HARNESS_RESET + (resets.current % 2 === 0 ? "\u00a0" : ""),
      runtime:
        harnessList?.find((h) => h.id === id)?.localRisk && next.runtime === "local"
          ? localRiskCopy(harnessList.find((h) => h.id === id)?.label ?? "").announce
          : "",
    });
    autoOpened.current = id;
    if (!credentials) return;
    if (credentials.some((c) => c.harness === id)) credentialAdd.close();
    else credentialAdd.show();
  };
  const pickRuntime = (v: CreateDraft["runtime"]) => {
    patch("runtime", setRuntime(latest.current, v));
    const opens = v === "local" && Boolean(localRisk);
    setAnnounced((a) => ({
      ...a,
      runtime: opens ? localRiskCopy(current?.label ?? "").announce : "",
    }));
  };
  const set = {
    handle: (v: string) => patch("handle", { ...latest.current, handle: v }),
    manager: (v: string | null) => patch("reportsTo", { ...latest.current, managerRef: v ?? "" }),
    displayName: (v: string) =>
      patch("displayName", { ...latest.current, displayName: v === "" ? undefined : v }),
    description: (v: string) => patch("description", setDescription(latest.current, v)),
    runtime: pickRuntime,
    acknowledged: (v: boolean) => patch("runtime", { ...latest.current, acknowledged: v }),
    model: (v: string | undefined) => {
      const efforts =
        v === undefined ? undefined : modelRows.models?.find((m) => m.id === v)?.efforts;
      // An effort the new model doesn't have goes with the old model.
      const effort = latest.current.effort;
      update({
        ...latest.current,
        model: v,
        ...(effort && efforts && !efforts.includes(effort) ? { effort: undefined } : {}),
      });
      o.clear();
    },
    effort: (v: string | undefined) => {
      update({ ...latest.current, effort: v });
      o.clear();
    },
    credential: (v: string) => {
      patch("credential", { ...latest.current, credential: v === "" ? undefined : v });
    },
    kits: (next: string[]) => patch("kits", setKits(latest.current, next)),
    maySpawn: (next: string[]) => patch("maySpawn", { ...latest.current, maySpawn: next }),
    projects: (next: string[]) => patch("projects", { ...latest.current, projects: next }),
    manageOrg: (v: boolean) => update({ ...latest.current, manageOrg: v }),
  };

  // Inline prerequisites: each is an expansion under its field; Create asks them first (`guards.block`).
  const guards = usePrerequisiteGuards();
  const credentialAdd = useInlineAdd({
    draftKey: inlineKey("new-agent", "credential"),
    guards,
    noun: "credential",
  });
  // The harness first resolved to has no credential: Add credential opens (a switch does it in `pickHarness`).
  const autoOpened = useRef<HarnessId>(undefined);
  useEffect(() => {
    if (!noCredentials || !harnessId || autoOpened.current === harnessId) return;
    autoOpened.current = harnessId;
    credentialAdd.show();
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

  // More options opens itself when a field inside needs the user, and the user can fold it again (§6.5). A new reason
  // opens it once; an error inside reopens it on every failing submit.
  const inner = (
    ["description", "displayName", "runtime", "kits", "maySpawn", "projects"] as const
  ).filter((x) => f.errors[x]);
  const autoKey = [
    projectAdd.open ? "inline" : "",
    // The risk block sits under Runtime: it opens More options with it (§17.1a).
    riskOpen ? "risk" : "",
    notes.projects ? "stale" : "",
    inner.length > 0 ? `errors:${inner.join(",")}` : "",
    inner.length > 0 ? `attempt:${f.attempt}` : "",
  ]
    .filter(Boolean)
    .join("|");
  const [moreOpen, setMoreOpen] = useState(false);
  const [openedFor, setOpenedFor] = useState("");
  if (autoKey && autoKey !== openedFor) {
    setOpenedFor(autoKey);
    setMoreOpen(true);
  }

  // The profile's `secrets:` entries (ENV: key) whose key names no secret.
  const missingSecrets: MissingSecret[] =
    config && secrets.data
      ? Object.entries(config.secrets)
          .filter(([, key]) => !secrets.data.some((x) => x.key === key))
          .map(([env, key]) => ({ env, key }))
      : [];

  async function submit(send: (b: CreateAgentBody) => Promise<void>): Promise<SubmitResult> {
    // A ref, not `pending`: a second Enter can arrive before the first one's state has rendered.
    if (inFlight.current) return "nothing";
    o.clear();
    // An open expansion holding input takes focus first: the agent isn't created behind it.
    if (guards.block()) return "nothing";
    if (!f.submit()) return "invalid";
    if (noCredentials) {
      // Nothing to create with (Create is disabled, so only a stray submit gets here): Add credential is the way on.
      credentialAdd.show();
      return "nothing";
    }
    // A blank agent names the displayed harness: with none to name there is nothing to send (never a guessed one).
    if (!eff.profile && !harnessId) {
      // Still checking, or none installed: the Harness line carries the reason inline; the rest is the form's outcome.
      if (harness.loading || harness.none) setHarnessAttempted(true);
      else o.fail(harness.refusal);
      return "nothing";
    }
    inFlight.current = true;
    setPending(true);
    try {
      await send(toCreateBody(eff, harnessId, localRisk));
    } catch (err) {
      inFlight.current = false;
      // Re-enabled in the commit that focuses the field.
      setPending(false);
      if (!(err instanceof ApiError)) o.fail(FORM_MSG.unreachable);
      else if (!f.server(createFieldErrors(err.body, (x) => x !== "runtime" || allowLocal)))
        o.fail(err.message);
      return "failed";
    }
    inFlight.current = false;
    setPending(false);
    // Unmounted (the sheet was dismissed while creating), the draft stays; the sheet clears it when it is judged.
    if (mounted.current) clearDraft();
    return "ok";
  }

  /** Clears the draft and puts the fields back to where a fresh open starts. */
  function discard() {
    clearDraft();
    const fresh = blank();
    rebase(fresh);
    prefill.current = undefined;
    applied.current = undefined;
    latest.current = fresh;
    setD(fresh);
    f.reset();
    o.clear();
    setRestored(false);
  }

  return {
    harnessAttempted,
    /** The harness every field below is scoped to, and every installed one (the radiogroup's options). */
    harnessId,
    harnesses: installed,
    /** The model and effort rows' options and unset labels for the harness (its own model list). */
    modelRows,
    harness: current,
    harnessLabel: current?.label,
    /** Whether the Local runtime of this harness needs the acknowledgement (the server's `localRisk`). */
    localRisk,
    riskOpen,
    pickHarness,
    announced,
    credentials: harnessCredentials,
    /** Every credential, of any harness: a profile naming one that is gone is missing. */
    credentialsAll: credentials,
    d: eff,
    summary,
    label: submitLabel(eff),
    set,
    setProfile,
    errors: f.errors,
    blur: f.blur,
    notes,
    config,
    profileIssues: detail.data?.issues ?? [],
    missingSecrets,
    credentialNames,
    credentialFromProfile,
    credentialUsable,
    noCredentials,
    allowLocal,
    projects: projects.data,
    secrets: secrets.data,
    kits,
    guards,
    credentialAdd,
    projectAdd,
    secretAdd,
    more: { open: moreOpen, setOpen: setMoreOpen },
    pending,
    outcome: o.outcome,
    restored,
    discard,
    submit,
    attempt: f.attempt,
  };
}
export type CreateAgentState = ReturnType<typeof useCreateAgentState>;
