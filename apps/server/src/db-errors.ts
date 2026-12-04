/** Postgres error code anywhere on the error or its cause chain (Drizzle wraps driver errors). */
export function pgCode(e: unknown, code: string): boolean {
  for (let x = e as { code?: string; cause?: unknown } | undefined; x; x = x.cause as typeof x)
    if (x.code === code) return true;
  return false;
}

/**
 * A deadlock (40P01) anywhere on the cause chain. Only 40P01: 40001 (serialization failure) can't happen at READ
 * COMMITTED, the isolation every transaction here uses.
 */
export const isDeadlock = (e: unknown): boolean => pgCode(e, "40P01");

/**
 * Runs a transaction, retried once from the start on a deadlock; a second one throws `conflict()`, the caller's own
 * plain sentence (tasks spec §13.1, schedules alike).
 */
export async function withDeadlockRetry<T>(
  fn: () => Promise<T>,
  conflict: () => Error,
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (!isDeadlock(err)) throw err;
  }
  try {
    return await fn();
  } catch (err) {
    if (isDeadlock(err)) throw conflict();
    throw err;
  }
}

/** `@a, @b`: how API messages name agents. */
export const mentions = (handles: string[]) => handles.map((h) => `@${h}`).join(", ");

/**
 * A delete was blocked because something still uses the row: ON DELETE RESTRICT reports 23001, a plain FK 23503, and the
 * credential delete (`ON DELETE SET NULL` against the `agents_live_credential` CHECK) 23514.
 */
export const inUseViolation = (e: unknown) =>
  pgCode(e, "23001") || pgCode(e, "23503") || pgCode(e, "23514");
