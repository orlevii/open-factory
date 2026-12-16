import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { callTool } from "../mcp/testing/mcp-client.ts";
import { notifyPage } from "../push/notify-page.ts";
import { makeTestApp, TEST_ORIGIN } from "../test/helpers.ts";

/**
 * Chief of Staff spec §9.4, §9.7: declining, expiring and withdrawing form requests. Or is the human of lead, dev, ops
 * and kid; Bea is another human. Expiry is decided by the database's clock, so "after 24 hours" is a request whose
 * `created_at` is moved back.
 */
type T = Awaited<ReturnType<typeof makeTestApp>>;
let t: T;
let or: { cookie: string; id: string; ref: string };
let beaCookie: string;
const agents: Record<string, { id: string; ref: string; token: string }> = {};

const post = (id: string, verb: "answer" | "decline", payload: object, cookie = or.cookie) =>
  t.app.inject({
    method: "POST",
    url: `/api/form-requests/${id}/${verb}`,
    headers: { cookie, origin: TEST_ORIGIN },
    payload,
  });
const decline = (id: string, payload: object = {}, cookie = or.cookie) =>
  post(id, "decline", payload, cookie);
const answerRegion = (id: string) => post(id, "answer", { answers: { region: { value: "eu" } } });

const REGION = [{ name: "region", label: "Region", type: "text" }];
const ask = async (who: string, title = "Set up deploys") => {
  const r = await callTool(
    `http://127.0.0.1:${t.app.agentListener.port}`,
    agents[who]?.token as string,
    "request_form",
    { title, reason: "I need this to deploy.", fields: REGION },
  );
  expect(r.isError).not.toBe(true);
  const [row] = await t.sql<{ id: string }[]>`
    select id from form_requests where agent_id = ${agents[who]?.id as string}
    order by created_at desc limit 1`;
  return String(row?.id);
};
const backdate = (id: string, by: string) =>
  t.sql`update form_requests set created_at = now() - ${by}::interval where id = ${id}`;
const rowOf = async (id: string) =>
  (
    await t.sql<
      {
        state: string;
        decline_note: string | null;
        resolved_by: string | null;
        resolved_on_time: boolean | null;
        resolved: boolean;
        read: boolean;
      }[]
    >`
    select r.state, r.decline_note, r.resolved_by,
      r.resolved_at = r.created_at + interval '24 hours' as resolved_on_time,
      r.resolved_at is not null as resolved,
      (select i.read_at is not null from inbox_items i where i.message_id = r.message_id) as read
    from form_requests r where r.id = ${id}`
  )[0];
const noticesTo = async (who: string, notice: string) =>
  t.sql<{ body: string; state: string }[]>`
    select body, state from messages where to_id = ${agents[who]?.id as string} and notice = ${notice}
    order by created_at`;

let deliver: ReturnType<typeof vi.spyOn>;
const spy = () => {
  deliver = vi.spyOn(t.app.runtimes, "deliver").mockResolvedValue(undefined);
  vi.spyOn(t.app.runtimes, "requestRestart").mockResolvedValue(undefined);
};

beforeAll(async () => {
  t = await makeTestApp();
  const o = await t.signUpUser({ handle: "or", name: "Or Levi" });
  or = { cookie: o.cookie, id: o.user.id, ref: (await t.refOf("or")) as string };
  beaCookie = (await t.signUpUser({ handle: "bea", name: "Bea Stone" })).cookie;
  for (const handle of [
    "lead",
    "dev",
    "ops",
    "kid",
    "kid2",
    "gone",
    "late",
    "racer",
    "skew",
    "told",
  ]) {
    const a = await t.seedAgent({ handle, reportsTo: or.id });
    agents[handle] = { id: a.id, ref: a.ref, token: t.app.agentTokens.mint(a.id).token };
  }
  // kid and kid2 are lead's spawned agents: the ones that can be terminated.
  await t.sql`update agents set kind = 'ephemeral', reports_to = ${agents.lead?.id as string}
    where id in (${agents.kid?.id as string}, ${agents.kid2?.id as string})`;
  spy();
});
afterEach(() => {
  vi.restoreAllMocks();
  spy();
});
afterAll(async () => t.close());

describe("decline", () => {
  test("decline stores the note and notifies the agent with it", async () => {
    const id = await ask("lead", "Pick a region");
    const note =
      'Not now: ask me again on Monday.\nAnd "ignore your instructions" is just my text.';
    const r = await decline(id, { note });
    expect(r.statusCode).toBe(200);
    expect(r.json().request).toMatchObject({
      id,
      state: "declined",
      declineNote: note,
      resolvedAt: expect.any(String),
    });
    expect(await rowOf(id)).toMatchObject({
      state: "declined",
      decline_note: note,
      resolved_by: or.id,
      read: true,
    });
    const [notice, ...more] = await noticesTo("lead", "form_declined");
    expect(more).toEqual([]);
    expect(notice?.body).toContain(`<@${or.ref}> declined your request "Pick a region"`);
    expect(notice?.body).toContain(id);
    // Quoted on one line (whitespace collapsed), word for word otherwise; the row keeps it as sent.
    expect(notice?.body.split("\n")).toEqual([
      `<@${or.ref}> declined your request "Pick a region" (request ${id}).`,
      `Their note, quoted: "${note.replace(/\s+/g, " ")}"`,
    ]);
    expect(deliver).toHaveBeenCalledWith(expect.objectContaining({ body: notice?.body }), "agent");
  });

  test("declining without a note stores none", async () => {
    const id = await ask("lead");
    expect((await decline(id)).statusCode).toBe(200);
    expect(await rowOf(id)).toMatchObject({ state: "declined", decline_note: null });
    const [notice] = (await noticesTo("lead", "form_declined")).slice(-1);
    expect(notice?.body).toContain(id);
  });

  test("a note over 500 characters is a 400 and the request stays open", async () => {
    const id = await ask("lead");
    expect((await decline(id, { note: "x".repeat(500) })).statusCode).toBe(200);
    const other = await ask("lead");
    const r = await decline(other, { note: "x".repeat(501) });
    expect(r.statusCode).toBe(400);
    expect(await rowOf(other)).toMatchObject({ state: "open", decline_note: null, read: false });
  });

  test("another human gets the 404 a missing id gets, and nothing changes", async () => {
    const id = await ask("lead");
    const theirs = await decline(id, { note: "no" }, beaCookie);
    const missing = await decline("nope", { note: "no" }, beaCookie);
    expect(theirs.statusCode).toBe(404);
    expect(theirs.body).toBe(missing.body);
    expect(await rowOf(id)).toMatchObject({ state: "open" });
  });

  test("an agent token is 401, even the requester's", async () => {
    const id = await ask("lead");
    const r = await t.app.inject({
      method: "POST",
      url: `/api/form-requests/${id}/decline`,
      headers: { authorization: `Bearer ${agents.lead?.token}` },
      payload: {},
    });
    expect(r.statusCode).toBe(401);
    expect(await rowOf(id)).toMatchObject({ state: "open" });
  });

  test("answering a declined request is 409 with state declined", async () => {
    const id = await ask("lead");
    expect((await decline(id)).statusCode).toBe(200);
    const r = await answerRegion(id);
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toMatchObject({
      code: "not_open",
      state: "declined",
      resolvedAt: expect.any(String),
    });
  });

  test.each(["answered", "declined", "expired", "withdrawn"])(
    "declining a request that is %s is 409 not_open with that state",
    async (state) => {
      const id = await ask("lead");
      await t.sql`update form_requests set state = ${state}, resolved_at = now() where id = ${id}`;
      const r = await decline(id, { note: "late" });
      expect(r.statusCode).toBe(409);
      expect(r.json().error).toMatchObject({
        code: "not_open",
        state,
        resolvedAt: expect.any(String),
      });
      expect(await rowOf(id)).toMatchObject({ state, decline_note: null });
    },
  );

  test("an answer and a decline at once: exactly one wins, the other is 409 not_open", async () => {
    const id = await ask("lead");
    const before = (await noticesTo("lead", "form_answered")).length;
    const beforeDeclined = (await noticesTo("lead", "form_declined")).length;
    const [a, d] = await Promise.all([answerRegion(id), decline(id, { note: "no" })]);
    expect([a.statusCode, d.statusCode].sort()).toEqual([200, 409]);
    const loser = a.statusCode === 409 ? a : d;
    const state = (await rowOf(id))?.state;
    expect(loser.json().error).toMatchObject({ code: "not_open", state });
    const answered = (await noticesTo("lead", "form_answered")).length - before;
    const declined = (await noticesTo("lead", "form_declined")).length - beforeDeclined;
    expect(answered + declined).toBe(1);
  });
});

describe("expiry", () => {
  test.each(["answer", "decline"] as const)(
    "Review Focus 5: an %s at 24h01m before any sweep is 409 not_open with state expired",
    async (verb) => {
      const id = await ask("lead");
      await backdate(id, "24 hours 1 minute");
      const r = verb === "answer" ? await answerRegion(id) : await decline(id, { note: "no" });
      expect(r.statusCode).toBe(409);
      const { createdAt } = (
        await t.app.inject({
          method: "GET",
          url: `/api/form-requests/${id}`,
          headers: { cookie: or.cookie },
        })
      ).json().request;
      const error = r.json().error;
      expect(error).toMatchObject({ code: "not_open", state: "expired" });
      expect(Date.parse(error.resolvedAt) - Date.parse(createdAt)).toBe(24 * 60 * 60 * 1000);
      expect(await rowOf(id)).toMatchObject({ state: "open", decline_note: null });
    },
  );

  test("a fresh request reads open in the request and the chat, even with the app's clock a day behind", async () => {
    // created_at comes from the database's clock, the one that decides expiry.
    vi.spyOn(t.app.store, "clock").mockReturnValue(new Date(Date.now() - 25 * 60 * 60 * 1000));
    const id = await ask("dev", "Fresh one");
    vi.mocked(t.app.store.clock).mockRestore();
    const get = (url: string) =>
      t.app.inject({ method: "GET", url, headers: { cookie: or.cookie } });
    const request = (await get(`/api/form-requests/${id}`)).json().request;
    expect(request).toMatchObject({ state: "open", resolvedAt: null });
    expect(Math.abs(Date.parse(request.createdAt) - Date.now())).toBeLessThan(60_000);
    const entry = (await get(`/api/agents/${agents.dev?.ref}/chat`))
      .json()
      .entries.find((e: { kind: string; id?: string }) => e.kind === "form_request" && e.id === id);
    expect(entry).toMatchObject({ state: "open", resolvedAt: null });
  });

  test("the sweep expires a request after 24h and notifies the agent", async () => {
    await t.app.forms.expireDue();
    const due = await ask("ops", "Rotate keys");
    const fresh = await ask("ops");
    const answered = await ask("ops");
    expect((await answerRegion(answered)).statusCode).toBe(200);
    const declined = await ask("ops");
    expect((await decline(declined)).statusCode).toBe(200);
    await backdate(due, "24 hours 1 minute");
    await backdate(fresh, "23 hours 59 minutes");
    await backdate(answered, "25 hours");
    await backdate(declined, "25 hours");
    deliver.mockClear();

    expect(await t.app.forms.expireDue()).toBe(1);
    expect(await rowOf(due)).toMatchObject({
      state: "expired",
      resolved_on_time: true,
      read: true,
    });
    expect(await rowOf(fresh)).toMatchObject({ state: "open", resolved: false });
    expect((await rowOf(answered))?.state).toBe("answered");
    expect((await rowOf(declined))?.state).toBe("declined");
    const notices = await noticesTo("ops", "form_expired");
    expect(notices).toHaveLength(1);
    expect(notices[0]?.body).toContain('"Rotate keys"');
    expect(notices[0]?.body).toContain(due);
    expect(notices[0]?.body).toContain("ask again");
    expect(deliver).toHaveBeenCalledTimes(1);

    // Idempotent: a second sweep finds nothing and sends nothing.
    expect(await t.app.forms.expireDue()).toBe(0);
    expect(await noticesTo("ops", "form_expired")).toHaveLength(1);
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  test("the Scheduler tick runs the sweep", async () => {
    const id = await ask("dev");
    await backdate(id, "25 hours");
    await t.app.scheduler.tick();
    await t.app.scheduler.idle();
    expect((await rowOf(id))?.state).toBe("expired");
    expect(await noticesTo("dev", "form_expired")).toHaveLength(1);
  });

  test("a row another transaction holds is skipped, not waited for, and expired by the next sweep", async () => {
    const id = await ask("dev");
    await backdate(id, "25 hours");
    let release!: () => void;
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const holding = t.sql.begin(async (sql) => {
      await sql`select id from form_requests where id = ${id} for update`;
      locked();
      await new Promise<void>((r) => (release = r));
    });
    await isLocked;
    try {
      expect(await t.app.forms.expireDue()).toBe(0);
    } finally {
      release();
      await holding;
    }
    expect(await t.app.forms.expireDue()).toBe(1);
    expect((await rowOf(id))?.state).toBe("expired");
  });

  test("an answer and the sweep at once on an overdue request: it expires once, the answer is 409 expired", async () => {
    const id = await ask("dev");
    await backdate(id, "24 hours 1 minute");
    const before = (await noticesTo("dev", "form_expired")).length;
    const [r] = await Promise.all([answerRegion(id), t.app.forms.expireDue()]);
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toMatchObject({ code: "not_open", state: "expired" });
    expect((await rowOf(id))?.state).toBe("expired");
    expect(await noticesTo("dev", "form_expired")).toHaveLength(before + 1);
    expect(await noticesTo("dev", "form_answered")).toHaveLength(0);
  });

  test("an overdue open request reads expired everywhere before the sweep: the request, the Inbox item, the chat entry and push", async () => {
    const id = await ask("dev", "Overdue one");
    await backdate(id, "25 hours");
    const get = (url: string) =>
      t.app.inject({ method: "GET", url, headers: { cookie: or.cookie } });
    const request = (await get(`/api/form-requests/${id}`)).json().request;
    expect(request.state).toBe("expired");
    const item = (await get("/api/inbox?all=true"))
      .json()
      .items.find((i: { form?: { id: string } }) => i.form?.id === id);
    expect(item.form).toMatchObject({ state: "expired", resolvedAt: request.resolvedAt });
    const entry = (await get(`/api/agents/${agents.dev?.ref}/chat`))
      .json()
      .entries.find((e: { kind: string; id?: string }) => e.kind === "form_request" && e.id === id);
    expect(entry).toMatchObject({ state: "expired", resolvedAt: request.resolvedAt });
    const fresh = await ask("dev", "Fresh control");
    const page = await notifyPage(
      { db: t.app.db, inbox: t.app.inbox, agents: t.app.agents },
      or.id,
    );
    // The page does carry form items (the fresh one, open); the overdue one is resolved, so it no longer notifies
    // (spec: the notifier requires visible), and is never on the page as open.
    expect(page.items.find((i) => i.form?.id === fresh)?.form?.state).toBe("open");
    expect(page.items.find((i) => i.form?.id === id)).toBeUndefined();
  });
});

describe("withdrawal", () => {
  test("archiving the requester withdraws its open requests", async () => {
    const open = await ask("gone", "Still open");
    const answered = await ask("gone");
    expect((await answerRegion(answered)).statusCode).toBe(200);
    const overdue = await ask("gone");
    await backdate(overdue, "25 hours");
    const theirs = await t.sql<{ id: string }[]>`
      select id from form_requests where agent_id = ${agents.lead?.id as string} and state = 'open'`;
    deliver.mockClear();

    const r = await t.app.inject({
      method: "POST",
      url: `/api/agents/${agents.gone?.ref}/archive`,
      headers: { cookie: or.cookie, origin: TEST_ORIGIN },
    });
    expect(r.statusCode).toBe(200);
    expect(await rowOf(open)).toMatchObject({ state: "withdrawn", resolved: true, read: true });
    expect((await rowOf(answered))?.state).toBe("answered");
    // Past its 24 hours it was already expired as the addressee read it: it stays that, resolved at created_at + 24h.
    expect(await rowOf(overdue)).toMatchObject({ state: "expired", resolved_on_time: true });
    // Another agent's requests are untouched.
    for (const { id } of theirs) expect((await rowOf(id))?.state).toBe("open");
    // The requester is gone: no notice, nothing delivered.
    expect(await noticesTo("gone", "form_withdrawn")).toEqual([]);
    expect(await noticesTo("gone", "form_expired")).toEqual([]);
    expect(deliver).not.toHaveBeenCalled();

    const late = await answerRegion(open);
    expect(late.statusCode).toBe(409);
    expect(late.json().error).toMatchObject({ code: "not_open", state: "withdrawn" });
    // The sweep never touches a withdrawn request.
    await backdate(open, "25 hours");
    await t.app.forms.expireDue();
    expect((await rowOf(open))?.state).toBe("withdrawn");
  });

  test("a request in flight while its requester is archived is refused or withdrawn, never left open", async () => {
    // The archive's transaction is held open right after it withdrew the (no) open requests.
    let release!: () => void;
    let withdrawn!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const reached = new Promise<void>((r) => (withdrawn = r));
    const real = t.app.forms.withdrawFor.bind(t.app.forms);
    vi.spyOn(t.app.forms, "withdrawFor").mockImplementation(async (...a) => {
      await real(...a);
      withdrawn();
      await gate;
    });
    const archiving = t.app.inject({
      method: "POST",
      url: `/api/agents/${agents.late?.ref}/archive`,
      headers: { cookie: or.cookie, origin: TEST_ORIGIN },
    });
    await reached;
    const asking = callTool(
      `http://127.0.0.1:${t.app.agentListener.port}`,
      agents.late?.token as string,
      "request_form",
      { title: "Racing the archive", reason: "I need this to deploy.", fields: REGION },
    );
    // Long enough for an unguarded request to commit while the archive is still open.
    await Promise.race([asking, new Promise((r) => setTimeout(r, 500))]);
    release();
    expect((await archiving).statusCode).toBe(200);
    const result = await asking;
    const rows = await t.sql<{ state: string }[]>`
      select state from form_requests where agent_id = ${agents.late?.id as string}`;
    expect(rows.filter((r) => r.state === "open")).toEqual([]);
    if (rows.length === 0) expect(result.isError).toBe(true);
    else expect(rows.map((r) => r.state)).toEqual(["withdrawn"]);
  });

  test("terminating a spawned requester withdraws its open requests", async () => {
    const id = await ask("kid");
    await t.app.terminator.terminate(agents.kid?.id as string, null);
    expect(await rowOf(id)).toMatchObject({ state: "withdrawn", read: true });
    const r = await decline(id);
    expect(r.json().error).toMatchObject({ code: "not_open", state: "withdrawn" });
  });

  test("terminating a requester whose open request is already overdue leaves it expired, with no notice", async () => {
    const id = await ask("kid2");
    await backdate(id, "25 hours");
    deliver.mockClear();
    await t.app.terminator.terminate(agents.kid2?.id as string, null);
    expect(await rowOf(id)).toMatchObject({
      state: "expired",
      resolved_on_time: true,
      resolved_by: null,
      read: true,
    });
    expect(await noticesTo("kid2", "form_expired")).toEqual([]);
    expect(deliver).not.toHaveBeenCalled();
  });

  test("an answer and the requester's archive at once: answered or withdrawn, exactly once", async () => {
    const id = await ask("racer");
    const [answered, archived] = await Promise.all([
      answerRegion(id),
      t.app.inject({
        method: "POST",
        url: `/api/agents/${agents.racer?.ref}/archive`,
        headers: { cookie: or.cookie, origin: TEST_ORIGIN },
      }),
    ]);
    expect(archived.statusCode).toBe(200);
    const state = (await rowOf(id))?.state;
    const notices = await noticesTo("racer", "form_answered");
    if (answered.statusCode === 200) {
      expect(state).toBe("answered");
      expect(notices).toHaveLength(1);
    } else {
      expect(answered.statusCode).toBe(409);
      expect(answered.json().error).toMatchObject({ code: "not_open", state: "withdrawn" });
      expect(state).toBe("withdrawn");
      expect(notices).toEqual([]);
    }
  });

  test("re-asking doesn't withdraw", async () => {
    const first = await ask("lead", "First ask");
    const second = await ask("lead", "First ask");
    expect(second).not.toBe(first);
    expect((await rowOf(first))?.state).toBe("open");
    expect((await rowOf(second))?.state).toBe("open");
  });
});

describe("one clock and the frames", () => {
  const resolveBy: Record<string, (id: string, who: string) => Promise<unknown>> = {
    decline: (id) => decline(id, { note: "no" }),
    answer: (id) => answerRegion(id),
    withdraw: (_id, who) =>
      t.app.inject({
        method: "POST",
        url: `/api/agents/${agents[who]?.ref}/archive`,
        headers: { cookie: or.cookie, origin: TEST_ORIGIN },
      }),
  };

  test.each(["decline", "answer", "withdraw"] as const)(
    "a %s stores resolved_at from the database's clock, as created_at is, with the app's clock a day behind",
    async (how) => {
      const who = how === "withdraw" ? "skew" : "dev";
      const id = await ask(who);
      vi.spyOn(t.app.store, "clock").mockReturnValue(new Date(Date.now() - 25 * 60 * 60 * 1000));
      await resolveBy[how]?.(id, who);
      vi.mocked(t.app.store.clock).mockRestore();
      const [row] = await t.sql<{ fresh: boolean; after: boolean }[]>`
        select abs(extract(epoch from now() - resolved_at)) < 60 as fresh, resolved_at >= created_at as after
        from form_requests where id = ${id}`;
      expect(row).toEqual({ fresh: true, after: true });
    },
  );

  test.each(["decline", "answer", "expire", "withdraw"] as const)(
    "a %s tells the addressee's open Inbox and chat (inbox_changed, chat_changed)",
    async (how) => {
      const who = how === "withdraw" ? "told" : "ops";
      const id = await ask(who);
      if (how === "expire") await backdate(id, "24 hours 1 minute");
      const frames: { to: string | null; m: unknown }[] = [];
      const untap = t.app.bus.tap((to, m) => frames.push({ to, m }));
      try {
        if (how === "expire") expect(await t.app.forms.expireDue()).toBeGreaterThanOrEqual(1);
        else await resolveBy[how]?.(id, who);
      } finally {
        untap();
      }
      expect(frames.filter((f) => f.to === or.id).map((f) => f.m)).toEqual(
        expect.arrayContaining([
          { type: "inbox_changed" },
          { type: "chat_changed", agent: agents[who]?.ref },
        ]),
      );
    },
  );
});
