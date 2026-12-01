import { type Db, schema } from "@open-factory/db";
import type { AgentYaml, InheritedDefault } from "@open-factory/shared";
import { eq, isNull } from "drizzle-orm";
import type { AgentConfigStore } from "./config-store.ts";

/** A non-terminated agent with its parsed agent.yaml; `yaml` is null when the file is missing or invalid. */
export type ConfigAgent = {
  id: string;
  handle: string;
  kind: string;
  reportsTo: string;
  archived: boolean;
  yaml: AgentYaml | null;
};

/** One user of a value. A spawned agent carries its spawner's handle: the human fixes the persistent agent. */
export type ConfigUser = { id: string; handle: string; archived: boolean; spawnedBy?: string };

/**
 * "Uses credential `name`": the agent's own `credential:` is it, or it sets none and the factory default is it (spec
 * §7.1; the default counts as in use, ADR 0010).
 */
export const usesCredential =
  (name: string, defaultCredential: string | undefined) =>
  (y: AgentYaml): boolean =>
    y.credential === name || (!y.credential && defaultCredential === name);

const byHandle = (a: { handle: string }, b: { handle: string }) => a.handle.localeCompare(b.handle);

/**
 * Who uses what, read from the agents' config files (spec §14): every non-terminated agent, archived included and
 * marked, so unarchiving never meets a dangling reference. An agent whose agent.yaml doesn't parse uses nothing.
 */
export class ConfigReadModel {
  constructor(private readonly d: { db: Db; configs: Pick<AgentConfigStore, "all"> }) {}

  async agents(): Promise<ConfigAgent[]> {
    const rows = await this.d.db
      .select({
        id: schema.agents.id,
        handle: schema.principals.handle,
        ref: schema.principals.ref,
        kind: schema.agents.kind,
        reportsTo: schema.agents.reportsTo,
        archivedAt: schema.agents.archivedAt,
      })
      .from(schema.agents)
      .innerJoin(schema.principals, eq(schema.principals.id, schema.agents.id))
      .where(isNull(schema.agents.terminatedAt));
    const yamls = new Map((await this.d.configs.all()).map((c) => [c.ref, c.yaml]));
    return rows.map((r) => ({
      id: r.id,
      handle: r.handle,
      kind: r.kind,
      reportsTo: r.reportsTo,
      archived: r.archivedAt !== null,
      yaml: yamls.get(r.ref) ?? null,
    }));
  }

  /**
   * The persistent agents whose agent.yaml satisfies `pred`, plus their live spawned children: a spawned agent's
   * credential and projects follow its spawner (spec §9), so its own file is never asked. Sorted by handle.
   */
  async agentsUsing(pred: (yaml: AgentYaml) => boolean): Promise<ConfigUser[]> {
    const all = await this.agents();
    const users = all.filter((a) => a.kind !== "ephemeral" && a.yaml && pred(a.yaml));
    const byId = new Map(users.map((u) => [u.id, u.handle]));
    const children = all.filter((a) => a.kind === "ephemeral" && byId.has(a.reportsTo));
    return [
      ...users.map((u) => ({ id: u.id, handle: u.handle, archived: u.archived })),
      ...children.map((c) => ({
        id: c.id,
        handle: c.handle,
        archived: c.archived,
        spawnedBy: byId.get(c.reportsTo) as string,
      })),
    ].sort(byHandle);
  }

  /**
   * Who inherits each restarting factory default (spec §13.2): the agents whose own agent.yaml sets none, as
   * `ConfigChanges.defaultsChanged` resolves them (source "factory"). A spawned agent's model, effort and image are its
   * own file's; its credential follows its spawner (`agentsUsing`). A spawned agent whose spawner is unreadable can't
   * resolve, so it inherits nothing. Archived agents are listed and marked; the restart count leaves them out.
   */
  async inheritors(): Promise<Record<InheritedDefault, ConfigUser[]>> {
    const all = await this.agents();
    const readable = new Set(all.filter((a) => a.kind !== "ephemeral" && a.yaml).map((a) => a.id));
    const resolvable = all.filter(
      (a) => a.yaml && (a.kind !== "ephemeral" || readable.has(a.reportsTo)),
    );
    const own = (k: Exclude<InheritedDefault, "credential">) =>
      resolvable
        .filter((a) => a.yaml?.[k] === undefined)
        .map((a) => ({ id: a.id, handle: a.handle, archived: a.archived }))
        .sort(byHandle);
    return {
      model: own("model"),
      effort: own("effort"),
      image: own("image"),
      credential: await this.agentsUsing((y) => !y.credential),
    };
  }

  /** Every agent whose own agent.yaml satisfies `pred`, spawned ones included (a spawned agent's secrets are its file's). */
  async agentsListing(pred: (yaml: AgentYaml) => boolean): Promise<ConfigUser[]> {
    return (await this.agents())
      .filter((a) => a.yaml && pred(a.yaml))
      .map((a) => ({ id: a.id, handle: a.handle, archived: a.archived }))
      .sort(byHandle);
  }
}
