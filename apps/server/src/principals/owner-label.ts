import { schema } from "@open-factory/db";
import type { Tx } from "./principal-store.ts";

/** A name is free text: drop the characters that could open a mention or break out of an envelope attribute. */
const safe = (name: string) => name.replace(/[<>"]/g, "");

const parts = (rawName: string) => {
  const name = safe(rawName);
  const [first = "", ...rest] = name.trim().split(/\s+/);
  const last = rest.at(-1);
  return { first, initial: last ? last.charAt(0).toLowerCase() : null, full: name.trim() };
};

/**
 * "<first>'s Chief of Staff"; on a first-name collision "<first> <last initial>.'s Chief of Staff"; still
 * colliding, the full name. Compared across all users, enabled and disabled, so a label never changes meaning
 * when someone is disabled.
 */
export async function ownerLabel(tx: Tx, ownerId: string): Promise<string> {
  const users = await tx
    .select({ id: schema.users.id, name: schema.users.name })
    .from(schema.users);
  const me = users.find((u) => u.id === ownerId);
  if (!me) throw new Error(`No user ${ownerId}`);
  const mine = parts(me.name);
  const others = users.filter((u) => u.id !== ownerId).map((u) => parts(u.name));
  const lower = (s: string) => s.toLowerCase();
  const sameFirst = others.filter((o) => lower(o.first) === lower(mine.first));
  if (sameFirst.length === 0) return `${mine.first}'s Chief of Staff`;
  if (mine.initial && !sameFirst.some((o) => o.initial === mine.initial)) {
    return `${mine.first} ${mine.initial.toUpperCase()}.'s Chief of Staff`;
  }
  return `${mine.full}'s Chief of Staff`;
}
