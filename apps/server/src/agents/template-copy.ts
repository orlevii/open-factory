import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import type { AgentConfigFile } from "@open-factory/shared";
import { parseDocument } from "yaml";
import { ApiError } from "../errors.ts";
import { readAvatar } from "../templates/avatar.ts";
import type { TemplateIndex } from "../templates/template-index.ts";

type Template = Awaited<ReturnType<TemplateIndex["loadValid"]>>;

/** The template.yaml keys an agent.yaml doesn't take: identity is the database's, bundled skills are always on. */
const NOT_COPIED = ["name", "display_name", "description", "local_skills"];

/** What a create or a spawn copies from a template into the agent's `config/` (spec §8.1), read once. */
export type TemplateCopy = {
  /** template.yaml as written (comments kept); `agentYamlText` turns it into agent.yaml. */
  templateYaml: string;
  persona: string | null;
  settings: string | null;
  mcp: string | null;
  /** The template's `skills/` folder, when it has one and `local_skills` isn't false. */
  skillsFrom?: string;
  avatar?: Buffer;
};

/** A template file's text, or null when absent; a link (or anything not a regular file) refuses the copy. */
async function templateFile(dir: string, file: string, template: string): Promise<string | null> {
  const abs = path.join(dir, file);
  const st = await lstat(abs).catch(() => null);
  if (!st) return null;
  if (!st.isFile())
    throw new ApiError(409, "template_invalid", `Template ${template} has a link at ${file}.`);
  return readFile(abs, "utf8");
}

/** Reads the template's files for a copy; `templatesDir` bounds the avatar's link check. */
export async function readTemplateCopy(
  tpl: Template,
  template: string,
  templatesDir: string,
): Promise<TemplateCopy> {
  const read = (f: string) => templateFile(tpl.dir, f, template);
  const skills = path.join(tpl.dir, "skills");
  const skillsFrom =
    tpl.config.localSkills && (await lstat(skills).catch(() => null)) ? skills : undefined;
  const avatar = (await readAvatar(tpl.dir, templatesDir))?.body;
  return {
    templateYaml: (await read("template.yaml")) ?? "",
    persona: await read("AGENTS.md"),
    settings: await read("settings.json"),
    mcp: await read("mcp.json"),
    ...(skillsFrom ? { skillsFrom } : {}),
    ...(avatar ? { avatar } : {}),
  };
}

/**
 * agent.yaml from template.yaml (spec §8.1): the identity keys removed (comments kept), the runtime resolved now, and
 * the given projects, credential and may_spawn. `drop` removes more keys: a spawned agent's copy has no `projects` or
 * `credential`, since both follow its spawner live (spec §9).
 */
export function agentYamlText(
  templateYaml: string,
  set: { runtime: string; projects?: string[]; credential?: string; maySpawn?: string[] },
  drop: string[] = [],
): string {
  const doc = parseDocument(templateYaml);
  for (const key of [...NOT_COPIED, ...drop]) doc.delete(key);
  doc.set("runtime", set.runtime);
  if (set.projects) doc.set("projects", [...new Set(set.projects)]);
  if (set.credential) doc.set("credential", set.credential);
  if (set.maySpawn) doc.set("may_spawn", [...new Set(set.maySpawn)]);
  return doc.toString({ lineWidth: 0 });
}

/** The four config files of a copy, `agent.yaml` given. */
export const copyFiles = (
  copy: TemplateCopy,
  agentYaml: string,
): Record<AgentConfigFile, string | null> => ({
  "agent.yaml": agentYaml,
  "AGENTS.md": copy.persona,
  "settings.json": copy.settings,
  "mcp.json": copy.mcp,
});
