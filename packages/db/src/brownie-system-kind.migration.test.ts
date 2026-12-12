import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { anyEventSchema, chatActionSchema } from "@brownie/shared";
import postgres from "postgres";
import { afterAll, beforeAll, expect, test } from "vitest";
import { MIGRATIONS_DIR, migrate } from "./migrate.ts";
import { createTestDatabase } from "./testing.ts";

const TAG = "0072_brownie_system_kind";

type Journal = { entries: { idx: number; tag: string }[] };

/**
 * Migrates `url` up to (not including) the migration `tag`: a copy of the migrations folder whose journal keeps only
 * the entries before it. Drizzle records each applied entry by its `when`, so a later `migrate(url, MIGRATIONS_DIR)`
 * applies only the rest.
 */
async function migrateBefore(url: string, tag: string): Promise<void> {
  const copy = await mkdtemp(path.join(tmpdir(), "bwn-mig-"));
  try {
    await cp(MIGRATIONS_DIR, copy, { recursive: true });
    const file = path.join(copy, "meta", "_journal.json");
    const journal = JSON.parse(await readFile(file, "utf8")) as Journal;
    const at = journal.entries.find((e) => e.tag === tag)?.idx;
    if (at === undefined) throw new Error(`no migration ${tag}`);
    journal.entries = journal.entries.filter((e) => e.idx < at);
    await writeFile(file, JSON.stringify(journal));
    await migrate(url, copy);
  } finally {
    await rm(copy, { recursive: true, force: true });
  }
}

// Free text that names the old tokens: stored as JSON strings, so their quotes are escaped and never match.
const ENVELOPE_BODY = "the factory restarted; ask @factory about mcp__factory__x";
const QUOTED_BODY = 'quoting "fromKind": "factory", "by": "@factory" and "server": "factory"';
const ARG_BODY = '"fromKind": "factory"';
const ASSISTANT_TEXT = "the factory and @factory";
/** Tool arguments are the agent's own input: an object in them is never rewritten, even with an old token's shape. */
const ARG_META = { server: "factory", by: "@factory", name: "factory", fromKind: "factory" };

const action = (o: Record<string, unknown>) => ({
  handle: null,
  change: null,
  object: null,
  target: null,
  count: null,
  effect: null,
  detail: null,
  failed: false,
  reason: null,
  turnId: null,
  ...o,
});

/** Every seeded event, by seq. */
const EVENTS: Record<number, Record<string, unknown>> = {
  1: {
    type: "message_in",
    messages: [
      {
        id: "e1",
        from: "@factory",
        fromKind: "factory",
        kind: "system",
        urgent: false,
        body: ENVELOPE_BODY,
        parts: [],
        notice: "factory_restarted",
      },
      {
        id: "e2",
        from: "@factory",
        fromKind: "factory",
        kind: "peer_left",
        urgent: false,
        body: "Kid (<@aaaaaaaa>) left: terminated after 3 days without activity.",
        parts: [],
        subject: {
          handle: "kid",
          displayName: "Kid",
          relation: "report",
          left: { reason: "terminated", by: "@factory" },
        },
      },
      {
        id: "e3",
        from: "@or",
        fromKind: "human",
        kind: "message",
        urgent: false,
        body: QUOTED_BODY,
        parts: [],
      },
    ],
  },
  2: { type: "terminated", by: "@factory" },
  3: {
    type: "tool_call",
    callId: "c1",
    name: "mcp__factory__send_message",
    input: { body: ARG_BODY, meta: ARG_META },
    args: {
      op: "mcp",
      server: "factory",
      tool: "send_message",
      arguments: { body: ARG_BODY, meta: ARG_META },
    },
  },
  4: {
    type: "session_started",
    sessionId: "s1",
    model: "m",
    cwd: "/w",
    harness: "claude",
    harnessVersion: "1",
    mcpServers: [
      { name: "factory", status: "connected" },
      { name: "github", status: "failed" },
    ],
  },
  5: { type: "background_work_lost", reason: "factory_restarted", tasks: [], crons: [] },
  6: { type: "turn_end", isError: true, terminalReason: "factory_restarted" },
  7: { type: "assistant_text", text: ASSISTANT_TEXT },
  // Codex: the name is the item type; only the server names the factory.
  8: {
    type: "tool_call",
    callId: "c2",
    name: "mcpToolCall",
    input: {},
    args: { op: "mcp", server: "factory", tool: "update_factory_settings", arguments: {} },
  },
  9: {
    type: "viewport_handback",
    by: "@factory",
    driver: "<@bbbbbbbb>",
    from: "2026-12-01T00:00:00.000Z",
    to: "2026-12-01T00:05:00.000Z",
    reason: "server_restart",
  },
  10: {
    type: "permission_denied",
    toolName: "mcp__factory__spawn_agent",
    reasonType: "rule",
    reason: "denied",
  },
  // Not rewritten: no old token, and a harness notice's free-form payload.
  11: { type: "assistant_text", text: "nothing to see here" },
  12: {
    type: "notice",
    harness: "claude",
    nativeType: "x",
    text: "t",
    level: "info",
    payload: { by: "@factory", fromKind: "factory" },
  },
};
const UNTOUCHED = [11, 12];

let tdb: Awaited<ReturnType<typeof createTestDatabase>>;
let sql: postgres.Sql;
let xminBefore: Map<number, string>;

const events = async () =>
  new Map(
    (
      await sql<{ seq: number; payload: Record<string, unknown> }[]>`
        select seq, payload from session_events where agent_id = 'lead' order by seq`
    ).map((r) => [r.seq, r.payload]),
  );
const xmins = async () =>
  new Map(
    (
      await sql<{ seq: number; x: string }[]>`
        select seq, xmin::text as x from session_events where agent_id = 'lead'`
    ).map((r) => [r.seq, r.x]),
  );
const actionOf = async (id: string) =>
  (
    await sql<{ action: Record<string, unknown> }[]>`select action from messages where id = ${id}`
  )[0]?.action;

beforeAll(async () => {
  tdb = await createTestDatabase();
  await migrateBefore(tdb.url, TAG);
  sql = postgres(tdb.url, { max: 1, onnotice: () => {} });
  await sql`insert into credentials (id, name, kind, harness, value_enc) values ('c1','c1','oauth_token','claude',${Buffer.from("x")})`;
  await sql`insert into principals (id, kind, handle, ref) values ('u1', 'human', 'or', substr(md5('u1'::text), 1, 8))`;
  await sql`insert into users (id, name, email) values ('u1','Or','or@x.io')`;
  await sql`insert into principals (id, kind, handle, ref) values ('lead', 'agent', 'lead', substr(md5('lead'::text), 1, 8))`;
  await sql`insert into agents (id, display_name, started_credential_id, reports_to) values ('lead','Lead','c1','u1')`;
  await sql`insert into turns (id, agent_id, started_at, ended_at, is_error, terminal_reason)
            values ('t1', 'lead', now(), now(), true, 'factory_restarted')`;
  await sql`insert into messages (id, kind, notice, to_id, body)
            values ('m1', 'system', 'factory_restarted', 'lead', 'The factory restarted.')`;
  await sql`insert into messages (id, kind, notice, from_id, to_id, body, action) values
            ('m2', 'system', 'chat_action', 'lead', 'u1', 'Changed the factory settings',
             ${sql.json(action({ verb: "settings_changed", subjectKind: "settings", subject: "factory", actor: { kind: "factory" } }))}),
            ('m3', 'system', 'chat_action', 'lead', 'u1', 'Created the project factory',
             ${sql.json(action({ verb: "project_created", subjectKind: "project", subject: "factory" }))})`;
  for (const [seq, payload] of Object.entries(EVENTS))
    await sql`insert into session_events (agent_id, seq, type, payload)
              values ('lead', ${Number(seq)}, ${String(payload.type)}, ${sql.json(payload as postgres.JSONValue)})`;
  xminBefore = await xmins();
  await migrate(tdb.url, MIGRATIONS_DIR);
});
afterAll(async () => {
  await sql?.end();
  await tdb?.drop();
});

test("every stored factory kind and identity token is rewritten", async () => {
  const e = await events();
  const [system, left] = (e.get(1)?.messages as Record<string, unknown>[]) ?? [];
  expect(system).toMatchObject({
    from: "@brownie",
    fromKind: "system",
    notice: "server_restarted",
  });
  expect(left).toMatchObject({
    from: "@brownie",
    fromKind: "system",
    subject: { left: { reason: "terminated", by: "@brownie" } },
  });
  expect(e.get(2)).toEqual({ type: "terminated", by: "@brownie" });
  expect(e.get(3)).toMatchObject({
    name: "mcp__brownie__send_message",
    args: { op: "mcp", server: "brownie", tool: "send_message" },
  });
  expect(e.get(4)?.mcpServers).toEqual([
    { name: "brownie", status: "connected" },
    { name: "github", status: "failed" },
  ]);
  expect(e.get(5)?.reason).toBe("server_restarted");
  expect(e.get(6)?.terminalReason).toBe("server_restarted");
  // Codex keeps its item type as the name; `args.tool` is the bare tool name and never changes.
  expect(e.get(8)).toMatchObject({
    name: "mcpToolCall",
    args: { server: "brownie", tool: "update_factory_settings" },
  });
  expect(e.get(9)).toMatchObject({ by: "@brownie", driver: "<@bbbbbbbb>" });
  expect(e.get(10)?.toolName).toBe("mcp__brownie__spawn_agent");

  const [m1] = await sql`select notice from messages where id = 'm1'`;
  expect(m1?.notice).toBe("server_restarted");
  const [t1] = await sql`select terminal_reason from turns where id = 't1'`;
  expect(t1?.terminal_reason).toBe("server_restarted");
  expect(await actionOf("m2")).toMatchObject({ actor: { kind: "system" }, subject: "team" });
});

test("free text that mentions factory is byte-identical", async () => {
  const e = await events();
  const [system, left, human] = (e.get(1)?.messages as Record<string, unknown>[]) ?? [];
  expect(system?.body).toBe(ENVELOPE_BODY);
  expect(left?.body).toBe("Kid (<@aaaaaaaa>) left: terminated after 3 days without activity.");
  expect(human).toMatchObject({ from: "@or", fromKind: "human", body: QUOTED_BODY });
  // A tool call's input and arguments are the agent's own, objects included.
  expect(e.get(3)?.input).toEqual({ body: ARG_BODY, meta: ARG_META });
  expect(e.get(3)?.args).toMatchObject({ arguments: { body: ARG_BODY, meta: ARG_META } });
  expect(e.get(7)?.text).toBe(ASSISTANT_TEXT);
  // A project named "factory" is a name, not the settings subject.
  expect(await actionOf("m3")).toMatchObject({ subjectKind: "project", subject: "factory" });
  expect((await actionOf("m3"))?.actor).toBeUndefined();
  const [m2] = await sql`select body from messages where id = 'm2'`;
  expect(m2?.body).toBe("Changed the factory settings");
});

test("every rewritten row parses with the current schemas", async () => {
  for (const [seq, payload] of await events()) {
    const r = anyEventSchema.safeParse(payload);
    expect(r.success, `seq ${seq}: ${r.error?.message}`).toBe(true);
  }
  for (const id of ["m2", "m3"]) {
    const r = chatActionSchema.safeParse(await actionOf(id));
    expect(r.success, `${id}: ${r.error?.message}`).toBe(true);
  }
});

test("rows without an old token are not rewritten", async () => {
  const e = await events();
  expect(e.get(11)).toEqual(EVENTS[11]);
  expect(e.get(12)).toEqual(EVENTS[12]);
  const after = await xmins();
  for (const seq of UNTOUCHED) expect(after.get(seq), `seq ${seq}`).toBe(xminBefore.get(seq));
  // The rewritten rows were updated, so the xmin check above can tell.
  expect(after.get(2)).not.toBe(xminBefore.get(2));
});
