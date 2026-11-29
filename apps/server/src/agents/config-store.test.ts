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
    "agent.yaml": { content: "runtime: docker\n", baseHash: null },
    "AGENTS.md": { content: "# A\n", baseHash: null },
  });
  expect(r["agent.yaml"]).toEqual({ content: "runtime: docker\n", hash: sha("runtime: docker\n") });
  expect(r["settings.json"]).toEqual({ content: null, hash: null });
  expect(readFileSync(path.join(dir("a"), "AGENTS.md"), "utf8")).toBe("# A\n");
  expect(await store.read("a")).toEqual(r);
});

test("a stale baseHash throws 409 with the current copy and writes nothing", async () => {
  await store.create("a", { "agent.yaml": "runtime: docker\n", "AGENTS.md": "one" });
  const err = await store
    .write("a", {
      "AGENTS.md": { content: "two", baseHash: sha("one") },
      "agent.yaml": { content: "runtime: local\n", baseHash: sha("stale") },
    })
    .catch((e) => e);
  expect(err).toBeInstanceOf(ApiError);
  expect(err).toMatchObject({
    status: 409,
    code: "config_stale",
    message: "This configuration changed since you opened it. Reload to see the change.",
  });
  expect(readFileSync(path.join(dir("a"), "AGENTS.md"), "utf8")).toBe("one");
  expect(readFileSync(path.join(dir("a"), "agent.yaml"), "utf8")).toBe("runtime: docker\n");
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

test("parsed returns issues for broken yaml, never throws", async () => {
  await store.create("a", { "agent.yaml": "runtime: [x" });
  const r = await store.parsed("a");
  expect(r).toMatchObject({ issues: [{ severity: "error", file: "agent.yaml" }] });
  await store.create("b", { "agent.yaml": "runtime: docker\nbogus: 1\n" });
  expect(await store.parsed("b")).toMatchObject({ issues: [{ file: "agent.yaml" }] });
  await store.create("c", {});
  expect(await store.parsed("c")).toMatchObject({ issues: [{ file: "agent.yaml" }] });
  await store.create("d", { "agent.yaml": "runtime: docker\n", "settings.json": '{"env":{}}' });
  expect(await store.parsed("d")).toMatchObject({ issues: [{ file: "settings.json" }] });
});

test("an unknown key in agent.yaml: a constant message, its path and line point at the key", async () => {
  await store.create("u", { "agent.yaml": "runtime: docker\nmanage_org: true\n" });
  expect(await store.parsed("u")).toMatchObject({
    issues: [{ file: "agent.yaml", message: "Unknown field.", path: "manage_org", line: 2 }],
  });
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
  await store.create("ok", { "agent.yaml": "runtime: local\n", "settings.json": "{bad" });
  expect(await store.runtimeOf("ok")).toBe("local");
  // A stray key or a bad field elsewhere doesn't matter: a start fails on those anyway.
  await store.create("stray", { "agent.yaml": "runtime: docker\nbogus: 1\nmodel: 7\n" });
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
  writeFileSync(target, "runtime: local\n");
  symlinkSync(target, path.join(dir("link"), "agent.yaml"));
  expect(await store.runtimeOf("link")).toBe("unknown");
});

test("parsed returns yaml, doc and persona for a valid config", async () => {
  await store.create("a", {
    "agent.yaml": "runtime: docker\nmodel: opus\n",
    "AGENTS.md": "# Persona\n",
    "settings.json": '{"permissions":{}}',
    "mcp.json": '{"mcpServers":{"x":{}}}',
  });
  const r = await store.parsed("a");
  if ("issues" in r) throw new Error(JSON.stringify(r.issues));
  expect(r.yaml).toMatchObject({ runtime: "docker", model: "opus" });
  expect(r.doc).toEqual({
    yaml: { runtime: "docker", model: "opus" },
    settings: { permissions: {} },
    mcp: { mcpServers: { x: {} } },
  });
  expect(r.persona).toBe("# Persona\n");
  await store.create("b", { "agent.yaml": "runtime: local\n" });
  const b = await store.parsed("b");
  if ("issues" in b) throw new Error("issues");
  expect(b.persona).toBeNull();
  expect(b.doc.settings).toEqual({});
  expect(b.doc.mcp).toEqual({ mcpServers: {} });
});

test("all lists every agent folder, an invalid one as yaml null", async () => {
  await store.create("good", { "agent.yaml": "runtime: docker\n" });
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
