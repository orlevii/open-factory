import { createHash } from "node:crypto";
import { type Db, schema } from "@brownie/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { ApiError } from "../errors.ts";

export const CONFIG_STALE =
  "This configuration changed since you opened it. Reload to see the change.";

const { configDocuments } = schema;

/** agent: its principal id; profile or kit: its name. */
export type DocOwner = { kind: "agent" | "profile" | "kit"; id: string };

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** The config documents in Postgres: one row per (owner, name), written atomically per owner. */
export class ConfigDocuments {
  constructor(private readonly db: Db) {}

  hashOf(content: string): string {
    return sha256(content);
  }

  async read(o: DocOwner): Promise<Map<string, { content: string; hash: string }>> {
    const rows = await this.db
      .select()
      .from(configDocuments)
      .where(and(eq(configDocuments.ownerKind, o.kind), eq(configDocuments.ownerId, o.id)));
    return new Map(rows.map((r) => [r.name, { content: r.content, hash: r.hash }]));
  }

  /**
   * Writes the files in one transaction; `null` deletes. When `base` is given, each named document's current hash
   * must equal it (null: the document must not exist), else CONFIG_STALE and nothing is written.
   * Returns the new hash of every written document.
   */
  async write(
    o: DocOwner,
    files: Record<string, string | null>,
    base?: Record<string, string | null>,
  ): Promise<Record<string, string>> {
    const names = Object.keys(files);
    return this.db.transaction(async (tx) => {
      // FOR UPDATE can't lock a row that doesn't exist yet, so the owner is also serialised on an advisory lock.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${o.kind}:${o.id}`}))`);
      const locked = await tx
        .select({ name: configDocuments.name, hash: configDocuments.hash })
        .from(configDocuments)
        .where(and(eq(configDocuments.ownerKind, o.kind), eq(configDocuments.ownerId, o.id)))
        .for("update");
      if (base) {
        const current = new Map(locked.map((r) => [r.name, r.hash]));
        for (const [name, hash] of Object.entries(base)) {
          if ((current.get(name) ?? null) !== hash)
            throw new ApiError(409, "config_stale", CONFIG_STALE);
        }
      }
      const hashes: Record<string, string> = {};
      const removed = names.filter((n) => files[n] === null);
      if (removed.length > 0) {
        await tx
          .delete(configDocuments)
          .where(
            and(
              eq(configDocuments.ownerKind, o.kind),
              eq(configDocuments.ownerId, o.id),
              inArray(configDocuments.name, removed),
            ),
          );
      }
      for (const name of names) {
        const content = files[name];
        if (content == null) continue;
        const hash = sha256(content);
        hashes[name] = hash;
        await tx
          .insert(configDocuments)
          .values({ ownerKind: o.kind, ownerId: o.id, name, content, hash })
          .onConflictDoUpdate({
            target: [configDocuments.ownerKind, configDocuments.ownerId, configDocuments.name],
            set: { content, hash, updatedAt: new Date() },
          });
      }
      return hashes;
    });
  }

  async removeOwner(o: DocOwner): Promise<void> {
    await this.db
      .delete(configDocuments)
      .where(and(eq(configDocuments.ownerKind, o.kind), eq(configDocuments.ownerId, o.id)));
  }

  async owners(kind: DocOwner["kind"]): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ id: configDocuments.ownerId })
      .from(configDocuments)
      .where(eq(configDocuments.ownerKind, kind))
      .orderBy(configDocuments.ownerId);
    return rows.map((r) => r.id);
  }
}
