import { type Db, schema } from "@open-factory/db";
import {
  accessOutcomeSchema,
  type FormRequestState,
  type FormRequestView,
} from "@open-factory/shared";
import { type AnyColumn, eq, inArray, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

const { secrets, formRequests, principals, agents, users } = schema;
type FormRequestRow = typeof schema.formRequests.$inferSelect;

/** A timestamp as an ISO string (UTC, microseconds), in SQL; null stays null. */
export const isoOf = (v: AnyColumn | SQL) =>
  sql<string>`to_char(${v} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** Spec §9.7: when a request falls due, 24 hours after it was made; where an overdue one is resolved. */
export const dueAt = sql<Date>`(${formRequests.createdAt} + interval '24 hours')`;

/**
 * Spec §9.7: an open request past its 24 hours, by the database's clock (never the app's). The sweep moves such a row
 * only on the Scheduler tick; until then every read and every route treats it as expired.
 */
export const overdue = sql<boolean>`(${formRequests.state} = 'open' and ${dueAt} <= now())`;

/**
 * The one effective state of a request, in SQL, for every reader (the request, the chat entry, the Inbox item and so
 * push, and the answer and decline routes under their row lock): an overdue open request reads `expired`, resolved at
 * `created_at` + 24h, exactly what the sweep will store. Never shows an overdue request as open.
 */
export const effective = {
  state: sql<FormRequestState>`case when ${overdue} then 'expired' else ${formRequests.state} end`,
  resolvedAt: isoOf(
    sql`case when ${overdue} then ${dueAt} else ${formRequests.resolvedAt} end`,
  ) as SQL<string | null>,
};

/** The columns `formViews` reads, selected from `form_requests`. */
export const formViewColumns = {
  r: formRequests,
  at: isoOf(formRequests.createdAt),
  state: effective.state,
  resolved: effective.resolvedAt,
};

/** An access request's answers hold its outcome (spec §5.4), not field answers: only a form has field answers. */
const fieldAnswersOf = (r: FormRequestRow) => (r.kind === "form" ? r.answers : null);

/**
 * Spec §5.6: who resolved each of `ids` (principals), by principal id, as `{ ref, handle, name }` (`name`: the
 * person's or agent's display name). A Chief of Staff's write
 * names its owner (the human it reports to), never the Chief of Staff itself.
 */
async function resolvers(db: Db, ids: string[]) {
  const out = new Map<string, { ref: string; handle: string; name: string }>();
  if (!ids.length) return out;
  const owner = alias(principals, "owner");
  const ownerUser = alias(users, "owner_user");
  const rows = await db
    .select({
      id: principals.id,
      ref: principals.ref,
      handle: principals.handle,
      cos: agents.chiefOfStaff,
      ownerRef: owner.ref,
      ownerHandle: owner.handle,
      ownerName: ownerUser.name,
      name: sql<string | null>`coalesce(${users.name}, ${agents.displayName})`,
    })
    .from(principals)
    .leftJoin(agents, eq(agents.id, principals.id))
    .leftJoin(owner, eq(owner.id, agents.reportsTo))
    .leftJoin(users, eq(users.id, principals.id))
    .leftJoin(ownerUser, eq(ownerUser.id, owner.id))
    .where(inArray(principals.id, ids));
  for (const r of rows)
    out.set(
      r.id,
      r.cos && r.ownerRef && r.ownerHandle
        ? { ref: r.ownerRef, handle: r.ownerHandle, name: r.ownerName ?? r.ownerHandle }
        : { ref: r.ref, handle: r.handle, name: r.name ?? r.handle },
    );
  return out;
}

/**
 * Stored requests as their addressee reads them (spec §9.3, §9.4), selected with `formViewColumns`: the effective
 * state and resolution time, `created_at` as an ISO string. A secret answer is only "provided", with the picked
 * secret's display name: never its key, mode or value.
 */
export async function formViews(
  db: Db,
  rows: { r: FormRequestRow; at: string; state: FormRequestState; resolved: string | null }[],
): Promise<FormRequestView[]> {
  if (!rows.length) return [];
  const picked = [
    ...new Set(
      rows.flatMap(({ r }) =>
        Object.values(fieldAnswersOf(r) ?? {}).flatMap((a) =>
          a && "mode" in a && a.mode === "existing" ? [a.secretKey] : [],
        ),
      ),
    ),
  ];
  const names = new Map(
    picked.length
      ? (
          await db
            .select({ key: secrets.key, name: secrets.displayName })
            .from(secrets)
            .where(inArray(secrets.key, picked))
        ).map((x) => [x.key, x.name] as const)
      : [],
  );
  const by = await resolvers(db, [
    ...new Set(
      rows.flatMap(({ r }) => (r.kind === "access" && r.resolvedBy ? [r.resolvedBy] : [])),
    ),
  ]);
  return rows.map(({ r, at, state, resolved }) => {
    const answers = fieldAnswersOf(r);
    return {
      id: r.id,
      kind: r.kind,
      title: r.title,
      reason: r.reason,
      fields: r.fields,
      state,
      answers: answers
        ? Object.fromEntries(
            Object.entries(answers).map(([field, a]) => {
              if (a === null || "value" in a) return [field, a];
              const name = a.mode === "existing" ? names.get(a.secretKey) : undefined;
              return [field, { provided: true as const, ...(name ? { secretName: name } : {}) }];
            }),
          )
        : null,
      declineNote: r.declineNote,
      createdAt: at,
      resolvedAt: resolved,
      capability: r.capability,
      outcome: accessOutcomeSchema.safeParse(r.answers?.outcome).data ?? null,
      // The blocker is what approving would hit now (spec §5.6): `FormService.forAddressee` computes it for the open card.
      blocker: null,
      // Spec §5.6: an access request's resolver; null when the factory resolved it (or it is not resolved yet).
      resolvedBy: (r.kind === "access" && r.resolvedBy && by.get(r.resolvedBy)) || null,
    };
  });
}
