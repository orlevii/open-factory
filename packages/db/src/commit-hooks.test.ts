import { sql as dsql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import type postgres from "postgres";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createDb, type Db } from "./client.ts";
import { onCommit } from "./commit-hooks.ts";
import { createMigratedTestDatabase } from "./testing.ts";

let db: Db;
let sql: postgres.Sql;
let close: () => Promise<void>;
beforeAll(async () => {
  const t = await createMigratedTestDatabase();
  const h = createDb(t.url);
  db = h.db;
  sql = h.sql;
  close = async () => {
    await h.close();
    await t.release();
  };
  await sql`create table hook_rows (id text primary key)`;
});
afterAll(() => close());

/** Whether another connection sees the row: what a client reading after the callback would see. */
const visible = async (id: string) =>
  (await sql`select 1 from hook_rows where id = ${id}`).length === 1;

test("a callback runs once the transaction has committed, never inside it", async () => {
  const seen: boolean[] = [];
  await db.transaction(async (tx) => {
    await tx.execute(dsql`insert into hook_rows values ('c1')`);
    onCommit(tx, "k", () => {
      seen.push(true);
    });
    expect(seen).toEqual([]);
  });
  expect(seen).toEqual([true]);
  expect(await visible("c1")).toBe(true);
});

test("the callback sees the committed write from another connection", async () => {
  let atCallback: Promise<boolean> | undefined;
  await db.transaction(async (tx) => {
    await tx.execute(dsql`insert into hook_rows values ('c2')`);
    onCommit(tx, "k", () => {
      atCallback = visible("c2");
    });
  });
  expect(await atCallback).toBe(true);
});

test("a rolled-back transaction drops its callbacks", async () => {
  const seen: string[] = [];
  await expect(
    db.transaction(async (tx) => {
      await tx.execute(dsql`insert into hook_rows values ('r1')`);
      onCommit(tx, "k", () => seen.push("k"));
      throw new Error("boom");
    }),
  ).rejects.toThrow("boom");
  expect(seen).toEqual([]);
  expect(await visible("r1")).toBe(false);
});

test("a savepoint's callbacks wait for the outer commit and go with the savepoint's rollback", async () => {
  const seen: string[] = [];
  await db.transaction(async (tx) => {
    await tx.transaction(async (sp) => {
      onCommit(sp, "kept", () => seen.push("kept"));
    });
    expect(seen).toEqual([]);
    await tx
      .transaction(async (sp) => {
        onCommit(sp, "dropped", () => seen.push("dropped"));
        throw new Error("savepoint");
      })
      .catch(() => {});
    onCommit(tx, "outer", () => seen.push("outer"));
  });
  expect(seen).toEqual(["kept", "outer"]);
});

test("a savepoint committed inside an outer transaction that rolls back runs nothing", async () => {
  const seen: string[] = [];
  await db
    .transaction(async (tx) => {
      await tx.transaction(async (sp) => {
        onCommit(sp, "inner", () => seen.push("inner"));
      });
      throw new Error("outer");
    })
    .catch(() => {});
  expect(seen).toEqual([]);
});

test("one key runs once per transaction, at its first place", async () => {
  const seen: string[] = [];
  await db.transaction(async (tx) => {
    onCommit(tx, "a", () => seen.push("a1"));
    onCommit(tx, "b", () => seen.push("b"));
    await tx.transaction(async (sp) => {
      onCommit(sp, "a", () => seen.push("a2"));
    });
  });
  expect(seen).toEqual(["a1", "b"]);
});

test("outside a transaction the write has committed already: the callback runs at once", () => {
  const seen: string[] = [];
  onCommit(db, "k", () => seen.push("k"));
  expect(seen).toEqual(["k"]);
});

test("every callback runs even when one throws; the first error is thrown after the commit", async () => {
  const seen: string[] = [];
  await expect(
    db.transaction(async (tx) => {
      await tx.execute(dsql`insert into hook_rows values ('e1')`);
      onCommit(tx, "a", () => {
        throw new Error("a failed");
      });
      onCommit(tx, "b", () => seen.push("b"));
    }),
  ).rejects.toThrow("a failed");
  expect(seen).toEqual(["b"]);
  expect(await visible("e1")).toBe(true);
});

test("a transaction of a database createDb didn't make is refused, not run early", async () => {
  const raw = drizzle(sql);
  await expect(
    raw.transaction(async (tx) => {
      onCommit(tx, "k", () => {});
    }),
  ).rejects.toThrow(/not tracked/);
});

test("a transaction that has ended refuses a callback instead of losing it", async () => {
  let leaked: Parameters<Parameters<typeof db.transaction>[0]>[0] | undefined;
  let leakedSp: typeof leaked;
  await db.transaction(async (tx) => {
    leaked = tx;
    await tx.transaction(async (sp) => {
      leakedSp = sp;
    });
    expect(() => onCommit(leakedSp as object, "k", () => {})).toThrow(/ended/);
  });
  expect(() => onCommit(leaked as object, "k", () => {})).toThrow(/ended/);
});
