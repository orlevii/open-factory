import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { schema } from "@open-factory/db";
import { HARNESS_FIXED, LOCAL_RUNTIME_REFUSAL } from "@open-factory/shared";
import { eq } from "drizzle-orm";
import { parse as parseToml } from "smol-toml";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { OrgRefusedError } from "../agents/errors.ts";
import { seedConfigAgent } from "../agents/testing/config-agents.ts";
import { ProfileIndex } from "./profile-index.ts";
import {
  agent,
  human,
  makeProfileHarness,
  type ProfileHarness,
  seedAgentActors,
} from "./testing/profile-harness.ts";

let h: ProfileHarness;
let idx: ProfileIndex;
let actors: Awaited<ReturnType<typeof seedAgentActors>>;
const yamlOf = (n: string, extra = "") =>
  `harness: claude\ndescription: The ${n} profile.\n${extra}`;

beforeAll(async () => {
  h = await makeProfileHarness();
  idx = h.idx;
  actors = await seedAgentActors(h.db, h.home);
});
afterAll(() => h.close());
afterEach(() => vi.restoreAllMocks());

test("an agent write with a policy issue leaves the file byte-identical", async () => {
  h.write("pol");
  await idx.scan();
  const before = h.read("pol", "profile.yaml");
  await expect(
    idx.writeFile(
      "pol",
      "profile.yaml",
      yamlOf("pol", "permission_mode: bypass\n"),
      h.hashOf("pol", "profile.yaml"),
      agent,
    ),
  ).rejects.toMatchObject({
    code: "invalid_config",
    extra: {
      issues: expect.arrayContaining([
        expect.objectContaining({ message: "permission_mode can only be changed by a human." }),
      ]),
    },
  });
  expect(h.read("pol", "profile.yaml")).toBe(before);
});

test("an agent may edit the description and skills of a docker profile", async () => {
  h.write("edit", { "profile.yaml": yamlOf("edit", "runtime: docker\n") });
  await idx.scan();
  const res = await idx.writeFile(
    "edit",
    "profile.yaml",
    "description: Edited.\nharness: claude\nruntime: docker\nskills: [tdd]\n",
    h.hashOf("edit", "profile.yaml"),
    agent,
  );
  expect(res.issues.filter((i) => i.severity === "error")).toEqual([]);
  expect((await idx.scanOne("edit"))?.config).toMatchObject({
    description: "Edited.",
    skills: ["tdd"],
  });
});

test("an agent write that leaves an existing issue in place is not refused for it", async () => {
  h.write("pre", { "profile.yaml": yamlOf("pre", "secrets:\n  NOT_SET: not-set\n") });
  await idx.scan();
  await idx.writeFile("pre", "AGENTS.md", "# changed\n", h.hashOf("pre", "AGENTS.md"), agent);
  expect(h.read("pre", "AGENTS.md")).toBe("# changed\n");
});

test("a human write keeps today's behaviour: saved with errors", async () => {
  h.write("hum");
  await idx.scan();
  const res = await idx.writeFile(
    "hum",
    "profile.yaml",
    yamlOf("hum", "modle: x\n"),
    h.hashOf("hum", "profile.yaml"),
    human,
  );
  expect(res.issues.some((i) => i.severity === "error")).toBe(true);
  expect(h.read("hum", "profile.yaml")).toContain("modle");
});

test.each([
  ["edited", "harness: codex\ndescription: x\n"],
  ["removed", "description: x\n"],
])(
  "a human's raw profile.yaml write with harness %s is refused with HARNESS_FIXED and the file is untouched",
  async (_n, content) => {
    h.write("fixed-h");
    await idx.scan();
    const before = h.read("fixed-h", "profile.yaml");
    await expect(
      idx.writeFile("fixed-h", "profile.yaml", content, h.hashOf("fixed-h", "profile.yaml"), human),
    ).rejects.toMatchObject({
      code: "invalid_config",
      extra: { issues: [{ file: "profile.yaml", path: "harness", message: HARNESS_FIXED }] },
    });
    expect(h.read("fixed-h", "profile.yaml")).toBe(before);
  },
);

test("a human's raw profile.yaml with a YAML syntax error is saved with the parse error, not HARNESS_FIXED", async () => {
  h.write("broken-h");
  await idx.scan();
  const res = await idx.writeFile(
    "broken-h",
    "profile.yaml",
    "harness: codex\ndescription: [\n",
    h.hashOf("broken-h", "profile.yaml"),
    human,
  );
  expect(res.issues).toEqual([
    expect.objectContaining({ file: "profile.yaml", severity: "error", line: expect.any(Number) }),
  ]);
  expect(JSON.stringify(res.issues)).not.toContain(HARNESS_FIXED);
  expect(h.read("broken-h", "profile.yaml")).toBe("harness: codex\ndescription: [\n");
});

test("two concurrent writes with the same baseHash give one success and one 409", async () => {
  h.write("race");
  await idx.scan();
  const base = h.hashOf("race", "AGENTS.md");
  const results = await Promise.allSettled([
    idx.writeFile("race", "AGENTS.md", "# one\n", base, human),
    idx.writeFile("race", "AGENTS.md", "# two\n", base, agent),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const failed = results.find((r) => r.status === "rejected");
  expect((failed as PromiseRejectedResult).reason).toMatchObject({
    status: 409,
    code: "changed_on_disk",
  });
});

test("a broken mcp.json: an agent edit of settings.json passes, and the fix of mcp.json itself succeeds", async () => {
  h.write("brk", { "mcp.json": "{not json" });
  await idx.scan();
  const ok = await idx.writeFile(
    "brk",
    "settings.json",
    JSON.stringify({ permissions: { deny: ["Bash(rm:*)"] } }),
    null,
    agent,
  );
  expect(ok.issues.some((i) => i.file === "mcp.json" && i.severity === "error")).toBe(true);
  await idx.writeFile("brk", "mcp.json", '{"mcpServers":{}}', h.hashOf("brk", "mcp.json"), agent);
  expect(h.read("brk", "mcp.json")).toBe('{"mcpServers":{}}');
});

test("an unparseable current profile.yaml refuses every agent write", async () => {
  h.write("badyaml", { "profile.yaml": "harness: claude\ndescription: [\n" });
  await idx.scan();
  const expected = new OrgRefusedError("profile.yaml has errors; ask a human to fix it.");
  await expect(
    idx.writeFile("badyaml", "AGENTS.md", "# x\n", h.hashOf("badyaml", "AGENTS.md"), agent),
  ).rejects.toThrow(expected);
  await expect(
    idx.writeFile(
      "badyaml",
      "profile.yaml",
      yamlOf("badyaml"),
      h.hashOf("badyaml", "profile.yaml"),
      agent,
    ),
  ).rejects.toThrow(expected);
});

test("an agent write to a linked folder or target file is refused", async () => {
  h.write("realdir");
  renameSync(h.dirOf("realdir"), path.join(h.home, "realdir-target"));
  symlinkSync(path.join(h.home, "realdir-target"), h.dirOf("linkdir"));
  await expect(
    idx.writeFile("linkdir", "AGENTS.md", "# x\n", h.hashOf("linkdir", "AGENTS.md"), agent),
  ).rejects.toThrow(new OrgRefusedError("linkdir is a link; ask a human."));
  h.write("linkfile");
  writeFileSync(path.join(h.home, "elsewhere.md"), "# e\n");
  const target = h.fileOf("linkfile", "AGENTS.md");
  renameSync(target, `${target}.orig`);
  symlinkSync(path.join(h.home, "elsewhere.md"), target);
  await expect(
    idx.writeFile("linkfile", "AGENTS.md", "# x\n", h.hashOf("linkfile", "AGENTS.md"), agent),
  ).rejects.toThrow(new OrgRefusedError("AGENTS.md is a link; ask a human."));
  expect(readFileSync(path.join(h.home, "elsewhere.md"), "utf8")).toBe("# e\n");
});

test("rule 7: an agent cannot write a profile whose own runtime is local; a human can", async () => {
  expect(LOCAL_RUNTIME_REFUSAL).toBe(
    "Local-runtime agents and profiles can only be changed by a human.",
  );
  h.write("ownlocal", {
    "profile.yaml": yamlOf("ownlocal", "runtime: local\n"),
    "settings.json": "{}",
  });
  await idx.scan();
  const before = readFileSync(h.fileOf("ownlocal", "AGENTS.md"));
  for (const [file, content] of [
    ["AGENTS.md", "# x\n"],
    ["settings.json", '{"effortLevel":"high"}'],
  ] as const) {
    await expect(
      idx.writeFile("ownlocal", file, content, h.hashOf("ownlocal", file), agent),
    ).rejects.toThrow(new OrgRefusedError(LOCAL_RUNTIME_REFUSAL));
  }
  expect(readFileSync(h.fileOf("ownlocal", "AGENTS.md")).equals(before)).toBe(true);
  expect(h.read("ownlocal", "settings.json")).toBe("{}");
  await idx.writeFile("ownlocal", "AGENTS.md", "# x\n", h.hashOf("ownlocal", "AGENTS.md"), human);
  expect(h.read("ownlocal", "AGENTS.md")).toBe("# x\n");
});

test("rule 7: an agent writing runtime: local into a docker profile is refused with the profile copy", async () => {
  h.write("tolocal", { "profile.yaml": yamlOf("tolocal", "runtime: docker\n") });
  await idx.scan();
  const before = h.read("tolocal", "profile.yaml");
  await expect(
    idx.writeFile(
      "tolocal",
      "profile.yaml",
      yamlOf("tolocal", "runtime: local\n"),
      h.hashOf("tolocal", "profile.yaml"),
      agent,
    ),
  ).rejects.toMatchObject({
    code: "invalid_config",
    extra: {
      issues: expect.arrayContaining([expect.objectContaining({ message: LOCAL_RUNTIME_REFUSAL })]),
    },
  });
  expect(h.read("tolocal", "profile.yaml")).toBe(before);
});

test("the display name can be edited and the name can't", async () => {
  h.write("designer", {
    "profile.yaml": "harness: claude\ndisplay_name: Designer\ndescription: Reviews UI.\n",
  });
  await idx.scan();
  // An agent whose may_spawn names the profile.
  const agentYaml = path.join(h.home, "agents", "a1b2c3d4", "config", "agent.yaml");
  mkdirSync(path.dirname(agentYaml), { recursive: true });
  writeFileSync(agentYaml, "harness: claude\nruntime: docker\nmay_spawn: [designer]\n");

  await idx.writeFile(
    "designer",
    "profile.yaml",
    "harness: claude\ndisplay_name: UI Reviewer\ndescription: Reviews UI.\n",
    h.hashOf("designer", "profile.yaml"),
    agent,
  );
  const rows = await h.db
    .select()
    .from(schema.profiles)
    .where(eq(schema.profiles.name, "designer"));
  expect(rows).toHaveLength(1);
  expect(rows[0]?.config?.displayName).toBe("UI Reviewer");
  expect(rows[0]?.path).toBe(h.dirOf("designer"));
  expect((await idx.names()).filter((n) => n === "designer")).toEqual(["designer"]);
  expect(readFileSync(agentYaml, "utf8")).toBe(
    "harness: claude\nruntime: docker\nmay_spawn: [designer]\n",
  );

  // profile.yaml with name: is an unknown field, for a human's save (shown) and an agent's (refused).
  const human1 = await idx.writeFile(
    "designer",
    "profile.yaml",
    "harness: claude\nname: renamed\ndisplay_name: UI Reviewer\ndescription: Reviews UI.\n",
    h.hashOf("designer", "profile.yaml"),
    human,
  );
  expect(human1.issues).toContainEqual(
    expect.objectContaining({ message: "Unknown field.", path: "profile.name" }),
  );
  expect((await idx.names()).includes("renamed")).toBe(false);
  await idx.writeFile(
    "designer",
    "profile.yaml",
    "harness: claude\ndisplay_name: UI Reviewer\ndescription: Reviews UI.\n",
    h.hashOf("designer", "profile.yaml"),
    human,
  );
  await expect(
    idx.writeFile(
      "designer",
      "profile.yaml",
      "harness: claude\nname: renamed\ndescription: Reviews UI.\n",
      h.hashOf("designer", "profile.yaml"),
      agent,
    ),
  ).rejects.toMatchObject({
    code: "invalid_config",
    extra: {
      issues: expect.arrayContaining([expect.objectContaining({ message: "Unknown field." })]),
    },
  });

  // The form (PUT …/config) with name in the doc: Unknown field, and nothing is written.
  const cfg = await idx.readConfig("designer");
  if (!cfg.doc) throw new Error("designer should be valid");
  const before = h.read("designer", "profile.yaml");
  await expect(
    idx.writeConfig(
      "designer",
      { ...cfg.doc, yaml: { ...cfg.doc.yaml, name: "renamed" } },
      cfg.hashes,
      human as Extract<typeof human, { kind: "human" }>,
    ),
  ).rejects.toMatchObject({
    status: 400,
    code: "invalid_config",
    extra: {
      issues: [expect.objectContaining({ message: "Unknown field.", path: "profile.name" })],
    },
  });
  expect(h.read("designer", "profile.yaml")).toBe(before);
});

test("the form writes display_name and description through writeConfig", async () => {
  h.write("form", {
    "profile.yaml": "# mine\nharness: claude\ndescription: Old. # note\neffort: high\n",
  });
  await idx.scan();
  const cfg = await idx.readConfig("form");
  expect(cfg.bundledSkills).toEqual([]);
  if (!cfg.doc) throw new Error("form should be valid");
  const res = await idx.writeConfig(
    "form",
    { ...cfg.doc, yaml: { ...cfg.doc.yaml, display_name: "Form", description: "New." } },
    cfg.hashes,
    human as Extract<typeof human, { kind: "human" }>,
  );
  expect(res.changed).toBe(true);
  expect(h.read("form", "profile.yaml")).toBe(
    "# mine\nharness: claude\ndescription: New. # note\neffort: high\ndisplay_name: Form\n",
  );
  expect((await idx.scanOne("form"))?.config?.displayName).toBe("Form");
});

test("a Codex profile's form writes codex.toml (never settings.json), and its hash is keyed codex.toml", async () => {
  h.write("cx", {
    "profile.yaml": "harness: codex\ndescription: The cx profile.\n",
    "codex.toml": 'web_search = "live"\n',
  });
  await idx.scan();
  const cfg = await idx.readConfig("cx");
  if (!cfg.doc) throw new Error("cx should be valid");
  expect(cfg.doc.settings).toEqual({ web_search: "live" });
  expect(cfg.hashes["codex.toml"]).toBe(h.hashOf("cx", "codex.toml"));
  expect(cfg.hashes["settings.json"]).toBeNull();
  const res = await idx.writeConfig(
    "cx",
    { ...cfg.doc, settings: { web_search: "disabled", forbidden_commands: [["git", "push"]] } },
    cfg.hashes,
    human as Extract<typeof human, { kind: "human" }>,
  );
  expect(res.changed).toBe(true);
  expect(existsSync(h.fileOf("cx", "settings.json"))).toBe(false);
  expect(parseToml(h.read("cx", "codex.toml"))).toEqual({
    web_search: "disabled",
    forbidden_commands: [["git", "push"]],
  });
  expect(res.hashes["codex.toml"]).toBe(h.hashOf("cx", "codex.toml"));
  expect(res.hashes["settings.json"]).toBeNull();
  // A stale hash is refused against codex.toml.
  writeFileSync(h.fileOf("cx", "codex.toml"), 'web_search = "live"\n');
  await expect(
    idx.writeConfig("cx", cfg.doc, res.hashes, human as Extract<typeof human, { kind: "human" }>),
  ).rejects.toMatchObject({ code: "changed_on_disk" });
});

test("the lock holds a write: a loadValid started mid-write waits and sees the written file", async () => {
  h.write("dev");
  await idx.scan();
  let entered: () => void = () => {};
  const inside = new Promise<void>((r) => {
    entered = r;
  });
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const real = ProfileIndex.prototype.context;
  let first = true;
  vi.spyOn(ProfileIndex.prototype, "context").mockImplementation(async function (
    this: ProfileIndex,
    use: "read" | "write",
  ) {
    if (first) {
      first = false;
      entered();
      await gate;
    }
    return real.call(this, use);
  });
  const write = idx.writeFile(
    "dev",
    "profile.yaml",
    yamlOf("dev", "effort: high\n"),
    h.hashOf("dev", "profile.yaml"),
    agent,
  );
  await inside;
  let loaded = false;
  const load = idx.loadValid("dev").then((v) => {
    loaded = true;
    return v;
  });
  await new Promise((r) => setTimeout(r, 100));
  expect(loaded).toBe(false);
  release();
  await write;
  expect((await load).doc.yaml.effort).toBe("high");
});

test("create and remove hold the lock and both return; a readConfig started during create sees the finished profile", async () => {
  const created = idx.create(
    { harness: "claude", name: "fresh", displayName: "Fresh", description: "F." },
    human,
  );
  const read = idx.readConfig("fresh").catch((e) => e);
  await created;
  expect(await read).toMatchObject({ doc: expect.anything() });
  await idx.remove("fresh", human);
  const [row] = await h.db.select().from(schema.profiles).where(eq(schema.profiles.name, "fresh"));
  expect(row).toBeUndefined();
});

test("kits: a missing kit refuses an agent's write; adding a kit a local-runtime agent carries is the local copy", async () => {
  const kit = (name: string) => {
    mkdirSync(path.join(h.home, "kits", name), { recursive: true });
    writeFileSync(path.join(h.home, "kits", name, "kit.yaml"), `description: The ${name} kit.\n`);
  };
  // An earlier test's profile whose yaml doesn't parse would count as a local carrier of every kit (the rule fails
  // closed, kit-index.write.db.test.ts): remove those so this test sees only its own carriers.
  for (const r of await h.db.select().from(schema.profiles))
    if (!r.config) rmSync(h.dirOf(r.name), { recursive: true, force: true });
  h.write("kitted", { "profile.yaml": yamlOf("kitted", "runtime: docker\n") });
  await idx.scan();
  const write = (extra: string) =>
    idx.writeFile(
      "kitted",
      "profile.yaml",
      yamlOf("kitted", `runtime: docker\n${extra}`),
      h.hashOf("kitted", "profile.yaml"),
      agent,
    );
  await expect(write("kits: [ghost]\n")).rejects.toMatchObject({
    code: "invalid_config",
    extra: {
      issues: [expect.objectContaining({ path: "profile.kits.0", message: "No such kit." })],
    },
  });
  kit("acme");
  await seedConfigAgent(h.db, h.home, {
    handle: "loc-kit",
    yaml: "harness: claude\nruntime: local\nkits: [acme]\n",
  });
  await expect(write("kits: [acme]\n")).rejects.toMatchObject({
    code: "invalid_config",
    extra: {
      issues: [
        expect.objectContaining({
          path: "kits.0",
          message: "Kit acme is carried by a local-runtime agent; only a human can change it.",
        }),
      ],
    },
  });
  kit("plain");
  await write("kits: [plain]\n");
  expect(h.read("kitted", "profile.yaml")).toContain("kits: [plain]");
});

// Writing through a link: a regular agent and a Chief of Staff of a disabled owner are refused; a Chief of Staff of an
// enabled owner, acting as its human, is not (its write replaces the link; the target stays untouched).
test.each([
  ["regular agent", "regular", false],
  ["Chief of Staff of a disabled owner", "cosOfDisabledOwner", false],
  ["Chief of Staff", "cos", true],
] as const)("a write to a linked target file: %s", async (_n, who, allowed) => {
  const name = `linkfile-${who.toLowerCase()}`;
  h.write(name);
  const outside = path.join(h.home, `elsewhere-${who}.md`);
  writeFileSync(outside, "# e\n");
  const target = h.fileOf(name, "AGENTS.md");
  renameSync(target, `${target}.orig`);
  symlinkSync(outside, target);
  await idx.scan();
  const write = idx.writeFile(name, "AGENTS.md", "# x\n", h.hashOf(name, "AGENTS.md"), actors[who]);
  if (allowed) {
    await write;
    // The write replaces the link with a regular file; the link's target is never written through.
    expect(lstatSync(target).isSymbolicLink()).toBe(false);
    expect(h.read(name, "AGENTS.md")).toBe("# x\n");
    expect(readFileSync(outside, "utf8")).toBe("# e\n");
  } else {
    await expect(write).rejects.toThrow(new OrgRefusedError("AGENTS.md is a link; ask a human."));
    expect(readFileSync(outside, "utf8")).toBe("# e\n");
  }
});
