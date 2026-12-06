import { type Db, schema } from "@open-factory/db";
import {
  type Actor,
  type FactorySettingsValues,
  patchFactorySettingsSchema,
  readFactorySettingsValues,
} from "@open-factory/shared";
import { eq, sql } from "drizzle-orm";
import type { OrgActionsPort } from "../chief-of-staff/org-actions.ts";
import { ApiError } from "../errors.ts";

export type { FactorySettingsValues };

type Current = FactorySettingsValues & {
  updatedAt: Date | null;
  /** The principal (a human or an agent) that made the last change. */
  updatedBy: string | null;
};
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
 * A settings body as a patch, for the Settings page and the Chief of Staff's tool alike: every rejection is
 * `invalid_settings` (strict: a key is never ignored), with the first issue's sentence as its message. An absent key is
 * left alone.
 */
export function parseFactorySettingsPatch(body: unknown): Partial<FactorySettingsValues> {
  const r = patchFactorySettingsSchema.safeParse(body ?? {});
  if (!r.success) {
    const fields: Record<string, string> = {};
    for (const issue of r.error.issues) {
      const field = issue.path[0] ?? (issue.code === "unrecognized_keys" ? issue.keys[0] : "");
      if (field !== undefined && field !== "" && !(String(field) in fields)) {
        fields[String(field)] = issue.message;
      }
    }
    throw new ApiError(400, "invalid_settings", r.error.issues[0]?.message ?? "Invalid settings.", {
      fields,
    });
  }
  return Object.fromEntries(
    Object.entries(r.data).filter(([, v]) => v !== undefined),
  ) as Partial<FactorySettingsValues>;
}

/**
 * S10 §8.1–8.2: the single `factory_settings` row, loaded at boot with an in-memory copy (one process, ADR 0013).
 * Consumers take the getters, never a value, so an update reaches them on their next read.
 */
export class FactorySettings {
  private listeners: Listener[] = [];

  private constructor(
    private readonly db: Db,
    private current: Current,
    private readonly log: Log,
    private readonly actions?: () => OrgActionsPort,
  ) {}

  /** `actions`: records an actor's change (spec §6.2); lazy, as it is built after the settings load. */
  static async load(
    db: Db,
    log: Log = console,
    actions?: () => OrgActionsPort,
  ): Promise<FactorySettings> {
    const [row] = await db
      .select()
      .from(schema.factorySettings)
      .where(eq(schema.factorySettings.id, ROW_ID));
    if (!row) throw new Error("factory_settings has no row; run the migrations");
    return new FactorySettings(db, fromRow(row), log, actions);
  }

  get(): Current {
    return { ...this.current };
  }

  readonly warmWindowMinutes = (): number => this.current.warmWindowMinutes;
  /** The setting is stored in seconds; every consumer reads milliseconds. */
  readonly memberUpdateDebounceMs = (): number => this.current.memberUpdateDebounceSeconds * 1000;

  /** Loop guard (I8 §6.1): the per-direction message count that trips a hold. */
  readonly loopGuardMessages = (): number => this.current.loopGuardMessages;
  /** Loop guard window; stored in minutes, read in milliseconds. */
  readonly loopGuardWindowMs = (): number => this.current.loopGuardWindowMinutes * 60_000;

  /**
   * Merges the patch into the stored object (one statement, so concurrent patches of different keys both land); a key
   * given as `undefined` is removed. Then swaps the copy (from what the row now holds), then calls the listeners. A
   * listener that throws is logged and never fails the update: the row and the copy have already changed. Returns the
   * keys whose value changed, with the values before and after this statement.
   */
  async update(
    patch: Partial<FactorySettingsValues>,
    /** The editor's principal id: a human's user id, or the agent's id. */
    principalId: string,
    /** The editor as an actor, for the action record (spec §6.2); a route that passes none records nothing. */
    actor?: Actor,
  ): Promise<{
    changed: (keyof FactorySettingsValues)[];
    before: FactorySettingsValues;
    after: FactorySettingsValues;
  }> {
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
        updatedBy: principalId,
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
    const changed = [...keys].filter((k) => prev[k] !== next[k]);
    if (actor && changed.length)
      await this.actions?.().emit(actor, {
        verb: "settings_changed",
        subjectKind: "settings",
        subject: "factory",
      });
    return { changed, before: prev, after: next };
  }

  onChange(fn: Listener): void {
    this.listeners.push(fn);
  }
}
