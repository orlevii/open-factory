import { is } from "drizzle-orm";
import { PgTransaction } from "drizzle-orm/pg-core";

/** A transaction's pending callbacks, by key, in the order first registered. */
type Hooks = Map<string, () => void>;

const pending = new WeakMap<object, Hooks>();

// biome-ignore lint/suspicious/noExplicitAny: drizzle's transaction callbacks are generic over the schema.
type Begin = (fn: (tx: any) => Promise<any>, config?: any) => Promise<any>;

/** Each savepoint opened in `tx` collects its own callbacks, handed up to `hooks` only when it is released. */
function track(tx: { transaction: Begin }, hooks: Hooks): void {
  pending.set(tx, hooks);
  const savepoint = tx.transaction.bind(tx);
  tx.transaction = async (fn) => {
    const inner: Hooks = new Map();
    const out = await savepoint((sp) => {
      track(sp, inner);
      return fn(sp);
    });
    for (const [key, cb] of inner) if (!hooks.has(key)) hooks.set(key, cb);
    return out;
  };
}

/** Runs every callback; the first error is thrown once all have run (the transaction has committed either way). */
function runAll(hooks: Hooks): void {
  let first: { err: unknown } | undefined;
  for (const cb of hooks.values()) {
    try {
      cb();
    } catch (err) {
      first ??= { err };
    }
  }
  if (first) throw first.err;
}

/**
 * Makes `db.transaction` collect `onCommit` callbacks: they run once the outermost transaction has committed, and are
 * dropped when it, or the savepoint they were registered in, rolls back. `createDb` does this for every database.
 */
export function trackCommits<D extends { transaction: Begin }>(db: D): D {
  const begin = db.transaction.bind(db);
  db.transaction = async (fn, config) => {
    const hooks: Hooks = new Map();
    const out = await begin((tx) => {
      track(tx, hooks);
      return fn(tx);
    }, config);
    runAll(hooks);
    return out;
  };
  return db;
}

/**
 * Runs `cb` after `exec`'s transaction commits, never when it rolls back; once per `key` per transaction (the first
 * registered wins). Outside a transaction the write it follows has committed already, so `cb` runs at once.
 */
export function onCommit(exec: object, key: string, cb: () => void): void {
  const hooks = pending.get(exec);
  if (hooks) {
    if (!hooks.has(key)) hooks.set(key, cb);
    return;
  }
  if (is(exec, PgTransaction))
    throw new Error("onCommit: this transaction is not tracked (open it through createDb's db)");
  cb();
}
