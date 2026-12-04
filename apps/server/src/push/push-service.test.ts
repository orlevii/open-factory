import { schema } from "@open-factory/db";
import { desc, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { callTool } from "../mcp/testing/mcp-client.ts";
import type { Actor } from "../tasks/permission.ts";
import { agentRowOf, makeTestApp, signUp } from "../test/helpers.ts";
import { testRef } from "../test/principals.ts";
import { VISIBLE_TTL_MS } from "./presence.ts";
import { FakePushSender } from "./sender.ts";

type Harness = Awaited<ReturnType<typeof makeTestApp>>;
let h: Harness;
let sender: FakePushSender;
let or: { cookie: string; id: string };
let seq = 0;
let taskMade = false;

beforeEach(async () => {
  taskMade = false;
  sender = new FakePushSender();
  h = await makeTestApp({ pushSender: sender });
  await h.seedAgent({ handle: "ada", yaml: { browser: { enabled: true } } }); // its handoffs need the setting
  await h.seedAgent({ handle: "bob" });
  const me = await signUp(h.app, { handle: "or" });
  or = { cookie: me.cookie, id: me.user.id };
});
afterEach(() => {
  vi.restoreAllMocks();
  return h.close();
});

const idOf = async (handle: string) => (await agentRowOf(h.app, handle))?.id as string;
/** Ada sends one chat message to a user handle. */
const say = async (body: string, to = "or", from = "ada") => {
  const r = await h.app.router.send({ agentId: await idOf(from) }, [`@${to}`], body, false);
  await h.app.push.idle();
  return r;
};
/** Subscribes the user's newest session, by inserting the row directly; it does not baseline (the route does that before the row). */
async function subscribe(userId: string, endpoint: string, timeZone: string | null = null) {
  const [session] = await h.db
    .select({ id: schema.sessions.id })
    .from(schema.sessions)
    .where(eq(schema.sessions.userId, userId))
    .orderBy(desc(schema.sessions.createdAt))
    .limit(1);
  if (!session) throw new Error("no session");
  await h.db.insert(schema.pushSubscriptions).values({
    id: `sub-${++seq}`,
    userId,
    sessionId: session.id,
    endpoint,
    p256dh: "p256dh-key",
    auth: "auth-key",
    timeZone,
  });
  return session.id;
}
const EP = "https://push.example.com/send/aaa-secret";
const subs = () => h.db.select().from(schema.pushSubscriptions);
const chatOf = async () =>
  (await h.app.store.inboxPage(or.id, undefined, 50, { unread: true })).chats;
const orActor = (): Actor => ({ kind: "human", id: or.id, ref: testRef(or.id), handle: "or" });
const adaActor = async (): Promise<Actor> => {
  const id = await idOf("ada");
  return { kind: "agent", id, ref: testRef(id), handle: "ada" };
};
/** Ada mentions the user on a task: an item burst keyed `task:T-1`. */
async function mention(text: string) {
  const ada = await adaActor();
  if (!taskMade) await h.app.tasks.create(orActor(), { title: "Plan", assignee: "ada" });
  taskMade = true;
  await h.app.tasks.comment(ada, "T-1", `@or ${text}`);
  await h.app.push.idle();
}
const onChat = async (handle: string) => ({ kind: "chat", agent: await h.refOf(handle) }) as const;
const onAgent = async (handle: string) =>
  ({ kind: "agent", agent: await h.refOf(handle) }) as const;
const onTask = (key: string) => ({ kind: "task", key }) as const;
/** An `agent_errored` notice about the agent, to all users: an item burst keyed `error:<handle>`. */
async function errored(handle: string) {
  await h.app.store.createHumanMessage({
    kind: "system",
    notice: "agent_errored",
    subjectAgentId: await idOf(handle),
    fromAgentId: null,
    to: "all",
    body: "it broke",
    urgent: false,
  });
  h.app.bus.publishToUser(or.id, { type: "inbox_changed" });
  await h.app.push.idle();
}
const unreadItems = async () =>
  (await h.app.store.inboxPage(or.id, undefined, 50, { unread: true, notify: true })).items;

describe("a chat burst", () => {
  test("a message to a subscribed user with no visible window pushes the burst's title, body, tag and chat url", async () => {
    await subscribe(or.id, EP);
    await say("the secret message text");
    const ref = await h.refOf("ada");
    const messageId = (await chatOf())?.[0]?.firstUnreadId;
    expect(sender.sent).toHaveLength(1);
    const { target, payload } = sender.sent[0] as (typeof sender.sent)[number];
    expect(target.endpoint).toBe(EP);
    expect(payload).toMatchObject({
      title: "Test agent",
      body: "1 new message",
      tag: `chat:${ref}:${messageId}`,
      url: `/agents/${ref}/chat?message=${messageId}`,
    });
    expect(JSON.stringify(payload)).not.toContain("secret message text");
  });

  test("a second message re-pushes with the same tag and says 2 new messages", async () => {
    await subscribe(or.id, EP);
    await say("one");
    await say("two");
    expect(sender.sent.map((s) => s.payload.body)).toEqual(["1 new message", "2 new messages"]);
    expect(sender.sent[1]?.payload.tag).toBe(sender.sent[0]?.payload.tag);
  });

  test("a visible report older than 60 s counts as hidden, so it pushes", async () => {
    await subscribe(or.id, EP);
    h.app.presence.set(or.id, "tab-1", true, await onChat("ada"));
    const real = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(real + VISIBLE_TTL_MS + 1000);
    await say("nobody is looking");
    expect(sender.sent).toHaveLength(1);
  });

  test("what was unread when the device subscribed is not pushed", async () => {
    await say("before subscribing");
    await subscribe(or.id, EP);
    await h.app.push.baseline(or.id);
    await h.app.push.run(or.id);
    expect(sender.sent).toEqual([]);
    await say("after subscribing");
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]?.payload.body).toBe("2 new messages");
  });

  test("a read burst that gets a new item pushes again", async () => {
    await subscribe(or.id, EP);
    await say("one");
    const ref = await h.refOf("ada");
    await h.app.inject({
      method: "POST",
      url: `/api/inbox/read-from/${ref}`,
      headers: { cookie: or.cookie },
      payload: { upTo: new Date().toISOString() },
    });
    await h.app.push.idle();
    await say("two");
    expect(sender.sent.map((s) => s.payload.body)).toEqual(["1 new message", "1 new message"]);
    expect(sender.sent[1]?.payload.tag).not.toBe(sender.sent[0]?.payload.tag);
  });
});

describe("an item burst", () => {
  test("a burst partly read elsewhere, or with its newest item read, pushes nothing new", async () => {
    await mention("first");
    await mention("second");
    await subscribe(or.id, EP);
    await h.app.push.baseline(or.id);
    const [newest, oldest] = (await unreadItems()).map((i) => i.id) as [string, string];
    const read = (id: string) =>
      h.app.inject({
        method: "POST",
        url: `/api/inbox/${id}/read`,
        headers: { cookie: or.cookie },
      });
    await read(oldest); // partly read
    await h.app.push.idle();
    await read(newest); // its newest item read: the burst is gone
    await h.app.push.idle();
    expect(sender.sent).toEqual([]);

    await mention("third"); // a new item: the burst pushes again
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]?.payload).toMatchObject({ body: "Mentioned you on T-1" });
  });

  test("a burst whose newest item is read while older items stay unread pushes nothing new", async () => {
    await mention("first");
    await mention("second");
    await subscribe(or.id, EP);
    await h.app.push.baseline(or.id);
    const [newest] = (await unreadItems()).map((i) => i.id) as [string];
    await h.app.inject({
      method: "POST",
      url: `/api/inbox/${newest}/read`,
      headers: { cookie: or.cookie },
    });
    await h.app.push.idle();
    expect(await unreadItems()).toHaveLength(1); // the older one is still unread
    expect(sender.sent).toEqual([]);
  });

  test("a held loop notifies every subscribed user (broadcast inbox_changed)", async () => {
    const sam = await signUp(h.app, { handle: "sam" });
    await h.app.factorySettings.update({ loopGuardMessages: 2 }, or.id);
    await subscribe(or.id, "https://push.example.com/or");
    await subscribe(sam.user.id, "https://push.example.com/sam");
    const send = (from: string, to: string) => say("ping", to, from);
    for (let i = 0; i < 2; i++) {
      await send("ada", "bob");
      await send("bob", "ada");
    }
    await send("bob", "ada");
    await send("ada", "bob"); // trips the guard
    const loops = sender.sent.filter((s) => s.payload.key.startsWith("loop:"));
    expect(loops.map((s) => s.target.endpoint).sort()).toEqual([
      "https://push.example.com/or",
      "https://push.example.com/sam",
    ]);
    expect(loops[0]?.payload).toMatchObject({
      body: "Messages between them are held",
      url: expect.stringMatching(/^\/inbox\?item=/),
    });
  });

  test("a handoff request pushes '<agent> needs you at its browser' with no reason text", async () => {
    await subscribe(or.id, EP);
    const id = await idOf("ada");
    const reason = "SECRET-REASON-5521 log in";
    const url = `http://127.0.0.1:${h.app.agentListener.port}`;
    const token = h.app.agentTokens.mint(id).token;
    const r = await callTool(url, token, "request_handoff", { to: "@or", reason });
    expect(r.isError).not.toBe(true);
    await h.app.push.idle();
    const sent = sender.sent.filter((s) => s.payload.key.startsWith("handoff:"));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.payload).toMatchObject({
      title: "@ada needs you at its browser",
      body: "Open its Browser view to take over.",
      url: `/agents/${h.seededRef("ada")}/browser`,
    });
    expect(JSON.stringify(sent[0]?.payload)).not.toContain("SECRET-REASON");
  });

  test("a second request to the same person, after the first was read, sends no second push", async () => {
    await subscribe(or.id, EP);
    const id = await idOf("ada");
    const url = `http://127.0.0.1:${h.app.agentListener.port}`;
    const token = h.app.agentTokens.mint(id).token;
    await callTool(url, token, "request_handoff", { to: "@or", reason: "first" });
    await h.app.push.idle();
    await h.db.update(schema.inboxItems).set({ readAt: new Date() });
    h.app.bus.publishToUser(or.id, { type: "inbox_changed" });
    await h.app.push.idle();
    const r = await callTool(url, token, "request_handoff", { to: "@or", reason: "second" });
    expect(r.isError).not.toBe(true);
    await h.app.push.idle();
    const unread = await h.app.store.inboxPage(or.id, undefined, 50, { unread: true });
    expect(unread.items.map((i) => i.notice)).toEqual(["handoff_requested"]);
    expect(sender.sent.filter((s) => s.payload.key.startsWith("handoff:"))).toHaveLength(1);
  });

  test("a request to a different person pushes the new person", async () => {
    const sam = await signUp(h.app, { handle: "sam", name: "Sam" });
    await subscribe(or.id, EP);
    await subscribe(sam.user.id, "https://push.example.com/sam");
    const id = await idOf("ada");
    const url = `http://127.0.0.1:${h.app.agentListener.port}`;
    const token = h.app.agentTokens.mint(id).token;
    await callTool(url, token, "request_handoff", { to: "@or", reason: "first" });
    await h.app.push.idle();
    await callTool(url, token, "request_handoff", { to: "@sam", reason: "second" });
    await h.app.push.idle();
    const sent = sender.sent.filter((s) => s.payload.key.startsWith("handoff:"));
    expect(sent.map((s) => s.target.endpoint)).toEqual([EP, "https://push.example.com/sam"]);
  });

  test("each device gets the credential date in its own time zone", async () => {
    await h.db.insert(schema.credentials).values({
      id: "c-work",
      name: "work",
      harness: "claude",
      kind: "oauth_token",
      valueEnc: Buffer.from([0]),
      expiresAt: new Date("2099-03-01T01:00:00Z"),
    });
    await subscribe(or.id, "https://push.example.com/nz", "Pacific/Auckland");
    await subscribe(or.id, "https://push.example.com/la", "America/Los_Angeles");
    await h.app.store.createHumanMessage({
      kind: "system",
      notice: "credential_expiring",
      subjectCredentialId: "c-work",
      to: "all",
      body: "work expires soon.",
      urgent: false,
      inboxKind: "credential",
    });
    h.app.bus.publishToUser(or.id, { type: "inbox_changed" });
    await h.app.push.idle();
    const bodyAt = (ep: string) => sender.sent.find((s) => s.target.endpoint === ep)?.payload.body;
    expect(bodyAt("https://push.example.com/nz")).toBe("Expires Mar 1");
    expect(bodyAt("https://push.example.com/la")).toBe("Expires Feb 28");
  });
});

describe("what a visible window is showing (Slack model)", () => {
  const keys = () => sender.sent.map((s) => s.payload.key.split(":")[0]);

  test("a chat message is not pushed while a visible window is on that chat, and does not push later", async () => {
    await subscribe(or.id, EP);
    h.app.presence.set(or.id, "tab-1", true, await onChat("ada"));
    await say("seen on screen");
    expect(sender.sent).toEqual([]);
    h.app.presence.set(or.id, "tab-1", false, await onChat("ada"));
    h.app.bus.publishToUser(or.id, { type: "inbox_changed" });
    await h.app.push.idle();
    expect(sender.sent).toEqual([]);
  });

  test("a message from another agent pushes while a visible window is on Ada's chat", async () => {
    await subscribe(or.id, EP);
    h.app.presence.set(or.id, "tab-1", true, await onChat("ada"));
    await say("from bob", "or", "bob");
    expect(sender.sent.map((s) => s.payload.url)).toEqual([
      expect.stringMatching(new RegExp(`^/agents/${await h.refOf("bob")}/chat`)),
    ]);
  });

  test("a window on the Inbox or another page, on the agent's session, or hidden on the chat suppresses nothing", async () => {
    await subscribe(or.id, EP);
    h.app.presence.set(or.id, "inbox", true, null);
    h.app.presence.set(or.id, "session", true, await onAgent("ada"));
    h.app.presence.set(or.id, "hidden", false, await onChat("ada"));
    await say("one");
    expect(sender.sent).toHaveLength(1);
  });

  test("what was suppressed pushes once a new message arrives after the window moves away", async () => {
    await subscribe(or.id, EP);
    h.app.presence.set(or.id, "tab-1", true, await onChat("ada"));
    await say("one");
    h.app.presence.set(or.id, "tab-1", true, null);
    await say("two");
    expect(sender.sent.map((s) => s.payload.body)).toEqual(["2 new messages"]);
  });

  test("a match in one window suppresses the burst for every device of the user", async () => {
    await subscribe(or.id, "https://push.example.com/phone");
    await subscribe(or.id, "https://push.example.com/laptop");
    h.app.presence.set(or.id, "tab-1", true, null);
    h.app.presence.set(or.id, "tab-2", true, await onChat("ada"));
    await say("on screen");
    expect(sender.sent).toEqual([]);
    await say("from bob", "or", "bob");
    expect(sender.sent.map((s) => s.target.endpoint).sort()).toEqual([
      "https://push.example.com/laptop",
      "https://push.example.com/phone",
    ]);
  });

  test("a task mention is suppressed only while a visible window is on that task", async () => {
    await subscribe(or.id, EP);
    h.app.presence.set(or.id, "tab-1", true, onTask("T-1"));
    await mention("on screen");
    expect(sender.sent).toEqual([]);
    h.app.presence.set(or.id, "tab-1", true, onTask("T-2"));
    await mention("elsewhere");
    expect(keys()).toEqual(["task"]);
    expect(sender.sent[0]?.payload.body).toBe("2 mentions on T-1");
  });

  test("an agent error is suppressed while a visible window is on any of that agent's pages, chat included", async () => {
    await subscribe(or.id, EP);
    h.app.presence.set(or.id, "tab-1", true, await onAgent("ada"));
    await errored("ada");
    h.app.presence.set(or.id, "tab-1", true, await onChat("ada"));
    await errored("ada");
    expect(sender.sent).toEqual([]);
    h.app.presence.set(or.id, "tab-1", true, await onChat("bob"));
    await errored("ada");
    expect(keys()).toEqual(["error"]);
  });

  test("in one run, the burst a window shows is suppressed and the others are sent", async () => {
    await say("from ada"); // not subscribed yet: no run sends anything
    await say("from bob", "or", "bob");
    await subscribe(or.id, EP); // no baseline: both chats are new to the next run
    h.app.presence.set(or.id, "tab-1", true, await onChat("ada"));
    await h.app.push.run(or.id);
    expect(sender.sent.map((s) => s.payload.key)).toEqual([`chat:${await h.refOf("bob")}`]);
    h.app.presence.set(or.id, "tab-1", true, null);
    await h.app.push.run(or.id); // Ada's was suppressed, so it counts as seen
    expect(sender.sent).toHaveLength(1);
  });

  test("a burst shown on no page (a credential) pushes even while a window is visible", async () => {
    await h.db.insert(schema.credentials).values({
      id: "c-work",
      name: "work",
      harness: "claude",
      kind: "oauth_token",
      valueEnc: Buffer.from([0]),
      expiresAt: new Date("2099-03-01T01:00:00Z"),
    });
    await subscribe(or.id, EP);
    h.app.presence.set(or.id, "tab-1", true, onTask("T-1"));
    await h.app.store.createHumanMessage({
      kind: "system",
      notice: "credential_expiring",
      subjectCredentialId: "c-work",
      to: "all",
      body: "work expires soon.",
      urgent: false,
      inboxKind: "credential",
    });
    h.app.bus.publishToUser(or.id, { type: "inbox_changed" });
    await h.app.push.idle();
    expect(keys()).toEqual(["credential"]);
  });
});

describe("delivery outcomes", () => {
  test.each([404, 410])("a %i from the push service removes the subscription", async (status) => {
    await subscribe(or.id, EP);
    sender.status = () => status;
    await say("gone");
    expect(sender.sent).toHaveLength(1);
    expect(await subs()).toEqual([]);
  });

  test("a 500 keeps it and the next message is tried again", async () => {
    await subscribe(or.id, EP);
    sender.status = () => 500;
    await say("one");
    expect(await subs()).toHaveLength(1);
    sender.status = () => 201;
    await say("two");
    expect(sender.sent).toHaveLength(2);
  });

  test("a throw or a failure is logged with the endpoint host only", async () => {
    const lines: string[] = [];
    const logged = await makeTestApp({
      pushSender: {
        send: async () => {
          throw new Error("network down");
        },
      },
      logStream: { write: (s: string) => void lines.push(s) },
      logLevel: "warn",
    });
    try {
      const adaId =
        (await logged.seedAgent({ handle: "ada" })) && (await agentRowOf(logged.app, "ada"))?.id;
      const me = await signUp(logged.app, { handle: "or" });
      const [session] = await logged.db.select().from(schema.sessions);
      await logged.db.insert(schema.pushSubscriptions).values({
        id: "s1",
        userId: me.user.id,
        sessionId: session?.id as string,
        endpoint: EP,
        p256dh: "p256dh-key",
        auth: "auth-key",
      });
      await logged.app.router.send({ agentId: adaId as string }, ["@or"], "x", false);
      await logged.app.push.idle();
      const out = lines.join("");
      expect(out).toContain("push.example.com");
      expect(out).not.toContain("aaa-secret");
      expect(out).not.toContain("auth-key");
      expect(out).not.toContain("p256dh-key");
    } finally {
      await logged.close();
    }
  });

  test("a successful push sets last notified; a suppressed one does not", async () => {
    await subscribe(or.id, EP);
    h.app.presence.set(or.id, "tab-1", true, await onChat("ada"));
    await say("on screen");
    expect((await subs())[0]?.lastNotifiedAt).toBeNull();
    h.app.presence.set(or.id, "tab-1", false, await onChat("ada"));
    await say("off screen");
    expect((await subs())[0]?.lastNotifiedAt).toBeInstanceOf(Date);
  });
});

describe("who gets what", () => {
  test("signing out deletes that device's subscription, and the next message isn't sent to it", async () => {
    await subscribe(or.id, EP);
    const r = await h.app.inject({
      method: "POST",
      url: "/api/auth/sign-out",
      headers: { cookie: or.cookie, origin: "http://localhost:3000" },
    });
    expect(r.statusCode).toBe(200);
    expect(await subs()).toEqual([]);
    await say("hello?");
    expect(sender.sent).toEqual([]);
  });

  test("an expired session's subscription is skipped", async () => {
    const sessionId = await subscribe(or.id, EP);
    await h.db
      .update(schema.sessions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.sessions.id, sessionId));
    await say("anyone?");
    expect(sender.sent).toEqual([]);
  });

  test("another user's messages never reach this user's subscription", async () => {
    const sam = await signUp(h.app, { handle: "sam" });
    await subscribe(sam.user.id, "https://push.example.com/sam");
    await say("for or only");
    expect(sender.sent).toEqual([]);
    await say("for sam", "sam");
    expect(sender.sent.map((s) => s.target.endpoint)).toEqual(["https://push.example.com/sam"]);
    expect(JSON.stringify(sender.sent)).not.toContain("for or only");
  });
});
