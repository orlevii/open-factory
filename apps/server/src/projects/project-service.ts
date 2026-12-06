import { randomUUID } from "node:crypto";
import { type Db, schema } from "@open-factory/db";
import type { Actor, ProjectSummary } from "@open-factory/shared";
import { eq } from "drizzle-orm";
import type { ConfigAgent, ConfigReadModel, ConfigUser } from "../agents/config-read-model.ts";
import type { AgentRuntimes } from "../agents/runtimes.ts";
import type { OrgActionsPort } from "../chief-of-staff/org-actions.ts";
import { mentions, pgCode } from "../db-errors.ts";
import { ApiError, FieldError } from "../errors.ts";
import { FIELD_MSG } from "../field-messages.ts";
import { resolveHostFolder } from "../host-path.ts";
import { carriesAny } from "../kits/carries.ts";
import type { KitIndex } from "../kits/kit-index.ts";
import { hiddenOwnerLabels, labelsOf } from "../principals/hidden-agents.ts";
import { SYSTEM, type Viewer } from "../principals/viewer.ts";

type ProjectRow = typeof schema.projects.$inferSelect;
interface Grants {
  active: ConfigUser[];
  archived: ConfigUser[];
  /** The kits whose kit.yaml `projects:` names it. */
  kits: string[];
}

/** The agents whose own agent.yaml names the project: a spawned child follows its spawner and isn't granted itself. */
const direct = (users: ConfigUser[]) => users.filter((u) => !u.spawnedBy).map((u) => u.handle);

/** What a projects list reads once for all its projects. */
type Snapshot = {
  indexed: Awaited<ReturnType<KitIndex["indexed"]>>;
  agents: ConfigAgent[];
};

export class ProjectService {
  constructor(
    private readonly d: {
      db: Db;
      runtimes: AgentRuntimes;
      readModel: Pick<ConfigReadModel, "agents" | "agentsUsing">;
      /** The indexed kits (a lock-free table read: no kit lock is taken here). */
      kits: Pick<KitIndex, "indexed">;
      log?: { warn: (obj: object, msg: string) => void };
      /** Records a project write once it has committed (spec §6.2). */
      actions?: OrgActionsPort;
    },
  ) {}

  /**
   * The agents whose agent.yaml lists the project or carries a kit (every agent for `default`) whose kit.yaml lists
   * it, plus their live spawned children, whose projects follow their spawner (spec §9). Archived ones are listed
   * apart (spec §14). The kits come from the index (invalid-but-parsed ones too). Every agent (restarts, the refusal)
   * unless `snapshot` narrows it to a viewer's.
   */
  private async grants(name: string, snapshot?: Snapshot): Promise<Grants> {
    const { indexed, agents } = snapshot ?? (await this.snapshot(SYSTEM));
    const kits = indexed.filter((k) => (k.config.projects ?? []).includes(name)).map((k) => k.name);
    const carries = carriesAny(kits);
    const users = await this.d.readModel.agentsUsing(
      (y) => y.projects.includes(name) || carries(y.kits),
      { agents },
    );
    return {
      active: users.filter((u) => !u.archived),
      archived: users.filter((u) => u.archived),
      kits,
    };
  }

  /** The kits and the agents' configs `viewer` may see, read once for every project a list summarizes. */
  private async snapshot(viewer: Viewer): Promise<Snapshot> {
    const [indexed, agents] = await Promise.all([
      this.d.kits.indexed(),
      this.d.readModel.agents(viewer),
    ]);
    return { indexed, agents };
  }

  /** `snapshot`: `viewer`'s, read once by a list. */
  private async summarize(
    row: ProjectRow,
    viewer: Viewer,
    snapshot?: Snapshot,
  ): Promise<ProjectSummary> {
    const g = await this.grants(row.name, snapshot ?? (await this.snapshot(viewer)));
    return {
      name: row.name,
      hostPath: row.hostPath,
      grantedTo: direct(g.active),
      archivedGrantedTo: direct(g.archived),
    };
  }

  private async rowByName(name: string) {
    const [row] = await this.d.db
      .select()
      .from(schema.projects)
      .where(eq(schema.projects.name, name));
    if (!row) throw new ApiError(404, "project_not_found", `No project named ${name}.`);
    return row;
  }

  private async assertPathFree(real: string, exceptId?: string) {
    const [other] = await this.d.db
      .select({ id: schema.projects.id, name: schema.projects.name })
      .from(schema.projects)
      .where(eq(schema.projects.hostPath, real));
    if (other && other.id !== exceptId) throw new FieldError("hostPath", FIELD_MSG.folderInUse);
  }

  /** Spec §6.2: an actor's project write, after it committed; a route that passes no actor records nothing. */
  private async emit(
    actor: Actor | undefined,
    verb: "project_created" | "project_updated" | "project_deleted",
    name: string,
  ): Promise<void> {
    if (actor) await this.d.actions?.emit(actor, { verb, subjectKind: "project", subject: name });
  }

  async list(viewer: Viewer): Promise<ProjectSummary[]> {
    const rows = await this.d.db.select().from(schema.projects);
    const snapshot = await this.snapshot(viewer);
    return Promise.all(
      rows
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((r) => this.summarize(r, viewer, snapshot)),
    );
  }

  async create(
    b: { name: string; hostPath: string },
    viewer: Viewer,
    actor?: Actor,
  ): Promise<ProjectSummary> {
    const exists = () =>
      new ApiError(409, "project_exists", `A project named ${b.name} already exists.`);
    const [taken] = await this.d.db
      .select({ id: schema.projects.id })
      .from(schema.projects)
      .where(eq(schema.projects.name, b.name));
    if (taken) throw exists();
    const real = await resolveHostFolder("hostPath", b.hostPath);
    await this.assertPathFree(real);
    try {
      const [row] = await this.d.db
        .insert(schema.projects)
        .values({ id: randomUUID(), name: b.name, hostPath: real })
        .returning();
      if (!row) throw new Error("project insert returned no row");
      await this.emit(actor, "project_created", row.name);
      return this.summarize(row, viewer);
    } catch (err) {
      if (!pgCode(err, "23505")) throw err;
      // Lost a race: report whichever unique value collided.
      const [byName] = await this.d.db
        .select({ id: schema.projects.id })
        .from(schema.projects)
        .where(eq(schema.projects.name, b.name));
      if (byName) throw exists();
      await this.assertPathFree(real);
      throw err;
    }
  }

  async update(
    name: string,
    hostPath: string,
    viewer: Viewer,
    actor?: Actor,
  ): Promise<ProjectSummary> {
    const row = await this.rowByName(name);
    const real = await resolveHostFolder("hostPath", hostPath);
    if (real === row.hostPath) return this.summarize(row, viewer);
    await this.assertPathFree(real, row.id);
    let updated: ProjectRow | undefined;
    try {
      [updated] = await this.d.db
        .update(schema.projects)
        .set({ hostPath: real, updatedAt: new Date() })
        .where(eq(schema.projects.id, row.id))
        .returning();
    } catch (err) {
      if (pgCode(err, "23505")) await this.assertPathFree(real, row.id);
      throw err;
    }
    if (!updated) throw new ApiError(404, "project_not_found", `No project named ${name}.`);
    await this.emit(actor, "project_updated", updated.name);
    // The symlink and additionalDirectories change at the next start.
    const holders = (await this.grants(row.name)).active;
    const results = await Promise.allSettled(
      holders.map((a) => this.d.runtimes.requestRestart(a.id)),
    );
    results.forEach((r, i) => {
      if (r.status === "rejected")
        this.d.log?.warn({ handle: holders[i]?.handle }, "restart after project change failed");
    });
    return this.summarize(updated, viewer);
  }

  /** Every holder refuses; one `viewer` can't see is named by its owner's label, never its handle (vis §8). */
  private async inUse(name: string, viewer: Viewer) {
    const g = await this.grants(name);
    if (!g.active.length && !g.archived.length && !g.kits.length) return undefined;
    const hidden = await hiddenOwnerLabels(
      this.d.db,
      viewer,
      [...g.active, ...g.archived].filter((u) => !u.spawnedBy).map((u) => u.id),
    );
    const seen = (u: ConfigUser) => !hidden.has(u.id);
    const grantedTo = direct(g.active.filter(seen));
    const archivedGrantedTo = direct(g.archived.filter(seen));
    const chiefsOfStaff = labelsOf(hidden);
    const message = [
      grantedTo.length ? `Granted to ${mentions(grantedTo)}. Remove the grant first.` : "",
      archivedGrantedTo.length
        ? `Archived agents ${mentions(archivedGrantedTo)} still hold a grant.`
        : "",
      g.kits.length
        ? `Named in ${g.kits.length === 1 ? "kit" : "kits"} ${g.kits.join(", ")}. Remove it from the ${g.kits.length === 1 ? "kit" : "kits"} first.`
        : "",
      chiefsOfStaff.length ? `Granted to: ${chiefsOfStaff.join(", ")}.` : "",
    ]
      .filter(Boolean)
      .join(" ");
    return new ApiError(409, "project_in_use", message, {
      grantedTo,
      archivedGrantedTo,
      kits: g.kits,
      ...(chiefsOfStaff.length ? { chiefsOfStaff } : {}),
    });
  }

  async remove(name: string, viewer: Viewer, actor?: Actor): Promise<void> {
    const row = await this.rowByName(name);
    const busy = await this.inUse(row.name, viewer);
    if (busy) throw busy;
    await this.d.db.delete(schema.projects).where(eq(schema.projects.id, row.id));
    await this.emit(actor, "project_deleted", row.name);
  }
}
