// biome-ignore-all lint/suspicious/noTemplateCurlyInString: MCP files reference secrets as ${NAME}.
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { emptyDoc, FACTORY_ENV_NAMES } from "@open-factory/shared";
import { expect, test } from "vitest";
import { hostOnlyLibrary, writeHostSkill } from "../test/library.ts";
import { type ValidationContext, validateEffective, validateTemplate } from "./validate.ts";

const claude = mkdtempSync(path.join(tmpdir(), "claude-"));
writeHostSkill(claude, "grilling");

const ctx: ValidationContext = {
  projects: new Set(["app"]),
  secrets: new Set(["GH_TOKEN"]),
  templates: new Set(["tech-lead", "dev"]),
  library: hostOnlyLibrary(claude, claude),
  localRuntimeAllowed: true,
};

function tpl(files: Record<string, string>, name = "tech-lead") {
  const root = mkdtempSync(path.join(tmpdir(), "tpl-"));
  const dir = path.join(root, name);
  for (const [f, c] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), c);
  }
  return dir;
}
const base = {
  "template.yaml": "name: tech-lead\ndisplay_name: Tech Lead\nruntime: local\n",
  "AGENTS.md": "# TL\n",
};

test("a clean template", async () => {
  const r = await validateTemplate(tpl(base), "tech-lead", ctx);
  expect(r.issues).toEqual([]);
  expect(r.config?.runtime).toBe("local");
  expect(r.tplSettings).toEqual({});
  expect(r.tplMcp).toEqual({ mcpServers: {} });
});

test.each([
  ["missing AGENTS.md", { "AGENTS.md": null }, /AGENTS\.md is missing/],
  ["yaml syntax", { "template.yaml": "name: [" }, /YAML/],
  // An unknown key is never echoed in the message (it could be a pasted value); its path carries it.
  [
    "schema",
    { "template.yaml": "name: tech-lead\ndisplay_name: X\nmodle: opus\n" },
    /^Unknown field\.$/,
  ],
  [
    "model that looks like a flag",
    {
      "template.yaml": "name: tech-lead\ndisplay_name: X\nmodel: --dangerously-skip-permissions\n",
    },
    /Can't start with a dash\./,
  ],
  [
    "name != folder",
    { "template.yaml": "name: other\ndisplay_name: X\n" },
    /doesn't match the folder/,
  ],
  [
    "a skill that hasn't been added",
    { "template.yaml": "name: tech-lead\ndisplay_name: X\nskills: [nope]\n" },
    /^Skill nope hasn't been added in Skills\.$/,
  ],
  [
    "a Library skill vs a template skill",
    {
      "template.yaml": "name: tech-lead\ndisplay_name: X\nskills: [grilling]\n",
      "skills/grilling/SKILL.md": "x",
    },
    /same name/,
  ],
  [
    "unknown project",
    { "template.yaml": "name: tech-lead\ndisplay_name: X\nprojects: [web]\n" },
    /Project web isn't registered/,
  ],
  [
    "bypass + local",
    {
      "template.yaml":
        "name: tech-lead\ndisplay_name: X\nruntime: local\npermission_mode: bypass\n",
    },
    /bypass/,
  ],
  [
    "env in settings.json",
    { "settings.json": '{"env":{"REGION":"eu"}}' },
    /^settings\.json can't hold "env": set environment in template\.yaml\.$/,
  ],
  [
    "factory env in secrets",
    { "template.yaml": "name: tech-lead\ndisplay_name: X\nsecrets: [OPEN_FACTORY_X]\n" },
    /reserved/,
  ],
  ["mcp without mcpServers", { "mcp.json": "{}" }, /mcpServers/],
  ["reserved mcp server", { "mcp.json": '{"mcpServers":{"factory":{}}}' }, /factory/],
  ["reserved files entry", { "files/CLAUDE.md": "x" }, /files\/CLAUDE\.md/],
])("error: %s", async (_n, files, re) => {
  const dir = tpl(
    Object.fromEntries(
      Object.entries({ ...base, ...files }).filter(([, v]) => v !== null),
    ) as Record<string, string>,
  );
  const issues = (await validateTemplate(dir, "tech-lead", ctx)).issues;
  expect(issues.filter((i) => i.severity === "error").map((i) => i.message)).toContainEqual(
    expect.stringMatching(re),
  );
});

test.each([
  [
    "undefined secret",
    { "template.yaml": "name: tech-lead\ndisplay_name: X\nsecrets: [NPM_TOKEN]\n" },
    /Secret NPM_TOKEN isn't set/,
  ],
  [
    "unresolved MCP reference",
    { "mcp.json": '{"mcpServers":{"gh":{"url":"u","headers":{"A":"Bearer ${NOPE}"}}}}' },
    /^NOPE isn't a secret or env var here\.$/,
  ],
])("warning: %s", async (_n, files, re) => {
  const issues = (await validateTemplate(tpl({ ...base, ...files }), "tech-lead", ctx)).issues;
  expect(issues.filter((i) => i.severity === "warning").map((i) => i.message)).toContainEqual(
    expect.stringMatching(re),
  );
  expect(issues.filter((i) => i.severity === "error")).toEqual([]);
});

test("schema issue carries the yaml line; json issue carries line and column", async () => {
  const r = await validateTemplate(
    tpl({ ...base, "template.yaml": "name: tech-lead\ndisplay_name: X\nskills:\n  - ..\n" }),
    "tech-lead",
    ctx,
  );
  expect(r.issues[0]).toMatchObject({ file: "template.yaml", line: 4 });
  const j = await validateTemplate(
    tpl({ ...base, "settings.json": '{\n "a": 1,\n}' }),
    "tech-lead",
    ctx,
  );
  expect(j.issues[0]).toMatchObject({ file: "settings.json", line: 3 });
});

test("an unknown key: the message stays constant, the path and line carry the key", async () => {
  const r = await validateTemplate(
    tpl({ ...base, "template.yaml": "name: tech-lead\ndisplay_name: X\nmodle: opus\n" }),
    "tech-lead",
    ctx,
  );
  expect(r.issues).toEqual([
    {
      severity: "error",
      file: "template.yaml",
      message: "Unknown field.",
      path: "template.modle",
      line: 3,
    },
  ]);
});

test("override substitutes unsaved content for one file", async () => {
  const dir = tpl(base);
  const r = await validateTemplate(dir, "tech-lead", ctx, {
    "template.yaml": "name: tech-lead\ndisplay_name: X\nprojects: [web]\n",
  });
  expect(r.issues.map((i) => i.message)).toContainEqual(expect.stringMatching(/web/));
});

const issuesOf = async (files: Record<string, string>) =>
  (await validateTemplate(tpl({ ...base, ...files }), "tech-lead", ctx)).issues;
const _messages = (issues: { message: string }[]) => issues.map((i) => i.message);

test("plugin keys a human wrote in settings.json are accepted as they are", async () => {
  const settings = JSON.stringify({
    enabledPlugins: { "p@m": true, "q@m": false },
    extraKnownMarketplaces: { m: { source: { source: "github", repo: "o/m" } } },
    syncClaudeAiPlugins: true,
  });
  expect(await issuesOf({ "settings.json": settings })).toEqual([]);
});

test("reserved files entries match case-insensitively", async () => {
  const r = await validateTemplate(tpl({ ...base, "files/claude.md": "x" }), "tech-lead", ctx);
  expect(r.issues.map((i) => i.message)).toContainEqual(expect.stringMatching(/files\/claude\.md/));
});

test("gate off: validator warns on runtime: local", async () => {
  const r = await validateTemplate(tpl(base), "tech-lead", { ...ctx, localRuntimeAllowed: false });
  expect(r.issues).toEqual([
    {
      severity: "warning",
      file: "template.yaml",
      message: "The local runtime is disabled on this factory.",
      line: 3,
      path: "template.runtime",
    },
  ]);
  const docker = tpl({
    ...base,
    "template.yaml": "name: tech-lead\ndisplay_name: Tech Lead\nruntime: docker\n",
  });
  expect(
    (await validateTemplate(docker, "tech-lead", { ...ctx, localRuntimeAllowed: false })).issues,
  ).toEqual([]);
});

test("a template image is any Docker reference: a bare local tag or a registry one", async () => {
  for (const image of ["smoke", "docker.io/library/ubuntu"]) {
    const yaml = `name: tech-lead\ndisplay_name: Tech Lead\nruntime: docker\nimage: ${image}\n`;
    const r = await validateTemplate(tpl({ ...base, "template.yaml": yaml }), "tech-lead", ctx);
    expect(r.issues).toEqual([]);
  }
});

test("a settings.json defaultMode is an error", async () => {
  const r = await validateTemplate(
    tpl({ ...base, "settings.json": '{"permissions":{"defaultMode":"dontAsk"}}' }),
    "tech-lead",
    ctx,
  );
  expect(r.issues).toEqual([
    expect.objectContaining({ severity: "error", path: "settings.permissions.defaultMode" }),
  ]);
});

test("an MCP reference to a secret or env var raises nothing", async () => {
  const files = {
    ...base,
    "template.yaml": "name: tech-lead\ndisplay_name: X\nsecrets: [GH_TOKEN]\nenv:\n  REGION: eu\n",
    "mcp.json":
      '{"mcpServers":{"gh":{"url":"u","headers":{"A":"Bearer ${GH_TOKEN}"},"env":{"R":"${REGION}"}}}}',
  };
  expect((await validateTemplate(tpl(files), "tech-lead", ctx)).issues).toEqual([]);
});

test("validateTemplate returns the parsed template.yaml object", async () => {
  const r = await validateTemplate(tpl(base), "tech-lead", ctx);
  expect(r.tplYaml).toEqual({ name: "tech-lead", display_name: "Tech Lead", runtime: "local" });
});

test("a symlinked skill folder is an error", async () => {
  const dir = tpl(base);
  const target = mkdtempSync(path.join(tmpdir(), "elsewhere-"));
  mkdirSync(path.join(dir, "skills"));
  symlinkSync(target, path.join(dir, "skills", "x"));
  const r = await validateTemplate(dir, "tech-lead", ctx);
  expect(r.issues).toEqual([
    expect.objectContaining({
      severity: "error",
      file: "skills",
      message: "skills/x must be a folder, not a link.",
    }),
  ]);
});

test("a symlinked skills folder is an error", async () => {
  const dir = tpl(base);
  symlinkSync(mkdtempSync(path.join(tmpdir(), "elsewhere-")), path.join(dir, "skills"));
  const r = await validateTemplate(dir, "tech-lead", ctx);
  expect(r.issues).toEqual([
    expect.objectContaining({
      severity: "error",
      file: "skills",
      message: "skills/ must be a folder, not a link.",
    }),
  ]);
});

test("real skill folders and dotfiles in skills/ are fine", async () => {
  const dir = tpl({ ...base, "skills/a/SKILL.md": "x", "skills/.DS_Store": "x" });
  expect((await validateTemplate(dir, "tech-lead", ctx)).issues).toEqual([]);
});

test("I2 §7.2: the real skill folders come back sorted, as the doc's local_skill_names", async () => {
  const dir = tpl({ ...base, "skills/zeta/SKILL.md": "x", "skills/alpha/SKILL.md": "x" });
  expect((await validateTemplate(dir, "tech-lead", ctx)).localSkillNames).toEqual([
    "alpha",
    "zeta",
  ]);
  expect((await validateTemplate(tpl(base), "tech-lead", ctx)).localSkillNames).toEqual([]);
});

test("local_skill_names is derived only: template.yaml can't set it, validateEffective accepts it in a doc", async () => {
  const r = await validateTemplate(
    tpl({ ...base, "template.yaml": `${base["template.yaml"]}local_skill_names: [x]\n` }),
    "tech-lead",
    ctx,
  );
  expect(r.issues.some((i) => i.severity === "error")).toBe(true);
  const ok = await validateTemplate(tpl(base), "tech-lead", ctx);
  // The semantic rules still run on a doc carrying the key (a strict parse failure would skip them silently).
  const doc = {
    yaml: { ...ok.tplYaml, skills: ["nope"], local_skill_names: ["x"] },
    settings: ok.tplSettings,
    mcp: ok.tplMcp,
  };
  expect(await validateEffective(doc, ctx)).toEqual([
    expect.objectContaining({ severity: "error", path: "template.skills.0" }),
  ]);
});

const baseDoc = () => ({
  ...emptyDoc(),
  yaml: { name: "dev", display_name: "Dev", runtime: "local" },
});

test("validateEffective roots paths at template., settings. and mcp.", () => {
  const doc = {
    yaml: { name: "dev", display_name: "Dev", projects: ["nope"] },
    settings: { permissions: { defaultMode: "x" } },
    mcp: { mcpServers: { factory: {} } },
  };
  return validateEffective(doc, ctx).then((issues) => {
    expect(issues.map((i) => i.path).sort()).toEqual([
      "mcp.mcpServers.factory",
      "settings.permissions.defaultMode",
      "template.projects.0",
    ]);
  });
});

test("a skill the Library lists but can't find in its folder is missing, whatever the reason", async () => {
  const library = {
    resolveSkill: async (name: string) =>
      name === "gone"
        ? { ok: false as const, reason: "missing" as const, detail: "Fetch again" }
        : { ok: false as const, reason: "not_added" as const },
  };
  const doc = { ...baseDoc(), yaml: { name: "dev", display_name: "Dev", skills: ["gone"] } };
  const issues = await validateEffective(doc, { ...ctx, library });
  expect(issues.map((i) => [i.path, i.message])).toEqual([
    ["template.skills.0", "Skill gone is missing from its folder."],
  ]);
});

test("a template skill with a Library skill's name is a collision, and only that", async () => {
  const dir = tpl({ ...base, "skills/grilling/SKILL.md": "x", "skills/mine/SKILL.md": "x" });
  const issues = await validateEffective(
    {
      ...baseDoc(),
      yaml: { name: "dev", display_name: "Dev", skills: ["grilling", "mine", "nope"] },
    },
    { ...ctx, templateDir: dir },
  );
  expect(issues.map((i) => [i.path, i.message])).toEqual([
    ["template.skills.0", "Skill grilling has the same name as a template skill in skills/."],
    ["template.skills.1", "Skill mine has the same name as a template skill in skills/."],
    ["template.skills.2", "Skill nope hasn't been added in Skills."],
  ]);
});

test("validateEffective never echoes an env name that fails the name rule", async () => {
  const bad = "OPEN_FACTORY_sk-ant-SECRET0123";
  const issues = await validateEffective(
    { ...baseDoc(), yaml: { ...baseDoc().yaml, env: { [bad]: "v" } } },
    ctx,
  );
  expect(issues).toEqual([expect.objectContaining({ severity: "error", path: "template.env" })]);
  expect(JSON.stringify(issues)).not.toContain("sk-ant");
});

// Claude Code's update switches are the factory's. No template can set them (a project's own settings `env` is refused
// at the start: workspace/agent-folders.test.ts runs every name in FACTORY_ENV_NAMES).
test.each(["DISABLE_AUTOUPDATER", "DISABLE_UPDATES"])(
  "%s is a factory env name no template can set",
  async (name) => {
    expect(FACTORY_ENV_NAMES).toContain(name);
    const template = await validateEffective(
      { ...baseDoc(), yaml: { ...baseDoc().yaml, env: { [name]: "1" } } },
      ctx,
    );
    expect(template).toEqual([
      expect.objectContaining({ severity: "error", message: `${name} is set by the factory.` }),
    ]);
  },
);

test("schema and name issues are rooted like the semantic ones", async () => {
  const r = await validateTemplate(
    tpl({ ...base, "template.yaml": "name: other\ndisplay_name: X\n" }),
    "tech-lead",
    ctx,
  );
  expect(r.issues.map((i) => i.path)).toEqual(["template.name"]);
  const z = await validateTemplate(
    tpl({ ...base, "template.yaml": "name: tech-lead\ndisplay_name: X\nmodle: o\n" }),
    "tech-lead",
    ctx,
  );
  expect(z.issues[0]?.path).toBe("template.modle");
});
