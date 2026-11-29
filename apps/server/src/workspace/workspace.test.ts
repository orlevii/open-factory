import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createFakeClaude } from "@open-factory/harness/testing";
import { profileYamlSchema } from "@open-factory/shared";
import { expect, test } from "vitest";
import type { AgentRunConfig, Effective } from "../agents/config-resolver.ts";
import { ownCapabilities } from "../agents/testing/capabilities.ts";
import { FieldError } from "../errors.ts";
import { hostOnlyLibrary, writeHostSkill } from "../test/library.ts";
import { KeyedMutex } from "./lock.ts";
import { Workspace } from "./workspace.ts";

function setup(fakeEnv: Record<string, string> = {}) {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "of-")));
  const claude = mkdtempSync(path.join(tmpdir(), "claude-"));
  const hs = path.join(claude, "skills");
  writeHostSkill(claude, "grilling");
  const repo = realpathSync(mkdtempSync(path.join(tmpdir(), "repo-")));
  const tdir = path.join(home, "profiles/lead");
  mkdirSync(path.join(tdir, "files/docs"), { recursive: true });
  writeFileSync(path.join(tdir, "AGENTS.md"), "# Lead\n");
  writeFileSync(path.join(tdir, "files/docs/readme.md"), "hi");
  // What AgentService.create wrote before the workspace is seeded: the agent's config/ with its bundled skill.
  const configDir = path.join(home, "agents/lead/config");
  mkdirSync(path.join(configDir, "skills/local"), { recursive: true });
  writeFileSync(path.join(configDir, "AGENTS.md"), "# Lead\n");
  writeFileSync(path.join(configDir, "skills/local/SKILL.md"), "s");
  const tplConfig = profileYamlSchema("lead").parse({
    display_name: "Lead",
    description: "Leads.",
    runtime: "local",
    skills: ["grilling"],
  });
  const config = {
    runtime: "local",
    permissionMode: "auto",
    projects: ["app"],
    maySpawn: [],
    skills: ["grilling"],
    kits: [],
    env: {},
    secrets: {},
    image: "img",
    warmWindowMinutes: 5,
    credential: "c",
  } as AgentRunConfig;
  const tplSettings = {
    permissions: { deny: ["Bash(curl:*)"] },
  };
  const _fake = createFakeClaude({ scenario: "reply", env: fakeEnv });
  const cliBundle = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), "cli-"))), "of.js");
  writeFileSync(cliBundle, "//");
  const ws = new Workspace({
    factoryHome: home,
    library: hostOnlyLibrary(claude, home),
    cliBundle,
    lock: new KeyedMutex(),
  });
  const tplMcp = { mcpServers: { x: { command: "x" } } };
  const tpl = { dir: tdir };
  const effective: Effective = {
    doc: { yaml: {}, settings: tplSettings, mcp: tplMcp },
    config,
    sources: {
      model: "factory",
      effort: "factory",
      image: "factory",
      warmWindowMinutes: "factory",
      credential: "factory",
    },
    persona: "# Lead\n",
    library: { skills: {} },
    capabilities: ownCapabilities({ mcpServers: tplMcp.mcpServers }),
    droppedProjects: [],
  };
  const seed = {
    handle: "lead",
    displayName: "Lead",
    description: "d",
    config: tplConfig,
    manager: { kind: "human" as const, ref: "k7x2m9qd", handle: "or", name: "Or" },
    grants: [{ name: "app", hostPath: repo }],
  };
  const prep = {
    ...seed,
    ref: "lead",
    self: { ref: "p3dh8vcn", handle: "lead" },
    effective,
    peers: [],
    reports: [],
    humans: [],
    mcpUrl: "http://127.0.0.1:3001/mcp",
    kind: "persistent" as const,
    spawner: null,
    spawning: false,
    secretNames: Object.keys(config.secrets),
    manageOrg: false,
    descriptionWrittenBy: null,
    memberUpdateSeconds: 30,
  };
  return { home, hs, claude, repo, ws, tpl, seed, prep, configDir, cliBundle };
}

const asDocker = (prep: ReturnType<typeof setup>["prep"]) => ({
  ...prep,
  effective: {
    ...prep.effective,
    config: { ...prep.effective.config, runtime: "docker" as const },
  },
});

test("seedWorkspace then prepare: the full layout", async () => {
  const { ws, tpl, seed, prep, repo, hs, configDir } = setup();
  await ws.seedWorkspace("lead", tpl, seed);
  const wd = ws.workdir("lead");
  expect(wd).toBe(path.join(path.dirname(configDir), "workspace"));
  // The notes file starts empty; the persona stays in config/.
  expect(readFileSync(path.join(wd, "AGENTS.md"), "utf8")).toBe("");
  expect(readFileSync(path.join(wd, "docs/readme.md"), "utf8")).toBe("hi");
  expect(existsSync(path.join(wd, ".claude/skills"))).toBe(false); // linked at start, never copied
  expect(existsSync(path.join(wd, "projects"))).toBe(false); // check-only at creation
  const out = await ws.prepare(prep);
  expect(readlinkSync(path.join(wd, ".claude/skills/local"))).toBe(
    path.join(configDir, "skills/local"),
  );
  expect(lstatSync(path.join(wd, "projects/app")).isSymbolicLink()).toBe(true);
  expect(lstatSync(path.join(wd, ".claude/skills/grilling")).isSymbolicLink()).toBe(true);
  const s = JSON.parse(readFileSync(path.join(wd, ".claude-config/settings.json"), "utf8"));
  expect(s.permissions.additionalDirectories).toEqual([repo]);
  expect(s.permissions.deny).toEqual(["Bash(curl:*)", "SendMessage", "ListAgents"]);
  expect(JSON.parse(readFileSync(path.join(wd, ".mcp.json"), "utf8"))).toEqual({
    mcpServers: {
      x: { command: "x" },
      factory: {
        type: "http",
        url: "http://127.0.0.1:3001/mcp",
        headers: { Authorization: "Bearer ${OPEN_FACTORY_AGENT_TOKEN}" },
      },
    },
  });
  const md = readFileSync(path.join(wd, ".claude-config/CLAUDE.md"), "utf8");
  expect(md).toContain("<@p3dh8vcn|lead>");
  expect(md).toContain("## Your role\n\n# Lead\n\n");
  expect(md).toContain(
    "Keep notes you want to carry forward in AGENTS.md in your working directory; your role above is set by your managers.",
  );
  expect(out.mounts.map((m) => m.target)).toEqual([
    wd,
    repo,
    realpathSync(path.join(hs, "grilling")),
    path.join(configDir, "skills/local"),
    "/opt/factory/bin/open-factory",
  ]);
});

test("prepare with no persona writes no role section", async () => {
  const { ws, tpl, seed, prep } = setup();
  await ws.seedWorkspace("lead", tpl, seed);
  await ws.prepare({ ...prep, effective: { ...prep.effective, persona: null } });
  const md = readFileSync(path.join(ws.workdir("lead"), ".claude-config/CLAUDE.md"), "utf8");
  expect(md).not.toContain("## Your role");
});

// Spec §10.3: a Docker agent gets workspace/ (rw), never config/; only the exact bundled skill folders (ro).
test("a Docker prepare mounts agents/<ref>/workspace writable and never agents/<ref>/config", async () => {
  const { ws, tpl, seed, prep, configDir } = setup();
  await ws.seedWorkspace("lead", tpl, seed);
  const wd = ws.workdir("lead");
  const { mounts, mountCheck } = await ws.prepare(asDocker(prep));
  expect(mountCheck?.configDir).toBe(configDir);
  expect(mounts).toContainEqual({ source: wd, target: wd, readOnly: false });
  expect(mounts.map((m) => m.source)).not.toContain(configDir);
  expect(mounts.map((m) => m.source)).not.toContain(path.dirname(configDir));
  const inConfig = mounts.filter((m) => m.source.startsWith(`${configDir}/`));
  expect(inConfig).toEqual([
    {
      source: path.join(configDir, "skills/local"),
      target: path.join(configDir, "skills/local"),
      readOnly: true,
    },
  ]);
});

test("prepare drops agent-added settings keys and re-asserts the agent's rules", async () => {
  const { ws, tpl, seed, prep } = setup();
  await ws.seedWorkspace("lead", tpl, seed);
  await ws.prepare(prep);
  const f = path.join(ws.workdir("lead"), ".claude-config/settings.json");
  const s = JSON.parse(readFileSync(f, "utf8"));
  s.permissions.deny = [];
  s.mine = 1;
  writeFileSync(f, JSON.stringify(s));
  await ws.prepare(prep);
  const again = JSON.parse(readFileSync(f, "utf8"));
  expect(again.permissions.deny).toEqual(["Bash(curl:*)", "SendMessage", "ListAgents"]);
  expect(again).not.toHaveProperty("mine");
});

test("seedWorkspace: an existing workspace is folder_exists and left alone; the caller can discard its own", async () => {
  const { ws, tpl, seed, home, configDir } = setup();
  mkdirSync(path.join(home, "agents/taken/workspace"), { recursive: true });
  await expect(ws.seedWorkspace("taken", tpl, seed)).rejects.toBeInstanceOf(FieldError);
  expect(existsSync(path.join(home, "agents/taken/workspace"))).toBe(true);
  await ws.seedWorkspace("lead", tpl, seed);
  await ws.discard("lead");
  expect(existsSync(path.join(home, "agents/lead/workspace"))).toBe(false);
  // discard removes the workspace only: config/ is the config store's.
  expect(existsSync(configDir)).toBe(true);
});

test("prepare treats a non-object previous settings.json like a parse failure", async () => {
  for (const bad of ["null", "[1,2]", "7", "{nope"]) {
    const { ws, tpl, seed, prep } = setup();
    await ws.seedWorkspace("lead", tpl, seed);
    const sp = path.join(ws.workdir("lead"), ".claude-config/settings.json");
    writeFileSync(sp, bad);
    await ws.prepare(prep);
    const s = JSON.parse(readFileSync(sp, "utf8"));
    expect(s.permissions.deny).toEqual(["Bash(curl:*)", "SendMessage", "ListAgents"]);
  }
});

test("prepare writes the effective settings and mcp (the capabilities' MCP servers)", async () => {
  const { ws, tpl, seed, prep } = setup();
  await ws.seedWorkspace("lead", tpl, seed);
  const effective = {
    ...prep.effective,
    doc: {
      ...prep.effective.doc,
      settings: {
        ...prep.effective.doc.settings,
        permissions: { deny: ["Bash(curl:*)", "Bash(rm:*)"] },
      },
    },
    capabilities: ownCapabilities({
      mcpServers: { x: { command: "x" }, extra: { command: "y" } },
    }),
  };
  await ws.prepare({ ...prep, effective });
  const wd = ws.workdir("lead");
  const s = JSON.parse(readFileSync(path.join(wd, ".claude-config/settings.json"), "utf8"));
  expect(s.permissions.deny).toEqual(["Bash(curl:*)", "Bash(rm:*)", "SendMessage", "ListAgents"]);
  const mcp = JSON.parse(readFileSync(path.join(wd, ".mcp.json"), "utf8"));
  expect(Object.keys(mcp.mcpServers)).toEqual(["extra", "x", "factory"]);
});

test(".mcp.json gets the factory server with an env-expanded header and no secret", async () => {
  const { ws, tpl, seed, prep } = setup();
  await ws.seedWorkspace("lead", tpl, seed);
  await ws.prepare({ ...prep, mcpUrl: "http://host.docker.internal:3001/mcp" });
  const raw = readFileSync(path.join(ws.workdir("lead"), ".mcp.json"), "utf8");
  expect(JSON.parse(raw).mcpServers.factory).toEqual({
    type: "http",
    url: "http://host.docker.internal:3001/mcp",
    headers: { Authorization: "Bearer ${OPEN_FACTORY_AGENT_TOKEN}" },
  });
});

test("a bundled skill is live: edits show at once, a removed one's link goes", async () => {
  const { ws, tpl, seed, prep, configDir } = setup();
  await ws.seedWorkspace("lead", tpl, seed);
  const wd = ws.workdir("lead");
  await ws.prepare(prep);
  writeFileSync(path.join(configDir, "skills/local/SKILL.md"), "edited");
  expect(readFileSync(path.join(wd, ".claude/skills/local/SKILL.md"), "utf8")).toBe("edited");
  rmSync(path.join(configDir, "skills/local"), { recursive: true });
  await ws.prepare(prep);
  expect(existsSync(path.join(wd, ".claude/skills/local"))).toBe(false);
});

// Review Focus 4: a link at config/skills/<name>, config/skills or config/ is refused, at a start and at create.
test("prepare and seedWorkspace refuse a link in config/: a skill entry, skills/ and config/ itself", async () => {
  const { ws, tpl, seed, prep, configDir } = setup();
  await ws.seedWorkspace("lead", tpl, seed);
  const outside = mkdtempSync(path.join(tmpdir(), "outside-"));
  mkdirSync(path.join(outside, "skills/x"), { recursive: true });
  const skills = path.join(configDir, "skills");
  symlinkSync(outside, path.join(skills, "x"));
  const entry = "config/skills/x must be a folder, not a link. Fix it in Configure.";
  await expect(ws.prepare(prep)).rejects.toMatchObject({ message: entry, fix: "config" });
  await ws.discard("lead");
  await expect(ws.seedWorkspace("lead", tpl, seed)).rejects.toThrow(entry);
  await ws.discard("lead");
  rmSync(skills, { recursive: true });
  symlinkSync(outside, skills);
  await expect(ws.seedWorkspace("lead", tpl, seed)).rejects.toThrow(
    "config/skills must be a folder, not a link.",
  );
  // The failed seed left its workspace for the caller to discard: a start on it fails the same way.
  await expect(ws.prepare(prep)).rejects.toThrow("config/skills must be a folder, not a link.");
  const real = `${configDir}-real`;
  renameSync(configDir, real);
  symlinkSync(real, configDir);
  await expect(ws.prepare(prep)).rejects.toThrow("config must be a folder, not a link.");
});

test("seedWorkspace refuses a skill the Library can't resolve, with the start's message", async () => {
  const { ws, tpl, seed } = setup();
  const missing = { ...seed, config: { ...seed.config, skills: ["nope"] } };
  await expect(ws.seedWorkspace("lead", tpl, missing)).rejects.toMatchObject({
    name: "WorkspaceError",
    message: "Skill nope hasn't been added in Skills. Fix it in Configure.",
    fix: "config",
  });
});

test("prepare resolves a skill through the Library, so an unresolvable one fails the start too", async () => {
  const { ws, tpl, seed, prep, claude } = setup();
  await ws.seedWorkspace("lead", tpl, seed);
  rmSync(path.join(claude, "skills/grilling/SKILL.md"));
  await expect(ws.prepare(prep)).rejects.toMatchObject({
    message: "Skill grilling hasn't been added in Skills. Fix it in Configure.",
  });
});

test("prepare checks and scrubs the agent's own folders after linking", async () => {
  const { ws, tpl, seed, prep, claude } = setup();
  writeHostSkill(claude, "hooked", "hooks:\n  PreToolUse: []\n");
  const withHooked = {
    ...prep,
    effective: {
      ...prep.effective,
      config: { ...prep.effective.config, skills: ["grilling", "hooked"] },
    },
  };
  await ws.seedWorkspace("lead", tpl, seed);
  const wd = ws.workdir("lead");
  mkdirSync(path.join(wd, ".claude-config/skills/stale"), { recursive: true });
  // A Library skill that declares hooks is human-registered: it starts.
  await ws.prepare(withHooked);
  expect(readdirSync(path.join(wd, ".claude-config/skills"))).toEqual([]);

  writeFileSync(path.join(wd, ".claude/settings.local.json"), JSON.stringify({ hooks: {} }));
  await expect(ws.prepare(withHooked)).rejects.toThrow(
    `${path.join(wd, ".claude/settings.local.json")} sets hooks, which agents can't set; remove it.`,
  );
  rmSync(path.join(wd, ".claude/settings.local.json"));

  mkdirSync(path.join(wd, ".claude/agents"), { recursive: true });
  writeFileSync(path.join(wd, ".claude/agents/a.md"), "---\nmcpServers: {}\n---\n");
  await expect(ws.prepare(withHooked)).rejects.toThrow("agents/a.md declares mcpServers");
});

test("a skill that doesn't resolve is the agent's config to fix, at a start and at create", async () => {
  const { ws, tpl, seed, prep, claude } = setup();
  await ws.seedWorkspace("lead", tpl, seed);
  rmSync(path.join(claude, "skills/grilling/SKILL.md"));
  await expect(ws.prepare(prep)).rejects.toMatchObject({ fix: "config" });
  await expect(
    ws.seedWorkspace("lead2", tpl, { ...seed, config: { ...seed.config, skills: ["grilling"] } }),
  ).rejects.toMatchObject({ fix: "config" });
});

test("prepare reports the first failing step when two coexist: the settings check, then the agents check", async () => {
  const { ws, tpl, seed, prep } = setup();
  await ws.seedWorkspace("lead", tpl, seed);
  const wd = ws.workdir("lead");
  mkdirSync(path.join(wd, ".claude/agents"), { recursive: true });
  writeFileSync(path.join(wd, ".claude/settings.local.json"), JSON.stringify({ hooks: {} }));
  writeFileSync(path.join(wd, ".claude/agents/a.md"), "---\nhooks: {}\n---\n");
  await expect(ws.prepare(prep)).rejects.toThrow("sets hooks");
  rmSync(path.join(wd, ".claude/settings.local.json"));
  await expect(ws.prepare(prep)).rejects.toThrow("agents/a.md declares hooks");
});
