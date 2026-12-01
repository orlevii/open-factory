import type { ConfigDoc } from "./config.ts";

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/** JSON with object keys sorted at every depth, so equal values give equal strings. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (isObj(v))
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`)
      .join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

export const emptyDoc = (): ConfigDoc => ({ yaml: {}, settings: {}, mcp: { mcpServers: {} } });

/**
 * I2 §7.2: the derived key under a doc's `template` holding the template's `skills/` folder names, so adding or
 * removing a folder moves the doc (its hash, its change lines). It never comes from or goes to template.yaml.
 */
export const LOCAL_SKILL_NAMES = "local_skill_names";

/** A doc's `template` part without the derived keys: what template.yaml holds, for a strict parse or a write. */
export function yamlPart(template: Record<string, unknown>): Record<string, unknown> {
  const { [LOCAL_SKILL_NAMES]: _derived, ...yaml } = template;
  return yaml;
}
