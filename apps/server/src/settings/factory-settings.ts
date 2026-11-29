import { type Db, schema } from "@open-factory/db";
import {
  type FactorySettingsDto,
  type FactorySettingsValues,
  type InheritedDefault,
  readFactorySettingsValues,
} from "@open-factory/shared";
import { eq, sql } from "drizzle-orm";
import type { ConfigReadModel } from "../agents/config-read-model.ts";
import { ApiError } from "../errors.ts";

export type { FactorySettingsValues };

type Current = FactorySettingsValues & { updatedAt: Date | null; updatedBy: string | null };
type Listener = (prev: FactorySettingsValues, next: FactorySettingsValues) => void;
type Log = { error: (obj: object, msg: string) => void };

const ROW_ID = 1;
type Row = typeof schema.factorySettings.$inferSelect;
/** The stored object read per key: a missing or invalid key reads as its default. */
const fromRow = (r: Row): Current => ({
  ...readFactorySettingsValues(r.settings),
  updatedAt: r.updatedAt,
  updatedBy: r.updatedBy,
});
const values = ({ updatedAt: _at, updatedBy: _by, ...v }: Current): FactorySettingsValues => v;

/**
 * S10 §8.1–8.2: the single `factory_settings` row, loaded at boot with an in-memory copy (one process, ADR 0013).
 * Consumers take the getters, never a value, so an update reaches them on their next read.
 */
export class FactorySettings {
  private listeners: Listener[] = [];

  private constructor(
    private readonly db: Db,
    private readonly readModel: Pick<ConfigReadModel, "agentsUsing" | "inheritors">,
    private current: Current,
    private readonly log: Log,
  ) {}

  static async load(
    db: Db,
    readModel: Pick<ConfigReadModel, "agentsUsing" | "inheritors">,
    log: Log = console,
  ): Promise<FactorySettings> {
    const [row] = await db
      .select()
      .from(schema.factorySettings)
      .where(eq(schema.factorySettings.id, ROW_ID));
    if (!row) throw new Error("factory_settings has no row; run the migrations");
    return new FactorySettings(db, readModel, fromRow(row), log);
  }

  get(): Current {
    return { ...this.current };
  }

  /** Per default, who inherits it (spec §13.2): handles only, archived marked. */
  async inheritors(): Promise<FactorySettingsDto["inheritors"]> {
    const all = await this.readModel.inheritors();
    const list = (k: InheritedDefault) =>
      all[k].map((u) => ({ handle: u.handle, archived: u.archived }));
    return {
      model: list("model"),
      effort: list("effort"),
      image: list("image"),
      credential: list("credential"),
    };
  }

  readonly warmWindowMinutes = (): number => this.current.warmWindowMinutes;
  /** The setting is stored in seconds; every consumer reads milliseconds. */
  readonly memberUpdateDebounceMs = (): number => this.current.memberUpdateDebounceSeconds * 1000;

  /** Loop guard (I8 §6.1): the per-direction message count that trips a hold. */
  readonly loopGuardMessages = (): number => this.current.loopGuardMessages;
  /** Loop guard window; stored in minutes, read in milliseconds. */
  readonly loopGuardWindowMs = (): number => this.current.loopGuardWindowMinutes * 60_000;

  /**
   * The default credential is in use while an agent relies on it (spec §7.1, ADR 0010): clearing it is refused while any
   * agent sets no credential of its own, listing them, archived ones apart.
   */
  private async assertClearable(patch: Partial<FactorySettingsValues>) {
    if (!Object.hasOwn(patch, "defaultCredential") || patch.defaultCredential !== undefined) return;
    if (this.current.defaultCredential === undefined) return;
    const users = await this.readModel.agentsUsing((y) => !y.credential);
    if (!users.length) return;
    const handles = (archived: boolean) => [
      ...new Set(users.filter((u) => u.archived === archived).map((u) => u.spawnedBy ?? u.handle)),
    ];
    const usedBy = handles(false);
    const archivedUsedBy = handles(true);
    const n = usedBy.length + archivedUsedBy.length;
    throw new ApiError(409, "credential_in_use", `In use by ${n} agent${n === 1 ? "" : "s"}.`, {
      usedBy,
      archivedUsedBy,
    });
  }

  /**
   * Merges the patch into the stored object (one statement, so concurrent patches of different keys both land); a key
   * given as `undefined` is removed. Then swaps the copy (from what the row now holds), then calls the listeners. A
   * listener that throws is logged and never fails the update: the row and the copy have already changed. Returns the
   * keys whose value changed, with the values before and after this statement.
   */
  async update(
    patch: Partial<FactorySettingsValues>,
    userId: string,
  ): Promise<{
    changed: (keyof FactorySettingsValues)[];
    before: FactorySettingsValues;
    after: FactorySettingsValues;
  }> {
    await this.assertClearable(patch);
    const cleared = Object.keys(patch).filter(
      (k) => patch[k as keyof FactorySettingsValues] === undefined,
    );
    const base = cleared.length
      ? sql`(${schema.factorySettings.settings} - array[${sql.join(
          cleared.map((k) => sql`${k}`),
          sql`, `,
        )}]::text[])`
      : sql`${schema.factorySettings.settings}`;
    const [row] = await this.db
      .update(schema.factorySettings)
      .set({
        settings: sql`${base} || ${JSON.stringify(patch)}::jsonb`,
        updatedAt: new Date(),
        updatedBy: userId,
      })
      .where(eq(schema.factorySettings.id, ROW_ID))
      .returning();
    if (!row) throw new Error("factory_settings has no row; run the migrations");
    const prev = values(this.current);
    this.current = fromRow(row);
    const next = values(this.current);
    for (const fn of this.listeners) {
      try {
        fn(prev, next);
      } catch (err) {
        this.log.error({ err }, "a factory settings listener failed");
      }
    }
    const keys = new Set([...Object.keys(prev), ...Object.keys(next)]) as Set<
      keyof FactorySettingsValues
    >;
    return { changed: [...keys].filter((k) => prev[k] !== next[k]), before: prev, after: next };
  }

  onChange(fn: Listener): void {
    this.listeners.push(fn);
  }
}
