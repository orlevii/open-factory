import { mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { schema } from "@open-factory/db";
import { LOCAL_RUNTIME_REFUSAL } from "@open-factory/shared";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { OrgRefusedError } from "../agents/errors.ts";
import { seedConfigAgent } from "../agents/testing/config-agents.ts";
import { ProfileIndex } from "./profile-index.ts";
import {
  agent,
  human,
  makeProfileHarness,
  type ProfileHarness,
} from "./testing/profile-harness.ts";

let h: ProfileHarness;
let idx: ProfileIndex;
const yamlOf = (n: string, extra = "") => `description: The ${n} profile.\n${extra}`;

beforeAll(async () => {
  h = await makeProfileHarness();
  idx = h.idx;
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
    "description: Edited.\nruntime: docker\nskills: [tdd]\n",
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
  h.write("badyaml", { "profile.yaml": "description: [\n" });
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

test("a runtime-less profile follows the factory default: refused to an agent on local, allowed on docker", async () => {
  h.write("nort");
  await idx.scan();
  h.defaults.runtime = "local";
  try {
    await expect(
      idx.writeFile("nort", "AGENTS.md", "# x\n", h.hashOf("nort", "AGENTS.md"), agent),
    ).rejects.toThrow(new OrgRefusedError(LOCAL_RUNTIME_REFUSAL));
    expect(h.read("nort", "AGENTS.md")).toBe("# nort\n");
  } finally {
    h.defaults.runtime = "docker";
  }
  await idx.writeFile("nort", "AGENTS.md", "# x\n", h.hashOf("nort", "AGENTS.md"), agent);
  expect(h.read("nort", "AGENTS.md")).toBe("# x\n");
});

test("on a local factory default, an agent can't drop a profile's runtime: docker (it would spawn local)", async () => {
  h.write("namesdocker", { "profile.yaml": yamlOf("namesdocker", "runtime: docker\n") });
  await idx.scan();
  h.defaults.runtime = "local";
  try {
    const p = idx.writeFile(
      "namesdocker",
      "profile.yaml",
      yamlOf("namesdocker"),
      h.hashOf("namesdocker", "profile.yaml"),
      agent,
    );
    await expect(p).rejects.toMatchObject({ code: "invalid_config" });
    expect(h.read("namesdocker", "profile.yaml")).toContain("runtime");
  } finally {
    h.defaults.runtime = "docker";
  }
});

test("an agent create follows rule 7: refused while the factory default is local; a human's isn't", async () => {
  h.defaults.runtime = "local";
  try {
    await expect(idx.create({ name: "agent-new", description: "A." }, agent)).rejects.toThrow(
      new OrgRefusedError(LOCAL_RUNTIME_REFUSAL),
    );
    expect(await idx.scanOne("agent-new")).toBeUndefined();
    await idx.create({ name: "human-new", description: "H." }, human);
    expect((await idx.scanOne("human-new"))?.valid).toBe(true);
  } finally {
    h.defaults.runtime = "docker";
  }
  await idx.create({ name: "agent-new", description: "A." }, agent);
  expect((await idx.scanOne("agent-new"))?.valid).toBe(true);
});

test("the display name can be edited and the name can't", async () => {
  h.write("designer", { "profile.yaml": "display_name: Designer\ndescription: Reviews UI.\n" });
  await idx.scan();
  // An agent whose may_spawn names the profile.
  const agentYaml = path.join(h.home, "agents", "a1b2c3d4", "config", "agent.yaml");
  mkdirSync(path.dirname(agentYaml), { recursive: true });
  writeFileSync(agentYaml, "runtime: docker\nmay_spawn: [designer]\n");

  await idx.writeFile(
    "designer",
    "profile.yaml",
    "display_name: UI Reviewer\ndescription: Reviews UI.\n",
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
  expect(readFileSync(agentYaml, "utf8")).toBe("runtime: docker\nmay_spawn: [designer]\n");

  // profile.yaml with name: is an unknown field, for a human's save (shown) and an agent's (refused).
  const human1 = await idx.writeFile(
    "designer",
    "profile.yaml",
    "name: renamed\ndisplay_name: UI Reviewer\ndescription: Reviews UI.\n",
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
    "display_name: UI Reviewer\ndescription: Reviews UI.\n",
    h.hashOf("designer", "profile.yaml"),
    human,
  );
  await expect(
    idx.writeFile(
      "designer",
      "profile.yaml",
      "name: renamed\ndescription: Reviews UI.\n",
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
  h.write("form", { "profile.yaml": "# mine\ndescription: Old. # note\neffort: high\n" });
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
    "# mine\ndescription: New. # note\neffort: high\ndisplay_name: Form\n",
  );
  expect((await idx.scanOne("form"))?.config?.displayName).toBe("Form");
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
  ) {
    if (first) {
      first = false;
      entered();
      await gate;
    }
    return real.call(this);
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
  const created = idx.create({ name: "fresh", displayName: "Fresh", description: "F." }, human);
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
    yaml: "runtime: local\nkits: [acme]\n",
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
