import type { CreateAgentBody, HarnessId } from "@brownie/shared";
import { runnerOfRuntime } from "@/lib/legacy-runtime";
import { deriveHandle } from "./derive-handle";

/** The model, effort and credential the user picked for one harness. Each harness keeps its own (the memory). */
export type Choices = { model?: string; effort?: string; credential?: string };

/** The fields a profile can fill that a user edit gives back. */
type FilledField =
  | "displayName"
  | "model"
  | "effort"
  | "credential"
  | "runtime"
  | "image"
  | "description";

/** What a profile pick fills: its own values, read from the profile's config (not its list summary). */
export type PickableProfile = {
  name: string;
  harness: HarnessId;
  displayName: string;
  description: string;
  kits: string[];
  runtime?: "docker" | "local";
  /** `undefined` is the default image. */
  image?: string;
  model?: string;
  effort?: string;
  credential?: string;
};

/**
 * The fast-create form's values. `filledBy` names the profile that filled each field, so a swap or a clear takes back
 * only that; `fromProfile` is the picked profile's own values, the body's baseline. `choices` is the per-harness memory:
 * switching harness keeps every harness's model, effort and credential.
 */
export type CreateDraft = {
  displayName: string;
  /** The manual handle; used only once the user has typed one (`handleTouched`), else it derives from the display name. */
  handle: string;
  handleTouched: boolean;
  managerRef: string;
  profile?: string;
  /** The user's pick; a picked profile's harness wins while one is picked. */
  harness?: HarnessId;
  /** Per-harness memory of the model, effort and credential. */
  choices: Partial<Record<HarnessId, Choices>>;
  runtime?: "docker" | "local";
  /** The risk box of a local run: a separate act each time, never kept. */
  acknowledged?: boolean;
  /** `""` is the default image. */
  image: string;
  /** `""` is no description. */
  description: string;
  kits: string[];
  maySpawn: string[];
  /** What the picked profile filled, by field, and its own values (for the body's diff). */
  filledBy: Partial<Record<FilledField, string>> & { kits?: string[]; localRefused?: string };
  fromProfile?: {
    harness: HarnessId;
    model?: string;
    effort?: string;
    image?: string;
    description: string;
    kits: string[];
  };
  /** The harness a switch moved to; the note shows until the next edit. */
  switchedTo?: HarnessId;
};

export function blankDraft(): CreateDraft {
  return {
    displayName: "",
    handle: "",
    handleTouched: false,
    managerRef: "",
    choices: {},
    image: "",
    description: "",
    kits: [],
    maySpawn: [],
    filledBy: {},
  };
}

export const choicesOf = (d: CreateDraft, h: HarnessId): Choices => d.choices[h] ?? {};

/** The user sets a model, effort or credential for a harness: it is theirs now, and the switch note goes. */
export function setChoice(d: CreateDraft, h: HarnessId, patch: Partial<Choices>): CreateDraft {
  const filledBy = { ...d.filledBy };
  for (const k of Object.keys(patch) as (keyof Choices)[]) delete filledBy[k];
  const { switchedTo: _, ...rest } = d;
  return { ...rest, filledBy, choices: { ...d.choices, [h]: { ...choicesOf(d, h), ...patch } } };
}

/**
 * The user picks a model. An effort the new model lacks is dropped with a note (`effortReset`), so the pair stays valid.
 * `efforts` is undefined when the model has no effort list: the effort is then kept.
 */
export function setModel(
  d: CreateDraft,
  h: HarnessId,
  model: string | undefined,
  efforts: string[] | undefined,
): { draft: CreateDraft; effortReset?: string } {
  const effort = choicesOf(d, h).effort;
  const drop = effort !== undefined && efforts !== undefined && !efforts.includes(effort);
  const draft = setChoice(d, h, { model, ...(drop ? { effort: undefined } : {}) });
  return drop ? { draft, effortReset: effort } : { draft };
}

/**
 * The user switches harness. Every typed field and every harness's choices are kept; the switch note and the risk box
 * reset. A harness with no Local runtime (or with Local disallowed) falls back to Docker.
 */
export function setHarness(
  d: CreateDraft,
  to: HarnessId,
  opts: { localAllowed: boolean; localOn: boolean },
): CreateDraft {
  const next: CreateDraft = { ...d, harness: to, switchedTo: to, acknowledged: false };
  if (!opts.localOn) {
    const { runtime: _, localRefused: __, ...filledBy } = d.filledBy;
    next.runtime = "docker";
    next.filledBy = filledBy;
  }
  return next;
}

/** The profile that filled the field, while the user hasn't edited it. */
export function isFromProfile(d: CreateDraft, field: FilledField): string | undefined {
  return d.filledBy[field];
}

/**
 * The user edits a top-level field: it is theirs now (its profile fill is dropped) and the switch note goes. Kits are
 * edited without dropping `filledBy.kits`, which is what a later clear takes back.
 */
export function edit<K extends keyof CreateDraft>(
  d: CreateDraft,
  field: K,
  value: CreateDraft[K],
): CreateDraft {
  const { switchedTo: _, ...rest } = d;
  const filledBy = { ...d.filledBy };
  if (field === "displayName") delete filledBy.displayName;
  else if (field === "description") delete filledBy.description;
  else if (field === "image") delete filledBy.image;
  else if (field === "runtime") delete filledBy.runtime;
  return {
    ...rest,
    ...({ [field]: value } as Partial<CreateDraft>),
    filledBy,
    ...(field === "handle" ? { handleTouched: true } : {}),
  };
}

/**
 * Picks (or, with `undefined`, clears) the profile. What the previous pick filled is taken back first; then the new
 * profile fills only what is empty. Its model, effort and credential land in the choices of its own harness. A profile's
 * credential is preselected only when it is one of that harness's and exists. A profile's `local` runtime is ignored
 * when the team disallows local.
 */
export function pickProfile(
  d: CreateDraft,
  p: PickableProfile | undefined,
  opts: { allowLocal: boolean; credentials?: readonly { name: string; harness: string }[] },
): CreateDraft {
  // Take back the previous profile's model, effort and credential from the harness it filled.
  let choices = d.choices;
  const prevHarness = d.fromProfile?.harness;
  if (
    prevHarness &&
    (d.filledBy.model !== undefined ||
      d.filledBy.effort !== undefined ||
      d.filledBy.credential !== undefined)
  ) {
    const c = { ...choicesOf(d, prevHarness) };
    if (d.filledBy.model !== undefined) delete c.model;
    if (d.filledBy.effort !== undefined) delete c.effort;
    if (d.filledBy.credential !== undefined) delete c.credential;
    choices = { ...choices, [prevHarness]: c };
  }

  const filledKits = d.filledBy.kits ?? [];
  const kept = d.kits.filter((k) => !filledKits.includes(k));
  const added = (p?.kits ?? []).filter((k) => !kept.includes(k));
  const filledBy: CreateDraft["filledBy"] = {};
  if (added.length > 0) filledBy.kits = added;

  // Empty after the take-back means empty or profile-filled: the profile fills it.
  let displayName = d.filledBy.displayName !== undefined ? "" : d.displayName;
  if (p && displayName === "") {
    displayName = p.displayName;
    filledBy.displayName = p.name;
  }
  let description = d.filledBy.description !== undefined ? "" : d.description;
  if (p && description === "") {
    description = p.description;
    filledBy.description = p.name;
  }
  let image = d.filledBy.image !== undefined ? "" : d.image;
  if (p && image === "" && p.image) {
    image = p.image;
    filledBy.image = p.name;
  }

  let runtime = d.runtime;
  if (d.runtime === undefined || d.filledBy.runtime !== undefined) {
    runtime = undefined;
    if (p) {
      const refused = p.runtime === "local" && !opts.allowLocal;
      runtime = refused ? undefined : p.runtime;
      if (runtime) filledBy.runtime = p.name;
      if (refused) filledBy.localRefused = p.name;
    }
  }

  if (p) {
    const target = { ...choicesOf({ ...d, choices }, p.harness) };
    if (target.model === undefined && p.model !== undefined) {
      target.model = p.model;
      filledBy.model = p.name;
    }
    if (target.effort === undefined && p.effort !== undefined) {
      target.effort = p.effort;
      filledBy.effort = p.name;
    }
    const own =
      p.credential !== undefined &&
      (opts.credentials ?? []).some((c) => c.name === p.credential && c.harness === p.harness);
    if (target.credential === undefined && own) {
      target.credential = p.credential;
      filledBy.credential = p.name;
    }
    choices = { ...choices, [p.harness]: target };
  }

  return {
    displayName,
    handle: d.handle,
    handleTouched: d.handleTouched,
    managerRef: d.managerRef,
    ...(d.harness ? { harness: d.harness } : {}),
    profile: p?.name,
    choices,
    ...(runtime ? { runtime } : {}),
    ...(d.acknowledged !== undefined ? { acknowledged: d.acknowledged } : {}),
    image,
    description,
    kits: [...kept, ...added],
    maySpawn: d.maySpawn,
    filledBy,
    ...(p
      ? {
          fromProfile: {
            harness: p.harness,
            ...(p.model !== undefined ? { model: p.model } : {}),
            ...(p.effort !== undefined ? { effort: p.effort } : {}),
            ...(p.image !== undefined ? { image: p.image } : {}),
            description: p.description,
            kits: [...p.kits],
          },
        }
      : {}),
    ...(d.switchedTo ? { switchedTo: d.switchedTo } : {}),
  };
}

/**
 * A display name's derived handle against the taken set. `base` is the unsuffixed derivation when it was taken (the
 * form says why it has a suffix). A reserved name like "Me" has no free derivation (handleSchema refuses it), so its
 * base is the name with the suffix cut: "me".
 */
export function derivedHandle(
  displayName: string,
  taken: ReadonlySet<string>,
): { handle: string; base?: string } {
  const handle = deriveHandle(displayName, taken);
  const free = deriveHandle(displayName, new Set());
  if (handle === free) return { handle };
  return { handle, base: free || handle.replace(/-\d+$/, "") };
}

/**
 * The handle the form shows and sends: the manual one once touched, else derived from the display name against the
 * taken set.
 */
export function effectiveHandle(
  d: CreateDraft,
  taken: ReadonlySet<string>,
): { handle: string; base?: string } {
  if (d.handleTouched) return { handle: d.handle };
  return derivedHandle(d.displayName, taken);
}

/** The longest handle the primary names: past it the label would take more than two lines (DESIGN "Buttons"). */
const NAMED_LABEL_MAX = 24;

export function submitLabel(handle: string): string {
  const h = handle.trim();
  return h === "" || h.length > NAMED_LABEL_MAX ? "Create agent" : `Create @${h}`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The muted line under More options: the defaults it hides, and never a grant (DR2). Derived, never stored. Runtime and
 * projects are not in it.
 */
export function moreSummary(d: CreateDraft): string {
  const shownKits = d.kits.slice(0, 3).join(", ");
  const more = d.kits.length > 3 ? ` + ${d.kits.length - 3} more` : "";
  const kits = d.kits.length === 0 ? "default kit" : `default kit + ${shownKits}${more}`;
  const spawning =
    d.maySpawn.length === 0
      ? "spawning off"
      : `may spawn ${plural(d.maySpawn.length, "profile", "profiles")}`;
  return [d.description ? "Description" : "No description", kits, spawning].join(" · ");
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * The create body. Without a profile it sends what the user set. With one, the server reads an omitted field as the
 * profile's, so each of model, effort, image and description is sent only when it differs from the profile's, and an
 * emptied one is sent as `null` (`""` for description). `kits` is sent when it isn't the profile's list. Local runtime
 * has no image (a profile's is cleared with `null`). Projects are never sent (they live in Configure).
 */
export function toCreateBody(
  d: CreateDraft,
  ctx: { harness: HarnessId; handle: string; localRisk?: string },
): CreateAgentBody {
  const choices = choicesOf(d, ctx.harness);
  const fp = d.fromProfile;
  const description = d.description.trim();
  const runtime =
    d.runtime && d.filledBy.runtime === undefined
      ? d.runtime
      : d.filledBy.localRefused !== undefined
        ? "docker"
        : undefined;
  const body: CreateAgentBody = {
    handle: ctx.handle,
    reportsTo: d.managerRef,
    displayName: d.displayName.trim(),
    // A profile supplies the harness, so none is sent beside it.
    ...(d.profile ? { profile: d.profile } : { harness: ctx.harness }),
  };

  if (!fp) {
    if (choices.model) body.model = choices.model;
    if (choices.effort) body.effort = choices.effort;
    if (description) body.description = description;
    if (d.runtime !== "local" && d.image.trim()) body.image = d.image.trim();
    if (d.kits.length > 0) body.kits = d.kits;
  } else {
    const model = choices.model || undefined;
    if (model !== fp.model) body.model = model ?? null;
    const effort = choices.effort || undefined;
    if (effort !== fp.effort) body.effort = effort ?? null;
    if (d.runtime !== "local") {
      const image = d.image.trim();
      if (image !== (fp.image ?? "")) body.image = image || null;
    } else if (fp.image) {
      // Local has no image: drop the profile's so agent.yaml doesn't keep one beside runtime: local.
      body.image = null;
    }
    if (description !== fp.description.trim()) body.description = description;
    if (!sameList(d.kits, fp.kits)) body.kits = d.kits;
  }
  // The server never reads a profile's credential, so the effective pick (profile fill or sole credential) is sent.
  if (choices.credential) body.credential = choices.credential;
  if (d.maySpawn.length > 0) body.maySpawn = d.maySpawn;
  // TASK5: delete (the runner from the runtime pick; Task 7 gives the form the runner field).
  if (runtime) body.runner = runnerOfRuntime(runtime);
  if (ctx.localRisk && d.runtime === "local" && d.acknowledged)
    body.acknowledgedRisk = ctx.localRisk;
  return body;
}
