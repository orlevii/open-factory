import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { schema } from "@open-factory/db";
import { type Actor, LOCAL_RUNTIME_REFUSAL } from "@open-factory/shared";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { OrgRefusedError } from "../agents/errors.ts";
import {
  type AgentServiceHarness,
  makeAgentServiceHarness,
} from "../agents/testing/agent-service-harness.ts";
import { agentRecords } from "../principals/principal-store.ts";
import { testRef } from "../test/principals.ts";
import { fileHash, TemplateIndex } from "./template-index.ts";

let t: AgentServiceHarness;
let idx: TemplateIndex;
let home: string;
const human: Actor = { kind: "human", ref: "k7x2m9qd", handle: "or" };
let hr: Actor;

const dirOf = (n: string) => path.join(home, "templates", n);
const fileOf = (n: string, f: string) => path.join(dirOf(n), f);
const yamlOf = (n: string, extra = "") => `name: ${n}\ndisplay_name: ${n}\n${extra}`;
const hashOf = (n: string, f: string) => {
  const p = fileOf(n, f);
  return existsSync(p) ? fileHash(readFileSync(p)) : null;
};
function writeTemplate(name: string, files: Record<string, string> = {}) {
  mkdirSync(dirOf(name), { recursive: true });
  writeFileSync(fileOf(name, "template.yaml"), files["template.yaml"] ?? yamlOf(name));
  writeFileSync(fileOf(name, "AGENTS.md"), `# ${name}\n`);
  for (const [f, c] of Object.entries(files))
    if (f !== "template.yaml") writeFileSync(fileOf(name, f), c);
}
const idOf = async (handle: string) => {
  const [r] = await agentRecords(t.db).where(eq(schema.principals.handle, handle));
  if (!r) throw new Error(`no agent ${handle}`);
  return r.id;
};
const agentOn = async (handle: string, template: string, reportsTo = "or") => {
  await t.svc.create(
    { template, handle, displayName: handle, description: "", reportsTo, credential: "work" },
    human,
  );
};

beforeAll(async () => {
  t = await makeAgentServiceHarness();
  home = t.home;
  idx = t.templates;
  await t.addCredential("work");
  writeTemplate("other");
  writeTemplate("hrtpl");
  await idx.scan();
  await agentOn("hr-bot", "hrtpl");
  hr = {
    kind: "agent",
    id: await idOf("hr-bot"),
    ref: testRef(await idOf("hr-bot")),
    handle: "hr-bot",
  };
});
afterAll(() => t.close());
afterEach(() => vi.restoreAllMocks());

test("an agent write with a policy issue leaves the file byte-identical", async () => {
  writeTemplate("pol");
  await idx.scan();
  const before = readFileSync(fileOf("pol", "template.yaml"), "utf8");
  await expect(
    idx.writeFile(
      "pol",
      "template.yaml",
      yamlOf("pol", "permission_mode: bypass\n"),
      hashOf("pol", "template.yaml"),
      hr,
    ),
  ).rejects.toMatchObject({
    code: "invalid_config",
    extra: {
      issues: [
        expect.objectContaining({ message: "permission_mode can only be changed by a human." }),
      ],
    },
  });
  expect(readFileSync(fileOf("pol", "template.yaml"), "utf8")).toBe(before);
});

test("a human write keeps today's behaviour: saved with errors", async () => {
  writeTemplate("hum");
  await idx.scan();
  const res = await idx.writeFile(
    "hum",
    "template.yaml",
    yamlOf("hum", "modle: x\n"),
    hashOf("hum", "template.yaml"),
    human,
  );
  expect(res.issues.some((i) => i.severity === "error")).toBe(true);
  expect(readFileSync(fileOf("hum", "template.yaml"), "utf8")).toContain("modle");
});

test("two concurrent writes with the same baseHash give one success and one 409", async () => {
  writeTemplate("race");
  await idx.scan();
  const base = hashOf("race", "AGENTS.md");
  const results = await Promise.allSettled([
    idx.writeFile("race", "AGENTS.md", "# one\n", base, human),
    idx.writeFile("race", "AGENTS.md", "# two\n", base, hr),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const failed = results.find((r) => r.status === "rejected");
  expect((failed as PromiseRejectedResult).reason).toMatchObject({
    status: 409,
    code: "changed_on_disk",
  });
});

test("a broken mcp.json: an agent edit of settings.json passes, and the fix of mcp.json itself succeeds", async () => {
  writeTemplate("brk", { "mcp.json": "{not json" });
  await idx.scan();
  const ok = await idx.writeFile(
    "brk",
    "settings.json",
    JSON.stringify({ permissions: { deny: ["Bash(rm:*)"] } }),
    null,
    hr,
  );
  expect(ok.issues.some((i) => i.file === "mcp.json" && i.severity === "error")).toBe(true);
  await idx.writeFile("brk", "mcp.json", '{"mcpServers":{}}', hashOf("brk", "mcp.json"), hr);
  expect(readFileSync(fileOf("brk", "mcp.json"), "utf8")).toBe('{"mcpServers":{}}');
});

test("an unparseable current template.yaml refuses every agent write", async () => {
  writeTemplate("badyaml", { "template.yaml": "name: [\n" });
  await idx.scan();
  const expected = new OrgRefusedError("template.yaml has errors; ask a human to fix it.");
  await expect(
    idx.writeFile("badyaml", "AGENTS.md", "# x\n", hashOf("badyaml", "AGENTS.md"), hr),
  ).rejects.toThrow(expected);
  await expect(
    idx.writeFile(
      "badyaml",
      "template.yaml",
      yamlOf("badyaml"),
      hashOf("badyaml", "template.yaml"),
      hr,
    ),
  ).rejects.toThrow(expected);
});

test("an agent write to a linked folder or target file is refused", async () => {
  writeTemplate("realdir");
  renameSync(dirOf("realdir"), path.join(home, "realdir-target"));
  symlinkSync(path.join(home, "realdir-target"), dirOf("linkdir"));
  await expect(
    idx.writeFile("linkdir", "AGENTS.md", "# x\n", hashOf("linkdir", "AGENTS.md"), hr),
  ).rejects.toThrow(new OrgRefusedError("linkdir is a link; ask a human."));
  writeTemplate("linkfile");
  writeFileSync(path.join(home, "elsewhere.md"), "# e\n");
  const target = fileOf("linkfile", "AGENTS.md");
  renameSync(target, `${target}.orig`);
  symlinkSync(path.join(home, "elsewhere.md"), target);
  await expect(
    idx.writeFile("linkfile", "AGENTS.md", "# x\n", hashOf("linkfile", "AGENTS.md"), hr),
  ).rejects.toThrow(new OrgRefusedError("AGENTS.md is a link; ask a human."));
  expect(readFileSync(path.join(home, "elsewhere.md"), "utf8")).toBe("# e\n");
});

test("an agent cannot write a template whose own runtime is local, even with no agents; a human can", async () => {
  writeTemplate("ownlocal", {
    "template.yaml": yamlOf("ownlocal", "runtime: local\n"),
    "settings.json": "{}",
  });
  await idx.scan();
  const before = readFileSync(fileOf("ownlocal", "AGENTS.md"));
  for (const [file, content] of [
    ["AGENTS.md", "# x\n"],
    ["settings.json", '{"effortLevel":"high"}'],
  ] as const) {
    await expect(
      idx.writeFile("ownlocal", file, content, hashOf("ownlocal", file), hr),
    ).rejects.toThrow(new OrgRefusedError(LOCAL_RUNTIME_REFUSAL));
  }
  expect(readFileSync(fileOf("ownlocal", "AGENTS.md")).equals(before)).toBe(true);
  expect(readFileSync(fileOf("ownlocal", "settings.json"), "utf8")).toBe("{}");
  await idx.writeFile("ownlocal", "AGENTS.md", "# x\n", hashOf("ownlocal", "AGENTS.md"), human);
  expect(readFileSync(fileOf("ownlocal", "AGENTS.md"), "utf8")).toBe("# x\n");
});

test("a runtime-less template follows the factory default: refused to an agent on local, allowed on docker", async () => {
  writeTemplate("nort");
  await idx.scan();
  t.defaults.runtime = "local";
  try {
    await expect(
      idx.writeFile("nort", "AGENTS.md", "# x\n", hashOf("nort", "AGENTS.md"), hr),
    ).rejects.toThrow(new OrgRefusedError(LOCAL_RUNTIME_REFUSAL));
    expect(readFileSync(fileOf("nort", "AGENTS.md"), "utf8")).toBe("# nort\n");
  } finally {
    t.defaults.runtime = "docker";
  }
  await idx.writeFile("nort", "AGENTS.md", "# x\n", hashOf("nort", "AGENTS.md"), hr);
  expect(readFileSync(fileOf("nort", "AGENTS.md"), "utf8")).toBe("# x\n");
});

test("on a local factory default, an agent can't drop a template's runtime: docker (it would spawn local)", async () => {
  writeTemplate("namesdocker", { "template.yaml": yamlOf("namesdocker", "runtime: docker\n") });
  await idx.scan();
  t.defaults.runtime = "local";
  try {
    const p = idx.writeFile(
      "namesdocker",
      "template.yaml",
      yamlOf("namesdocker"),
      hashOf("namesdocker", "template.yaml"),
      hr,
    );
    await expect(p).rejects.toMatchObject({ code: "invalid_config" });
    expect(readFileSync(fileOf("namesdocker", "template.yaml"), "utf8")).toContain("runtime");
  } finally {
    t.defaults.runtime = "docker";
  }
});

test("the lock holds a write: a loadValid started mid-write waits and sees the written file", async () => {
  writeTemplate("dev");
  await idx.scan();
  let entered: () => void = () => {};
  const inside = new Promise<void>((r) => {
    entered = r;
  });
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const real = TemplateIndex.prototype.context;
  let first = true;
  vi.spyOn(TemplateIndex.prototype, "context").mockImplementation(async function (
    this: TemplateIndex,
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
    "template.yaml",
    yamlOf("dev", "effort: high\n"),
    hashOf("dev", "template.yaml"),
    hr,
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

test("create and remove hold the lock and both return; a readConfig started during create sees the finished template", async () => {
  const created = idx.create({ name: "fresh", displayName: "Fresh" });
  const read = idx.readConfig("fresh").catch((e) => e);
  await created;
  expect(await read).toMatchObject({ doc: expect.anything() });
  await idx.remove("fresh");
  expect(existsSync(dirOf("fresh"))).toBe(false);
  const [row] = await t.db
    .select()
    .from(schema.templates)
    .where(eq(schema.templates.name, "fresh"));
  expect(row).toBeUndefined();
});
