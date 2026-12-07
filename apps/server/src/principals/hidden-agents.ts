import { schema } from "@open-factory/db";
import { and, eq, inArray, not } from "drizzle-orm";
import { ownerLabel } from "./owner-label.ts";
import type { Tx } from "./principal-store.ts";
import { type Viewer, visibleAgents } from "./viewer.ts";

/**
 * For a refusal that must name a dependant (vis §8): each agent of `ids` that `viewer` can't see (a Chief of Staff of
 * someone else), mapped to its owner's label ("Or's Chief of Staff"). Never a handle. The system sees every agent, so
 * for it the map is empty.
 */
export async function hiddenOwnerLabels(
  tx: Tx,
  viewer: Viewer,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const shown = visibleAgents(viewer);
  if (!shown || ids.length === 0) return new Map();
  const rows = await tx
    .select({ id: schema.agents.id, owner: schema.agents.reportsTo })
    .from(schema.agents)
    .where(and(inArray(schema.agents.id, [...new Set(ids)]), not(shown)));
  return labelled(tx, rows);
}

/** `hiddenOwnerLabels` keyed by ref, for a caller that holds refs (the Library's users). */
export async function hiddenOwnerLabelsByRef(
  tx: Tx,
  viewer: Viewer,
  refs: readonly string[],
): Promise<Map<string, string>> {
  const shown = visibleAgents(viewer);
  if (!shown || refs.length === 0) return new Map();
  const rows = await tx
    .select({ id: schema.principals.ref, owner: schema.agents.reportsTo })
    .from(schema.agents)
    .innerJoin(schema.principals, eq(schema.principals.id, schema.agents.id))
    .where(and(inArray(schema.principals.ref, [...new Set(refs)]), not(shown)));
  return labelled(tx, rows);
}

async function labelled(
  tx: Tx,
  rows: { id: string; owner: string }[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const labels = new Map<string, string>();
  for (const r of rows) {
    let label = labels.get(r.owner);
    if (!label) {
      label = await ownerLabel(tx, r.owner);
      labels.set(r.owner, label);
    }
    out.set(r.id, label);
  }
  return out;
}

/** The distinct labels of a `hiddenOwnerLabels` map, sorted: what a refusal's "Carried by:" names. */
export const labelsOf = (hidden: Map<string, string>): string[] =>
  [...new Set(hidden.values())].sort((a, b) => a.localeCompare(b));
