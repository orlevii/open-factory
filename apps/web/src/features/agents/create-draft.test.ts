import { expect, test } from "vitest";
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
} from "./agent-form-state";

const base: CreateDraft = {
  handle: "",
  managerRef: "u_alice",
  kits: [],
  maySpawn: [],
  projects: [],
  manageOrg: false,
  filledBy: {},
};
const designer: PickableProfile = {
  name: "designer",
  description: "Designs things",
  kits: ["figma"],
  runtime: "docker",
};
const dev: PickableProfile = { name: "dev", description: "Writes code", kits: ["github", "lint"] };

test("swapping profiles keeps a description the user typed, and changes the kits", () => {
  let d = pickProfile(base, designer, { allowLocal: true });
  expect(d.description).toBe("Designs things");
  expect(d.kits).toEqual(["figma"]);
  d = setDescription(d, "My own words");
  d = pickProfile(d, dev, { allowLocal: true });
  expect(d.description).toBe("My own words");
  expect(d.kits).toEqual(["github", "lint"]);
  expect(d.profile).toBe("dev");
});

test("swapping profiles replaces a description the profile filled", () => {
  const d = pickProfile(pickProfile(base, designer, { allowLocal: true }), dev, {
    allowLocal: true,
  });
  expect(d.description).toBe("Writes code");
});

test("clearing the profile removes what it filled; a kit the user added stays", () => {
  let d = pickProfile(base, dev, { allowLocal: true });
  d = setKits(d, [...d.kits, "mine"]);
  d = pickProfile(d, undefined, { allowLocal: true });
  expect(d.kits).toEqual(["mine"]);
  expect(d.description).toBeUndefined();
  expect(d.profile).toBeUndefined();
  expect(
    pickProfile(pickProfile(base, dev, { allowLocal: true }), undefined, { allowLocal: true }).kits,
  ).toEqual([]);
});

test("a kit the user had before the pick is theirs and survives the clear", () => {
  let d = setKits(base, ["github"]);
  d = pickProfile(d, dev, { allowLocal: true });
  expect(d.kits).toEqual(["github", "lint"]);
  expect(pickProfile(d, undefined, { allowLocal: true }).kits).toEqual(["github"]);
});

test("the profile's runtime fills an unset runtime; a chosen one stays; local is ignored when disallowed", () => {
  const local: PickableProfile = { name: "l", description: "x", kits: [], runtime: "local" };
  expect(pickProfile(base, local, { allowLocal: false }).runtime).toBeUndefined();
  expect(pickProfile(base, local, { allowLocal: true }).runtime).toBe("local");
  const chosen = setRuntime(base, "docker");
  expect(pickProfile(chosen, local, { allowLocal: true }).runtime).toBe("docker");
  const filled = pickProfile(base, local, { allowLocal: true });
  expect(pickProfile(filled, undefined, { allowLocal: true }).runtime).toBeUndefined();
});

test("submitLabel names the handle once typed", () => {
  expect(submitLabel({ ...base, handle: "" })).toBe("Create agent");
  expect(submitLabel({ ...base, handle: "dev" })).toBe("Create @dev");
});

test("submitLabel names a handle of 24 characters, and falls back to Create agent at 25", () => {
  expect(submitLabel({ ...base, handle: "a".repeat(24) })).toBe(`Create @${"a".repeat(24)}`);
  expect(submitLabel({ ...base, handle: "a".repeat(25) })).toBe("Create agent");
});

test("moreSummary never lists the credential: it sits outside More options", () => {
  expect(moreSummary({ ...base, credential: "alt" })).not.toMatch(/redential/);
});

test("moreSummary: runtime reads Docker when unset", () => {
  expect(moreSummary(base)).toBe("Docker · default kit · spawning off");
});

test("moreSummary: kits, at most three then + N more; spawning singular and plural; grants", () => {
  expect(moreSummary(pickProfile(base, dev, { allowLocal: true }))).toContain(
    "default kit + github, lint",
  );
  expect(moreSummary({ ...base, kits: ["a", "b", "c", "d", "e"] })).toContain(
    "default kit + a, b, c + 2 more",
  );
  expect(moreSummary({ ...base, maySpawn: ["x", "y"] })).toContain("may spawn 2 profiles");
  expect(moreSummary({ ...base, maySpawn: ["x"] })).toContain("may spawn 1 profile");
  const s = moreSummary({ ...base, projects: ["p"], manageOrg: true, runtime: "local" });
  expect(s).toBe("Local · default kit · spawning off · 1 project · manages the org");
  expect(moreSummary({ ...base, projects: ["p", "q"] })).toContain("2 projects");
});

test("toCreateBody: a blank agent is a harness, a handle and a manager", () => {
  expect(toCreateBody({ ...base, handle: "dev" }, "claude")).toEqual({
    harness: "claude",
    handle: "dev",
    reportsTo: "u_alice",
  });
});

test("toCreateBody: a profile supplies the harness, so none is sent beside it; a blank agent with none sends none", () => {
  const d = pickProfile({ ...base, handle: "dev" }, dev, { allowLocal: true });
  expect(toCreateBody(d, "claude")).not.toHaveProperty("harness");
  expect(toCreateBody({ ...base, handle: "dev" }, undefined)).not.toHaveProperty("harness");
});

test("toCreateBody: sends what the user set, not what a profile filled", () => {
  const d = pickProfile({ ...base, handle: "dev" }, dev, { allowLocal: true });
  expect(toCreateBody(d, "claude")).toEqual({
    handle: "dev",
    reportsTo: "u_alice",
    profile: "dev",
  });
  const e = setKits(setDescription(d, " Mine "), ["github"]);
  expect(
    toCreateBody({ ...e, displayName: " Dev ", credential: "alt", manageOrg: true }, "claude"),
  ).toEqual({
    handle: "dev",
    reportsTo: "u_alice",
    profile: "dev",
    displayName: "Dev",
    description: "Mine",
    kits: ["github"],
    credential: "alt",
    manageOrg: true,
  });
});

test("toCreateBody: a profile's local the factory disallows is sent as docker, so the server can't make it local", () => {
  const local: PickableProfile = { name: "l", description: "x", kits: [], runtime: "local" };
  const d = pickProfile({ ...base, handle: "dev" }, local, { allowLocal: false });
  expect(d.runtime).toBeUndefined();
  expect(toCreateBody(d, "claude").runtime).toBe("docker");
  // Allowed, the profile's local is the profile's: the server copies it.
  expect(
    toCreateBody(pickProfile(base, local, { allowLocal: true }), "claude").runtime,
  ).toBeUndefined();
  // Cleared, nothing is overridden any more.
  expect(
    toCreateBody(pickProfile(d, undefined, { allowLocal: false }), "claude").runtime,
  ).toBeUndefined();
  // The user's own pick wins and is sent as theirs.
  expect(toCreateBody(setRuntime(d, "docker"), "claude").runtime).toBe("docker");
});

test("toCreateBody: kits are sent exactly when they differ from the profile's, including none", () => {
  const d = pickProfile({ ...base, handle: "dev" }, dev, { allowLocal: true });
  expect(toCreateBody(d, "claude")).not.toHaveProperty("kits");
  expect(toCreateBody(setKits(d, []), "claude").kits).toEqual([]);
  expect(toCreateBody(setKits(d, ["github"]), "claude").kits).toEqual(["github"]);
  expect(toCreateBody(setKits(d, ["lint", "github"]), "claude").kits).toEqual(["lint", "github"]);
  expect(toCreateBody(setKits(d, ["github", "lint", "mine"]), "claude").kits).toEqual([
    "github",
    "lint",
    "mine",
  ]);
  // A kit the user had before the pick, that the profile also carries, is still the profile's list.
  const had = pickProfile(setKits({ ...base, handle: "dev" }, ["github"]), dev, {
    allowLocal: true,
  });
  expect(had.kits).toEqual(["github", "lint"]);
  expect(toCreateBody(had, "claude")).not.toHaveProperty("kits");
  // No profile: an empty list is the default and is left out.
  expect(toCreateBody({ ...base, handle: "dev" }, "claude")).not.toHaveProperty("kits");
  expect(toCreateBody(setKits({ ...base, handle: "dev" }, ["x"]), "claude").kits).toEqual(["x"]);
});

test("toCreateBody: an edit to a profile's description is sent", () => {
  const d = pickProfile({ ...base, handle: "dev" }, dev, { allowLocal: true });
  expect(toCreateBody(setDescription(d, "Reviews code"), "claude").description).toBe(
    "Reviews code",
  );
  // Typed before the pick, the user's description stays and is sent.
  const typed = pickProfile(setDescription({ ...base, handle: "dev" }, "Mine"), dev, {
    allowLocal: true,
  });
  expect(toCreateBody(typed, "claude").description).toBe("Mine");
});

test("toCreateBody sends the model and effort the user picked", () => {
  const d = { ...base, handle: "dev", model: "gpt-6-luna", effort: "low" };
  expect(toCreateBody(d, "codex")).toMatchObject({ model: "gpt-6-luna", effort: "low" });
  expect(toCreateBody({ ...base, handle: "dev" }, "codex")).not.toHaveProperty("model");
});

test("setHarness clears the credential, model and effort", () => {
  const d = { ...base, credential: "alt", model: "opus", effort: "high" };
  const next = setHarness(d, "codex", { allowLocal: true });
  expect(next).toMatchObject({ harness: "codex" });
  expect(next.credential).toBeUndefined();
  expect(next.model).toBeUndefined();
  expect(next.effort).toBeUndefined();
});

test("pickProfile preselects the profile's credential only when it belongs to the picked harness (Review Focus 5)", () => {
  const p: PickableProfile = { ...dev, harness: "codex", credential: "team-key" };
  const mine = [{ name: "team-key", harness: "codex" }];
  const other = [{ name: "team-key", harness: "claude" }];
  expect(pickProfile(base, p, { allowLocal: true, credentials: mine }).credential).toBe("team-key");
  expect(pickProfile(base, p, { allowLocal: true, credentials: other }).credential).toBeUndefined();
  expect(pickProfile(base, p, { allowLocal: true, credentials: [] }).credential).toBeUndefined();
  // Clearing the profile takes back what it filled; one the user chose stays.
  const picked = pickProfile(base, p, { allowLocal: true, credentials: mine });
  expect(pickProfile(picked, undefined, { allowLocal: true }).credential).toBeUndefined();
  expect(
    pickProfile({ ...base, credential: "mine" }, p, { allowLocal: true, credentials: mine })
      .credential,
  ).toBe("mine");
});
