import { randomUUID } from "node:crypto";
import { type Db, schema } from "@open-factory/db";
import type { SecretSummary } from "@open-factory/shared";
import { eq } from "drizzle-orm";
import type { ConfigReadModel, ConfigUser } from "../agents/config-read-model.ts";
import type { AgentRuntimes } from "../agents/runtimes.ts";
import type { Vault } from "../crypto/vault.ts";
import { pgCode } from "../db-errors.ts";
import { ApiError, FieldError } from "../errors.ts";
import type { ProfileIndex } from "../profiles/profile-index.ts";

const aad = (id: string) => `secrets:${id}`;

/** Values are write-only: nothing here returns, logs or throws a value. */
export class SecretService {
  constructor(
    private readonly d: {
      db: Db;
      vault: Vault;
      readModel: Pick<ConfigReadModel, "agentsListing">;
      profiles: Pick<ProfileIndex, "usingSecret">;
      runtimes: AgentRuntimes;
      log?: { warn: (obj: object, msg: string) => void };
    },
  ) {}

  /** Restart every user; one failure is logged by handle and never aborts the rest or the write. */
  private async restartAll(users: { id: string; handle: string }[]) {
    const results = await Promise.allSettled(
      users.map((u) => this.d.runtimes.requestRestart(u.id)),
    );
    results.forEach((r, i) => {
      if (r.status === "rejected")
        this.d.log?.warn({ handle: users[i]?.handle }, "restart after secret change failed");
    });
  }

  /** The agents whose agent.yaml maps any env name to `key`, archived ones included and marked; one entry per agent. */
  private usersOf(key: string): Promise<ConfigUser[]> {
    return this.d.readModel.agentsListing((y) => Object.values(y.secrets).includes(key));
  }

  private live(users: ConfigUser[]) {
    return users.filter((u) => !u.archived);
  }

  async usedBy(key: string): Promise<SecretSummary["usedBy"]> {
    const [profiles, users] = await Promise.all([
      this.d.profiles.usingSecret(key),
      this.usersOf(key),
    ]);
    return {
      profiles,
      agents: users.map((u) => ({ handle: u.handle, archived: u.archived })),
    };
  }

  private async summary(row: typeof schema.secrets.$inferSelect): Promise<SecretSummary> {
    return {
      key: row.key,
      displayName: row.displayName,
      updatedAt: row.updatedAt.toISOString(),
      usedBy: await this.usedBy(row.key),
    };
  }

  private async find(key: string) {
    const [row] = await this.d.db.select().from(schema.secrets).where(eq(schema.secrets.key, key));
    if (!row) throw notFound();
    return row;
  }

  async list(): Promise<SecretSummary[]> {
    const rows = await this.d.db.select().from(schema.secrets);
    rows.sort((a, b) => a.displayName.localeCompare(b.displayName) || a.key.localeCompare(b.key));
    return Promise.all(rows.map((r) => this.summary(r)));
  }

  async create(b: { key: string; displayName: string; value: string }): Promise<SecretSummary> {
    const id = randomUUID();
    let row: typeof schema.secrets.$inferSelect | undefined;
    try {
      [row] = await this.d.db
        .insert(schema.secrets)
        .values({
          id,
          key: b.key,
          displayName: b.displayName,
          valueEnc: this.d.vault.seal(b.value, aad(id)),
        })
        .onConflictDoNothing({ target: schema.secrets.key })
        .returning();
    } catch (err) {
      if (!pgCode(err, "23505")) throw err;
    }
    if (!row) throw new FieldError("key", "Key already in use.");
    // Agents may already reference a key that did not exist yet: they get the value now.
    await this.restartAll(this.live(await this.usersOf(b.key)));
    return this.summary(row);
  }

  /** The label changes; the value does not, so nobody restarts and `updatedAt` (the value's age) stays. */
  async setDisplayName(key: string, displayName: string): Promise<SecretSummary> {
    const existing = await this.find(key);
    const [row] = await this.d.db
      .update(schema.secrets)
      .set({ displayName, updatedAt: existing.updatedAt })
      .where(eq(schema.secrets.key, key))
      .returning();
    if (!row) throw notFound();
    return this.summary(row);
  }

  async replaceValue(key: string, value: string): Promise<SecretSummary> {
    const existing = await this.find(key);
    const [row] = await this.d.db
      .update(schema.secrets)
      .set({ valueEnc: this.d.vault.seal(value, aad(existing.id)), updatedAt: new Date() })
      .where(eq(schema.secrets.id, existing.id))
      .returning();
    if (!row) throw notFound();
    await this.restartAll(this.live(await this.usersOf(key)));
    return this.summary(row);
  }

  async remove(key: string): Promise<void> {
    const users = await this.usersOf(key);
    const deleted = await this.d.db
      .delete(schema.secrets)
      .where(eq(schema.secrets.key, key))
      .returning({ id: schema.secrets.id });
    if (!deleted.length) throw notFound();
    // A revoked (maybe leaked) value must leave live processes.
    await this.restartAll(this.live(users));
  }
}

const notFound = () => new ApiError(404, "secret_not_found", "No such secret.");
