import { describe, expect, test } from "vitest";
import {
  blankDraft,
  type CreateDraft,
  choicesOf,
  edit,
  effectiveHandle,
  moreSummary,
  type PickableProfile,
  pickProfile,
  setChoice,
  setHarness,
  setModel,
  submitLabel,
  toCreateBody,
} from "./agent-form-state";

const base: CreateDraft = { ...blankDraft(), managerRef: "u_alice" };
const ctx = { harness: "claude" as const, handle: "dev" };
const ALLOW = { allowLocal: true };

const designer: PickableProfile = {
  name: "designer",
  harness: "claude",
  displayName: "Designer",
  description: "Designs things",
  kits: ["figma"],
  runtime: "docker",
  image: "img:design",
  model: "opus",
  effort: "high",
};
const dev: PickableProfile = {
  name: "dev",
  harness: "codex",
  displayName: "Developer",
  description: "Writes code",
  kits: ["github", "lint"],
};

test("switching harness keeps typed fields and restores the other harness's choices on return", () => {
  let d: CreateDraft = { ...base, displayName: "Dev", image: "img:x", handle: "dev" };
  d = { ...d, harness: "claude" };
  d = setChoice(d, "claude", { model: "opus", effort: "high", credential: "c1" });
  const original = choicesOf(d, "claude");
  d = setHarness(d, "codex", { localAllowed: true, localOn: true });
  expect(d.displayName).toBe("Dev");
  expect(d.image).toBe("img:x");
  expect(d.managerRef).toBe("u_alice");
  expect(d.switchedTo).toBe("codex");
  d = setHarness(d, "claude", { localAllowed: true, localOn: true });
  expect(choicesOf(d, "claude")).toEqual(original);
  expect(d.switchedTo).toBe("claude");
});

test("switching to a harness without local falls back to Docker and resets the box", () => {
  const d: CreateDraft = { ...base, runtime: "local", acknowledged: true };
  const next = setHarness(d, "codex", { localAllowed: true, localOn: false });
  expect(next.runtime).toBe("docker");
  expect(next.acknowledged).toBe(false);
});

test("any edit clears the switch note", () => {
  const d = setHarness(base, "codex", { localAllowed: true, localOn: true });
  expect(edit(d, "displayName", "Ada").switchedTo).toBeUndefined();
  expect(setChoice(d, "codex", { model: "gpt" }).switchedTo).toBeUndefined();
});

test("a model without the chosen effort resets effort and reports it", () => {
  const d = setChoice(base, "claude", { model: "opus", effort: "high" });
  const { draft, effortReset } = setModel(d, "claude", "haiku", ["low"]);
  expect(effortReset).toBe("high");
  expect(choicesOf(draft, "claude").model).toBe("haiku");
  expect(choicesOf(draft, "claude").effort).toBeUndefined();
  // A model that has the effort keeps it.
  const kept = setModel(d, "claude", "sonnet", ["low", "high"]);
  expect(kept.effortReset).toBeUndefined();
  expect(choicesOf(kept.draft, "claude").effort).toBe("high");
});

test("picking a profile fills display name, model, effort, runtime, image, credential, kits and description, each marked from it", () => {
  const p = { ...designer, credential: "team" };
  const d = pickProfile(base, p, {
    ...ALLOW,
    credentials: [{ name: "team", harness: "claude" }],
  });
  expect(d.displayName).toBe("Designer");
  expect(d.description).toBe("Designs things");
  expect(d.runtime).toBe("docker");
  expect(d.image).toBe("img:design");
  expect(d.kits).toEqual(["figma"]);
  expect(choicesOf(d, "claude")).toEqual({ model: "opus", effort: "high", credential: "team" });
  expect(d.filledBy).toMatchObject({
    displayName: "designer",
    description: "designer",
    runtime: "designer",
    image: "designer",
    model: "designer",
    effort: "designer",
    credential: "designer",
    kits: ["figma"],
  });
  expect(d.profile).toBe("designer");
});

test("switching profiles replaces only what the first filled; a field edited in between stays", () => {
  let d = pickProfile(base, designer, ALLOW);
  d = edit(d, "description", "My own words");
  d = pickProfile(d, dev, ALLOW);
  expect(d.description).toBe("My own words");
  expect(d.displayName).toBe("Developer");
  expect(d.kits).toEqual(["github", "lint"]);
  // The first profile's model and effort were taken back from claude; the second's went to codex.
  expect(choicesOf(d, "claude")).toEqual({});
  expect(d.image).toBe("");
  expect(d.runtime).toBeUndefined();
  expect(d.profile).toBe("dev");
});

test("clearing the profile takes back what it filled; a kit the user added stays", () => {
  let d = pickProfile(base, dev, ALLOW);
  d = { ...d, kits: [...d.kits, "mine"] };
  d = pickProfile(d, undefined, ALLOW);
  expect(d.kits).toEqual(["mine"]);
  expect(d.description).toBe("");
  expect(d.displayName).toBe("");
  expect(d.profile).toBeUndefined();
  expect(pickProfile(pickProfile(base, dev, ALLOW), undefined, ALLOW).kits).toEqual([]);
});

test("a kit the user had before the pick is theirs and survives the clear", () => {
  const d = pickProfile({ ...base, kits: ["github"] }, dev, ALLOW);
  expect(d.kits).toEqual(["github", "lint"]);
  expect(pickProfile(d, undefined, ALLOW).kits).toEqual(["github"]);
});

test("the profile's runtime fills an unset runtime; a chosen one stays; local is ignored when disallowed", () => {
  const local: PickableProfile = { ...dev, runtime: "local" };
  expect(pickProfile(base, local, { allowLocal: false }).runtime).toBeUndefined();
  expect(pickProfile(base, local, ALLOW).runtime).toBe("local");
  const chosen = edit(base, "runtime", "docker");
  expect(pickProfile(chosen, local, ALLOW).runtime).toBe("docker");
  const filled = pickProfile(base, local, ALLOW);
  expect(pickProfile(filled, undefined, ALLOW).runtime).toBeUndefined();
});

test("a profile credential that doesn't exist is not filled", () => {
  const p: PickableProfile = { ...dev, credential: "team-key" };
  const d = pickProfile(base, p, { allowLocal: true, credentials: [] });
  expect(choicesOf(d, "codex").credential).toBeUndefined();
  expect(d.filledBy.credential).toBeUndefined();
});

test("a profile credential is preselected only when it belongs to the picked harness (Review Focus 5)", () => {
  const p: PickableProfile = { ...dev, credential: "team-key" };
  const mine = [{ name: "team-key", harness: "codex" }];
  const other = [{ name: "team-key", harness: "claude" }];
  expect(choicesOf(pickProfile(base, p, { ...ALLOW, credentials: mine }), "codex").credential).toBe(
    "team-key",
  );
  expect(
    choicesOf(pickProfile(base, p, { ...ALLOW, credentials: other }), "codex").credential,
  ).toBeUndefined();
  // Clearing the profile takes back what it filled.
  const picked = pickProfile(base, p, { ...ALLOW, credentials: mine });
  expect(choicesOf(pickProfile(picked, undefined, ALLOW), "codex").credential).toBeUndefined();
});

test.each([
  [["Backend dev", new Set<string>()], { handle: "backend-dev" }],
  [["Backend dev", new Set(["backend-dev"])], { handle: "backend-dev-2", base: "backend-dev" }],
  [["Me", new Set(["me", "humans", "scheduler"])], { handle: "me-2", base: "me" }],
])("effectiveHandle derives from the display name: %j", (args, want) => {
  const [name, taken] = args as [string, Set<string>];
  expect(effectiveHandle({ ...base, displayName: name }, taken)).toEqual(want);
});

test("effectiveHandle returns the manual handle once touched", () => {
  const d = edit({ ...base, displayName: "Backend dev" }, "handle", "x");
  expect(effectiveHandle(d, new Set())).toEqual({ handle: "x" });
});

test("submitLabel names the handle up to 24 characters", () => {
  expect(submitLabel("a".repeat(24))).toBe(`Create @${"a".repeat(24)}`);
  expect(submitLabel("a".repeat(25))).toBe("Create agent");
  expect(submitLabel("")).toBe("Create agent");
});

describe("toCreateBody", () => {
  test("a blank agent sends its harness, handle, manager and display name", () => {
    expect(toCreateBody({ ...base, displayName: "Dev" }, ctx)).toEqual({
      harness: "claude",
      handle: "dev",
      reportsTo: "u_alice",
      displayName: "Dev",
    });
  });

  test("with a profile, a value reset to empty is sent as null; an unchanged one is not sent", () => {
    const d = pickProfile({ ...base, displayName: "Dev" }, designer, ALLOW);
    const same = toCreateBody(d, { harness: "claude", handle: "dev" });
    expect(same).not.toHaveProperty("model");
    expect(same).not.toHaveProperty("effort");
    expect(same).not.toHaveProperty("image");
    expect(same).not.toHaveProperty("description");
    expect(same).not.toHaveProperty("harness");
    expect(same.profile).toBe("designer");

    const cleared = toCreateBody(
      {
        ...d,
        choices: { claude: {} },
        image: "",
        description: "",
      },
      { harness: "claude", handle: "dev" },
    );
    expect(cleared.model).toBeNull();
    expect(cleared.effort).toBeNull();
    expect(cleared.image).toBeNull();
    expect(cleared.description).toBe("");
  });

  test("image is not sent for a local runtime", () => {
    const d = { ...base, displayName: "Dev", runtime: "local" as const, image: "img:x" };
    expect(toCreateBody(d, ctx)).not.toHaveProperty("image");
    expect(toCreateBody({ ...d, runtime: undefined }, ctx).image).toBe("img:x");
  });

  test("a profile's image is cleared with null when the runtime is local", () => {
    const d = pickProfile({ ...base, displayName: "Dev" }, designer, ALLOW);
    expect(
      toCreateBody({ ...d, runtime: "local" }, { harness: "claude", handle: "dev" }).image,
    ).toBeNull();
  });

  test("a credential a profile filled is still sent, the server never reads the profile's", () => {
    const p = { ...designer, credential: "team" };
    const d = pickProfile({ ...base, displayName: "Dev" }, p, {
      ...ALLOW,
      credentials: [{ name: "team", harness: "claude" }],
    });
    expect(d.filledBy.credential).toBeDefined();
    expect(toCreateBody(d, { harness: "claude", handle: "dev" }).credential).toBe("team");
  });

  test("projects and manageOrg are never in the body", () => {
    const d = pickProfile({ ...base, displayName: "Dev" }, dev, ALLOW);
    const body = toCreateBody(d, { harness: "codex", handle: "dev" });
    expect(body).not.toHaveProperty("projects");
    expect(body).not.toHaveProperty("manageOrg");
  });

  test("without a profile, the harness's own model, effort and credential are sent", () => {
    const d = setChoice({ ...base, displayName: "Dev" }, "codex", {
      model: "gpt-6-luna",
      effort: "low",
      credential: "alt",
    });
    expect(toCreateBody(d, { harness: "codex", handle: "dev" })).toMatchObject({
      model: "gpt-6-luna",
      effort: "low",
      credential: "alt",
    });
    expect(toCreateBody(d, ctx)).not.toHaveProperty("model");
  });

  test("a profile's local the factory disallows is sent as docker, so the server can't make it local", () => {
    const local: PickableProfile = { ...dev, runtime: "local" };
    const d = pickProfile({ ...base, displayName: "Dev" }, local, { allowLocal: false });
    expect(toCreateBody(d, { harness: "codex", handle: "dev" }).runtime).toBe("docker");
    expect(
      toCreateBody(pickProfile(base, local, ALLOW), { harness: "codex", handle: "dev" }).runtime,
    ).toBeUndefined();
  });

  test("kits are sent exactly when they differ from the profile's, including none", () => {
    const d = pickProfile({ ...base, displayName: "Dev" }, dev, ALLOW);
    const c = { harness: "codex" as const, handle: "dev" };
    expect(toCreateBody(d, c)).not.toHaveProperty("kits");
    expect(toCreateBody({ ...d, kits: [] }, c).kits).toEqual([]);
    expect(toCreateBody({ ...d, kits: ["github"] }, c).kits).toEqual(["github"]);
    expect(toCreateBody({ ...base, displayName: "Dev", kits: ["x"] }, ctx).kits).toEqual(["x"]);
  });

  test("an edit to a profile's description is sent", () => {
    const d = pickProfile({ ...base, displayName: "Dev" }, dev, ALLOW);
    expect(
      toCreateBody(edit(d, "description", "Reviews code"), { harness: "codex", handle: "dev" })
        .description,
    ).toBe("Reviews code");
  });
});

test("moreSummary: description, kits and spawning; kits at most three then + N more", () => {
  expect(moreSummary(base)).toBe("No description · default kit · spawning off");
  expect(moreSummary({ ...base, description: "x" })).toMatch(/^Description · /);
  expect(moreSummary({ ...base, kits: ["a", "b", "c", "d", "e"] })).toContain(
    "default kit + a, b, c + 2 more",
  );
  expect(moreSummary({ ...base, maySpawn: ["x"] })).toContain("may spawn 1 profile");
  expect(moreSummary({ ...base, maySpawn: ["x", "y"] })).toContain("may spawn 2 profiles");
  expect(moreSummary(base)).not.toMatch(/Docker|project|org/);
});
