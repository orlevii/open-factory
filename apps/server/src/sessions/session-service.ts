import { readdir } from "node:fs/promises";
import path from "node:path";
import { type Db, schema } from "@brownie/db";
import {
  checkForkedSession,
  claudeProjectDirName,
  cutClaudeSession,
  type ForkCheck,
  type ForkFrom,
  lastCompletedTurn,
} from "@brownie/harness";
import { BRIEF_MAX, type HarnessId } from "@brownie/shared";
import { mentionOf } from "@brownie/shared/mentions";
import { and, eq, inArray, max } from "drizzle-orm";
import { type AgentRuntime, FORK_LOST, type RuntimeLog } from "../agents/agent-runtime.ts";
import type { ConfigResolver } from "../agents/config-resolver.ts";
import { RecoveryRefusedError } from "../agents/errors.ts";
import type { EventStore, PendingRow } from "../agents/event-store.ts";
import type { AgentRuntimes } from "../agents/runtimes.ts";
import { ownerRef } from "../agents/workspace-owner.ts";
import type { OrgActions } from "../chief-of-staff/org-actions.ts";
import { ApiError } from "../errors.ts";
import type { HarnessRegistry } from "../harnesses/types.ts";
import type { SessionStarter } from "../messaging/peer-body.ts";
import type { Router, Sender } from "../messaging/router.ts";
import type { PublishPrincipal } from "../principals/principal-events.ts";
import {
  type AgentRecord,
  createPrincipal,
  HandleTakenError,
  principalById,
} from "../principals/principal-store.ts";
import { resolveText } from "../principals/principal-text.ts";
import { type Viewer, viewerOfAgent } from "../principals/viewer.ts";
import { KeyedMutex } from "../workspace/lock.ts";
import { agentWorkdir } from "../workspace/paths.ts";
import { SafeFs } from "../workspace/safe-fs.ts";
import {
  claimSessionHandle,
  handleHolderOf,
  type SessionHandleFailure,
  sessionDisplayName,
} from "./handle.ts";

/**
 * Spec §7.7 (Q91): a forked context at least this long (tokens, at the cut) is compacted around the brief first. Half
 * the model's context window when it is over 200k (the session file names it, `ForkFrom.contextWindow`), else 100k.
 */
export const compactThreshold = (window?: number): number =>
  window !== undefined && window > 200_000 ? Math.floor(window / 2) : 100_000;

/** The CPO's copy (B2 plan header). */
export const NO_COMPLETED_TURN = "You can start a session once this turn ends.";
/** `handle` is the agent whose session is forked; unknown only when the parent row itself is gone. */
export const anchorMissing = (handle?: string) =>
  `Couldn't find ${handle ? `@${handle}` : "the parent"}'s last completed turn.`;
const COPY_FAILED = "Couldn't copy the parent's session for the session; check the server log.";
const SHUTTING_DOWN = "Brownie is shutting down; start the session after it restarts.";

/** Who asked for the session: the agent calling `start_session`, or the human of the Session request. */
export type Starter = { kind: "agent"; id: string } | { kind: "human"; id: string };

export type StartSession = {
  /** The original parent: the workspace owner, which the session reports to. */
  parent: AgentRecord;
  /** Whose session is forked: the parent, or (a sibling, §7.4) the calling session. */
  source: AgentRecord;
  starter: Starter;
  name?: string;
  brief: string;
  /** The `start_session` tool call, for the brief's link back to it. */
  callId?: string | null;
};

/** What the locked part leaves for the start: the fork, or why it failed (the session is then errored). */
type Prepared = {
  session: AgentRecord;
  peers: PendingRow[];
  fork: { ok: true; from: ForkFrom } | { ok: false; reason: string };
};

const refuse = (status: number, code: string, message: string, extra?: Record<string, unknown>) =>
  new ApiError(status, code, message, extra);
const unavailable = (message: string) => refuse(409, "sessions_unavailable", message);

/** `<from>`'s path relative to `root`, for `SafeFs` (which refuses one outside it). */
const rel = (root: string, abs: string) => path.relative(root, abs);

/**
 * `SessionService.start` (B2 §7.3): checks, the row, the snapshot of the source session at its last completed turn,
 * the session's files, the parent's passive note and the action rows, all inside the owner's workspace lock; then, in
 * the background, the fork start, an optional compaction around the brief, and the brief as the first message.
 */
export class SessionService {
  /** One Restart's fork check, re-fork and brief resend at a time per session, so two at once send the brief once. */
  private readonly restarts = new KeyedMutex();

  constructor(
    private readonly d: {
      db: Db;
      store: EventStore;
      workspace: { lock: { run<T>(key: string, fn: () => Promise<T>): Promise<T> } };
      harnesses: HarnessRegistry;
      resolver: Pick<ConfigResolver, "harnessOf">;
      runtimes: Pick<AgentRuntimes, "startedOf" | "load" | "byId">;
      router: Pick<Router, "persistPeerEvents" | "handOffRows" | "send">;
      actions: Pick<OrgActions, "chatRows">;
      brownieHome: string;
      log: RuntimeLog;
      publishPrincipal: PublishPrincipal;
      closing(): boolean;
    },
  ) {}

  /**
   * Starts a session. Returns once the snapshot is written (the tool's answer), with `started`: the background start,
   * which never rejects (a failure errors the session like any start). A refusal throws an `ApiError` with the spec §10
   * code and creates nothing.
   */
  async start(i: StartSession): Promise<{ session: AgentRecord; started: Promise<void> }> {
    if (this.d.closing()) throw refuse(503, "shutting_down", SHUTTING_DOWN);
    const lockRef = await ownerRef(this.d.db, i.parent);
    const prepared = await this.d.workspace.lock.run(lockRef, () => this.locked(i));
    const { session } = prepared;
    // M2: the runtime holds the fork (or its failure) before anything can reach the session, so a message that comes
    // once it is published never finds it with no fork to take.
    const rt = await this.armFork(prepared);
    // The session exists from here: a failure to publish it is logged, never a reason to drop its brief.
    await this.d
      .publishPrincipal(session.id)
      .catch((err: unknown) =>
        this.d.log.error({ err, agent: session.handle }, "publishing a session failed"),
      );
    // Errored only once published, so the parent's `errored` fact names a session it can resolve; still before the brief,
    // which then only queues (Q90): a Restart forks again and delivers it.
    if (rt && !prepared.fork.ok) await rt.forkFailed(prepared.fork.reason);
    this.d.router.handOffRows(prepared.peers);
    await this.recordAction(i, session);
    const started = this.launch(i, prepared, rt).catch((err: unknown) =>
      this.d.log.error({ err, agent: session.handle }, "starting a session failed"),
    );
    return { session, started };
  }

  /**
   * The session's runtime with its fork set (`forkOnStart`); a failed fork is set by `start` once the session is
   * published. Undefined (logged) when the runtime can't be loaded: the brief still queues, and the session's first
   * start refuses with `FORK_LOST` until a Restart forks it again.
   */
  private async armFork(p: Prepared): Promise<AgentRuntime | undefined> {
    const rt = await this.d.runtimes.load(p.session.id).catch((err: unknown) => {
      this.d.log.error({ err, agent: p.session.handle }, "loading a session's runtime failed");
      return undefined;
    });
    if (rt && p.fork.ok) rt.forkOnStart(p.fork.from);
    return rt;
  }

  private async locked(i: StartSession): Promise<Prepared> {
    const { db, store } = this.d;
    const parent = await store.agentByIdSystem(i.parent.id);
    const source = await store.agentByIdSystem(i.source.id);
    if (!parent || !source) throw refuse(404, "agent_not_found", "That agent no longer exists.");
    // §7.1: a live persistent agent that isn't a Chief of Staff; the source is it or one of its live sessions.
    if (parent.archivedAt || parent.terminatedAt)
      throw unavailable(`@${parent.handle} has ended, so it can't have sessions.`);
    if (parent.chiefOfStaff || parent.kind !== "persistent")
      throw unavailable(`@${parent.handle} can't have sessions.`);
    if (
      source.archivedAt ||
      source.terminatedAt ||
      !(source.id === parent.id || (source.kind === "session" && source.reportsTo === parent.id))
    )
      throw unavailable(`@${source.handle} can't start a session of @${parent.handle}.`);
    const harness = await this.d.resolver.harnessOf(parent, this.d.runtimes.startedOf(parent.id));
    if (!harness) throw unavailable(`@${parent.handle}'s configuration can't be read.`);
    if (!this.d.harnesses.get(harness).harnessCapabilities.sessions)
      throw unavailable(`@${parent.handle} can't have sessions.`);
    // Review Focus 2: no closed turn at all is a refusal and makes no row. A closed turn without an anchor (one
    // recorded before anchors, or not a clean end) is a missing anchor, below.
    const [closed] = await db
      .select({ at: max(schema.turns.endedAt) })
      .from(schema.turns)
      .where(eq(schema.turns.agentId, source.id));
    if (!closed?.at)
      throw refuse(
        409,
        "no_completed_turn",
        i.starter.kind === "agent"
          ? NO_COMPLETED_TURN
          : `@${source.handle} can start a session once it finishes a turn.`,
      );
    const brief = await this.checkedBrief(i);
    const named = await claimSessionHandle(parent.handle, i.name, handleHolderOf(db), (handle) =>
      this.insert(parent, handle, i.name, brief),
    );
    if (!named.ok) throw handleRefusal(named);
    const session = named.claimed;
    const fork = await this.snapshot(parent, source, session, harness).catch((err: unknown) => {
      this.d.log.error(
        { err, agent: session.handle },
        "copying the source session for a session failed",
      );
      return { ok: false as const, reason: COPY_FAILED };
    });
    if (!fork.ok)
      this.d.log.warn({ agent: session.handle, reason: fork.reason }, "a session's fork failed");
    // Step 5: the parent alone hears of it, passively (Q67), whatever became of the fork: the session exists.
    const startedBy = await this.starterForNote(i, parent);
    const peers = await db.transaction((tx) =>
      this.d.router.persistPeerEvents(
        tx,
        session.id,
        { kind: "session_started", startedBy },
        { managerId: null, peerIds: [] },
      ),
    );
    return { session, peers, fork };
  }

  /**
   * Q90: before a Restart of a session with no session and no fork to take (where a failed fork leaves it; one with a
   * session resumes it, D62), fork again: from its kept snapshot, else cut again at the parent's current last completed
   * turn. A fork that still fails keeps the session errored (`fork_failed`, with the reason) and refuses the Restart (409
   * `fork_failed`). A fork taken sends the brief again when the first one isn't still waiting (D59). Else: no-op.
   * The check, the re-fork and the resend are one step per session: a second Restart at the same time finds the fork
   * already taken and sends nothing.
   */
  forkBeforeRestart(
    agentId: string,
    rt: Pick<AgentRuntime, "needsFork" | "takenOver" | "forkFailed" | "refork">,
  ): Promise<void> {
    return this.restarts.run(agentId, async () => {
      const session = await this.d.store.agentByIdSystem(agentId);
      if (session?.kind !== "session" || session.archivedAt || session.terminatedAt) return;
      if (rt.takenOver() || !rt.needsFork(session.sessionId)) return; // the Restart refuses or resumes by itself
      const fork = await this.refork(session);
      if (!fork.ok) {
        await rt.forkFailed(fork.reason);
        throw new RecoveryRefusedError("fork_failed", fork.reason);
      }
      await rt.refork(fork.from);
      await this.resendBrief(session);
    });
  }

  /**
   * Q90's new fork, inside the owner's workspace lock: the kept snapshot, or a new cut of the parent's session. M1: the
   * kept snapshot only when the fork was lost (`FORK_LOST`) or its copy failed, or the session isn't errored; a fork that
   * carried the parent's turn (or any other failure) cuts again.
   */
  private async refork(session: AgentRecord): Promise<Prepared["fork"]> {
    const keep =
      session.errorKind !== "fork_failed" ||
      session.lastError === FORK_LOST ||
      session.lastError === COPY_FAILED;
    const parent = session.reportsTo
      ? await this.d.store.agentByIdSystem(session.reportsTo)
      : undefined;
    if (!parent) return { ok: false, reason: anchorMissing() };
    const harness = await this.d.resolver.harnessOf(parent, this.d.runtimes.startedOf(parent.id));
    if (!harness) return { ok: false, reason: COPY_FAILED };
    const lockRef = await ownerRef(this.d.db, parent);
    return this.d.workspace.lock
      .run(lockRef, async () => {
        const kept = keep ? await this.keptSnapshot(parent, session, harness) : undefined;
        return kept ?? (await this.snapshot(parent, parent, session, harness));
      })
      .catch((err: unknown) => {
        this.d.log.error({ err, agent: session.handle }, "forking a session again failed");
        return { ok: false as const, reason: COPY_FAILED };
      });
  }

  /**
   * The snapshot a session's first fork wrote (Claude: `<session cfg>/projects/<encoded>/<session id>.jsonl`), as a fork:
   * its clean point is the anchor. Its source isn't known again, so the fork check compares with the parent's file.
   * Undefined when there is none, or for Codex, whose copied rollout is re-cut from the parent instead (its rollout dir
   * also holds the fork's own thread, so the copy isn't told apart by name).
   */
  private async keptSnapshot(
    parent: AgentRecord,
    session: AgentRecord,
    harness: HarnessId,
  ): Promise<Prepared["fork"] | undefined> {
    if (harness !== "claude") return undefined;
    const workdir = agentWorkdir(this.d.brownieHome, parent.ref);
    const sessionDir = this.d.harnesses.get(harness).processDir(workdir, session.ref, false);
    const file = path.join(
      sessionDir,
      "projects",
      claudeProjectDirName(workdir),
      `${session.id}.jsonl`,
    );
    const text = (await new SafeFs(workdir).readIfRegular(rel(workdir, file)))?.toString("utf8");
    if (!text) return undefined;
    // The snapshot ends at the clean point it was cut at, so cutting it again finds that same point.
    const cut = cutClaudeSession(text);
    if ("error" in cut) return undefined;
    return { ok: true, from: { snapshotId: session.id, ...sizeOf(cut), anchor: cut.anchor } };
  }

  /**
   * Spec §7.5 step 5 (D49): the runtime's one read, after a fork's first turn, of the session's own harness session file. Codex
   * is never checked: `thread/fork` at `lastTurnId` writes the new thread from that turn, so nothing after it is carried.
   */
  async checkFork(i: {
    agent: AgentRecord;
    harness: HarnessId;
    sessionId: string;
    anchor: string;
    sourceId?: string;
  }): Promise<ForkCheck> {
    if (i.harness !== "claude") return "clean";
    const parent = i.agent.reportsTo
      ? await this.d.store.agentByIdSystem(i.agent.reportsTo)
      : undefined;
    if (!parent) return "unverifiable";
    const workdir = agentWorkdir(this.d.brownieHome, parent.ref);
    const sessionDir = this.d.harnesses.get(i.harness).processDir(workdir, i.agent.ref, false);
    const file = path.join(
      sessionDir,
      "projects",
      claudeProjectDirName(workdir),
      `${i.sessionId}.jsonl`,
    );
    const safe = new SafeFs(workdir);
    const text = await safe.readIfRegular(rel(workdir, file));
    if (text === undefined) return "unverifiable";
    // D61: the source's own session file, read once, for the uuids it wrote after the anchor.
    const source = await this.sourceFile(parent, i.harness, i.sourceId);
    const sourceText = source ? await safe.readIfRegular(rel(workdir, source)) : undefined;
    if (sourceText === undefined)
      this.d.log.warn(
        { agent: i.agent.handle },
        "a session's source session wasn't found to check",
      );
    return checkForkedSession(
      text.toString("utf8"),
      i.anchor,
      i.sessionId,
      sourceText?.toString("utf8"),
    );
  }

  /**
   * The current session file of the fork's source: the agent the fork was cut from (the parent, or one of its sessions
   * for a sibling), else the parent. Undefined when it has no session, or is no longer the parent or one of its reports.
   * Found by the agent, never by a recorded turn: a cut's anchor (a compaction's summary) needn't be any turn's.
   */
  private async sourceFile(
    parent: AgentRecord,
    harness: HarnessId,
    sourceId: string | undefined,
  ): Promise<string | undefined> {
    const source =
      sourceId && sourceId !== parent.id ? await this.d.store.agentByIdSystem(sourceId) : parent;
    if (!source?.sessionId || !(source.id === parent.id || source.reportsTo === parent.id))
      return undefined;
    const workdir = agentWorkdir(this.d.brownieHome, parent.ref);
    const dir = this.d.harnesses
      .get(harness)
      .processDir(workdir, source.ref, source.id === parent.id);
    return path.join(dir, "projects", claudeProjectDirName(workdir), `${source.sessionId}.jsonl`);
  }

  /** The brief: 1 to 20,000 characters, its mentions resolved as the starter sees them (an unknown ref refuses). */
  private async checkedBrief(i: StartSession): Promise<string> {
    if (!i.brief.trim()) throw refuse(400, "validation_error", "Write a brief.");
    if (i.brief.length > BRIEF_MAX)
      throw refuse(400, "validation_error", `A brief can be at most ${BRIEF_MAX} characters.`);
    const viewer: Viewer =
      i.starter.kind === "human"
        ? { kind: "human", userId: i.starter.id }
        : await viewerOfAgent(this.d.db, i.starter.id);
    return (await resolveText(this.d.db, i.brief, i.starter.kind, viewer)).text;
  }

  /** Step 2: the session's principal and row; undefined when another start took the handle first (M6). */
  private async insert(
    parent: AgentRecord,
    handle: string,
    name: string | undefined,
    brief: string,
  ): Promise<AgentRecord | undefined> {
    const sessionName = name?.trim() ? name.trim() : null;
    const at = new Date();
    const id = await this.d.db.transaction(async (tx) => {
      // Lock order (§5.7), as a spawn locks its spawner: the parent's row `FOR NO KEY UPDATE` first. The session's FK
      // takes only `FOR KEY SHARE`, which an archive's lock doesn't wait on, so without this an archive committing after
      // the check in `locked` would leave a live session under an archived parent. Under the lock the parent is either
      // archived (refused here) or its archive waits and then sees this session among its live reports.
      const [p] = await tx
        .select({ archivedAt: schema.agents.archivedAt, terminatedAt: schema.agents.terminatedAt })
        .from(schema.agents)
        .where(eq(schema.agents.id, parent.id))
        .for("no key update");
      if (!p || p.archivedAt || p.terminatedAt)
        throw unavailable(`@${parent.handle} has ended, so it can't have sessions.`);
      const principal = await createPrincipal(tx, "agent", handle).catch((e) => {
        if (e instanceof HandleTakenError) return null;
        throw e;
      });
      if (!principal) return null;
      await tx.insert(schema.agents).values({
        id: principal.id,
        displayName: sessionDisplayName(parent.displayName, sessionName, handle),
        description: "",
        kind: "session",
        reportsTo: parent.id,
        sessionName,
        brief,
        lastActivityAt: at,
        createdAt: at,
      });
      return principal.id;
    });
    if (!id) return undefined;
    const row = await this.d.store.agentByIdSystem(id);
    if (!row) throw new Error(`the session ${handle} wasn't stored`);
    return row;
  }

  /**
   * Steps 3–5: read the source's current session file once, cut it at its last clean point found in that file (never
   * by a recorded turn id: a manual compact's turn records none, so a recorded id falls before the compaction), and
   * write the session's copy and memory link. A file with no clean point fails the fork loudly (Review Focus 1).
   */
  private async snapshot(
    parent: AgentRecord,
    source: AgentRecord,
    session: AgentRecord,
    harness: HarnessId,
  ): Promise<Prepared["fork"]> {
    const adapter = this.d.harnesses.get(harness);
    const workdir = agentWorkdir(this.d.brownieHome, parent.ref);
    const safe = new SafeFs(workdir);
    const sourceDir = adapter.processDir(workdir, source.ref, source.id === parent.id);
    const sessionDir = adapter.processDir(workdir, session.ref, false);
    const missing = { ok: false as const, reason: anchorMissing(source.handle) };
    if (!source.sessionId) return missing;
    if (harness === "codex") {
      const found = await findRollout(
        safe,
        rel(workdir, path.join(sourceDir, "sessions")),
        source.sessionId,
      );
      if (!found) return missing;
      const text = await safe.readIfRegular(path.join(rel(workdir, sourceDir), "sessions", found));
      if (text === undefined) return missing;
      const last = lastCompletedTurn(text.toString("utf8"));
      if (!last) return missing;
      await safe.writeFile(rel(workdir, path.join(sessionDir, "sessions", found)), text);
      // Memory: Brownie runs Codex with its memories feature off (`--disable memories`), so there is no folder to
      // share (spec §5, checked in B2).
      return {
        ok: true,
        from: { threadId: source.sessionId, lastTurnId: last.turnId, ...sizeOf(last) },
      };
    }
    const project = path.join("projects", claudeProjectDirName(workdir));
    const text = await safe.readIfRegular(
      rel(workdir, path.join(sourceDir, project, `${source.sessionId}.jsonl`)),
    );
    if (text === undefined) return missing;
    const cut = cutClaudeSession(text.toString("utf8"));
    if ("error" in cut) {
      this.d.log.warn(
        { agent: session.handle, error: cut.error },
        "a session's source had no clean point",
      );
      return missing;
    }
    // Named by the session, so a Restart finds it (Q90); kept until the session is deleted.
    const snapshotId = session.id;
    const sessionProject = path.join(sessionDir, project);
    await safe.writeFile(rel(workdir, path.join(sessionProject, `${snapshotId}.jsonl`)), cut.lines);
    // The session's sidecar folder (subagents' transcripts), when it has one.
    await copyTree(
      safe,
      rel(workdir, path.join(sourceDir, project, source.sessionId)),
      rel(workdir, path.join(sessionProject, snapshotId)),
    );
    // Shared memory (Q1): the session's memory folder is the owner's, created if missing; a relative link, so it holds
    // in the container (the workdir is mounted at its own path) and outside it alike.
    const ownerMemory = path.join(adapter.processDir(workdir, parent.ref, true), project, "memory");
    await safe.mkdirp(rel(workdir, ownerMemory));
    await safe.link(
      rel(workdir, path.join(sessionProject, "memory")),
      path.relative(sessionProject, ownerMemory),
    );
    return {
      ok: true,
      from: { snapshotId, ...sizeOf(cut), anchor: cut.anchor, sourceId: source.id },
    };
  }

  /** The parent's note names a human starter by name, a session by mention; the parent itself goes unnamed. */
  private async starterForNote(i: StartSession, parent: AgentRecord): Promise<SessionStarter> {
    if (i.starter.kind === "human")
      return { kind: "human", name: await this.humanName(i.starter.id) };
    if (i.starter.id === parent.id) return { kind: "parent" };
    const p = await principalById(this.d.db, i.starter.id);
    return p ? { kind: "session", mention: mentionOf(p.ref) } : { kind: "parent" };
  }

  private async humanName(userId: string): Promise<string> {
    const [u] = await this.d.db
      .select({ name: schema.users.name })
      .from(schema.users)
      .where(eq(schema.users.id, userId));
    return u?.name || "a person";
  }

  /**
   * The `session_started` row in the parent's Chat (spec §10, Q79): with the human who started it; when the parent
   * started it, with every human whose message it received in its current loop; when a session started a sibling, with
   * that session's own human starter. Nobody else, and no fallback.
   */
  private async recordAction(i: StartSession, session: AgentRecord): Promise<void> {
    try {
      let humans: string[] = [];
      if (i.starter.kind === "human") humans = [i.starter.id];
      else if (i.starter.id === i.parent.id) {
        const since = this.d.runtimes.byId(i.parent.id)?.loopStartedAt();
        humans = since ? await this.d.store.humanSendersSince(i.parent.id, since) : [];
      } else {
        const brief = await this.d.store.briefOf(i.starter.id);
        humans = brief?.fromKind === "human" ? [brief.fromId] : [];
      }
      if (!humans.length) return;
      await this.d.actions.chatRows(
        { id: i.parent.id, ref: i.parent.ref },
        humans,
        { verb: "session_started", subjectKind: "agent", subject: session.ref },
        i.starter.kind === "human"
          ? { actor: { kind: "human", name: await this.humanName(i.starter.id) } }
          : {
              actor: { kind: "agent" },
              turnOf: i.starter.id === i.parent.id ? i.parent.id : undefined,
            },
      );
    } catch (err) {
      this.d.log.error({ err, agent: session.handle }, "recording a session's start failed");
    }
  }

  /**
   * B3 §8.1: the `session_ended` row in the parent's Chat (spec §10, Q79), with no duplicates: the human who ended it;
   * the human who started it (its brief's sender); and when the parent ended it, every human whose message the parent
   * received in its current loop. Nobody else, and no fallback. `by` null is Brownie (the idle end). Never throws.
   */
  recordEnded(
    sessionAgentId: string,
    parentId: string,
    ender: { kind: "human" | "agent"; id: string } | null,
  ): Promise<void> {
    return this.recordLifecycle("session_ended", sessionAgentId, parentId, ender);
  }

  /** B3 §8.2: the `session_restored` row, to the same audience as `session_ended` (Q79). Never throws. */
  recordRestored(
    sessionAgentId: string,
    parentId: string,
    restorer: { kind: "human" | "agent"; id: string },
  ): Promise<void> {
    return this.recordLifecycle("session_restored", sessionAgentId, parentId, restorer);
  }

  private async recordLifecycle(
    verb: "session_ended" | "session_restored",
    sessionAgentId: string,
    parentId: string,
    ender: { kind: "human" | "agent"; id: string } | null,
  ): Promise<void> {
    try {
      // A Chief of Staff acts for its owner: its end is the owner's, as the summary reads it (endedHow "human").
      const [chief] =
        ender?.kind === "agent"
          ? await this.d.db
              .select({ owner: schema.agents.reportsTo })
              .from(schema.agents)
              .where(and(eq(schema.agents.id, ender.id), eq(schema.agents.chiefOfStaff, true)))
          : [];
      const by = chief?.owner ? { kind: "human" as const, id: chief.owner } : ender;
      const humans: string[] = [];
      if (by?.kind === "human") humans.push(by.id);
      const brief = await this.d.store.briefOf(sessionAgentId);
      if (brief?.fromKind === "human") humans.push(brief.fromId);
      const parentActed = by?.kind === "agent" && by.id === parentId;
      if (parentActed) {
        const since = this.d.runtimes.byId(parentId)?.loopStartedAt();
        if (since) humans.push(...(await this.d.store.humanSendersSince(parentId, since)));
      }
      if (!humans.length) return;
      const [parent, session] = await Promise.all([
        principalById(this.d.db, parentId),
        principalById(this.d.db, sessionAgentId),
      ]);
      if (!parent || !session) return;
      await this.d.actions.chatRows(
        { id: parentId, ref: parent.ref },
        humans,
        { verb, subjectKind: "agent", subject: session.ref },
        by === null
          ? { actor: { kind: "system" } }
          : by.kind === "human"
            ? { actor: { kind: "human", name: await this.humanName(by.id) } }
            : { actor: { kind: "agent" }, turnOf: parentActed ? parentId : undefined },
      );
    } catch (err) {
      this.d.log.error(
        { err, agent: sessionAgentId, verb },
        "recording a session's end or restore failed",
      );
    }
  }

  /**
   * Step 7, after the lock and `armFork`: a compaction around the brief when the context is large (§7.7), then the
   * brief as a message from the starter (a human's lands in their Chat, Q7). A failed fork's brief only queues.
   */
  private async launch(i: StartSession, p: Prepared, rt: AgentRuntime | undefined): Promise<void> {
    if (
      rt &&
      p.fork.ok &&
      p.fork.from.contextTokens >= compactThreshold(p.fork.from.contextWindow)
    ) {
      const [self, parent] = await Promise.all([
        this.d.store.agentMention(p.session.id),
        this.d.store.agentMention(i.parent.id),
      ]);
      const brief = i.brief.trim();
      const end = /[.!?]$/.test(brief) ? "" : ".";
      await rt
        .compact({
          focus: `Keep what this new topic needs and drop the rest. You are now ${self}, an agent session of ${parent}, for this topic: ${brief}${end}`,
          by: await this.d.store.principalMention(i.starter.id),
        })
        // A start that fails here errors the session itself; the brief still goes, for the retry.
        .catch((err: unknown) =>
          this.d.log.info({ err, agent: p.session.handle }, "a session's compaction wasn't queued"),
        );
    }
    await this.sendBrief(i, p.session);
  }

  /**
   * The brief as a message from the starter: a human's lands in their Chat (Q7). Its row is the session's brief (Q111):
   * what a re-fork resends and session-info names the starter of. A refused brief leaves none, and is logged.
   */
  private async sendBrief(i: StartSession, session: AgentRecord): Promise<void> {
    const from: Sender =
      i.starter.kind === "human"
        ? {
            userId: i.starter.id,
            handle: (await principalById(this.d.db, i.starter.id))?.handle ?? "",
          }
        : { agentId: i.starter.id, callId: i.callId ?? null };
    const sent = await this.d.router.send(from, [mentionOf(session.ref)], i.brief, false);
    for (const r of sent.results) {
      if (r.status === "refused") {
        this.d.log.error(
          { agent: session.handle, reason: r.reason },
          "a session's brief was refused",
        );
        continue;
      }
      await this.d.db
        .update(schema.agents)
        .set({ briefMessageId: r.id })
        .where(eq(schema.agents.id, session.id));
    }
  }

  /**
   * D59: a re-fork's new session hasn't seen the brief (it went to the dropped one), so it goes again, once, as a
   * message from its original sender (a human's lands in their Chat). Not when that brief is still waiting: the start
   * delivers it. A session with no brief (it was refused) gets nothing: no other message stands in for it.
   */
  private async resendBrief(session: AgentRecord): Promise<void> {
    const brief = await this.d.store.briefOf(session.id);
    if (!brief) {
      this.d.log.warn({ agent: session.handle }, "a re-forked session has no brief to send again");
      return;
    }
    const m = schema.messages;
    const [waiting] = await this.d.db
      .select({ id: m.id })
      .from(m)
      .where(
        and(
          eq(m.toId, session.id),
          eq(m.kind, "message"),
          eq(m.fromId, brief.fromId),
          eq(m.body, brief.body),
          inArray(m.state, ["pending", "loop_held"]),
        ),
      )
      .limit(1);
    if (waiting) return;
    const from = await principalById(this.d.db, brief.fromId);
    if (!from) return;
    const sender: Sender =
      from.kind === "human"
        ? { userId: from.id, handle: from.handle }
        : { agentId: from.id, callId: null };
    const sent = await this.d.router.send(sender, [mentionOf(session.ref)], brief.body, false);
    for (const r of sent.results)
      if (r.status === "refused")
        this.d.log.error(
          { agent: session.handle, reason: r.reason },
          "a session's brief wasn't sent again",
        );
  }
}

/** The spec §10 refusal for a name: 409 `handle_taken` with the holder, 422 `name_too_long` with the limit, 422 `name_unusable`. */
function handleRefusal(f: SessionHandleFailure): ApiError {
  if (f.code === "handle_taken")
    return refuse(409, "handle_taken", f.message, {
      state: f.state,
      ref: f.ref,
      session: f.session,
    });
  if (f.code === "name_too_long")
    return refuse(422, "name_too_long", f.message, { nameLimit: f.limit });
  return refuse(422, "name_unusable", f.message);
}

/** A cut's context size, and the model's window when the session file names it (Q91). */
const sizeOf = (c: { contextTokens: number; contextWindow?: number }) => ({
  contextTokens: c.contextTokens,
  ...(c.contextWindow !== undefined ? { contextWindow: c.contextWindow } : {}),
});

/**
 * `<sessions>/<Y>/<M>/<D>/rollout-*-<threadId>.jsonl` (Codex's fixed layout), relative to `sessions` (itself relative
 * to the workdir); undefined when there is none. I1: the agent can write these folders, so each level is checked
 * with `SafeFs` and must be a real folder; a link (at `sessions` or any level) is never followed or listed.
 */
async function findRollout(
  safe: SafeFs,
  sessions: string,
  threadId: string,
): Promise<string | undefined> {
  const isDir = async (rel: string) => (await safe.entry(rel).catch(() => null))?.isDirectory();
  const list = (rel: string) =>
    readdir(path.join(safe.root, rel), { withFileTypes: true }).catch(() => []);
  if (!(await isDir(sessions))) return undefined;
  let level = [""];
  for (let depth = 0; depth < 3; depth++) {
    const next: string[] = [];
    // A Dirent is the entry's own type: a link is never a directory here.
    for (const dir of level)
      for (const e of await list(path.join(sessions, dir)))
        if (e.isDirectory() && (await isDir(path.join(sessions, dir, e.name))))
          next.push(path.join(dir, e.name));
    level = next;
  }
  for (const dir of level)
    for (const e of await list(path.join(sessions, dir)))
      if (e.isFile() && e.name.startsWith("rollout-") && e.name.endsWith(`-${threadId}.jsonl`))
        return path.join(dir, e.name);
  return undefined;
}

/** Copies the regular files under `from` to `to` (both relative to the workdir); links are never followed. */
async function copyTree(safe: SafeFs, from: string, to: string): Promise<void> {
  const st = await safe.entry(from);
  if (!st?.isDirectory()) return;
  for (const name of await readdir(path.join(safe.root, from))) {
    const child = path.join(from, name);
    const cst = await safe.entry(child);
    if (cst?.isDirectory()) await copyTree(safe, child, path.join(to, name));
    else if (cst?.isFile()) {
      const data = await safe.readIfRegular(child);
      if (data !== undefined) await safe.writeFile(path.join(to, name), data);
    }
  }
}
