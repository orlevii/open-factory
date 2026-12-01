import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { schema } from "@open-factory/db";
import type { Actor, ConfigDoc } from "@open-factory/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { PolicyInputs } from "../agents/policy-inputs.ts";
import { loadConfig } from "../config.ts";
import { ApiError } from "../errors.ts";
import type { LibraryIndex } from "../library/library-index.ts";
import { createTestDb } from "../test/helpers.ts";
import { hostOnlyLibrary, writeHostSkill } from "../test/library.ts";
import { seedTestPrincipal, testManagerUserId } from "../test/principals.ts";
import { configDocHash, TemplateIndex } from "./template-index.ts";

const human: Actor = { kind: "human", ref: "k7x2m9qd", handle: "or" };
let t: Awaited<ReturnType<typeof createTestDb>>;
let idx: TemplateIndex;
let home: string;
let cfg: ReturnType<typeof loadConfig>;
const hostClaude = mkdtempSync(path.join(tmpdir(), "hs-"));
for (const n of ["tdd", "release"]) writeHostSkill(hostClaude, n);
let library: LibraryIndex;
const yamlPath = (n: string) => path.join(home, "templates", n, "template.yaml");
const yamlWith = (n: string, extra = "") => `name: ${n}\ndisplay_name: ${n}\n${extra}`;
beforeAll(async () => {
  t = await createTestDb();
  home = mkdtempSync(path.join(tmpdir(), "of-"));
  cfg = loadConfig({
    DATABASE_URL: t.url,
    FACTORY_SECRET_KEY: "k".repeat(40),
    FACTORY_HOME: home,
    FACTORY_HOST_CLAUDE_DIR: hostClaude,
  });
  library = hostOnlyLibrary(hostClaude, home);
  idx = new TemplateIndex({
    db: t.db,
    config: cfg,
    library,
    policy: new PolicyInputs({ db: t.db, defaultRuntime: () => "docker" }),
  });
});
afterAll(() => t.close());

test("create → scan → detail; on-disk edits and deletions show on the next scan", async () => {
  await idx.create({ name: "tech-lead", displayName: "Tech Lead" });
  expect(readFileSync(path.join(home, "templates/tech-lead/template.yaml"), "utf8")).toContain(
    "runtime: docker",
  );
  let rows = await idx.scan();
  expect(rows.map((r) => r.name)).toEqual(["tech-lead"]);
  writeFileSync(
    path.join(home, "templates/tech-lead/template.yaml"),
    "name: tech-lead\ndisplay_name: TL2\n",
  );
  expect((await idx.detail("tech-lead")).config?.displayName).toBe("TL2");
  mkdirSync(path.join(home, "templates/.hidden"));
  mkdirSync(path.join(home, "templates/not-a-template"));
  rows = await idx.scan();
  expect(rows.map((r) => r.name)).toEqual(["tech-lead"]);
  await expect(idx.create({ name: "tech-lead", displayName: "X" })).rejects.toMatchObject({
    code: "template_exists",
  });
});

test("writeFile: hash check, invalid content still written, optional file creation", async () => {
  await idx.create({ name: "w1", displayName: "W" });
  const d = await idx.detail("w1");
  const yaml = d.files.find((f) => f.file === "template.yaml");
  const res = await idx.writeFile(
    "w1",
    "template.yaml",
    "name: w1\ndisplay_name: W\nmodle: x\n",
    yaml?.hash ?? null,
    human,
  );
  expect(res.issues.some((i) => i.severity === "error")).toBe(true);
  await expect(
    idx.writeFile("w1", "template.yaml", "x", yaml?.hash ?? null, human),
  ).rejects.toMatchObject({ code: "changed_on_disk", extra: { currentHash: res.hash } });
  await idx.writeFile("w1", "mcp.json", '{"mcpServers":{}}', null, human);
  expect(existsSync(path.join(home, "templates/w1/mcp.json"))).toBe(true);
});

test("validate substitutes content without writing", async () => {
  await idx.create({ name: "v1", displayName: "V" });
  const issues = await idx.validate(
    "v1",
    "template.yaml",
    "name: v1\ndisplay_name: V\nprojects: [nope]\n",
  );
  expect(issues.map((i) => i.message)).toContainEqual(expect.stringMatching(/nope/));
  expect(readFileSync(path.join(home, "templates/v1/template.yaml"), "utf8")).not.toContain("nope");
});

test("remove deletes a folder, and only the link for a symlinked folder; 404 for gone templates", async () => {
  await idx.create({ name: "r1", displayName: "R" });
  await idx.remove("r1");
  expect(existsSync(path.join(home, "templates/r1"))).toBe(false);
  const outside = mkdtempSync(path.join(tmpdir(), "ext-"));
  writeFileSync(path.join(outside, "template.yaml"), "name: linked\ndisplay_name: L\n");
  writeFileSync(path.join(outside, "AGENTS.md"), "# L\n");
  symlinkSync(outside, path.join(home, "templates/linked"));
  expect((await idx.scan()).map((r) => r.name)).toContain("linked");
  await idx.remove("linked");
  expect(existsSync(outside)).toBe(true);
  await expect(idx.detail("linked")).rejects.toBeInstanceOf(ApiError);
});

test("content hash covers skills/ and files/", async () => {
  await idx.create({ name: "h1", displayName: "H" });
  const before = (await idx.scanOne("h1"))?.contentHash;
  mkdirSync(path.join(home, "templates/h1/files"), { recursive: true });
  writeFileSync(path.join(home, "templates/h1/files/x.txt"), "x");
  const withFiles = (await idx.scanOne("h1"))?.contentHash;
  expect(withFiles).not.toBe(before);
  mkdirSync(path.join(home, "templates/h1/skills/x"), { recursive: true });
  writeFileSync(path.join(home, "templates/h1/skills/x/SKILL.md"), "# x\n");
  const withSkill = (await idx.scanOne("h1"))?.contentHash;
  expect(withSkill).not.toBe(withFiles);
  writeFileSync(path.join(home, "templates/h1/skills/x/SKILL.md"), "# y\n");
  expect((await idx.scanOne("h1"))?.contentHash).not.toBe(withSkill);
});

test("create round-trips long and special-character descriptions", async () => {
  const long = "word ".repeat(30).trim();
  await idx.create({ name: "d-long", displayName: "D", description: long });
  expect((await idx.detail("d-long")).config?.description).toBe(long);
  const special = "see #1: a thing, really";
  await idx.create({ name: "d-spec", displayName: "Hash # and: colon", description: special });
  const d = await idx.detail("d-spec");
  expect(d.config?.description).toBe(special);
  expect(d.config?.displayName).toBe("Hash # and: colon");
  expect(d.issues.filter((i) => i.severity === "error")).toEqual([]);
});

test("create removes its folder when a later write fails", async () => {
  const b = {
    name: "bad-create",
    get displayName(): string {
      throw new Error("boom");
    },
  };
  await expect(idx.create(b)).rejects.toThrow("boom");
  expect(existsSync(path.join(home, "templates/bad-create"))).toBe(false);
});

test("names that fail the pattern are 404 everywhere", async () => {
  for (const n of ["../x", "A"]) {
    await expect(idx.detail(n)).rejects.toMatchObject({ code: "template_not_found" });
    await expect(idx.writeFile(n, "AGENTS.md", "x", null, human)).rejects.toMatchObject({
      status: 404,
    });
    await expect(idx.validate(n, "AGENTS.md", "x")).rejects.toMatchObject({ status: 404 });
    await expect(idx.remove(n)).rejects.toMatchObject({ status: 404 });
  }
});

test("scan prunes a row whose folder vanished; remove of a gone folder drops the stale row", async () => {
  await idx.create({ name: "gone1", displayName: "G" });
  await idx.create({ name: "gone2", displayName: "G" });
  await rm(path.join(home, "templates/gone1"), { recursive: true });
  expect((await idx.scan()).map((r) => r.name)).not.toContain("gone1");
  const hasRow = async (n: string) =>
    (await t.db.select().from(schema.templates).where(eq(schema.templates.name, n))).length > 0;
  expect(await hasRow("gone1")).toBe(false);
  await rm(path.join(home, "templates/gone2"), { recursive: true });
  expect(await hasRow("gone2")).toBe(true);
  await expect(idx.remove("gone2")).rejects.toMatchObject({ status: 404 });
  expect(await hasRow("gone2")).toBe(false);
});

test("a folder that fails to index is skipped without pruning the others or its own row", async () => {
  await idx.create({ name: "ok1", displayName: "O" });
  await idx.create({ name: "flaky1", displayName: "F" });
  expect((await idx.scan()).map((r) => r.name)).toContain("flaky1");
  const hasRow = async (n: string) =>
    (await t.db.select().from(schema.templates).where(eq(schema.templates.name, n))).length > 0;
  expect(await hasRow("flaky1")).toBe(true);
  // A valid-named folder whose indexing throws (an unreadable file).
  const unreadable = path.join(home, "templates/flaky1/AGENTS.md");
  chmodSync(unreadable, 0o000);
  try {
    const names = (await idx.scan()).map((r) => r.name);
    expect(names).toContain("ok1");
    expect(names).not.toContain("flaky1");
    // Its previous row stays until the folder is gone.
    expect(await hasRow("flaky1")).toBe(true);
  } finally {
    chmodSync(unreadable, 0o644);
  }
  expect((await idx.scan()).map((r) => r.name)).toContain("flaky1");
});

test("a change to skills moves last_valid; a rescan of the same files leaves it", async () => {
  await idx.create({ name: "cd1", displayName: "C" });
  const first = await idx.scanOne("cd1");
  writeFileSync(yamlPath("cd1"), yamlWith("cd1", "skills: [tdd]\n"));
  const second = await idx.scanOne("cd1");
  expect(second?.lastValidHash).not.toBe(first?.lastValidHash);
  expect((await idx.lastValid("cd1"))?.yaml.skills).toEqual(["tdd"]);
  await idx.scan();
  expect((await idx.scanOne("cd1"))?.lastValidHash).toBe(second?.lastValidHash);
});

test("I2 §7.2: adding a skills/ folder moves last_valid's local_skill_names", async () => {
  await idx.create({ name: "cd-ls", displayName: "C" });
  await idx.scanOne("cd-ls");
  expect((await idx.lastValid("cd-ls"))?.yaml.local_skill_names).toEqual([]);
  mkdirSync(path.join(home, "templates/cd-ls/skills/x"), { recursive: true });
  writeFileSync(path.join(home, "templates/cd-ls/skills/x/SKILL.md"), "x");
  await idx.scanOne("cd-ls");
  expect((await idx.loadValid("cd-ls")).doc.yaml.local_skill_names).toEqual(["x"]);
});

test("an AGENTS.md edit moves content_hash but not last_valid_hash", async () => {
  await idx.create({ name: "cd3", displayName: "C" });
  const first = await idx.scanOne("cd3");
  writeFileSync(path.join(home, "templates/cd3/AGENTS.md"), "# Changed\n");
  const second = await idx.scanOne("cd3");
  expect(second?.contentHash).not.toBe(first?.contentHash);
  expect(second?.lastValidHash).toBe(first?.lastValidHash);
  expect(second?.lastValidHash).toBe(configDocHash(second?.lastValid as ConfigDoc));
});

test("valid, invalid, valid again: last_valid holds the old doc while invalid", async () => {
  await idx.create({ name: "cd4", displayName: "C" });
  const v1 = await idx.scanOne("cd4");
  writeFileSync(yamlPath("cd4"), yamlWith("cd4", "modle: x\n"));
  const bad = await idx.scanOne("cd4");
  expect(bad?.valid).toBe(false);
  expect(bad?.lastValidHash).toBe(v1?.lastValidHash);
  expect(await idx.lastValid("cd4")).toEqual(v1?.lastValid);
  writeFileSync(yamlPath("cd4"), yamlWith("cd4", "skills: [tdd]\n"));
  const good = await idx.scanOne("cd4");
  expect(good?.valid).toBe(true);
  expect((await idx.lastValid("cd4"))?.yaml.skills).toEqual(["tdd"]);
});

test("returning to the same valid parse after an invalid one only flips valid back", async () => {
  await idx.create({ name: "cd5", displayName: "C" });
  const original = readFileSync(yamlPath("cd5"), "utf8");
  const first = await idx.scanOne("cd5");
  writeFileSync(yamlPath("cd5"), yamlWith("cd5", "modle: x\n"));
  expect((await idx.scanOne("cd5"))?.valid).toBe(false);
  writeFileSync(yamlPath("cd5"), original);
  const back = await idx.scanOne("cd5");
  expect(back?.valid).toBe(true);
  expect(back?.lastValidHash).toBe(first?.lastValidHash);
});

test("a folder deleted and restored is indexed afresh", async () => {
  await idx.create({ name: "cd6", displayName: "C" });
  await idx.scanOne("cd6");
  const yaml = readFileSync(yamlPath("cd6"), "utf8");
  await rm(path.join(home, "templates/cd6"), { recursive: true });
  expect(await idx.scanOne("cd6")).toBeUndefined();
  expect(await idx.lastValid("cd6")).toBeNull();
  mkdirSync(path.join(home, "templates/cd6"));
  writeFileSync(yamlPath("cd6"), yaml);
  writeFileSync(path.join(home, "templates/cd6/AGENTS.md"), "# C\n");
  expect((await idx.scanOne("cd6"))?.valid).toBe(true);
  expect(await idx.lastValid("cd6")).not.toBeNull();
});

test("a template agents were created from is removed: each agent holds its own copy", async () => {
  await idx.create({ name: "use1", displayName: "U" });
  await seedTestPrincipal(t.db, "agent", "ana", "id-ana");
  await t.db.insert(schema.agents).values({
    id: "id-ana",
    displayName: "ana",
    reportsTo: await testManagerUserId(t.db),
  });
  await idx.remove("use1");
  expect(existsSync(path.join(home, "templates/use1"))).toBe(false);
});

test("a slow older scan cannot regress last_valid after a newer scan won", async () => {
  await idx.create({ name: "cd9", displayName: "C" });
  await idx.scanOne("cd9");
  writeFileSync(yamlPath("cd9"), yamlWith("cd9", "skills: [tdd]\n"));
  const first = idx.scanOne("cd9");
  // The second scan starts while the first is in flight and the file moves on.
  writeFileSync(yamlPath("cd9"), yamlWith("cd9", "skills: [release]\n"));
  const second = idx.scanOne("cd9");
  await Promise.all([first, second]);
  await idx.scanOne("cd9");
  expect((await idx.lastValid("cd9"))?.yaml.skills).toEqual(["release"]);
});
