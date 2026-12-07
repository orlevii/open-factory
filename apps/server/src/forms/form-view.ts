import { type Db, schema } from "@open-factory/db";
import type { FormRequestView } from "@open-factory/shared";
import { inArray } from "drizzle-orm";

const { secrets } = schema;
type FormRequestRow = typeof schema.formRequests.$inferSelect;

/**
 * Stored requests as their addressee reads them (spec §9.3, §9.4), with each row's `created_at` and `resolved_at` as
 * ISO strings. A secret answer is only "provided", with the picked secret's display name: never its key, mode or
 * value.
 */
export async function formViews(
  db: Db,
  rows: { r: FormRequestRow; at: string; resolved: string | null }[],
): Promise<FormRequestView[]> {
  if (!rows.length) return [];
  const picked = [
    ...new Set(
      rows.flatMap(({ r }) =>
        Object.values(r.answers ?? {}).flatMap((a) =>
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
  return rows.map(({ r, at, resolved }) => ({
    id: r.id,
    title: r.title,
    reason: r.reason,
    fields: r.fields,
    state: r.state,
    answers: r.answers
      ? Object.fromEntries(
          Object.entries(r.answers).map(([field, a]) => {
            if (a === null || "value" in a) return [field, a];
            const name = a.mode === "existing" ? names.get(a.secretKey) : undefined;
            return [field, { provided: true as const, ...(name ? { secretName: name } : {}) }];
          }),
        )
      : null,
    declineNote: r.declineNote,
    createdAt: at,
    resolvedAt: resolved,
  }));
}
