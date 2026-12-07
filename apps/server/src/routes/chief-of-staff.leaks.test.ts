import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { makeTestApp } from "../test/helpers.ts";

/**
 * Vis §1, §5: what a message id or an Inbox item shows of a Chief of Staff C, as C's owner and as another human who
 * holds the id (an Inbox item caused by C's mention of them). One app, one set of people.
 */
type T = Awaited<ReturnType<typeof makeTestApp>>;
let t: T;
let cookies: { owner: string; "other human": string };
let cRef: string;
let chatId: string;
let toChiefId: string;
let mentionItemId: string;
let aboutItemId: string;
const C_HANDLE = "or-chief-of-staff";
const C_NAME = "Ors Private Aide";
const OWNER_LABEL = "Or's Chief of Staff";

beforeAll(async () => {
  t = await makeTestApp();
  const o = await t.signUpUser({ handle: "or", name: "Or Levi" });
  const b = await t.signUpUser({ handle: "bea", name: "Bea Stone" });
  cookies = { owner: o.cookie, "other human": b.cookie };
  const c = await t.seedAgent({ handle: C_HANDLE, reportsTo: o.user.id });
  await t.sql`update agents set chief_of_staff = true, display_name = ${C_NAME} where id = ${c.id}`;
  cRef = c.ref;
  const taskId = randomUUID();
  await t.sql`insert into tasks (id, title, created_by_id) values (${taskId}, 'Plan', ${o.user.id})`;
  const commentId = randomUUID();
  await t.sql`insert into task_comments (id, task_id, author_id, body) values (${commentId}, ${taskId}, ${c.id}, 'hi')`;
  const mention = await t.app.inbox.createHumanMessage({
    kind: "task_comment",
    taskId,
    commentId,
    fromAgentId: c.id,
    to: { userId: b.user.id },
    inboxKind: "mention",
    body: "ping",
    urgent: false,
  });
  chatId = mention.row.id;
  const fact = await t.app.inbox.createHumanMessage({
    kind: "system",
    notice: "agent_errored",
    subjectAgentId: c.id,
    to: "all",
    body: "it broke",
    urgent: false,
  });
  // A message TO C from a replier (what the reply tool writes), delivered, so the recipient's event could be linked.
  const replier = await t.seedAgent({ handle: "or-dev", reportsTo: o.user.id });
  const toChief = await t.app.store.createMessage({
    from: { agentId: replier.id },
    toAgentId: c.id,
    recipientIds: [c.id],
    body: "answer",
    urgent: false,
    re: [{ id: chatId, from: `<@${c.ref}|${C_HANDLE}>` }],
  });
  toChiefId = toChief.id;
  await t.sql`update messages set state = 'delivered', delivered_event_seq = 1 where id = ${toChiefId}`;
  const item = async (userId: string, messageId: string) =>
    String(
      (
        await t.sql`select id from inbox_items where user_id = ${userId} and message_id = ${messageId}`
      )[0]?.id,
    );
  mentionItemId = await item(b.user.id, chatId);
  aboutItemId = await item(b.user.id, fact.row.id);
});
afterAll(async () => t.close());

const get = (who: keyof typeof cookies, url: string) =>
  t.app.inject({ method: "GET", url, headers: { cookie: cookies[who] } });

/** Nothing of C but its owner label may be in the body. */
const expectNoChief = (body: string) => {
  expect(body).not.toContain(C_HANDLE);
  expect(body).not.toContain(C_NAME);
};

describe("GET /api/messages/:id of a message from a Chief of Staff", () => {
  test("the owner sees its handle and event ref as before", async () => {
    const r = await get("owner", `/api/messages/${chatId}`);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ from: `@${C_HANDLE}`, fromKind: "agent" });
  });

  test("another human gets the owner label, no handle, no name, no sender event", async () => {
    const r = await get("other human", `/api/messages/${chatId}`);
    expect(r.statusCode).toBe(200);
    expectNoChief(r.body);
    expect(r.json()).toMatchObject({ from: OWNER_LABEL, fromKind: "agent" });
    expect(r.json().senderEvent).toBeUndefined();
    expect(r.body).not.toContain(cRef);
  });

  test("a message to a Chief of Staff shows the owner full form, another human the label with no handle or event", async () => {
    const mine = await get("owner", `/api/messages/${toChiefId}`);
    expect(mine.json()).toMatchObject({ to: `@${C_HANDLE}` });
    expect(mine.json().recipientEvent).toMatchObject({ agentRef: cRef });
    const r = await get("other human", `/api/messages/${toChiefId}`);
    expect(r.statusCode).toBe(200);
    expectNoChief(r.body);
    expect(r.json()).toMatchObject({ to: OWNER_LABEL });
    expect(r.json().recipientEvent).toBeUndefined();
    expect(r.body).not.toContain(cRef);
  });

  test("a message nobody has is not found", async () => {
    expect((await get("other human", "/api/messages/nope")).statusCode).toBe(404);
  });
});

describe("GET /api/inbox of items a Chief of Staff caused", () => {
  const itemsOf = async (who: keyof typeof cookies) => {
    const r = await get(who, "/api/inbox");
    expect(r.statusCode).toBe(200);
    return r;
  };

  test("the owner's about names the handle", async () => {
    const item = (await itemsOf("owner")).json().items.find((i: { notice?: string }) => i.notice);
    expect(item).toMatchObject({ about: C_HANDLE });
  });

  test("another human sees the owner label on from and about, no handle or name anywhere", async () => {
    const r = await itemsOf("other human");
    expectNoChief(r.body);
    const { items } = r.json();
    expect(items.find((i: { id: string }) => i.id === mentionItemId).from).toEqual({
      kind: "agent",
      ref: cRef,
      private: { ownerLabel: OWNER_LABEL },
    });
    expect(items.find((i: { id: string }) => i.id === aboutItemId).about).toEqual({
      ref: cRef,
      private: { ownerLabel: OWNER_LABEL },
    });
  });

  test.each([
    ["mention", () => mentionItemId],
    ["notice", () => aboutItemId],
  ])(
    "GET /api/inbox/:id of the %s item carries no handle or name for another human",
    async (_n, id) => {
      const r = await get("other human", `/api/inbox/${id()}`);
      expect(r.statusCode).toBe(200);
      expectNoChief(r.body);
    },
  );
});
