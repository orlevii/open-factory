import { lstat, readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  CONFIG_MSG,
  type ConfigDoc,
  ENV_NAME,
  isFactoryEnvName,
  settingsEnvRefused,
  type TemplateConfig,
  type TemplateFile,
  type TemplateIssue,
  templateYamlSchema,
  yamlPart,
} from "@open-factory/shared";
import { LOCAL_RUNTIME_DISABLED } from "../config.ts";
import { FIELD_MSG } from "../field-messages.ts";
import { type LibraryIndex, skillProblem } from "../library/library-index.ts";
import { redactOutput } from "../redact.ts";
import { parseJson, parseYaml } from "./parse.ts";

export interface ValidationContext {
  projects: Set<string>;
  secrets: Set<string>;
  templates: Set<string>;
  /** Where every listed skill is resolved (spec §6.6). */
  library: Pick<LibraryIndex, "resolveSkill">;
  /** `config.allowLocalRuntime`: the one gate rule. */
  localRuntimeAllowed: boolean;
}

export interface EffectiveContext extends ValidationContext {
  /** The template folder, for the `skills/` link checks. */
  templateDir?: string;
}

const RESERVED_FILES = [
  "AGENTS.md",
  "CLAUDE.md",
  "CLAUDE.local.md",
  ".claude",
  ".claude-config",
  ".mcp.json",
  ".factory",
  "projects",
].map((n) => n.toLowerCase());

/** Unsaved content to validate in place of files on disk. */
export type Overrides = Partial<Record<TemplateFile, string>>;

async function read(dir: string, file: TemplateFile, overrides?: Overrides) {
  if (overrides?.[file] !== undefined) return overrides[file];
  try {
    return await readFile(path.join(dir, file), "utf8");
  } catch {
    return undefined;
  }
}

async function _isDir(p: string) {
  try {
    return (await stat(p)).isDirectory();
  } catch {
    return false;
  }
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const segment = (s: string): string | number => (/^\d+$/.test(s) ? Number(s) : s);

const FILE_OF = { template: "template.yaml", settings: "settings.json", mcp: "mcp.json" } as const;
type Root = keyof typeof FILE_OF;

const plainRefs = (v: string): string[] =>
  [...v.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map((m) => m[1] as string);

/** Names of the entries of `<dir>/skills`, and the errors for links and non-folders. */
async function localSkillNames(dir: string | undefined, issues: TemplateIssue[]) {
  const names = new Set<string>();
  if (!dir) return names;
  const root = path.join(dir, "skills");
  const link = (message: string) => issues.push({ severity: "error", file: "skills", message });
  const top = await lstat(root).catch(() => undefined);
  if (!top) return names;
  if (!top.isDirectory()) {
    link("skills/ must be a folder, not a link.");
    return names;
  }
  for (const name of await readdir(root).catch(() => [] as string[])) {
    if (name.startsWith(".")) continue;
    const st = await lstat(path.join(root, name)).catch(() => undefined);
    if (st?.isDirectory()) names.add(name);
    else link(`skills/${name} must be a folder, not a link.`);
  }
  return names;
}

/**
 * The semantic rules for a template's config document. Paths are rooted at `template.`, `settings.` or `mcp.`.
 * Messages never carry a value.
 */
export async function validateEffective(
  doc: ConfigDoc,
  ctx: EffectiveContext,
): Promise<TemplateIssue[]> {
  const issues: TemplateIssue[] = [];
  const add = (
    severity: TemplateIssue["severity"],
    root: Root,
    at: (string | number)[],
    message: string,
  ) =>
    // Some messages and paths carry a key the user wrote (an env var name) that matched its name
    // rule, so a pasted token can pass as one: redact token shapes rather than echo them.
    issues.push({
      severity,
      file: FILE_OF[root],
      message: redactOutput(message),
      path: redactOutput([root, ...at].join(".")),
    });

  // The derived `local_skill_names` isn't a template.yaml key (it can't be written there: the file parse refuses it).
  const parsed = templateYamlSchema.safeParse(yamlPart(doc.yaml));
  if (parsed.success) {
    const config = parsed.data;
    const t = (severity: TemplateIssue["severity"], at: (string | number)[], message: string) =>
      add(severity, "template", at, message);

    const localSkills = await localSkillNames(ctx.templateDir, issues);
    for (const [i, n] of config.skills.entries()) {
      // A name that is also a template skill is a collision whether or not the Library has it (spec §5.2).
      if (localSkills.has(n)) {
        t("error", ["skills", i], `Skill ${n} has the same name as a template skill in skills/.`);
        continue;
      }
      const found = await ctx.library.resolveSkill(n);
      if (!found.ok) t("error", ["skills", i], skillProblem(n, found));
    }
    for (const [i, p] of config.projects.entries())
      if (!ctx.projects.has(p))
        t(
          "error",
          ["projects", i],
          `Project ${p} isn't registered. Add it in Settings \u2192 Projects.`,
        );
    if (config.runtime === "local" && !ctx.localRuntimeAllowed)
      t("warning", ["runtime"], LOCAL_RUNTIME_DISABLED);
    if (config.permissionMode === "bypass" && config.runtime === "local")
      t("error", ["permission_mode"], "permission_mode: bypass needs runtime: docker.");

    // Factory-owned secret names never get here: secretNameSchema rejects them at the parse above.
    for (const [i, s] of config.secrets.entries())
      if (!ctx.secrets.has(s))
        t("warning", ["secrets", i], `Secret ${s} isn't set. Add it in Settings \u2192 Secrets.`);
  }

  const s = (message: string, at: (string | number)[], severity: TemplateIssue["severity"]) =>
    add(severity, "settings", at, message);
  if (isObj(doc.settings.permissions) && doc.settings.permissions.defaultMode !== undefined)
    s("permissions.defaultMode is set by the factory.", ["permissions", "defaultMode"], "error");
  // Env has one home, template.yaml's `env:` (spec §7.3).
  if (settingsEnvRefused(doc.settings))
    s('settings.json can\'t hold "env": set environment in template.yaml.', ["env"], "error");
  const env = isObj(doc.yaml.env) ? doc.yaml.env : {};
  for (const name of Object.keys(env)) {
    // A name that fails the name rule may be a pasted value: never echo it.
    if (!ENV_NAME.test(name)) add("error", "template", ["env"], CONFIG_MSG.envName);
    else if (isFactoryEnvName(name))
      add("error", "template", ["env", name], FIELD_MSG.factoryEnv(name));
  }

  const servers = doc.mcp.mcpServers;
  if (Object.hasOwn(servers, "factory"))
    add("error", "mcp", ["mcpServers", "factory"], 'The MCP server name "factory" is reserved.');
  const known = new Set<string>([
    ...(Array.isArray(doc.yaml.secrets) ? (doc.yaml.secrets as string[]) : []),
    ...Object.keys(env),
  ]);
  for (const [name, server] of Object.entries(servers)) {
    if (!isObj(server)) continue;
    for (const part of ["env", "headers"] as const) {
      const values = server[part];
      if (!isObj(values)) continue;
      for (const [key, v] of Object.entries(values))
        if (typeof v === "string")
          for (const ref of new Set(plainRefs(v)))
            if (!known.has(ref))
              add(
                "warning",
                "mcp",
                ["mcpServers", name, part, key],
                `${ref} isn't a secret or env var here.`,
              );
    }
  }
  return issues;
}

export async function validateTemplate(
  dir: string,
  folderName: string,
  ctx: EffectiveContext,
  overrides?: Overrides,
): Promise<{
  config?: TemplateConfig;
  issues: TemplateIssue[];
  tplYaml: Record<string, unknown>;
  /** I2 §7.2: the real folders under `skills/`, sorted (the doc's derived `local_skill_names`). */
  localSkillNames: string[];
  tplSettings: Record<string, unknown>;
  tplMcp: { mcpServers: Record<string, unknown> };
}> {
  const issues: TemplateIssue[] = [];
  const add = (i: TemplateIssue) => issues.push(i);
  const err = (file: TemplateIssue["file"], message: string, extra: Partial<TemplateIssue> = {}) =>
    add({ severity: "error", file, message, ...extra });

  let tplSettings: Record<string, unknown> = {};
  let tplMcp: { mcpServers: Record<string, unknown> } = { mcpServers: {} };
  let config: TemplateConfig | undefined;
  let tplYaml: Record<string, unknown> = {};

  const yamlText = await read(dir, "template.yaml", overrides);
  const agentsText = await read(dir, "AGENTS.md", overrides);
  const settingsText = await read(dir, "settings.json", overrides);
  const mcpText = await read(dir, "mcp.json", overrides);

  // template.yaml
  let lineOf: (p: (string | number)[]) => number | undefined = () => undefined;
  if (yamlText === undefined) err("template.yaml", "template.yaml is missing.");
  else {
    const y = parseYaml(yamlText);
    lineOf = y.lineOf;
    if (y.error)
      err("template.yaml", y.error.message, { line: y.error.line, column: y.error.column });
    else {
      const parsed = templateYamlSchema.safeParse(y.value ?? {});
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          if (issue.code === "unrecognized_keys") {
            for (const key of issue.keys) {
              const p = [...issue.path, key].map((s) => (typeof s === "symbol" ? String(s) : s));
              err("template.yaml", `Unknown field ${key}.`, {
                line: lineOf(p),
                path: ["template", ...p].join("."),
              });
            }
          } else {
            const p = issue.path.map((s) => (typeof s === "symbol" ? String(s) : s));
            err("template.yaml", `${p.join(".")}: ${issue.message}`, {
              line: lineOf(p),
              path: ["template", ...p].join("."),
            });
          }
        }
      } else config = parsed.data;
      if (isObj(y.value)) tplYaml = y.value;
    }
  }

  // AGENTS.md
  if (agentsText === undefined) err("AGENTS.md", "AGENTS.md is missing.");

  // settings.json
  if (settingsText !== undefined) {
    const s = parseJson(settingsText);
    if (s.error)
      err("settings.json", s.error.message, { line: s.error.line, column: s.error.column });
    else if (!isObj(s.value)) err("settings.json", "JSON: settings.json must be an object.");
    else tplSettings = s.value;
  }

  // mcp.json
  if (mcpText !== undefined) {
    const m = parseJson(mcpText);
    if (m.error) err("mcp.json", m.error.message, { line: m.error.line, column: m.error.column });
    else if (!isObj(m.value) || !isObj(m.value.mcpServers))
      err("mcp.json", 'mcp.json needs a top-level "mcpServers" object.');
    else {
      tplMcp = { ...m.value, mcpServers: m.value.mcpServers };
    }
  }

  // Semantic rules (validateEffective).
  if (config && config.name !== folderName)
    err("template.yaml", `name "${config.name}" doesn't match the folder name "${folderName}".`, {
      line: lineOf(["name"]),
      path: "template.name",
    });
  const effective = await validateEffective(
    { yaml: tplYaml, settings: tplSettings, mcp: tplMcp },
    { ...ctx, templateDir: dir },
  );
  for (const i of effective)
    add(
      i.file === "template.yaml" && i.path?.startsWith("template.")
        ? { ...i, line: lineOf(i.path.slice("template.".length).split(".").map(segment)) }
        : i,
    );

  for (const entry of await readdir(path.join(dir, "files")).catch(() => [] as string[]))
    if (RESERVED_FILES.includes(entry.toLowerCase()))
      err("files", `files/${entry} would overwrite a file the factory manages.`, {
        path: `files/${entry}`,
      });

  // Link and non-folder entries are reported by validateEffective above; here only the names.
  const localSkills = [...(await localSkillNames(dir, []))].sort();
  return {
    ...(config ? { config } : {}),
    issues,
    tplYaml,
    tplSettings,
    tplMcp,
    localSkillNames: localSkills,
  };
}
