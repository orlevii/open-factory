import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createDb } from "./client.ts";
import { MIGRATIONS_DIR, migrate } from "./migrate.ts";
import { createTestDatabase } from "./testing.ts";

let tdb: Awaited<ReturnType<typeof createTestDatabase>>;
beforeAll(async () => {
  tdb = await createTestDatabase();
});
afterAll(async () => {
  await tdb.drop();
});

test("migrate creates auth tables and is idempotent; a principal's handle and ref are unique", async () => {
  await migrate(tdb.url, MIGRATIONS_DIR);
  await migrate(tdb.url, MIGRATIONS_DIR); // second run is a no-op
  const { sql, close } = createDb(tdb.url);
  try {
    const rows = await sql<{ table_name: string }[]>`
      select table_name from information_schema.tables where table_schema = 'public' order by table_name`;
    expect(rows.map((r) => r.table_name)).toEqual(
      expect.arrayContaining(["accounts", "sessions", "users", "verifications"]),
    );
    await sql`insert into principals (id, kind, handle, ref) values ('1', 'human', 'dup', 'aaaaaaaa')`;
    await expect(
      sql`insert into principals (id, kind, handle, ref) values ('2', 'human', 'dup', 'bbbbbbbb')`,
    ).rejects.toThrow(/principals_handle_unique/);
    await expect(
      sql`insert into principals (id, kind, handle, ref) values ('3', 'human', 'other', 'aaaaaaaa')`,
    ).rejects.toThrow(/principals_ref_unique/);
  } finally {
    await close();
  }
});

test("the migrations start with the baseline: one per schema domain, in foreign-key order", () => {
  const journal = JSON.parse(
    readFileSync(path.join(MIGRATIONS_DIR, "meta/_journal.json"), "utf8"),
  ) as {
    entries: { tag: string }[];
  };
  // Later changes are normal incremental migrations after these five.
  expect(journal.entries.slice(0, 5).map((e) => e.tag)).toEqual([
    "0000_principals_auth",
    "0001_team",
    "0002_agents_messages_tasks_schedules",
    "0003_library",
    "0004_push",
  ]);
});

test("a fresh database gets the team settings row and the task and schedule number sequences", async () => {
  await migrate(tdb.url, MIGRATIONS_DIR);
  const { sql, close } = createDb(tdb.url);
  try {
    expect(await sql`select id from team_settings`).toEqual([{ id: 1 }]);
    const seqs = await sql<{ relname: string }[]>`
      select relname from pg_class where relkind = 'S' and relname in ('task_number_seq', 'schedule_number_seq')
      order by relname`;
    expect(seqs.map((r) => r.relname)).toEqual(["schedule_number_seq", "task_number_seq"]);
  } finally {
    await close();
  }
});
