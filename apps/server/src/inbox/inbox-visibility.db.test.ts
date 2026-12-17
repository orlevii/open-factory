import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { EventStore } from "../agents/event-store.ts";
import { insertAgent } from "../agents/testing/rows.ts";
import { createTestDb } from "../test/helpers.ts";
import { principalSql } from "../test/principals.ts";
import { type InboxStore, REQUEST_SEEN_TTL_MS } from "./inbox-store.ts";
import { testInbox } from "./testing.ts";

/** T-21: the default Inbox list shows only what still needs the person (spec: Rules). */

// The real time at load, not a fixed date: a form is overdue 24 hours after it was created by the database's own
// clock (forms/form-view.ts), so the clock the inbox is given must agree with the database's.
const NOW = new Date();
const HOUR = 60 * 60 * 1000;

let t: Awaited<ReturnType<typeof createTestDb>>;
let store: EventStore;
let inbox: InboxStore;
let now: Date;
let seq = 0;

beforeAll(async () => {
  t = await createTestDb();
  store = new EventStore(t.db);
  inbox = testInbox(t.db, { clock: () => now, agentByRef: store.agentByRef.bind(store) });
  for (const [id, handle] of [
    ["u1", "or"],
    ["u2", "dana"],
  ] as const) {
    await t.sql.unsafe(principalSql(id, "human", handle));
    await t.sql`insert into users (id, name, email) values (${id}, ${handle}, ${`${handle}@x.io`})`;
  }
  await insertAgent(t.sql, { id: "a1", handle: "dev" });
  await insertAgent(t.sql, { id: "a2", handle: "ops" });
});
afterAll(() => t.close());
beforeEach(async () => {
  now = NOW;
  await t.sql`delete from inbox_items`;
  await t.sql`delete from messages`;
  await t.sql`delete from loop_holds`;
  await t.sql`delete from handoff_requests`;
  await t.sql`delete from form_requests`;
  await t.sql`delete from tasks`;
  await t.sql`delete from credentials`;
  await t.sql`delete from agents where id like 'x%'`;
});

const ids = async () => (await inbox.inboxPage("u1")).items.map((i) => i.id);
const itemOf = async (messageId: string) =>
  (await t.sql<{ id: string }[]>`select id from inbox_items where message_id = ${messageId}`)[0]
    ?.id as string;
const markSeen = (itemId: string, at: Date) =>
  t.sql`update inbox_items set read_at = ${at.toISOString()}::timestamptz where id = ${itemId}`;

async function notice(
  n: "handoff_requested" | "form_requested" | "loop_held",
  fk: { handoffRequestId?: string; formRequestId?: string; loopHoldId?: string },
) {
  const { row } = await inbox.createHumanMessage({
    kind: "system",
    notice: n,
    subjectAgentId: "a1",
    ...fk,
    to: { userId: "u1" },
    body: "x",
    urgent: false,
  });
  return itemOf(row?.id as string);
}

async function handoff() {
  const id = `h${++seq}`;
  await t.sql`insert into handoff_requests (id, agent_id, user_id, reason, created_at) values (${id}, 'a1', 'u1', 'help', ${NOW.toISOString()}::timestamptz)`;
  return { id, item: await notice("handoff_requested", { handoffRequestId: id }) };
}
async function form(createdAt = NOW) {
  const id = `f${++seq}`;
  await t.sql`insert into form_requests (id, agent_id, user_id, kind, title, reason, fields, state, created_at) values (${id}, 'a1', 'u1', 'form', 'T', 'why', '[]'::jsonb, 'open', ${createdAt.toISOString()}::timestamptz)`;
  return { id, item: await notice("form_requested", { formRequestId: id }) };
}
async function hold(b = "a2") {
  const id = `l${++seq}`;
  const [lo, hi] = b < "a1" ? [b, "a1"] : ["a1", b];
  await t.sql`insert into loop_holds (id, agent_a, agent_b, opened_at) values (${id}, ${lo}, ${hi}, ${NOW.toISOString()}::timestamptz)`;
  return { id, item: await notice("loop_held", { loopHoldId: id }) };
}

describe("everything but requests", () => {
  const taskId = "t1";
  const make: Record<string, () => Promise<string>> = {
    mention: async () => {
      await t.sql`insert into tasks (id, title, created_by_id) values (${taskId}, 'Plan', 'u1')`;
      const { row } = await inbox.createHumanMessage({
        kind: "task_update",
        taskId,
        notice: "done",
        to: { userId: "u1" },
        inboxKind: "mention",
        body: "hi",
        urgent: false,
      });
      return itemOf(row?.id as string);
    },
    task_event: async () => {
      await t.sql`insert into tasks (id, title, created_by_id) values (${taskId}, 'Plan', 'u1')`;
      const { row } = await inbox.createHumanMessage({
        kind: "task_update",
        taskId,
        notice: "done",
        to: { userId: "u1" },
        inboxKind: "task_event",
        body: "done",
        urgent: false,
      });
      return itemOf(row?.id as string);
    },
    agent_errored: async () => {
      const { row } = await inbox.createHumanMessage({
        kind: "system",
        notice: "agent_errored",
        subjectAgentId: "a1",
        to: { userId: "u1" },
        body: "dev errored",
        urgent: false,
      });
      return itemOf(row?.id as string);
    },
    credential: async () => {
      await t.sql`insert into credentials (id, name, harness, kind, value_enc) values ('c1', 'work', 'claude', 'oauth_token', '\\x00')`;
      const { row } = await inbox.createHumanMessage({
        kind: "system",
        notice: "credential_expiring",
        subjectCredentialId: "c1",
        to: { userId: "u1" },
        inboxKind: "credential",
        body: "work expires",
        urgent: false,
      });
      return itemOf(row?.id as string);
    },
  };

  test.each(Object.keys(make))("a %s item shows while unread and hides once read", async (kind) => {
    const item = await (make[kind] as () => Promise<string>)();
    expect(await ids()).toContain(item);
    await inbox.markRead("u1", item);
    expect(await ids()).not.toContain(item);
  });
});

test("an open handoff request stays after it is read; hidden once resolved", async () => {
  const h = await handoff();
  await inbox.markRead("u1", h.item);
  expect(await ids()).toContain(h.item);
  await t.sql`update handoff_requests set resolved_at = now(), resolution = 'handed_back' where id = ${h.id}`;
  expect(await ids()).not.toContain(h.item);
});

test("an open form request stays after it is read; hidden once answered, and once overdue", async () => {
  const f = await form();
  await inbox.markRead("u1", f.item);
  expect(await ids()).toContain(f.item);
  await t.sql`update form_requests set state = 'answered', resolved_at = now() where id = ${f.id}`;
  expect(await ids()).not.toContain(f.item);

  const late = await form(new Date(NOW.getTime() - 25 * HOUR));
  expect(await ids()).not.toContain(late.item);
});

describe("a held loop", () => {
  test("stays after it is read; hidden once resumed", async () => {
    const l = await hold();
    await inbox.markRead("u1", l.item);
    expect(await ids()).toContain(l.item);
    await t.sql`update loop_holds set resumed_at = now() where id = ${l.id}`;
    expect(await ids()).not.toContain(l.item);
  });

  test.each(["archived", "terminated"])("hidden once an agent is %s", async (how) => {
    await insertAgent(t.sql, {
      id: "x9",
      handle: "gone",
      ...(how === "archived" ? { archived: true } : { terminatedAt: NOW }),
    });
    const l = await hold("x9");
    expect(await ids()).not.toContain(l.item);
  });

  test("hidden once the first agent is archived", async () => {
    const l = await hold();
    expect(await ids()).toContain(l.item);
    await t.sql`update agents set archived_at = now() where id = 'a1'`;
    try {
      expect(await ids()).not.toContain(l.item);
    } finally {
      await t.sql`update agents set archived_at = null where id = 'a1'`;
    }
  });
});

test("a seen open request hides 3 days after it was first seen", async () => {
  const l = await hold();
  await markSeen(l.item, new Date(NOW.getTime() - REQUEST_SEEN_TTL_MS + HOUR));
  expect(await ids()).toContain(l.item);
  await markSeen(l.item, new Date(NOW.getTime() - REQUEST_SEEN_TTL_MS - HOUR));
  expect(await ids()).not.toContain(l.item);
});

test("an unseen resolved request is hidden", async () => {
  const h = await handoff();
  await t.sql`update handoff_requests set resolved_at = now(), resolution = 'expired' where id = ${h.id}`;
  expect(await ids()).not.toContain(h.item);
});

test("a loop_held notice whose hold was deleted (loop_hold_id null) is hidden and the page still loads", async () => {
  const l = await hold();
  const other = await handoff();
  await t.sql`update messages set loop_hold_id = null where id = (select message_id from inbox_items where id = ${l.item})`;
  const page = await ids();
  expect(page).not.toContain(l.item);
  expect(page).toContain(other.item);
});

test("chats still come back as chats, never as items", async () => {
  await inbox.createHumanMessage({
    kind: "message",
    recipientIds: ["u1"],
    fromAgentId: "a1",
    to: { userId: "u1" },
    body: "a chat",
    urgent: false,
  });
  const page = await inbox.inboxPage("u1");
  expect(page.items).toEqual([]);
  expect(page.chats?.map((c) => c.ref).length).toBe(1);
});

test("Mark all read hides read notices but leaves an open request; undoReadAll with its stamp brings every row back", async () => {
  const { row } = await inbox.createHumanMessage({
    kind: "system",
    notice: "agent_errored",
    subjectAgentId: "a1",
    to: { userId: "u1" },
    body: "dev errored",
    urgent: false,
  });
  const err = await itemOf(row?.id as string);
  const l = await hold();
  expect(await ids()).toEqual(expect.arrayContaining([err, l.item]));

  const { readAt } = await inbox.markAllRead("u1", NOW.toISOString());
  const after = await ids();
  expect(after).toContain(l.item);
  expect(after).not.toContain(err);

  await inbox.undoReadAll("u1", readAt);
  expect(await ids()).toEqual(expect.arrayContaining([err, l.item]));
  const [seen] = await t.sql`select read_at from inbox_items where id = ${l.item}`;
  expect(seen?.read_at).toBeNull();
});

async function errored() {
  const { row } = await inbox.createHumanMessage({
    kind: "system",
    notice: "agent_errored",
    subjectAgentId: "a1",
    to: { userId: "u1" },
    body: "dev errored",
    urgent: false,
  });
  return itemOf(row?.id as string);
}

describe("the Show read view", () => {
  test("with `all`, every item comes back newest first, the hidden ones flagged hidden: true, the visible ones without the key", async () => {
    const a = await errored();
    now = new Date(NOW.getTime() + 1000);
    const b = await errored();
    now = new Date(NOW.getTime() + 2000);
    const c = await errored();
    await inbox.markRead("u1", b);
    const all = (await inbox.inboxPage("u1", undefined, 50, { all: true })).items;
    expect(all.map((i) => i.id)).toEqual([c, b, a]);
    const times = all.map((i) => i.createdAt);
    expect([...times].sort().reverse()).toEqual(times);
    const byId = new Map(all.map((i) => [i.id, i]));
    expect(byId.get(b)?.hidden).toBe(true);
    expect("hidden" in (byId.get(a) ?? {})).toBe(false);
    expect("hidden" in (byId.get(c) ?? {})).toBe(false);
  });

  test("inboxItem by id returns a hidden item, flagged", async () => {
    const a = await errored();
    expect((await inbox.inboxItem("u1", a))?.hidden).toBeUndefined();
    await inbox.markRead("u1", a);
    const got = await inbox.inboxItem("u1", a);
    expect(got?.id).toBe(a);
    expect(got?.hidden).toBe(true);
  });

  test("waiting is set on open requests only", async () => {
    const waiting = async (item: string) => (await inbox.inboxItem("u1", item))?.waiting;
    const h = await handoff();
    const f = await form();
    const l = await hold();
    expect(await waiting(h.item)).toBe(true);
    expect(await waiting(f.item)).toBe(true);
    expect(await waiting(l.item)).toBe(true);

    const late = await form(new Date(NOW.getTime() - 25 * HOUR));
    expect(await waiting(late.item)).toBeUndefined();

    await insertAgent(t.sql, { id: "x7", handle: "gone7" });
    await insertAgent(t.sql, { id: "x6", handle: "gone6" });
    const resumed = await hold("x7");
    await t.sql`update loop_holds set resumed_at = now() where id = ${resumed.id}`;
    expect(await waiting(resumed.item)).toBeUndefined();

    await insertAgent(t.sql, { id: "x8", handle: "gone8", archived: true });
    const arch = await hold("x8");
    expect(await waiting(arch.item)).toBeUndefined();

    const missing = await hold("x6");
    await t.sql`update messages set loop_hold_id = null where id = (select message_id from inbox_items where id = ${missing.item})`;
    expect(await waiting(missing.item)).toBeUndefined();

    expect(await waiting(await errored())).toBeUndefined();
  });

  test("an empty default first page says hasHidden: true when read items exist, false when the inbox never had any; a non-empty page omits it", async () => {
    expect((await inbox.inboxPage("u1")).hasHidden).toBe(false);
    const a = await errored();
    expect("hasHidden" in (await inbox.inboxPage("u1"))).toBe(false);
    await inbox.markRead("u1", a);
    const empty = await inbox.inboxPage("u1");
    expect(empty.items).toEqual([]);
    expect(empty.hasHidden).toBe(true);
    const unread = await inbox.inboxPage("u1", undefined, 50, { unread: true });
    expect(unread.items).toEqual([]);
    expect("hasHidden" in unread).toBe(false);
  });

  test("paging the default view with limit 2 over 6 items, 3 of them read, yields the 3 visible ids once in order", async () => {
    const made: string[] = [];
    for (let i = 0; i < 6; i++) {
      now = new Date(NOW.getTime() + i * 1000);
      made.push(await errored());
    }
    for (const i of [1, 3, 4]) await inbox.markRead("u1", made[i] as string);
    const want = [made[5], made[2], made[0]];
    const got: string[] = [];
    let before: string | undefined;
    let last: string | null = null;
    for (let n = 0; n < 5; n++) {
      const p = await inbox.inboxPage("u1", before, 2);
      got.push(...p.items.map((i) => i.id));
      last = p.nextCursor;
      if (!last) break;
      before = last;
    }
    expect(got).toEqual(want);
    expect(last).toBeNull();
  });
});

describe("the badge and the notifier", () => {
  test("an unread request that resolved unseen is not in unreadCount", async () => {
    const f = await form(new Date(NOW.getTime() - 25 * HOUR));
    const h = await handoff();
    await t.sql`update handoff_requests set resolved_at = now(), resolution = 'expired' where id = ${h.id}`;
    await insertAgent(t.sql, { id: "x8", handle: "gone8", archived: true });
    const l = await hold("x8");
    expect(await inbox.unreadCount("u1")).toBe(0);
    expect(f.item).toBeTruthy();
    expect(l.item).toBeTruthy();
  });

  test("a visible unread item still counts, and an unread chat still counts", async () => {
    const l = await hold();
    await inbox.createHumanMessage({
      kind: "message",
      recipientIds: ["u1"],
      fromAgentId: "a1",
      to: { userId: "u1" },
      body: "a chat",
      urgent: false,
    });
    expect(l.item).toBeTruthy();
    expect(await inbox.unreadCount("u1")).toBe(2);
  });

  test("an unread request that resolved unseen is not in the notifier page", async () => {
    const h = await handoff();
    const l = await hold();
    const open = await inbox.inboxPage("u1", undefined, 200, { unread: true, notify: true });
    expect(open.items.map((i) => i.id)).toEqual(expect.arrayContaining([h.item, l.item]));
    await t.sql`update handoff_requests set resolved_at = now(), resolution = 'expired' where id = ${h.id}`;
    await t.sql`update loop_holds set resumed_at = now() where id = ${l.id}`;
    const page = await inbox.inboxPage("u1", undefined, 200, { unread: true, notify: true });
    expect(page.items).toEqual([]);
  });
});
