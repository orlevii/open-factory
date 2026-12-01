import { type Db, schema } from "@open-factory/db";
import { inArray } from "drizzle-orm";

export type RuntimeName = "docker" | "local";

/**
 * A profile's runtime: the one it names, else the factory default (spec §7.1). Null when it names something that
 * isn't a runtime. The one rule spawn, create and the agent policy share, so the policy judges the runtime a spawn gets.
 */
export function resolveProfileRuntime(
  named: unknown,
  factoryDefault: RuntimeName,
): RuntimeName | null {
  if (named === undefined || named === null) return factoryDefault;
  return named === "docker" || named === "local" ? named : null;
}

/** What the agent policy and the local-runtime rule read from the database (spec §6.1, §6.2 rule 7). */
export class PolicyInputs {
  constructor(
    private readonly d: {
      db: Db;
      /** The factory default runtime: a profile that names none runs on it (spec §7.1). */
      defaultRuntime: () => RuntimeName;
    },
  ) {}

  /** The runtime a profile naming `named` spawns on (`resolveProfileRuntime`); local when unresolvable (fails closed). */
  runtimeOf(named: unknown): RuntimeName {
    return resolveProfileRuntime(named, this.d.defaultRuntime()) ?? "local";
  }

  /**
   * Each name's runtime from the `profiles` index (resolved as a spawn would: `resolveProfileRuntime`), in order. A
   * name that isn't a valid profile, or has no resolvable runtime, counts as local: the policy fails closed. A database
   * read only, so it never takes a profile lock.
   */
  async profileRuntimes(names: string[]): Promise<string[]> {
    if (names.length === 0) return [];
    const found = await this.d.db
      .select({
        name: schema.profiles.name,
        config: schema.profiles.config,
        valid: schema.profiles.valid,
      })
      .from(schema.profiles)
      .where(inArray(schema.profiles.name, names));
    const factoryDefault = this.d.defaultRuntime();
    const runtimeOf = new Map(
      found.map((r) => [
        r.name,
        (r.valid && r.config && resolveProfileRuntime(r.config.runtime, factoryDefault)) || "local",
      ]),
    );
    return names.map((n) => runtimeOf.get(n) ?? "local");
  }
}
