import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { ApiError, FieldError } from "../errors.ts";
import { KeyedMutex } from "../workspace/lock.ts";
import { agentConfigDir } from "../workspace/paths.ts";
import { WorkspaceError } from "../workspace/safe-fs.ts";
import { AgentConfigStore, storedRuntime } from "./config-store.ts";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
let home: string;
let store: AgentConfigStore;
const dir = (ref: string) => agentConfigDir(home, ref);

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "cfg-store-"));
  store = new AgentConfigStore({ factoryHome: home, lock: new KeyedMutex() });
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

test("write then read round-trips with sha256 hashes; absent files are null", async () => {
  await store.create("a", {});
  const empty = await store.read("a");
  expect(empty["agent.yaml"]).toEqual({ content: null, hash: null });
  const r = await store.write("a", {
    "agent.yaml": { content: "harness: claude\nruntime: docker\n", baseHash: null },
    "AGENTS.md": { content: "# A\n", baseHash: null },
  });
  expect(r["agent.yaml"]).toEqual({
    content: "harness: claude\nruntime: docker\n",
    hash: sha("harness: claude\nruntime: docker\n"),
  });
  expect(r["settings.json"]).toEqual({ content: null, hash: null });
  expect(readFileSync(path.join(dir("a"), "AGENTS.md"), "utf8")).toBe("# A\n");
  expect(await store.read("a")).toEqual(r);
});

test("a stale baseHash throws 409 with the current copy and writes nothing", async () => {
  await store.create("a", {
    "agent.yaml": "harness: claude\nruntime: docker\n",
    "AGENTS.md": "one",
  });
  const err = await store
    .write("a", {
      "AGENTS.md": { content: "two", baseHash: sha("one") },
      "agent.yaml": { content: "harness: claude\nruntime: local\n", baseHash: sha("stale") },
    })
    .catch((e) => e);
  expect(err).toBeInstanceOf(ApiError);
  expect(err).toMatchObject({
    status: 409,
    code: "config_stale",
    message: "This configuration changed since you opened it. Reload to see the change.",
  });
  expect(readFileSync(path.join(dir("a"), "AGENTS.md"), "utf8")).toBe("one");
  expect(readFileSync(path.join(dir("a"), "agent.yaml"), "utf8")).toBe(
    "harness: claude\nruntime: docker\n",
  );
});

test("a link anywhere in the config folder fails read with WorkspaceError", async () => {
  await store.create("a", {});
  const secret = path.join(home, "secret");
  writeFileSync(secret, "x");
  symlinkSync(secret, path.join(dir("a"), "agent.yaml"));
  await expect(store.read("a")).rejects.toBeInstanceOf(WorkspaceError);
  rmSync(path.join(dir("a"), "agent.yaml"));
  const outside = mkdtempSync(path.join(tmpdir(), "out-"));
  rmSync(dir("a"), { recursive: true });
  symlinkSync(outside, dir("a"));
  await expect(store.read("a")).rejects.toBeInstanceOf(WorkspaceError);
});

test("write refuses a linked config/ or agent.yaml with WorkspaceError and leaves the target unchanged", async () => {
  await store.create("a", { "agent.yaml": "harness: claude\nruntime: docker\n" });
  const target = path.join(home, "target.yaml");
  writeFileSync(target, "keep\n");
  rmSync(path.join(dir("a"), "agent.yaml"));
  symlinkSync(target, path.join(dir("a"), "agent.yaml"));
  const change = {
    "agent.yaml": { content: "harness: claude\nruntime: local\n", baseHash: sha("keep\n") },
  };
  await expect(store.write("a", change)).rejects.toBeInstanceOf(WorkspaceError);
  expect(readFileSync(target, "utf8")).toBe("keep\n");

  const outside = mkdtempSync(path.join(tmpdir(), "out-"));
  writeFileSync(path.join(outside, "agent.yaml"), "keep\n");
  rmSync(dir("a"), { recursive: true });
  symlinkSync(outside, dir("a"));
  await expect(store.write("a", change)).rejects.toBeInstanceOf(WorkspaceError);
  expect(readFileSync(path.join(outside, "agent.yaml"), "utf8")).toBe("keep\n");

  // The agent's folder itself a link: its config/ is a real folder, outside agents/.
  mkdirSync(path.join(outside, "config"));
  writeFileSync(path.join(outside, "config", "agent.yaml"), "keep\n");
  rmSync(dir("a"));
  rmSync(path.dirname(dir("a")), { recursive: true });
  symlinkSync(outside, path.dirname(dir("a")));
  await expect(store.write("a", change)).rejects.toBeInstanceOf(WorkspaceError);
  expect(readFileSync(path.join(outside, "config", "agent.yaml"), "utf8")).toBe("keep\n");
  rmSync(outside, { recursive: true });
});

test("create refuses a linked config/ or agent folder and writes nothing through it", async () => {
  const outside = mkdtempSync(path.join(tmpdir(), "out-"));
  try {
    mkdirSync(path.dirname(dir("a")), { recursive: true });
    symlinkSync(outside, dir("a"));
    await expect(
      store.create("a", { "agent.yaml": "harness: claude\nruntime: local\n" }),
    ).rejects.toBeInstanceOf(FieldError);
    expect(existsSync(path.join(outside, "agent.yaml"))).toBe(false);

    // The agent's folder itself a link: config/ would land outside agents/.
    mkdirSync(path.join(home, "agents"), { recursive: true });
    symlinkSync(outside, path.join(home, "agents", "b"));
    await expect(
      store.create("b", { "agent.yaml": "harness: claude\nruntime: local\n" }),
    ).rejects.toBeInstanceOf(WorkspaceError);
    expect(existsSync(path.join(outside, "config", "agent.yaml"))).toBe(false);
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});

test("discard refuses a linked agent folder and removes nothing outside agents/", async () => {
  const outside = mkdtempSync(path.join(tmpdir(), "out-"));
  try {
    mkdirSync(path.join(outside, "config"), { recursive: true });
    writeFileSync(path.join(outside, "config", "agent.yaml"), "harness: claude\nruntime: local\n");
    mkdirSync(path.join(home, "agents"), { recursive: true });
    symlinkSync(outside, path.join(home, "agents", "b"));
    await expect(store.discard("b")).rejects.toBeInstanceOf(WorkspaceError);
    expect(existsSync(path.join(outside, "config", "agent.yaml"))).toBe(true);
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});

test("parsed returns issues for broken yaml, never throws", async () => {
  await store.create("a", { "agent.yaml": "runtime: [x" });
  const r = await store.parsed("a");
  expect(r).toMatchObject({ issues: [{ severity: "error", file: "agent.yaml" }] });
  await store.create("b", { "agent.yaml": "harness: claude\nruntime: docker\nbogus: 1\n" });
  expect(await store.parsed("b")).toMatchObject({ issues: [{ file: "agent.yaml" }] });
  await store.create("c", {});
  expect(await store.parsed("c")).toMatchObject({ issues: [{ file: "agent.yaml" }] });
  await store.create("d", {
    "agent.yaml": "harness: claude\nruntime: docker\n",
    "settings.json": '{"env":{}}',
  });
  expect(await store.parsed("d")).toMatchObject({ issues: [{ file: "settings.json" }] });
});

test("an unknown key in agent.yaml: a constant message, its path and line point at the key", async () => {
  await store.create("u", {
    "agent.yaml": "harness: claude\nruntime: docker\nchief_of_staff: true\n",
  });
  expect(await store.parsed("u")).toMatchObject({
    issues: [{ file: "agent.yaml", message: "Unknown field.", path: "chief_of_staff", line: 3 }],
  });
});

test.each([
  ["env", "env:\n  sk-proj-AbCdEf123: x\n"],
  ["secrets", "secrets:\n  sk-proj-AbCdEf123: GH\n"],
])("a token as a name in %s: the issue is at the map, never echoing it", async (map, yaml) => {
  await store.create("t", { "agent.yaml": `harness: claude\nruntime: docker\n${yaml}` });
  const r = await store.parsed("t");
  const issues = "issues" in r ? r.issues : [];
  expect(issues.length).toBeGreaterThan(0);
  expect(issues.every((i) => i.path === map)).toBe(true);
  expect(JSON.stringify(issues)).not.toContain("AbCdEf123");
});

test("storedRuntime reads agent.yaml alone, leniently: absent is docker; unreadable is null", () => {
  expect(storedRuntime("runtime: local\nbogus: 1\nmodel: 7\n")).toBe("local");
  expect(storedRuntime("credential: work\n")).toBe("docker");
  expect(storedRuntime("")).toBe("docker");
  expect(storedRuntime("runtime: [docker\n")).toBeNull();
  expect(storedRuntime("runtime: podman\n")).toBeNull();
  expect(storedRuntime("- a\n")).toBeNull();
  expect(storedRuntime(null)).toBeNull();
});

test("runtimeOf: the runtime of record, read from agent.yaml's runtime key alone; never a default", async () => {
  await store.create("ok", {
    "agent.yaml": "harness: claude\nruntime: local\n",
    "settings.json": "{bad",
  });
  expect(await store.runtimeOf("ok")).toBe("local");
  // A stray key or a bad field elsewhere doesn't matter: a start fails on those anyway.
  await store.create("stray", {
    "agent.yaml": "harness: claude\nruntime: docker\nbogus: 1\nmodel: 7\n",
  });
  expect(await store.runtimeOf("stray")).toBe("docker");
  await store.create("absent", { "agent.yaml": "credential: work\n" });
  expect(await store.runtimeOf("absent")).toBe("unknown");
  await store.create("empty", { "agent.yaml": "" });
  expect(await store.runtimeOf("empty")).toBe("unknown");
  await store.create("bad", { "agent.yaml": "runtime: podman\n" });
  expect(await store.runtimeOf("bad")).toBe("unknown");
  await store.create("syntax", { "agent.yaml": "runtime: [docker\n" });
  expect(await store.runtimeOf("syntax")).toBe("unknown");
  await store.create("missing", { "AGENTS.md": "x" });
  expect(await store.runtimeOf("missing")).toBe("unknown");
  // No config/ at all (a terminated agent whose folder is gone).
  expect(await store.runtimeOf("gone")).toBe("unknown");
  // Unreadable: a link is never followed.
  await store.create("link", {});
  const target = path.join(home, "elsewhere.yaml");
  writeFileSync(target, "harness: claude\nruntime: local\n");
  symlinkSync(target, path.join(dir("link"), "agent.yaml"));
  expect(await store.runtimeOf("link")).toBe("unknown");
});

test("parsed returns yaml, doc and persona for a valid config", async () => {
  await store.create("a", {
    "agent.yaml": "harness: claude\nruntime: docker\nmodel: opus\n",
    "AGENTS.md": "# Persona\n",
    "settings.json": '{"permissions":{}}',
    "mcp.json": '{"mcpServers":{"x":{}}}',
  });
  const r = await store.parsed("a");
  if ("issues" in r) throw new Error(JSON.stringify(r.issues));
  expect(r.yaml).toMatchObject({ runtime: "docker", model: "opus" });
  expect(r.doc).toEqual({
    yaml: { harness: "claude", runtime: "docker", model: "opus" },
    settings: { permissions: {} },
    mcp: { mcpServers: { x: {} } },
  });
  expect(r.persona).toBe("# Persona\n");
  await store.create("b", { "agent.yaml": "harness: claude\nruntime: local\n" });
  const b = await store.parsed("b");
  if ("issues" in b) throw new Error("issues");
  expect(b.persona).toBeNull();
  expect(b.doc.settings).toEqual({});
  expect(b.doc.mcp).toEqual({ mcpServers: {} });
});

test("all lists every agent folder, an invalid one as yaml null", async () => {
  await store.create("good", { "agent.yaml": "harness: claude\nruntime: docker\n" });
  await store.create("bad", { "agent.yaml": "runtime: [x" });
  const all = await store.all();
  expect(all.map((a) => a.ref).sort()).toEqual(["bad", "good"]);
  expect(all.find((a) => a.ref === "bad")?.yaml).toBeNull();
  expect(all.find((a) => a.ref === "good")?.yaml).toMatchObject({ runtime: "docker" });
  expect(
    await new AgentConfigStore({
      factoryHome: path.join(home, "none"),
      lock: new KeyedMutex(),
    }).all(),
  ).toEqual([]);
});

test("create claims the folder (folder_exists) and copies skills without following links", async () => {
  const src = mkdtempSync(path.join(tmpdir(), "skills-"));
  mkdirSync(path.join(src, "s1/sub"), { recursive: true });
  writeFileSync(path.join(src, "s1/SKILL.md"), "skill");
  writeFileSync(path.join(src, "s1/sub/x.txt"), "x");
  writeFileSync(path.join(home, "secret"), "PRIVATE");
  symlinkSync(path.join(home, "secret"), path.join(src, "s1/link"));
  await store.create("a", { "AGENTS.md": "p" }, src);
  expect(readFileSync(path.join(dir("a"), "skills/s1/SKILL.md"), "utf8")).toBe("skill");
  expect(readFileSync(path.join(dir("a"), "skills/s1/sub/x.txt"), "utf8")).toBe("x");
  expect(existsSync(path.join(dir("a"), "skills/s1/link"))).toBe(false);
  const err = await store.create("a", {}).catch((e) => e);
  expect(err).toBeInstanceOf(FieldError);
  expect(err).toMatchObject({ status: 409, code: "folder_exists" });
});

const files = (over: Partial<Record<string, string>>) =>
  Object.fromEntries(
    ["agent.yaml", "AGENTS.md", "settings.json", "mcp.json", "codex.toml"].map((f) => [
      f,
      { content: over[f] ?? null },
    ]),
  ) as Parameters<AgentConfigStore["parse"]>[0];
const CODEX_YAML = "harness: codex\nruntime: docker\n";

test("a Codex config: codex.toml is the harness-owned file, read into the doc's settings", () => {
  const r = store.parse(
    files({
      "agent.yaml": CODEX_YAML,
      "codex.toml": 'web_search = "disabled"\nforbidden_commands = [["git", "push"]]\n',
    }),
  );
  expect("doc" in r && r.doc.settings).toEqual({
    web_search: "disabled",
    forbidden_commands: [["git", "push"]],
  });
});

test("a Codex config refuses settings.json; a Claude config refuses codex.toml", () => {
  expect(store.parse(files({ "agent.yaml": CODEX_YAML, "settings.json": "{}" }))).toEqual({
    issues: [
      {
        severity: "error",
        file: "settings.json",
        message: "Codex agents don't use settings.json. Their permissions are in codex.toml.",
      },
    ],
  });
  expect(
    store.parse(files({ "agent.yaml": "harness: claude\nruntime: docker\n", "codex.toml": "" })),
  ).toEqual({
    issues: [
      {
        severity: "error",
        file: "codex.toml",
        message: "Claude Code agents don't use codex.toml. Their permissions are in settings.json.",
      },
    ],
  });
});

test("codex.toml: a TOML error, and a key Codex settings don't take, are issues on codex.toml", () => {
  const bad = store.parse(files({ "agent.yaml": CODEX_YAML, "codex.toml": "web_search = " }));
  expect("issues" in bad && bad.issues.map((i) => i.file)).toEqual(["codex.toml"]);
  const unknown = store.parse(
    files({ "agent.yaml": CODEX_YAML, "codex.toml": 'sandbox_mode = "read-only"\n' }),
  );
  expect("issues" in unknown && unknown.issues).toEqual([
    expect.objectContaining({
      file: "codex.toml",
      path: "sandbox_mode",
      message: "Unknown field.",
    }),
  ]);
});

test("the config files include codex.toml", async () => {
  await store.create("a", { "codex.toml": 'web_search = "live"\n' });
  expect((await store.read("a"))["codex.toml"]?.content).toBe('web_search = "live"\n');
});
