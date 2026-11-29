import { randomUUID } from "node:crypto";
import { type Db, schema } from "@open-factory/db";
import type { ProjectSummary } from "@open-factory/shared";
import { eq } from "drizzle-orm";
import type { ConfigReadModel, ConfigUser } from "../agents/config-read-model.ts";
import type { AgentRuntimes } from "../agents/runtimes.ts";
import { mentions, pgCode } from "../db-errors.ts";
import { ApiError, FieldError } from "../errors.ts";
import { FIELD_MSG } from "../field-messages.ts";
import { resolveHostFolder } from "../host-path.ts";
import type { TemplateIndex } from "../templates/template-index.ts";

type ProjectRow = typeof schema.projects.$inferSelect;
interface Grants {
  active: ConfigUser[];
  archived: ConfigUser[];
}

/** The agents whose own agent.yaml names the project: a spawned child follows its spawner and isn't granted itself. */
const direct = (users: ConfigUser[]) => users.filter((u) => !u.spawnedBy).map((u) => u.handle);

export class ProjectService {
  constructor(
    private readonly d: {
      db: Db;
      runtimes: AgentRuntimes;
      templates: Pick<TemplateIndex, "scan">;
      readModel: Pick<ConfigReadModel, "agentsUsing">;
      log?: { warn: (obj: object, msg: string) => void };
    },
  ) {}

  /**
   * The agents whose agent.yaml lists the project, plus their live spawned children, whose projects follow their
   * spawner (spec §9). Archived ones are listed apart (spec §14).
   */
  private async grants(name: string): Promise<Grants> {
    const users = await this.d.readModel.agentsUsing((y) => y.projects.includes(name));
    return {
      active: users.filter((u) => !u.archived),
      archived: users.filter((u) => u.archived),
    };
  }

  private async templatesListing(): Promise<{ name: string; projects: string[] }[]> {
    return (await this.d.templates.scan()).map((r) => ({
      name: r.name,
      projects: r.config?.projects ?? [],
    }));
  }

  private async summarize(
    row: ProjectRow,
    tpls?: { name: string; projects: string[] }[],
  ): Promise<ProjectSummary> {
    const g = await this.grants(row.name);
    const all = tpls ?? (await this.templatesListing());
    return {
      name: row.name,
      hostPath: row.hostPath,
      grantedTo: direct(g.active),
      archivedGrantedTo: direct(g.archived),
      templates: all
        .filter((t) => t.projects.includes(row.name))
        .map((t) => t.name)
        .sort(),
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

  async list(): Promise<ProjectSummary[]> {
    const rows = await this.d.db.select().from(schema.projects);
    const tpls = await this.templatesListing();
    return Promise.all(
      rows.sort((a, b) => a.name.localeCompare(b.name)).map((r) => this.summarize(r, tpls)),
    );
  }

  async create(b: { name: string; hostPath: string }): Promise<ProjectSummary> {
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
      return this.summarize(row);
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

  async update(name: string, hostPath: string): Promise<ProjectSummary> {
    const row = await this.rowByName(name);
    const real = await resolveHostFolder("hostPath", hostPath);
    if (real === row.hostPath) return this.summarize(row);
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
    // The symlink and additionalDirectories change at the next start.
    const holders = (await this.grants(row.name)).active;
    const results = await Promise.allSettled(
      holders.map((a) => this.d.runtimes.requestRestart(a.id)),
    );
    results.forEach((r, i) => {
      if (r.status === "rejected")
        this.d.log?.warn({ handle: holders[i]?.handle }, "restart after project change failed");
    });
    return this.summarize(updated);
  }

  private async inUse(name: string) {
    const g = await this.grants(name);
    if (!g.active.length && !g.archived.length) return undefined;
    const templates = (await this.templatesListing())
      .filter((t) => t.projects.includes(name))
      .map((t) => t.name)
      .sort();
    const grantedTo = direct(g.active);
    const archivedGrantedTo = direct(g.archived);
    const message = [
      grantedTo.length ? `Granted to ${mentions(grantedTo)}. Remove the grant first.` : "",
      archivedGrantedTo.length
        ? `Archived agents ${mentions(archivedGrantedTo)} still hold a grant.`
        : "",
    ]
      .filter(Boolean)
      .join(" ");
    return new ApiError(409, "project_in_use", message, {
      grantedTo,
      archivedGrantedTo,
      templates,
    });
  }

  async remove(name: string): Promise<void> {
    const row = await this.rowByName(name);
    const busy = await this.inUse(row.name);
    if (busy) throw busy;
    await this.d.db.delete(schema.projects).where(eq(schema.projects.id, row.id));
  }
}
