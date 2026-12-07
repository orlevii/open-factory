import {
  type AgentYaml,
  type FormPickerFeed,
  type FormRequestView,
  matchExistingSecret,
  type SecretSummary,
  secretKeyFor,
} from "@open-factory/shared";

/**
 * Key → the env name `yaml`'s own `secrets:` map grants it as (what a form's grant writes, spec §9.6 step 3). When
 * several names map one key, the field's own name wins, else the first by name.
 */
function grantedAs(yaml: AgentYaml | null, fieldName: string): Record<string, string> {
  const out: Record<string, string> = {};
  const entries = Object.entries(yaml?.secrets ?? {}).sort(([a], [b]) => a.localeCompare(b));
  for (const [env, key] of entries) if (out[key] === undefined || env === fieldName) out[key] = env;
  return out;
}

/**
 * The picker feed (spec §9.4) for a request's fields. `secrets` is the addressee's secrets list (its used-by holds only
 * the agents the addressee can see, so another human's Chief of Staff is never counted); `usedBy` counts the live
 * ones, those a replaced value restarts. Each secret field is computed for its own receiver (`for`, else the
 * requester `requesterRef`), whose agent.yaml `yamlOf` reads. Only keys, display names, counts and env names leave
 * here: never a value, a length or a hint.
 */
export async function pickerFeed(
  fields: FormRequestView["fields"],
  requesterRef: string,
  secrets: SecretSummary[],
  yamlOf: (ref: string) => Promise<AgentYaml | null>,
): Promise<FormPickerFeed> {
  const options = secrets.map((s) => ({ key: s.key, displayName: s.displayName }));
  const keys = new Set(options.map((s) => s.key));
  const out: FormPickerFeed["fields"] = {};
  for (const f of fields) {
    if (f.type !== "secret") continue;
    const newValueKey = secretKeyFor(f.name);
    out[f.name] = {
      newValueKey,
      replaces: keys.has(newValueKey),
      preselect: matchExistingSecret(f, options),
      grantedAs: grantedAs(await yamlOf(f.for ?? requesterRef), f.name),
    };
  }
  return {
    secrets: secrets.map((s) => ({
      key: s.key,
      displayName: s.displayName,
      usedBy: s.usedBy.agents.filter((a) => !a.archived).length,
    })),
    fields: out,
  };
}
