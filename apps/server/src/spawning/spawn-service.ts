import { randomUUID } from "node:crypto";
import { type Db, schema } from "@open-factory/db";
import { type AgentConfigFile, refOf, sendMessagesBodySchema } from "@open-factory/shared";
import { eq } from "drizzle-orm";
import type { RuntimeLog } from "../agents/agent-runtime.ts";
import type { ConfigResolver, Effective } from "../agents/config-resolver.ts";
import type { AgentConfigStore } from "../agents/config-store.ts";
import type { EventStore, Exec, PendingRow } from "../agents/event-store.ts";
import { resolveTemplateRuntime } from "../agents/policy-inputs.ts";
import type { AgentRuntimes } from "../agents/runtimes.ts";
import { projectsNamed } from "../agents/start.ts";
import {
  agentYamlText,
  copyFiles,
  readTemplateCopy,
  type TemplateCopy,
} from "../agents/template-copy.ts";
import type { Config } from "../config.ts";
import { FieldError } from "../errors.ts";
import type { SpawnArgs, SpawnResult } from "../mcp/tools/spawn-agent.ts";
import type { Router } from "../messaging/router.ts";
import type { PublishPrincipal } from "../principals/principal-events.ts";
import {
  type AgentRecord,
  agentRecords,
  createPrincipal,
  HandleTakenError,
  mentionOfPrincipal,
  principalById,
  principalsByHandles,
} from "../principals/principal-store.ts";
import { resolveText, UnknownMentionsError } from "../principals/principal-text.ts";
import type { TemplateIndex } from "../templates/template-index.ts";
import { WorkspaceError } from "../workspace/links.ts";
import type { Workspace } from "../workspace/workspace.ts";
import { spawnHandle } from "./handle.ts";
import {
  type ChildConfig,
  type DenyRules,
  droppedNote,
  type Inherited,
  inheritFrom,
  readDenyRules,
  spawnerHolds,
} from "./inherit.ts";
import { maySpawn } from "./may-spawn.ts";

type Template = Awaited<ReturnType<TemplateIndex["loadValid"]>>;
/**
 * What a spawn copies (spec §8.1): the template's files, with agent.yaml lacking `projects` and `credential` (both
 * follow the spawner live, spec §9), and the child as the inheritance rule judges it.
 */
type Copy = {
  template: string;
  tpl: Template;
  copy: TemplateCopy;
  files: Partial<Record<AgentConfigFile, string>>;
  /** The copy's agent.yaml, with the template's projects: a dropped note names the ones the spawner lacks. */
  child: ChildConfig;
  childDeny: DenyRules;
};
type Granted = Extract<Inherited, { ok: true }>;
type Refused = { ok: false; message: string };

const SHUTTING_DOWN = "The factory is shutting down; spawn again after it restarts.";
const CANT_SPAWN = "You can't spawn agents.";
const fail = (message: string): Refused => ({ ok: false, message });
const taken = (handle: string) => fail(`@${handle} is taken; pick another suffix or leave it out.`);
/** I2 §6.2: spawning follows the running process's config; a tool call always has one, so this is a guard. */
const notRunning = (handle: string) => fail(`@${handle} isn't running.`);

/**
 * `spawn_agent` (S7 §5.2): pre-checks without a lock, materialize outside any lock, then one locked transaction that
 * re-checks everything and writes the child, its brief, its `spawned` event and the peer rows. The child's `config/` is a
 * template copy without `projects` or `credential`, which it takes from its spawner at each start. A spawned agent
 * never holds anything its spawner lacks (§6, `inheritFrom`).
 */
export class SpawnService {
  private readonly now: () => number;

  constructor(
    private readonly d: {
      db: Db;
      store: EventStore;
      templates: TemplateIndex;
      workspace: Workspace;
      configs: Pick<AgentConfigStore, "create" | "discard" | "parse">;
      /** The factory default runtime: a template that names none runs on it (spec §7.1). */
      defaultRuntime: () => "docker" | "local";
      router: Pick<Router, "persistPeerEvents" | "handOffRows" | "handOffBrief">;
      runtimes: Pick<AgentRuntimes, "startedOf">;
      /** The spawner's current effective config, the other half of what it passes on (I2 §6.2). */
      resolver: Pick<ConfigResolver, "effective">;
      config: Config;
      log: RuntimeLog;
      /** The closing latch (spec §5.2 step 1). */
      closing(): boolean;
      /** Tells the browsers about the new agent once its transaction has committed. */
      publishPrincipal: PublishPrincipal;
      random?: () => string;
      now?: () => number;
    },
  ) {
    this.now = d.now ?? Date.now;
  }

  async spawn(callerId: string, args: SpawnArgs, toolUseId: string | null): Promise<SpawnResult> {
    if (this.d.closing()) return fail(SHUTTING_DOWN);
    const caller = await this.d.store.agentById(callerId);
    if (!caller) return fail(CANT_SPAWN);
    // I2 §6.2: may_spawn is what the running process started with.
    const started = this.d.runtimes.startedOf(caller.id);
    if (!started) return notRunning(caller.handle);
    if (!maySpawn(caller, started.config)) return fail(CANT_SPAWN);
    if (!started.config.maySpawn.includes(args.template))
      return fail(`You can't spawn template ${args.template}.`);
    let current: Effective;
    try {
      current = await this.d.resolver.effective(caller);
    } catch (err) {
      this.d.log.warn({ err, agent: caller.handle }, "resolving the spawner's config failed");
      return fail(`Your configuration can't be read; ask your manager to fix it.`);
    }
    const rawDesc = args.description.trim();
    if (!rawDesc || rawDesc.length > 500) return fail("Give a description of 1 to 500 characters.");
    const body = sendMessagesBodySchema.shape.body.safeParse(args.prompt);
    if (!body.success) return fail(body.error.issues[0]?.message ?? "The prompt is invalid.");
    // Spec §4.3: mentions in the description and the brief are stored as `<@ref>`; an unknown ref refuses the spawn.
    let desc: string;
    let prompt: string;
    const warnings: string[] = [];
    try {
      const [d, p] = await Promise.all([
        resolveText(this.d.db, rawDesc, "agent"),
        resolveText(this.d.db, body.data, "agent"),
      ]);
      desc = d.text;
      prompt = p.text;
      warnings.push(...new Set([...d.warnings, ...p.warnings]));
    } catch (e) {
      if (e instanceof UnknownMentionsError) return fail(e.message);
      throw e;
    }
    const copy = await this.copyOf(args.template);
    if (!copy)
      return fail(`Template ${args.template} is missing or invalid; ask your manager to fix it.`);
    // Pre-checks without a lock (spec §5.2 step 2): nothing is materialized for a refused spawn.
    const pre = await this.check(started, current, copy, this.d.db);
    if (!pre.ok) return pre;
    for (let attempt = 0; attempt < (args.suffix !== undefined ? 1 : 5); attempt++) {
      const named = spawnHandle(args.template, args.suffix, this.d.random);
      if (!named.ok) return fail(named.message);
      if ((await principalsByHandles(this.d.db, [named.handle])).size) {
        if (named.explicit) return taken(named.handle);
        continue;
      }
      // The folder is named by the ref, which the id fixes before any row exists (spec §4.4); the principal is
      // created from this id only once nothing can refuse any more.
      const id = randomUUID();
      const ref = refOf(id);
      const made = await this.materialize(ref, named.handle, desc, copy, caller, pre.inherited);
      if (made !== "ok") return made;
      const done = await this.insert(
        caller,
        current,
        id,
        named.handle,
        desc,
        prompt,
        copy,
        toolUseId,
      );
      if (done === "taken") {
        if (named.explicit) return taken(named.handle);
        continue;
      }
      return done.ok && warnings.length ? { ...done, warnings } : done;
    }
    return fail(`Couldn't find a free name for ${args.template}-xxxx; pass a suffix.`);
  }

  /**
   * The copy a spawn of `template` writes, or null when the template is missing, invalid or can't be copied. The
   * child's runtime is the template's, else the factory default (spec §7.1), fixed from here on.
   */
  private async copyOf(template: string): Promise<Copy | null> {
    try {
      const tpl = await this.d.templates.loadValid(template);
      const runtime = resolveTemplateRuntime(tpl.tplYaml.runtime, this.d.defaultRuntime());
      if (!runtime) return null;
      const copy = await readTemplateCopy(tpl, template, this.d.templates.dir);
      const files = copyFiles(
        copy,
        agentYamlText(copy.templateYaml, { runtime }, ["projects", "credential"]),
      );
      const parsed = this.d.configs.parse(
        Object.fromEntries(Object.entries(files).map(([k, content]) => [k, { content }])) as Record<
          AgentConfigFile,
          { content: string | null }
        >,
      );
      if ("issues" in parsed) return null;
      return {
        template,
        tpl,
        copy,
        files: Object.fromEntries(Object.entries(files).filter(([, c]) => c !== null)),
        child: { ...parsed.yaml, projects: tpl.config.projects },
        childDeny: readDenyRules(parsed.doc.settings),
      };
    } catch (err) {
      this.d.log.warn({ err, template }, "reading a template for a spawn failed");
      return null;
    }
  }

  /**
   * The inheritance rule (§6) against the spawner's current state. Its projects are read by name through `db` (the
   * pool for the pre-check, the locked transaction for the re-check). What the child may hold is the stricter of
   * `started` and `current` (I2 §6.2, `spawnerHolds`): a spawner counts as local only when both say so, so a spawner
   * whose runtime can't be read counts as sandboxed (and one whose config can't be read never gets here).
   */
  private async check(
    started: Effective,
    current: Effective,
    copy: Copy,
    db: Exec,
  ): Promise<{ ok: true; inherited: Granted } | Refused> {
    const inherited = inheritFrom(
      {
        grants: await projectsNamed(db, current.config.projects),
        ...spawnerHolds(current, started),
      },
      copy.child,
      copy.childDeny,
      { localRuntimeAllowed: this.d.config.allowLocalRuntime },
      `Template ${copy.template}`,
    );
    if (!inherited.ok) return fail(inherited.refusal);
    return { ok: true, inherited };
  }

  /**
   * S4's materialize under the agent's lock: `config/` (the copy), then `workspace/`. `folder_exists` leaves the folder
   * that isn't ours alone; any other failure removes what this spawn made.
   */
  private async materialize(
    ref: string,
    handle: string,
    description: string,
    copy: Copy,
    caller: AgentRecord,
    inherited: Granted,
  ): Promise<"ok" | Refused> {
    const { workspace, configs } = this.d;
    const made = { config: false };
    try {
      const spawner = await principalById(this.d.db, caller.id);
      if (!spawner) throw new Error(`No principal ${caller.id}`);
      await workspace.lock.run(ref, async () => {
        await configs.create(ref, copy.files, copy.copy.skillsFrom, copy.copy.avatar);
        made.config = true;
        await workspace.seedWorkspace(ref, copy.tpl, {
          handle,
          displayName: displayName(copy, handle),
          description,
          config: copy.tpl.config,
          manager: {
            kind: "agent",
            ref: spawner.ref,
            handle: spawner.handle,
            displayName: caller.displayName,
          },
          grants: inherited.grants.map((g) => ({ name: g.name, hostPath: g.hostPath })),
        });
      });
      return "ok";
    } catch (err) {
      // folder_exists: that folder isn't ours (a crash's leftover or a human's); never remove it.
      const foreign = err instanceof FieldError && err.code === "folder_exists";
      if (made.config || !foreign) await this.discard(ref, { workspace: made.config && !foreign });
      if (foreign) {
        this.d.log.error(
          { err, agent: handle },
          "a spawned agent's folder already exists; leaving it",
        );
        return fail(`Setting up @${handle} failed; ask your manager to check the factory log.`);
      }
      if (err instanceof WorkspaceError || err instanceof FieldError) return fail(err.message);
      this.d.log.error({ err, agent: handle }, "materializing a spawned agent failed");
      return fail(`Setting up @${handle} failed; ask your manager to check the factory log.`);
    }
  }

  /** §5.2 step 4: one transaction under the spawner's row lock; a failed re-check removes the folder. */
  private async insert(
    caller: AgentRecord,
    current: Effective,
    newId: string,
    handle: string,
    description: string,
    prompt: string,
    copy: Copy,
    toolUseId: string | null,
  ): Promise<SpawnResult | "taken"> {
    const { db, store, router } = this.d;
    const at = new Date(this.now());
    type Done = {
      ok: true;
      child: AgentRecord;
      brief: PendingRow;
      peers: PendingRow[];
      inherited: Granted;
    };
    let out: Done | Refused | "taken";
    try {
      out = await db.transaction(async (tx): Promise<Done | Refused | "taken"> => {
        // Lock order (§5.7): the spawner's row first, FOR NO KEY UPDATE (never FOR UPDATE), then message rows.
        const [spawner] = await agentRecords(tx)
          .where(eq(schema.agents.id, caller.id))
          .for("no key update", { of: schema.agents });
        if (this.d.closing()) return fail(SHUTTING_DOWN);
        if (!spawner) return fail(CANT_SPAWN);
        // Re-read `started` too: the process may have exited or restarted on another config during materialize.
        const started = this.d.runtimes.startedOf(spawner.id);
        if (!started) return notRunning(caller.handle);
        if (!maySpawn(spawner, started.config)) return fail(CANT_SPAWN);
        if (!started.config.maySpawn.includes(copy.template))
          return fail(`You can't spawn template ${copy.template}.`);
        // `current` was resolved before materialize (a disk read, kept out of this transaction). A config save in
        // between can make the dropped note look one edit old, but that is never unsafe: nothing about the spawner is
        // stored, and the child's own start re-derives everything from its spawner (`deriveInheritance`, the stricter
        // of started and current).
        const c = await this.check(started, current, copy, tx);
        if (!c.ok) return c;
        // Create the principal only once nothing can refuse any more: a refusal returns and commits, which would orphan it.
        const principal = await createPrincipal(tx, "agent", handle, () => newId).catch((e) => {
          if (e instanceof HandleTakenError) return null;
          throw e;
        });
        if (!principal) return "taken";
        const id = principal.id;
        const [inserted] = await tx
          .insert(schema.agents)
          .values({
            id,
            displayName: displayName(copy, handle),
            description,
            kind: "ephemeral",
            reportsTo: spawner.id,
            lastActivityAt: at,
            createdAt: at,
          })
          .returning();
        if (!inserted) throw new Error("inserting the spawned agent returned no row");
        const child = { ...inserted, handle, ref: refOf(id) };
        const brief = await store.createMessage(
          {
            from: { agentId: spawner.id },
            toAgentId: id,
            recipientIds: [id],
            body: prompt,
            urgent: false,
            fromToolUseId: toolUseId,
          },
          tx,
        );
        await store.append(
          id,
          null,
          {
            type: "spawned",
            by: await mentionOfPrincipal(tx, spawner.id),
            template: copy.template,
          },
          tx,
        );
        const peers = await router.persistPeerEvents(
          tx,
          id,
          { kind: "spawned" },
          { managerId: null, peerIds: [] },
          { excludeManager: true },
        );
        return { ok: true, child, brief, peers, inherited: c.inherited };
      });
    } catch (err) {
      await this.discard(refOf(newId));
      this.d.log.error({ err, agent: handle }, "inserting a spawned agent failed");
      return fail(`Setting up @${handle} failed; ask your manager to check the factory log.`);
    }
    if (out === "taken") {
      // The folder is named by this spawn's own ref, so it is ours whoever won the handle.
      await this.discard(refOf(newId));
      return out;
    }
    if (!out.ok) {
      await this.discard(refOf(newId));
      return out;
    }
    await this.d.publishPrincipal(out.child.id);
    // §5.2 step 5: the status before the hand-off; both hand-offs are enqueued after boot, never awaited.
    const status = await router.handOffBrief(out.brief, out.child);
    router.handOffRows(out.peers);
    const note = droppedNote(out.inherited.dropped);
    return {
      ok: true,
      handle,
      mention: await store.agentMention(out.child.id),
      agentId: out.child.id,
      status,
      ...(note ? { note } : {}),
    };
  }

  /** Best effort: the folders were made by this spawn's materialize (`workspace: false` keeps a workspace that isn't ours). */
  private async discard(
    ref: string,
    o: { workspace: boolean } = { workspace: true },
  ): Promise<void> {
    try {
      await this.d.workspace.lock.run(ref, async () => {
        if (o.workspace) await this.d.workspace.discard(ref);
        await this.d.configs.discard(ref);
      });
    } catch (err) {
      this.d.log.error({ err, agent: ref }, "removing a refused spawn's folder failed");
    }
  }
}

const displayName = (copy: Copy, handle: string) =>
  `${copy.tpl.config.displayName} · ${handle.slice(copy.template.length + 1)}`;
