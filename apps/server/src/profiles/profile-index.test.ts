import { chmodSync, existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { schema } from "@open-factory/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { ApiError } from "../errors.ts";
import { human, makeProfileHarness, type ProfileHarness } from "./testing/profile-harness.ts";

let h: ProfileHarness;
let idx: ProfileHarness["idx"];
let home: string;
const rowOf = async (n: string) =>
  (await h.db.select().from(schema.profiles).where(eq(schema.profiles.name, n)))[0];
const hasRow = async (n: string) => (await rowOf(n)) !== undefined;
const errors = (issues: { severity: string }[]) => issues.filter((i) => i.severity === "error");

beforeAll(async () => {
  h = await makeProfileHarness();
  idx = h.idx;
  home = h.home;
});
afterAll(() => h.close());

test("create → scan → detail; on-disk edits and deletions show on the next scan", async () => {
  await idx.create(
    { harness: "claude", name: "tech-lead", displayName: "Tech Lead", description: "Leads." },
    human,
  );
  let rows = await idx.scan();
  expect(rows.map((r) => r.name)).toEqual(["tech-lead"]);
  writeFileSync(
    h.fileOf("tech-lead", "profile.yaml"),
    "harness: claude\ndisplay_name: TL2\ndescription: Leads.\n",
  );
  expect((await idx.detail("tech-lead")).config?.displayName).toBe("TL2");
  mkdirSync(path.join(home, "profiles/.hidden"));
  mkdirSync(path.join(home, "profiles/not-a-profile"));
  rows = await idx.scan();
  expect(rows.map((r) => r.name)).toEqual(["tech-lead"]);
});

test("create writes profile.yaml with the description (display_name only when given) and indexes bundledSkills: []", async () => {
  await idx.create({ harness: "claude", name: "plain", description: "Does plain things." }, human);
  expect(h.read("plain", "profile.yaml")).toBe(
    "description: Does plain things.\nharness: claude\n",
  );
  expect(h.read("plain", "AGENTS.md")).toBe("# plain\n");
  const row = await rowOf("plain");
  expect(row?.valid).toBe(true);
  expect(row?.config).toMatchObject({
    displayName: "plain",
    description: "Does plain things.",
    bundledSkills: [],
  });
  await idx.create(
    { harness: "claude", name: "labelled", displayName: "Labelled", description: "D." },
    human,
  );
  expect(h.read("labelled", "profile.yaml")).toBe(
    "display_name: Labelled\ndescription: D.\nharness: claude\n",
  );
  expect((await rowOf("labelled"))?.config?.displayName).toBe("Labelled");
});

test("Review Focus 5: create onto an existing folder is a 409 on name, and nothing is written", async () => {
  h.write("dev", { "AGENTS.md": "mine\n" });
  const before = h.read("dev", "profile.yaml");
  const err = await idx
    .create({ harness: "claude", name: "dev", description: "Other." }, human)
    .catch((e) => e);
  expect(err).toBeInstanceOf(ApiError);
  expect(err).toMatchObject({ status: 409, extra: { fields: { name: expect.any(String) } } });
  expect(h.read("dev", "profile.yaml")).toBe(before);
  expect(h.read("dev", "AGENTS.md")).toBe("mine\n");
});

test("Review Focus 5: create named new is a 400 on name, and nothing is written", async () => {
  const err = await idx
    .create({ harness: "claude", name: "new", description: "Reserved." }, human)
    .catch((e) => e);
  expect(err).toMatchObject({
    status: 400,
    extra: { fields: { name: "That name is reserved." } },
  });
  expect(existsSync(h.dirOf("new"))).toBe(false);
  expect(await hasRow("new")).toBe(false);
});

test("a profile.yaml without harness shows as invalid in the list and its detail, and nothing crashes", async () => {
  h.write("noharness", { "profile.yaml": "description: Old profile.\n" });
  const rows = await idx.scan();
  const row = rows.find((r) => r.name === "noharness");
  expect(row?.valid).toBe(false);
  expect(row?.config).toBeNull();
  const detail = await idx.detail("noharness");
  expect(detail.config).toBeUndefined();
  expect(errors(detail.issues)).toEqual([
    expect.objectContaining({ file: "profile.yaml", path: "profile.harness" }),
  ]);
  await expect(idx.loadValid("noharness")).rejects.toMatchObject({
    status: 409,
    code: "profile_invalid",
  });
});

test("create refuses a bad description on its field, and nothing is written", async () => {
  for (const [description, message] of [
    ["  ", "Add a one-line description."],
    ["one\ntwo", "One line only."],
    ["x".repeat(201), "200 characters at most."],
  ] as const) {
    await expect(
      idx.create({ harness: "claude", name: "bad-desc", description }, human),
    ).rejects.toMatchObject({
      status: 400,
      extra: { fields: { description: message } },
    });
    expect(existsSync(h.dirOf("bad-desc"))).toBe(false);
  }
});

test("Review Focus 1: a hand-written profile.yaml without a description scans invalid with the issue", async () => {
  h.write("nodesc", { "profile.yaml": "harness: claude\ndisplay_name: No desc\n" });
  const row = await idx.scanOne("nodesc");
  expect(row?.valid).toBe(false);
  expect(row?.config).toBeNull();
  expect(errors(row?.issues ?? [])).toEqual([
    expect.objectContaining({
      file: "profile.yaml",
      message: "description: Add a one-line description.",
    }),
  ]);
  await expect(idx.loadValid("nodesc")).rejects.toMatchObject({
    status: 409,
    code: "profile_invalid",
  });
});

test.each([
  ["can_spawn", "can_spawn: [dev]\n"],
  ["name", "name: leftover\n"],
  ["local_skills", "local_skills: true\n"],
  ["projects", "projects: [acme]\n"],
  ["may_spawn", "may_spawn: [dev]\n"],
])("Review Focus 1: a leftover %s: key is an Unknown field issue", async (key, extra) => {
  const name = `left-${key.replace("_", "-")}`;
  h.write(name, { "profile.yaml": `harness: claude\ndescription: D.\n${extra}` });
  const row = await idx.scanOne(name);
  expect(row?.valid).toBe(false);
  expect(errors(row?.issues ?? [])).toEqual([
    expect.objectContaining({
      file: "profile.yaml",
      message: "Unknown field.",
      path: `profile.${key}`,
    }),
  ]);
});

test("Review Focus 3: a skill both listed and bundled is the pick-one issue on skills", async () => {
  h.write("both", {
    "profile.yaml": "harness: claude\ndescription: D.\nskills: [gh]\n",
    "skills/gh/SKILL.md": "---\nname: gh\ndescription: d\n---\n",
  });
  const row = await idx.scanOne("both");
  expect(row?.valid).toBe(false);
  expect(errors(row?.issues ?? [])).toEqual([
    expect.objectContaining({
      file: "skills",
      message: "gh is bundled here and listed from the Library: pick one.",
    }),
  ]);
});

test("bundledSkillsOf reads the indexed bundledSkills of a valid profile, sorted", async () => {
  h.write("bund", { "skills/zeta/SKILL.md": "x", "skills/alpha/SKILL.md": "x" });
  await idx.scanOne("bund");
  expect(await idx.bundledSkillsOf("bund")).toEqual(["alpha", "zeta"]);
  expect((await rowOf("bund"))?.config?.bundledSkills).toEqual(["alpha", "zeta"]);
  writeFileSync(h.fileOf("bund", "profile.yaml"), "harness: claude\ndisplay_name: broken\n");
  await idx.scanOne("bund");
  expect(await idx.bundledSkillsOf("bund")).toEqual([]);
  expect(await idx.bundledSkillsOf("ghost")).toEqual([]);
});

test("spawnable lists valid profiles in the given order, with description and skills, bundled included", async () => {
  h.write("sp-a", {
    "profile.yaml": "harness: claude\ndescription: Reviews UI.\nskills: [tdd]\n",
    "skills/frontend-design/SKILL.md": "x",
  });
  h.write("sp-b", { "profile.yaml": "harness: claude\ndisplay_name: no description\n" });
  await idx.scan();
  expect(await idx.spawnable(["sp-b", "ghost", "sp-a"])).toEqual([
    {
      name: "sp-a",
      description: "Reviews UI.",
      harness: "claude",
      skills: ["frontend-design", "tdd"],
      kits: [],
    },
  ]);
});

test("spawnable lists a name repeated in may_spawn once, at its first place", async () => {
  h.write("sp-c", { "profile.yaml": "harness: claude\ndescription: C.\n" });
  h.write("sp-d", { "profile.yaml": "harness: claude\ndescription: D.\n" });
  await idx.scan();
  expect((await idx.spawnable(["sp-c", "sp-d", "sp-c"])).map((p) => p.name)).toEqual([
    "sp-c",
    "sp-d",
  ]);
});

test("writeFile: hash check, invalid content still written, optional file creation", async () => {
  await idx.create({ harness: "claude", name: "w1", description: "W." }, human);
  const yaml = (await idx.detail("w1")).files.find((f) => f.file === "profile.yaml");
  const res = await idx.writeFile(
    "w1",
    "profile.yaml",
    "harness: claude\ndescription: W.\nmodle: x\n",
    yaml?.hash ?? null,
    human,
  );
  expect(errors(res.issues).length).toBeGreaterThan(0);
  await expect(
    idx.writeFile("w1", "profile.yaml", "x", yaml?.hash ?? null, human),
  ).rejects.toMatchObject({ code: "changed_on_disk", extra: { currentHash: res.hash } });
  await idx.writeFile("w1", "mcp.json", '{"mcpServers":{}}', null, human);
  expect(existsSync(h.fileOf("w1", "mcp.json"))).toBe(true);
});

test("validate substitutes content without writing", async () => {
  await idx.create({ harness: "claude", name: "v1", description: "V." }, human);
  const issues = await idx.validate(
    "v1",
    "profile.yaml",
    "harness: claude\ndescription: V.\nskills: [nope]\n",
  );
  expect(issues.map((i) => i.message)).toContainEqual(expect.stringMatching(/nope/));
  expect(h.read("v1", "profile.yaml")).not.toContain("nope");
});

test("detail returns the profile files; orgView reports a link instead of following it", async () => {
  await idx.create({ harness: "claude", name: "det", description: "Det." }, human);
  const d = await idx.detail("det");
  expect(d.files.map((f) => f.file)).toEqual([
    "profile.yaml",
    "AGENTS.md",
    "settings.json",
    "codex.toml",
    "mcp.json",
  ]);
  expect(d.config?.description).toBe("Det.");
  const outside = mkdtempSync(path.join(tmpdir(), "ext-"));
  writeFileSync(path.join(outside, "s.json"), "{}");
  symlinkSync(path.join(outside, "s.json"), h.fileOf("det", "settings.json"));
  const v = await idx.orgView("det");
  expect(v.files["settings.json"]).toEqual({ error: "settings.json is a link; ask a human." });
  expect(v.files["profile.yaml"]).toMatchObject({
    content: "description: Det.\nharness: claude\n",
  });
});

test("remove deletes a folder, and only the link for a symlinked folder; 404 for gone profiles", async () => {
  await idx.create({ harness: "claude", name: "r1", description: "R." }, human);
  await idx.remove("r1", human);
  expect(existsSync(h.dirOf("r1"))).toBe(false);
  const outside = mkdtempSync(path.join(tmpdir(), "ext-"));
  writeFileSync(path.join(outside, "profile.yaml"), "harness: claude\ndescription: Linked.\n");
  writeFileSync(path.join(outside, "AGENTS.md"), "# L\n");
  symlinkSync(outside, h.dirOf("linked"));
  expect((await idx.scan()).map((r) => r.name)).toContain("linked");
  await idx.remove("linked", human);
  expect(existsSync(outside)).toBe(true);
  await expect(idx.detail("linked")).rejects.toMatchObject({ code: "profile_not_found" });
});

test("content hash covers skills/ and files/", async () => {
  await idx.create({ harness: "claude", name: "h1", description: "H." }, human);
  const before = (await idx.scanOne("h1"))?.contentHash;
  mkdirSync(h.fileOf("h1", "files"), { recursive: true });
  writeFileSync(h.fileOf("h1", "files/x.txt"), "x");
  const withFiles = (await idx.scanOne("h1"))?.contentHash;
  expect(withFiles).not.toBe(before);
  mkdirSync(h.fileOf("h1", "skills/x"), { recursive: true });
  writeFileSync(h.fileOf("h1", "skills/x/SKILL.md"), "# x\n");
  const withSkill = (await idx.scanOne("h1"))?.contentHash;
  expect(withSkill).not.toBe(withFiles);
  writeFileSync(h.fileOf("h1", "skills/x/SKILL.md"), "# y\n");
  expect((await idx.scanOne("h1"))?.contentHash).not.toBe(withSkill);
});

test("create round-trips special-character descriptions and display names", async () => {
  const special = "see #1: a thing, really";
  await idx.create(
    { name: "d-spec", harness: "claude", displayName: "Hash # and: colon", description: special },
    human,
  );
  const d = await idx.detail("d-spec");
  expect(d.config?.description).toBe(special);
  expect(d.config?.displayName).toBe("Hash # and: colon");
  expect(errors(d.issues)).toEqual([]);
});

test("create removes its folder when a later write fails", async () => {
  const b = {
    name: "bad-create",
    harness: "claude" as const,
    description: "B.",
    get displayName(): string {
      throw new Error("boom");
    },
  };
  await expect(idx.create(b, human)).rejects.toThrow("boom");
  expect(existsSync(h.dirOf("bad-create"))).toBe(false);
});

test("names that fail the pattern are 404 everywhere", async () => {
  for (const n of ["../x", "A"]) {
    await expect(idx.detail(n)).rejects.toMatchObject({ code: "profile_not_found" });
    await expect(idx.writeFile(n, "AGENTS.md", "x", null, human)).rejects.toMatchObject({
      status: 404,
    });
    await expect(idx.validate(n, "AGENTS.md", "x")).rejects.toMatchObject({ status: 404 });
    await expect(idx.remove(n, human)).rejects.toMatchObject({ status: 404 });
  }
});

test("scan prunes a row whose folder vanished; remove of a gone folder drops the stale row", async () => {
  await idx.create({ harness: "claude", name: "gone1", description: "G." }, human);
  await idx.create({ harness: "claude", name: "gone2", description: "G." }, human);
  await rm(h.dirOf("gone1"), { recursive: true });
  expect((await idx.scan()).map((r) => r.name)).not.toContain("gone1");
  expect(await hasRow("gone1")).toBe(false);
  await rm(h.dirOf("gone2"), { recursive: true });
  expect(await hasRow("gone2")).toBe(true);
  await expect(idx.remove("gone2", human)).rejects.toMatchObject({ status: 404 });
  expect(await hasRow("gone2")).toBe(false);
});

test("a folder that fails to index is skipped without pruning the others or its own row", async () => {
  await idx.create({ harness: "claude", name: "ok1", description: "O." }, human);
  await idx.create({ harness: "claude", name: "flaky1", description: "F." }, human);
  expect((await idx.scan()).map((r) => r.name)).toContain("flaky1");
  const unreadable = h.fileOf("flaky1", "AGENTS.md");
  chmodSync(unreadable, 0o000);
  try {
    const names = (await idx.scan()).map((r) => r.name);
    expect(names).toContain("ok1");
    expect(names).not.toContain("flaky1");
    expect(await hasRow("flaky1")).toBe(true);
  } finally {
    chmodSync(unreadable, 0o644);
  }
  expect((await idx.scan()).map((r) => r.name)).toContain("flaky1");
});

test("valid, invalid, valid again: the row follows the files", async () => {
  await idx.create({ harness: "claude", name: "cd4", description: "C." }, human);
  expect((await idx.scanOne("cd4"))?.valid).toBe(true);
  writeFileSync(h.fileOf("cd4", "profile.yaml"), "harness: claude\ndescription: C.\nmodle: x\n");
  const bad = await idx.scanOne("cd4");
  expect(bad?.valid).toBe(false);
  expect(bad?.config).toBeNull();
  writeFileSync(
    h.fileOf("cd4", "profile.yaml"),
    "harness: claude\ndescription: C.\nskills: [tdd]\n",
  );
  const good = await idx.scanOne("cd4");
  expect(good?.valid).toBe(true);
  expect(good?.config?.skills).toEqual(["tdd"]);
});

test("a folder deleted and restored is indexed afresh", async () => {
  await idx.create({ harness: "claude", name: "cd6", description: "C." }, human);
  await rm(h.dirOf("cd6"), { recursive: true });
  expect(await idx.scanOne("cd6")).toBeUndefined();
  expect(await hasRow("cd6")).toBe(false);
  h.write("cd6");
  expect((await idx.scanOne("cd6"))?.valid).toBe(true);
});

test("loadValid: a missing profile is profile_missing; a valid one gives its parts", async () => {
  await expect(idx.loadValid("ghost")).rejects.toMatchObject({
    status: 409,
    code: "profile_missing",
  });
  h.write("lv", { "profile.yaml": "harness: claude\ndescription: LV.\neffort: high\n" });
  const v = await idx.loadValid("lv");
  expect(v.config.effort).toBe("high");
  expect(v.config.bundledSkills).toEqual([]);
  expect(v.doc.yaml).toEqual({ harness: "claude", description: "LV.", effort: "high" });
});

test("spawnable reads the kits lock-free (no layerOf), and a kit that can't be read adds no skills", async () => {
  mkdirSync(path.join(home, "kits", "readerr"), { recursive: true });
  writeFileSync(path.join(home, "kits", "readerr", "kit.yaml"), "description: R.\nskills: [tdd]\n");
  mkdirSync(path.join(home, "kits", "readerr", "skills", "mine"), { recursive: true });
  writeFileSync(
    path.join(home, "kits", "readerr", "skills", "mine", "SKILL.md"),
    "---\nname: mine\ndescription: x\n---\n",
  );
  h.write("sp-readerr", {
    "profile.yaml": "harness: claude\ndescription: R.\nkits: [readerr]\nskills: [release]\n",
  });
  await idx.scan();
  const layerOf = vi.spyOn(h.kits, "layerOf");
  const bundled = vi
    .spyOn(h.kits, "bundledSkillsOf")
    .mockRejectedValue(Object.assign(new Error("EACCES"), { code: "EACCES" }));
  try {
    expect(await idx.spawnable(["sp-readerr"])).toEqual([
      {
        name: "sp-readerr",
        description: "R.",
        harness: "claude",
        skills: ["release"],
        kits: ["readerr"],
      },
    ]);
    bundled.mockRestore();
    expect(await idx.spawnable(["sp-readerr"])).toEqual([
      {
        name: "sp-readerr",
        description: "R.",
        harness: "claude",
        skills: ["mine", "release", "tdd"],
        kits: ["readerr"],
      },
    ]);
    expect(layerOf).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
  }
});

test("spawnable: a kit's skills join the profile's; the default kit's skill isn't listed; a missing kit adds none", async () => {
  const kit = (name: string, yaml: string) => {
    mkdirSync(path.join(home, "kits", name), { recursive: true });
    writeFileSync(path.join(home, "kits", name, "kit.yaml"), yaml);
  };
  kit("default", "description: Default.\nskills: [release]\n");
  kit("design", "description: Design.\nskills: [tdd]\n");
  h.write("sp-kit", {
    "profile.yaml": "harness: claude\ndescription: Kitted.\nkits: [design, ghost-kit]\n",
  });
  await idx.scan();
  expect(await idx.spawnable(["sp-kit"])).toEqual([
    {
      name: "sp-kit",
      description: "Kitted.",
      harness: "claude",
      skills: ["tdd"],
      kits: ["design", "ghost-kit"],
    },
  ]);
});
