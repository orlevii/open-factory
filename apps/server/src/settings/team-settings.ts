import { type Db, schema } from "@brownie/db";
import {
  type Actor,
  patchTeamSettingsSchema,
  readTeamSettingsValues,
  type TeamSettingsValues,
} from "@brownie/shared";
import { eq, sql } from "drizzle-orm";
import type { OrgActionsPort } from "../chief-of-staff/org-actions.ts";
import { ApiError } from "../errors.ts";

export type { TeamSettingsValues };

type Current = TeamSettingsValues & {
  updatedAt: Date | null;
  /** The principal (a human or an agent) that made the last change. */
  updatedBy: string | null;
};
type Listener = (prev: TeamSettingsValues, next: TeamSettingsValues) => void;
type Log = { error: (obj: object, msg: string) => void };

const ROW_ID = 1;
type Row = typeof schema.teamSettings.$inferSelect;
/** The stored object read per key: a missing or invalid key reads as its default. */
const fromRow = (r: Row): Current => ({
  ...readTeamSettingsValues(r.settings),
  updatedAt: r.updatedAt,
  updatedBy: r.updatedBy,
});
const values = ({ updatedAt: _at, updatedBy: _by, ...v }: Current): TeamSettingsValues => v;

/**
 * A settings body as a patch, for the Settings page and the Chief of Staff's tool alike: every rejection is
 * `invalid_settings` (strict: a key is never ignored), with the first issue's sentence as its message. An absent key is
 * left alone.
 */
export function parseTeamSettingsPatch(body: unknown): Partial<TeamSettingsValues> {
  const r = patchTeamSettingsSchema.safeParse(body ?? {});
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
  ) as Partial<TeamSettingsValues>;
}

/**
 * S10 §8.1–8.2: the single `team_settings` row, loaded at boot with an in-memory copy (one process, ADR 0013).
 * Consumers take the getters, never a value, so an update reaches them on their next read.
 */
export class TeamSettings {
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
  ): Promise<TeamSettings> {
    const [row] = await db
      .select()
      .from(schema.teamSettings)
      .where(eq(schema.teamSettings.id, ROW_ID));
    if (!row) throw new Error("team_settings has no row; run the migrations");
    return new TeamSettings(db, fromRow(row), log, actions);
  }

  get(): Current {
    return { ...this.current };
  }

  readonly warmWindowMinutes = (): number => this.current.warmWindowMinutes;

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
    patch: Partial<TeamSettingsValues>,
    /** The editor's principal id: a human's user id, or the agent's id. */
    principalId: string,
    /** The editor as an actor, for the action record (spec §6.2; a human's records nothing). */
    actor: Actor,
  ): Promise<{
    changed: (keyof TeamSettingsValues)[];
    before: TeamSettingsValues;
    after: TeamSettingsValues;
  }> {
    const cleared = Object.keys(patch).filter(
      (k) => patch[k as keyof TeamSettingsValues] === undefined,
    );
    const base = cleared.length
      ? sql`(${schema.teamSettings.settings} - array[${sql.join(
          cleared.map((k) => sql`${k}`),
          sql`, `,
        )}]::text[])`
      : sql`${schema.teamSettings.settings}`;
    const [row] = await this.db
      .update(schema.teamSettings)
      .set({
        settings: sql`${base} || ${JSON.stringify(patch)}::jsonb`,
        updatedAt: new Date(),
        updatedBy: principalId,
      })
      .where(eq(schema.teamSettings.id, ROW_ID))
      .returning();
    if (!row) throw new Error("team_settings has no row; run the migrations");
    const prev = values(this.current);
    this.current = fromRow(row);
    const next = values(this.current);
    for (const fn of this.listeners) {
      try {
        fn(prev, next);
      } catch (err) {
        this.log.error({ err }, "a team settings listener failed");
      }
    }
    const keys = new Set([...Object.keys(prev), ...Object.keys(next)]) as Set<
      keyof TeamSettingsValues
    >;
    const changed = [...keys].filter((k) => prev[k] !== next[k]);
    if (changed.length)
      await this.actions?.().emit(actor, {
        verb: "settings_changed",
        subjectKind: "settings",
        subject: "team",
      });
    return { changed, before: prev, after: next };
  }

  onChange(fn: Listener): void {
    this.listeners.push(fn);
  }
}
