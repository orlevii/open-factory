import { type Db, schema } from "@open-factory/db";
import {
  type Actor,
  actorMention,
  type ConfigDoc,
  type ConfigSnapshot,
  capabilityChanges,
  describeChanges,
  describeDocChanges,
  type FactorySettingsValues,
  type Library,
  type RunSettingKey,
} from "@open-factory/shared";
import { and, asc, eq, isNull } from "drizzle-orm";
import { DEFAULT_KIT, type KitIndex } from "../kits/kit-index.ts";
import { type AgentRecord, agentRecords } from "../principals/principal-store.ts";
import type { RuntimeLog } from "./agent-runtime.ts";
import { type ConfigResolver, type Effective, effectiveProjects } from "./config-resolver.ts";
import type { AgentConfigStore } from "./config-store.ts";
import { AgentStartError } from "./errors.ts";
import type { EventBus } from "./event-bus.ts";
import type { EventStore } from "./event-store.ts";
import type { RunDefaults } from "./run-settings.ts";
import type { AgentRuntimes } from "./runtimes.ts";

const rec = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** A config to compare, with the capabilities it resolved to (its kits' projects are among them). */
type Compared = ConfigSnapshot & Pick<Effective, "capabilities">;

/**
 * What a spawner passes on to its children at their start (spec §9, S7 §6.3): its effective credential, its effective
 * projects (its own and its kits', `effectiveProjects`, never `doc.yaml.projects`) and its deny rules. A change to any
 * of them restarts its live children (spec §8.3), so a kit dropped or edited restarts them too. Secrets aren't
 * inherited: a spawned child's secrets are its own, from its profile.
 */
function inheritedPart(s: Compared): ConfigDoc {
  const d = s.doc;
  const auto = rec(d.settings.autoMode);
  return {
    yaml: { credential: d.yaml.credential, projects: [...effectiveProjects(s)].sort() },
    settings: {
      permissions: { deny: rec(d.settings.permissions).deny },
      autoMode: { soft_deny: auto.soft_deny, hard_deny: auto.hard_deny },
    },
    mcp: { mcpServers: {} },
  };
}

/**
 * The factory defaults whose change restarts the agents that inherit them (spec §8.3), with their agent.yaml key. The
 * warm window is left out: the runtimes already re-arm their timers on it (`settingsChanged`), so no restart is needed.
 * The default runtime isn't a run setting: it applies to new agents only.
 */
const RESTARTING_DEFAULTS = [
  ["model", "model"],
  ["effort", "effort"],
  ["image", "image"],
  ["credential", "credential"],
] as const satisfies readonly (readonly [RunSettingKey, string])[];

/** `e` as it resolved under `defaults` instead, for the given keys it inherits. */
function underDefaults(
  e: Effective,
  keys: readonly (typeof RESTARTING_DEFAULTS)[number][],
  defaults: RunDefaults,
): Compared {
  const yaml: Record<string, unknown> = { ...e.doc.yaml };
  for (const [key, yamlKey] of keys) {
    const v = defaults[key];
    if (v === undefined) delete yaml[yamlKey];
    else yaml[yamlKey] = v;
  }
  return {
    doc: { ...e.doc, yaml },
    library: e.library,
    persona: e.persona,
    capabilities: e.capabilities,
  };
}

type Applied = { changes: string[]; restartChecked: boolean; done: Promise<void> };

/** The agent reads the change path needs (a port, so the flow is testable without a database). */
export interface ConfigChangeAgents {
  /** A spawner's live spawned children's ids. */
  liveChildren(spawnerId: string): Promise<string[]>;
  /** Every agent that is neither archived nor terminated (persistent or spawned), by handle: what a library change checks. */
  allLive(): Promise<AgentRecord[]>;
  /**
   * The agent's effective config now: its row (and a spawned agent's spawner) read fresh, then the resolver. Undefined
   * when it can't be resolved (gone, an invalid config, no credential). The runtime calls it inside its job to decide a
   * restart. `kits` replaces the resolver's kit reads (`kitSaved` passes the index's lock-free `peekLayer`).
   */
  currentEffective(
    agentId: string,
    kits?: Pick<KitIndex, "layerOf">,
  ): Promise<Effective | undefined>;
  /** The `kits:` of the agent's own agent.yaml (a spawned agent's copied list); undefined when it can't be read. */
  kitsOf(agent: AgentRecord): Promise<string[] | undefined>;
}

export function dbConfigChangeAgents(
  db: Db,
  resolver: Pick<ConfigResolver, "effective">,
  configs: Pick<AgentConfigStore, "parsed">,
): ConfigChangeAgents {
  return {
    liveChildren: async (spawnerId) =>
      (
        await db
          .select({ id: schema.agents.id })
          .from(schema.agents)
          .where(
            and(
              eq(schema.agents.reportsTo, spawnerId),
              eq(schema.agents.kind, "ephemeral"),
              isNull(schema.agents.terminatedAt),
            ),
          )
          .orderBy(asc(schema.agents.id))
      ).map((r) => r.id),
    allLive: () =>
      agentRecords(db)
        .where(and(isNull(schema.agents.archivedAt), isNull(schema.agents.terminatedAt)))
        .orderBy(asc(schema.principals.handle)),
    kitsOf: async (agent) => {
      const parsed = await configs.parsed(agent.ref);
      return "issues" in parsed ? undefined : parsed.yaml.kits;
    },
    currentEffective: async (agentId, kits) => {
      const [row] = await agentRecords(db).where(eq(schema.agents.id, agentId));
      if (!row) return undefined;
      const [spawner] =
        row.kind === "ephemeral"
          ? await agentRecords(db).where(eq(schema.agents.id, row.reportsTo))
          : [];
      try {
        return await resolver.effective(row, spawner, kits ? { kits } : {});
      } catch (err) {
        if (err instanceof AgentStartError) return undefined;
        throw err;
      }
    },
  };
}

/**
 * Spec §8.3: the one path for config saves and Library changes. For one agent: the change lines (`describeChanges`,
 * secret-safe) go into a `config_changed` event and the passive notice, `nextImage` is refreshed, a running process is
 * asked to restart when idle if what it started with differs, and a spawner whose credential, projects or deny rules
 * changed restarts its live children. Everything on a runtime's queue is scheduled, never awaited by `configSaved`.
 */
export class ConfigChanges {
  constructor(
    private readonly d: {
      agents: ConfigChangeAgents;
      store: Pick<EventStore, "append" | "refOfAgent">;
      runtimes: Pick<
        AgentRuntimes,
        | "get"
        | "recordConfigNotice"
        | "recordReportNotice"
        | "requestRestart"
        | "setNextImage"
        | "imageRef"
        | "startedOf"
      >;
      bus: Pick<EventBus, "publishAll">;
      log: Pick<RuntimeLog, "error">;
      /** A kit's lock and its lock-free layer read, for `kitSaved`. */
      kits: Pick<KitIndex, "withLock" | "peekLayer">;
      /** What the Library resolves a merged doc to (spec §8.1), for both sides of a comparison. */
      resolver: Pick<ConfigResolver, "libraryOf">;
      /** A library change rescans the profiles, so their stored issues don't go stale (spec §8.2). */
      profiles: { scan(): Promise<unknown> };
      /** The run defaults a set of factory settings gives (`runDefaultsOf`), for both sides of a defaults change. */
      runDefaults: (s: FactorySettingsValues) => RunDefaults;
    },
  ) {}

  /**
   * An agent's config was saved through the factory (the caller wrote the files): `before` and `after` are its effective
   * configs (`before` null when the old files didn't resolve: there is no event or notice, only the restart check).
   * Returns once the event is written or queued; the notice and the restart are scheduled, never awaited.
   * `restartChecked` says a process was running, so a restart check was scheduled: it restarts only when its `started`
   * differs, decided later in the runtime's job. An archived agent gets the event alone: its next start reads
   * everything fresh.
   */
  async configSaved(
    agent: AgentRecord,
    actor: Actor,
    before: Effective | null,
    after: Effective,
    /** The caller asks for the agent's restart itself (`checkRestart`, or its own request): none is scheduled here. */
    opts: { deferRestart?: boolean } = {},
  ): Promise<{ changes: string[]; restartChecked: boolean }> {
    const { changes, restartChecked } = await this.apply(
      agent,
      actorMention(actor),
      before,
      after,
      actor,
      opts.deferRestart,
    );
    return { changes, restartChecked };
  }

  /**
   * What the Library resolves these skill names to right now. The caller of `libraryChanged` takes it before it mutates
   * the Library and passes it back as `before`, so an agent with no running process can still say what changed.
   */
  async captureLibrary(skills: string[]): Promise<Library> {
    return this.d.resolver.libraryOf(skills);
  }

  /**
   * The Library moved (spec §8.3): a GitHub update, an Undo that restores a name. Called
   * after the Library lock is released. The profiles are rescanned first, so a skill that went missing
   * shows as an issue. Then every non-archived, non-terminated agent that uses one of the names gets
   * `apply(agent, by, before, now)`: `before` is what its process started with when it runs, else its effective config
   * now with the changed names' refs replaced by `e.before` (captured by the caller before the mutation); `now` is a
   * fresh resolve. The event, the passive notice and, for a running agent, the restart check follow I2 §7.3.
   */
  async libraryChanged(e: { skills?: string[]; by: string; before?: Library }): Promise<void> {
    try {
      await this.d.profiles.scan();
    } catch (err) {
      this.d.log.error({ err }, "rescanning profiles after a library change failed");
    }
    const skills = new Set(e.skills);
    const uses = (l: Library) => Object.keys(l.skills).some((n) => skills.has(n));
    const pick = (
      now: Record<string, string>,
      was: Record<string, string> | undefined,
      names: Set<string>,
    ) =>
      Object.fromEntries(
        Object.entries(now).map(([n, ref]) => [n, names.has(n) ? (was?.[n] ?? ref) : ref]),
      );
    const done: Promise<void>[] = [];
    for (const agent of await this.d.agents.allLive()) {
      try {
        const started = this.d.runtimes.startedOf(agent.id);
        const now = await this.d.agents.currentEffective(agent.id);
        if (!now) continue;
        if (!uses(started ? started.library : now.library)) continue;
        const before: Compared = started
          ? { doc: started.doc, library: started.library, capabilities: started.capabilities }
          : {
              doc: now.doc,
              library: { skills: pick(now.library.skills, e.before?.skills, skills) },
              capabilities: now.capabilities,
            };
        const r = await this.apply(agent, e.by, before, now, null);
        done.push(r.done);
      } catch (err) {
        this.d.log.error({ err, agent: agent.handle }, "applying a library change failed");
      }
    }
    await Promise.all(done);
  }

  /**
   * Factory defaults changed (spec §8.3; called after the settings row and copy hold `after`). Every non-archived,
   * non-terminated agent that inherits a changed default (its resolved value's source is "factory") gets
   * `apply(agent, by, before, now)`: `now` is a fresh resolve, `before` is `now` with the inherited changed keys put
   * back to their old defaults. A spawned agent's credential source is its spawner's, so a spawner's live children
   * follow it. Returns once the events are written or queued; notices and restarts are scheduled, never awaited.
   */
  async defaultsChanged(
    before: FactorySettingsValues,
    after: FactorySettingsValues,
    by: Actor,
  ): Promise<void> {
    const was = this.d.runDefaults(before);
    const is = this.d.runDefaults(after);
    const changed = RESTARTING_DEFAULTS.filter(([k]) => was[k] !== is[k]);
    if (!changed.length) return;
    for (const agent of await this.d.agents.allLive()) {
      try {
        const now = await this.d.agents.currentEffective(agent.id);
        if (!now) continue;
        const inherited = changed.filter(([k]) => now.sources[k] === "factory");
        if (!inherited.length) continue;
        await this.apply(agent, actorMention(by), underDefaults(now, inherited, was), now, by);
      } catch (err) {
        this.d.log.error({ err, agent: agent.handle }, "applying a factory default change failed");
      }
    }
  }

  /**
   * A kit's files are written (plan Task 6, spec §8.3): `write` runs under the kit's lock, and every live carrier whose
   * capabilities it changes gets `apply` ("by <actor>": the event, the passive notice, a restart when idle). Live
   * carriers: every non-archived, non-terminated agent, persistent or spawned, whose own agent.yaml `kits:` lists the
   * kit (every one for `default`). An archived carrier gets nothing (not even `apply`'s event: its next start reads
   * the kit fresh); a profile isn't running, so it gets nothing either. Returns `write`'s result; a refused write
   * applies nothing.
   *
   * Lock order: the kit's lock is taken here (through `kits.withLock`) and nothing else is taken under it. `before`
   * and `after` are resolved under it through `kits.peekLayer`, which reads every kit without its lock and writes no
   * row: the lock isn't re-entrant, and taking a second kit's lock here could deadlock with that kit's own save. So
   * both sides are exact (no other write of this kit can land between them). The agent config and profile locks are
   * taken before a kit's lock (a config or profile write's `validNames`), never after. `apply` runs after the lock is
   * released: its restart checks resolve through the locked `layerOf`.
   *
   * A carrier that resolves before but not after (the write broke the kit for it) or neither gets the restart check
   * alone, which does NOT restart it: the runtime's re-read resolves nothing, so its process keeps running on what it
   * started with (the old kit) and only its next start reads the kit again and fails closed. One that resolves after
   * only gets `apply` with no `before` (no event, the restart check), as a save does.
   */
  async kitSaved<T>(kit: string, actor: Actor, write: () => Promise<T>): Promise<T> {
    const { kits } = this.d;
    const peek = { layerOf: (name: string) => kits.peekLayer(name) };
    const read = async (agent: AgentRecord) => {
      try {
        return await this.d.agents.currentEffective(agent.id, peek);
      } catch (err) {
        this.d.log.error({ err, agent: agent.handle }, "resolving a kit carrier failed");
        return undefined;
      }
    };
    const { result, sides } = await kits.withLock(kit, async () => {
      const carriers: AgentRecord[] = [];
      for (const agent of await this.d.agents.allLive()) {
        if (agent.archivedAt || agent.terminatedAt) continue;
        if (kit === DEFAULT_KIT || (await this.d.agents.kitsOf(agent))?.includes(kit))
          carriers.push(agent);
      }
      const before = new Map<string, Effective | undefined>();
      for (const agent of carriers) before.set(agent.id, await read(agent));
      const result = await write();
      const sides: { agent: AgentRecord; before?: Effective; after?: Effective }[] = [];
      for (const agent of carriers) {
        const was = before.get(agent.id);
        const now = await read(agent);
        sides.push({ agent, ...(was ? { before: was } : {}), ...(now ? { after: now } : {}) });
      }
      return { result, sides };
    });
    const by = actorMention(actor);
    for (const { agent, before, after } of sides) {
      try {
        if (!after) await this.checkRestart(agent, actor);
        else if (!before) await this.apply(agent, by, null, after, actor);
        else if (capabilityChanges(before.capabilities, after.capabilities).length)
          await this.apply(agent, by, before, after, actor);
      } catch (err) {
        this.d.log.error({ err, agent: agent.handle }, "applying a kit change failed");
      }
    }
    return result;
  }

  /**
   * A restart check alone, for a running process: decided in the runtime's job against a fresh read. A read that
   * resolves nothing (`current` undefined) leaves the process running as it started; nothing restarts it.
   */
  async checkRestart(agent: AgentRecord, actor: Actor): Promise<void> {
    const wake = actor.kind === "agent" && actor.id === agent.id;
    if (!(await this.d.runtimes.get(agent.id))?.hasProcess()) return;
    void this.settle(agent, [
      this.d.runtimes.requestRestart(agent.id, {
        current: this.currentOf(agent.id),
        ...(wake ? { wake } : {}),
      }),
    ]);
  }

  /** The fresh read a restart check compares against what the process started with (`requestRestart`'s `current`). */
  currentOf(agentId: string) {
    return () => this.d.agents.currentEffective(agentId);
  }

  private async apply(
    agent: AgentRecord,
    by: string,
    before: Compared | null,
    after: Effective,
    /** Who made the change; null for a file change or a Library change. */
    actor: Actor | null,
    /** Skip the agent's own restart check (the caller schedules it); children and the notice stay. */
    deferRestart = false,
  ): Promise<Applied> {
    const { runtimes } = this.d;
    // An agent that edits its own configuration is woken by the restart it asked for (spec §9.5).
    const wake = actor?.kind === "agent" && actor.id === agent.id;
    const changes = before ? describeChanges(before, after) : [];
    // What a spawner's children inherit, against the previous config or what its process started with. A kit edit can
    // change it while the spawner's own files (and so `changes`) stay the same.
    let inherited: string[] = [];
    if (agent.kind === "persistent") {
      const was = before ?? runtimes.startedOf(agent.id);
      inherited = was ? describeDocChanges(inheritedPart(was), inheritedPart(after)) : [];
    }
    if (before && !changes.length && !inherited.length)
      return { changes, restartChecked: false, done: Promise.resolve() };
    const work: Promise<unknown>[] = [];
    const rt = await runtimes.get(agent.id);
    if (changes.length) {
      // Through the runtime when loaded, so it publishes in seq order; else straight to the store.
      if (rt) work.push(rt.appendConfigChanged(by, changes));
      else await this.d.store.append(agent.id, null, { type: "config_changed", by, changes });
      // The agent frame goes with an event only. A restart-check-only change (`before: null`) shows up through the
      // agent's own status frame (`restartPending`, `restartChanges`), which the runtime publishes.
      this.d.bus.publishAll({
        type: "config_changed",
        agent: await this.d.store.refOfAgent(agent.id),
      });
    }
    if (agent.archivedAt || agent.terminatedAt)
      return { changes, restartChecked: false, done: this.settle(agent, work) };

    if (changes.length) work.push(runtimes.recordConfigNotice(agent.id, changes));
    // I7 §8.2: an agent actor's change tells the agent's manager, unless the manager is the actor (it knows).
    if (
      changes.length &&
      actor?.kind === "agent" &&
      agent.reportsTo &&
      agent.reportsTo !== actor.id
    )
      work.push(
        runtimes.recordReportNotice(agent.reportsTo, agent.id, actorMention(actor), changes),
      );
    if (after.config.runtime === "docker")
      runtimes.setNextImage(agent.id, runtimes.imageRef(after.config));
    // Decided inside the runtime's job, against a fresh `started` and the config re-read there: `after` was computed
    // from rows read earlier, so a request built on it could cancel a restart a newer change needs (I2 §7.2).
    const restartChecked = Boolean(rt?.hasProcess());
    if (restartChecked && !deferRestart)
      work.push(
        runtimes.requestRestart(agent.id, {
          current: () => this.d.agents.currentEffective(agent.id),
          ...(wake ? { wake } : {}),
        }),
      );
    if (inherited.length) work.push(this.restartChildren(agent.id, inherited));
    return { changes, restartChecked, done: this.settle(agent, work) };
  }

  /**
   * A child derives its credential, projects and deny rules from its spawner at each start (spec §9), so live
   * children are told what changed and restart when idle.
   */
  private async restartChildren(spawnerId: string, changes: string[]): Promise<void> {
    const kids = await this.d.agents.liveChildren(spawnerId);
    await Promise.all(
      kids.map(async (id) => {
        await this.d.runtimes.recordConfigNotice(id, changes);
        await this.d.runtimes.requestRestart(id);
      }),
    );
  }

  /** Scheduled work never rejects: a failure is logged by handle (never with a config value). */
  private settle(agent: AgentRecord, work: Promise<unknown>[]): Promise<void> {
    return Promise.allSettled(work).then((results) => {
      for (const r of results)
        if (r.status === "rejected")
          this.d.log.error(
            { err: r.reason, agent: agent.handle },
            "applying a config change failed",
          );
    });
  }
}
