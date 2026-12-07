import { randomUUID } from "node:crypto";
import { type Db, schema } from "@open-factory/db";
import type { Actor, AgentYaml, SecretSummary } from "@open-factory/shared";
import { eq, inArray, sql } from "drizzle-orm";
import type { ConfigAgent, ConfigReadModel, ConfigUser } from "../agents/config-read-model.ts";
import type { Exec } from "../agents/event-store.ts";
import type { AgentRuntimes } from "../agents/runtimes.ts";
import type { OrgActionsPort } from "../chief-of-staff/org-actions.ts";
import type { Vault } from "../crypto/vault.ts";
import { pgCode } from "../db-errors.ts";
import { ApiError, FieldError } from "../errors.ts";
import { carriesAny } from "../kits/carries.ts";
import type { KitIndex } from "../kits/kit-index.ts";
import type { Viewer } from "../principals/viewer.ts";
import type { ProfileIndex } from "../profiles/profile-index.ts";

const aad = (id: string) => `secrets:${id}`;

/** The secrets an agent.yaml names: its `secrets:` map and the browser's proxy password (browser spec §10). */
const keysOf = (y: AgentYaml): string[] => [
  ...Object.values(y.secrets),
  ...(y.browser?.proxy?.password !== undefined ? [y.browser.proxy.password] : []),
];

/**
 * A secret's value by key, for the factory's own use (the browser's proxy password, written only to proxy.conf);
 * undefined when there is no such secret. Never log it.
 */
export async function secretValue(db: Db, vault: Vault, key: string): Promise<string | undefined> {
  const [row] = await db.select().from(schema.secrets).where(eq(schema.secrets.key, key));
  return row ? vault.open(row.valueEnc, aad(row.id)) : undefined;
}

/** Values are write-only: nothing here returns, logs or throws a value. */
export class SecretService {
  constructor(
    private readonly d: {
      db: Db;
      vault: Vault;
      readModel: Pick<ConfigReadModel, "agents" | "agentsListing">;
      profiles: Pick<ProfileIndex, "usingSecret" | "secretUsers">;
      /** The indexed kits (a lock-free table read: no kit lock is taken here). */
      kits: Pick<KitIndex, "indexed">;
      runtimes: AgentRuntimes;
      log?: { warn: (obj: object, msg: string) => void };
      /** Records a rename or delete once it has committed (spec §6.2): by display name, never the value. */
      actions?: OrgActionsPort;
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

  /** Secret key -> the sorted names of the indexed kits whose `secrets:` map names it (invalid-but-parsed ones too). */
  private async kitsByKey(): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    for (const k of await this.d.kits.indexed())
      for (const key of new Set(Object.values(k.config.secrets ?? {})))
        out.set(key, [...(out.get(key) ?? []), k.name]);
    return out;
  }

  /**
   * The agents using `key`: their own agent.yaml maps an env name to it or names it as the browser's proxy password
   * (browser spec §10), or their own `kits:` list (a spawned agent's
   * copied one; every agent for `default`) carries a kit in `viaKits`. Archived ones included and marked; one entry
   * per agent however many ways it reaches the key. Every agent: the one list every restart reads; a display passes
   * its viewer's snapshot (vis §4.4, a Chief of Staff shows only to its owner).
   */
  private async usersOf(
    key: string,
    viaKits?: string[],
    snapshot?: ConfigAgent[],
  ): Promise<ConfigUser[]> {
    const carries = carriesAny(viaKits ?? (await this.kitsByKey()).get(key) ?? []);
    return this.d.readModel.agentsListing(
      (y) => keysOf(y).includes(key) || carries(y.kits),
      snapshot,
    );
  }

  private live(users: ConfigUser[]) {
    return users.filter((u) => !u.archived);
  }

  /**
   * `kits`: the kits mapping the key. `profiles`: those mapping it themselves or carrying one of those kits (a spawn is
   * granted it). `agents`: see `usersOf`, those `viewer` may see.
   */
  async usedBy(key: string, viewer: Viewer): Promise<SecretSummary["usedBy"]> {
    const kits = (await this.kitsByKey()).get(key) ?? [];
    const [profiles, users] = await Promise.all([
      this.d.profiles.usingSecret(key, kits),
      this.d.readModel.agents(viewer).then((seen) => this.usersOf(key, kits, seen)),
    ]);
    return {
      kits,
      profiles,
      agents: users.map((u) => ({ handle: u.handle, archived: u.archived })),
    };
  }

  private async summary(
    row: typeof schema.secrets.$inferSelect,
    viewer: Viewer,
  ): Promise<SecretSummary> {
    const [usedBy, names] = await Promise.all([
      this.usedBy(row.key, viewer),
      this.providerNames([row]),
    ]);
    return {
      key: row.key,
      displayName: row.displayName,
      updatedAt: row.updatedAt.toISOString(),
      usedBy,
      ...providedOf(row, names),
    };
  }

  /** Spec §9.8: the names of the humans who provided these rows' values through a form, by user id. */
  private async providerNames(
    rows: (typeof schema.secrets.$inferSelect)[],
  ): Promise<Map<string, string>> {
    const ids = [...new Set(rows.flatMap((r) => (r.providedBy ? [r.providedBy] : [])))];
    if (!ids.length) return new Map();
    const users = await this.d.db
      .select({ id: schema.users.id, name: schema.users.name })
      .from(schema.users)
      .where(inArray(schema.users.id, ids));
    return new Map(users.map((u) => [u.id, u.name]));
  }

  private async find(key: string) {
    const [row] = await this.d.db.select().from(schema.secrets).where(eq(schema.secrets.key, key));
    if (!row) throw notFound();
    return row;
  }

  async list(viewer: Viewer): Promise<SecretSummary[]> {
    const kits = await this.kitsByKey();
    const [rows, agents, profiles] = await Promise.all([
      this.d.db.select().from(schema.secrets),
      this.d.readModel.agents(viewer),
      this.d.profiles.secretUsers(kits),
    ]);
    const names = await this.providerNames(rows);
    rows.sort((a, b) => a.displayName.localeCompare(b.displayName) || a.key.localeCompare(b.key));
    const carriers = [...kits].map(([key, names]) => [key, carriesAny(names)] as const);
    const byKey = new Map<string, ConfigUser[]>();
    for (const a of agents) {
      if (!a.yaml) continue;
      const keys = new Set(keysOf(a.yaml));
      for (const [key, carries] of carriers) if (carries(a.yaml.kits)) keys.add(key);
      for (const key of keys) byKey.set(key, [...(byKey.get(key) ?? []), a]);
    }
    return rows.map((r) => ({
      key: r.key,
      displayName: r.displayName,
      updatedAt: r.updatedAt.toISOString(),
      usedBy: {
        kits: kits.get(r.key) ?? [],
        profiles: profiles.get(r.key) ?? [],
        agents: (byKey.get(r.key) ?? [])
          .map((u) => ({ handle: u.handle, archived: u.archived }))
          .sort((x, y) => x.handle.localeCompare(y.handle)),
      },
      ...providedOf(r, names),
    }));
  }

  async create(
    b: { key: string; displayName: string; value: string },
    viewer: Viewer,
  ): Promise<SecretSummary> {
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
    return this.summary(row, viewer);
  }

  /** The label changes; the value does not, so nobody restarts and `updatedAt` (the value's age) stays. */
  async setDisplayName(
    key: string,
    displayName: string,
    viewer: Viewer,
    actor: Actor,
  ): Promise<SecretSummary> {
    const [row] = await this.d.db
      .update(schema.secrets)
      .set({ displayName, updatedAt: sql`${schema.secrets.updatedAt}` })
      .where(eq(schema.secrets.key, key))
      .returning();
    if (!row) throw notFound();
    await this.d.actions?.emit(actor, {
      verb: "secret_renamed",
      subjectKind: "secret",
      subject: row.displayName,
    });
    return this.summary(row, viewer);
  }

  async replaceValue(key: string, value: string, viewer: Viewer): Promise<SecretSummary> {
    const existing = await this.find(key);
    // A value pasted by hand is no longer the one a form's addressee provided: its provenance goes with it.
    const [row] = await this.d.db
      .update(schema.secrets)
      .set({
        valueEnc: this.d.vault.seal(value, aad(existing.id)),
        updatedAt: new Date(),
        providedBy: null,
        providedAt: null,
      })
      .where(eq(schema.secrets.id, existing.id))
      .returning();
    if (!row) throw notFound();
    await this.restartAll(this.live(await this.usersOf(key)));
    return this.summary(row, viewer);
  }

  /**
   * Chief of Staff spec §9.6 step 2: a form answer's new secret, inside the caller's transaction `tx`, with
   * `providedBy` (the addressee) and `providedAt` set. A key taken meanwhile (another create since the caller looked)
   * is a 409 that leaves `tx` usable. Resolves to the restart of the agents that already named the key, for the caller
   * to run once `tx` has committed. Never returns, logs or throws the value.
   */
  async createProvided(
    tx: Exec,
    b: { key: string; displayName: string; value: string; providedBy: string },
  ): Promise<{ afterCommit: () => Promise<void> }> {
    const id = randomUUID();
    const now = new Date();
    const [row] = await tx
      .insert(schema.secrets)
      .values({
        id,
        key: b.key,
        displayName: b.displayName,
        valueEnc: this.d.vault.seal(b.value, aad(id)),
        providedBy: b.providedBy,
        providedAt: now,
      })
      .onConflictDoNothing({ target: schema.secrets.key })
      .returning({ id: schema.secrets.id });
    if (!row) throw secretChanged();
    return { afterCommit: async () => this.restartAll(this.live(await this.usersOf(b.key))) };
  }

  /**
   * Spec §9.6 step 2: a form answer's new value for the existing secret `key`, inside `tx`, with `providedBy` and
   * `providedAt` set. Resolves to the restart of every live agent using it, for the caller to run once `tx` has
   * committed (spec: they restart at their next idle moment). Never returns, logs or throws the value.
   */
  async replaceProvided(
    tx: Exec,
    b: { key: string; value: string; providedBy: string },
  ): Promise<{ afterCommit: () => Promise<void> }> {
    const [existing] = await tx
      .select({ id: schema.secrets.id })
      .from(schema.secrets)
      .where(eq(schema.secrets.key, b.key))
      .for("update");
    if (!existing) throw secretChanged();
    const now = new Date();
    await tx
      .update(schema.secrets)
      .set({
        valueEnc: this.d.vault.seal(b.value, aad(existing.id)),
        updatedAt: now,
        providedBy: b.providedBy,
        providedAt: now,
      })
      .where(eq(schema.secrets.id, existing.id));
    return { afterCommit: async () => this.restartAll(this.live(await this.usersOf(b.key))) };
  }

  async remove(key: string, actor: Actor): Promise<void> {
    const users = await this.usersOf(key);
    const deleted = await this.d.db
      .delete(schema.secrets)
      .where(eq(schema.secrets.key, key))
      .returning({ id: schema.secrets.id, displayName: schema.secrets.displayName });
    const [gone] = deleted;
    if (!gone) throw notFound();
    await this.d.actions?.emit(actor, {
      verb: "secret_deleted",
      subjectKind: "secret",
      subject: gone.displayName,
    });
    // A revoked (maybe leaked) value must leave live processes.
    await this.restartAll(this.live(users));
  }
}

/** Spec §9.8: `provided` when a form provided the value and its human still exists; nothing otherwise. */
function providedOf(
  row: typeof schema.secrets.$inferSelect,
  names: Map<string, string>,
): Pick<SecretSummary, "provided"> {
  const by = row.providedBy ? names.get(row.providedBy) : undefined;
  return by !== undefined && row.providedAt
    ? { provided: { by, at: row.providedAt.toISOString() } }
    : {};
}

const notFound = () => new ApiError(404, "secret_not_found", "No such secret.");
/** A form answer raced a change to the same key (created or deleted since the card read it). */
const secretChanged = () =>
  new ApiError(
    409,
    "secret_changed",
    "This secret changed since you opened the request. Reload and try again.",
  );
