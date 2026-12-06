import { createFakeClaude } from "@open-factory/harness/testing";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { FakeDriver } from "../../agents/testing/fake-driver.ts";
import { makeTestApp, TEST_ORIGIN } from "../../test/helpers.ts";
import { A_HUMAN } from "../../test/principals.ts";
import { callTool } from "../testing/mcp-client.ts";

/**
 * Vis row 10 / §6.1: `reply` is the only way an agent answers a Chief of Staff it can't see. One app: O's Chief of
 * Staff C, O's agent `or-dev` (a recipient of C's message), B's agent `bea-dev` (not a recipient), and a regular
 * agent `ada` that also wrote to `or-dev`.
 */
type T = Awaited<ReturnType<typeof makeTestApp>>;
let t: T;
let url: string;
const ids: Record<string, string> = {};
const refs: Record<string, string> = {};
const tok: Record<string, string> = {};
let fromChief: string;
let fromAda: string;
let ownerId: string;
let sentBy: (from: string, to: string) => Promise<string>;

beforeEach(async () => {
  t = await makeTestApp({
    harnesses: { claude: { driver: new FakeDriver() } },
    env: { FACTORY_AGENT_PORT: "0" },
  });
  url = `http://127.0.0.1:${t.app.agentListener.port}`;
  const o = await t.signUpUser({ handle: "or", name: "Or Levi" });
  ownerId = o.user.id;
  const b = await t.signUpUser({ handle: "bea", name: "Bea Stone" });
  const c = await t.seedAgent({ handle: "or-chief-of-staff", reportsTo: o.user.id });
  await t.sql`update agents set chief_of_staff = true, display_name = 'Ors Private Aide' where id = ${c.id}`;
  for (const [handle, owner] of [
    ["or-dev", o.user.id],
    ["bea-dev", b.user.id],
    ["ada", o.user.id],
  ] as const) {
    const a = await t.seedAgent({ handle, reportsTo: owner });
    ids[handle] = a.id;
    refs[handle] = a.ref;
  }
  ids.c = c.id;
  refs.c = c.ref;
  for (const h of ["c", "or-dev", "bea-dev", "ada"])
    tok[h] = t.app.agentTokens.mint(ids[h] as string).token;
  // C writes to or-dev (as send_message from C does), and ada, a regular agent, writes to or-dev too.
  const sent = async (from: string, body: string, to = "or-dev") => {
    const r = await t.app.router.send(
      { agentId: ids[from] as string },
      [`<@${refs[to]}>`],
      body,
      false,
    );
    return (r.results[0] as { id: string }).id;
  };
  sentBy = async (from, to) => sent(from, `${from} asks ${to}`, to);
  fromChief = await sent("c", "chief asks or-dev");
  fromAda = await sent("ada", "ada asks or-dev");
});
afterEach(() => t.close());

const reply = async (who: string, message_id: string, body: string) => {
  const r = await callTool(url, tok[who] as string, "reply", { message_id, body });
  return { err: r.isError === true, text: r.content[0]?.text ?? "" };
};
const toC = () =>
  t.sql`select from_id, kind, body, re from messages where to_id = ${ids.c as string} order by created_at`;
const allRows = () => t.sql`select id from messages order by id`;

describe("vis row 10: reply", () => {
  test("a recipient's reply reaches the Chief of Staff with re set", async () => {
    const r = await reply("or-dev", fromChief, "here is my answer");
    expect(r.err).toBe(false);
    expect(JSON.parse(r.text)).toMatchObject({ kind: "agent", status: "queued" });
    expect(await toC()).toEqual([
      {
        from_id: ids["or-dev"],
        kind: "message",
        body: "here is my answer",
        re: [{ id: fromChief, from: expect.stringContaining(refs.c as string) }],
      },
    ]);
  });

  test("two replies to one message are both delivered", async () => {
    await reply("or-dev", fromChief, "first");
    await reply("or-dev", fromChief, "second");
    expect((await toC()).map((r) => r.body)).toEqual(["first", "second"]);
  });

  test("a non-recipient's reply and an unknown id are the same sentence, byte for byte, and store nothing", async () => {
    const before = await allRows();
    const stranger = await reply("bea-dev", fromChief, "let me in");
    const unknown = await reply("bea-dev", "no-such-id", "let me in");
    const strangerSame = await reply("bea-dev", fromChief.replace(/./, "x"), "let me in");
    expect(stranger.err).toBe(true);
    expect(stranger.text).toBe(`No message ${fromChief} to you.`);
    expect(unknown.text).toBe("No message no-such-id to you.");
    expect({ ...unknown, text: "" }).toEqual({ ...stranger, text: "" });
    expect(strangerSame.text).toBe(`No message ${fromChief.replace(/./, "x")} to you.`);
    expect(await allRows()).toEqual(before);
  });

  test("a reply to a regular agent's message is refused and stores nothing", async () => {
    const before = await allRows();
    const r = await reply("or-dev", fromAda, "thanks ada");
    expect(r.err).toBe(true);
    expect(r.text).toBe("reply is only for a Chief of Staff's messages; use send_message.");
    expect(await allRows()).toEqual(before);
  });

  test("a reply to a human-sent message is refused with the send_message sentence and stores nothing", async () => {
    const human = await t.app.router.send(
      {
        userId: ownerId,
        handle: "or",
      },
      [`<@${refs["or-dev"]}>`],
      "from a human",
      false,
    );
    const humanMsg = (human.results[0] as { id: string }).id;
    const before = await allRows();
    const r = await reply("or-dev", humanMsg, "thanks");
    expect(r.err).toBe(true);
    expect(r.text).toBe("reply is only for a Chief of Staff's messages; use send_message.");
    expect(await allRows()).toEqual(before);
  });

  // A terminated Chief of Staff can't exist (agents_terminated_ephemeral vs agents_chief_of_staff_persistent).
  test("a reply to an archived Chief of Staff is refused without naming it", async () => {
    await t.sql`update agents set archived_at = now() where id = ${ids.c as string}`;
    const before = await allRows();
    const r = await reply("or-dev", fromChief, "hello?");
    expect(r.err).toBe(true);
    expect(r.text).toBe("That message's sender can't receive messages.");
    expect(await allRows()).toEqual(before);
  });

  test.each(["or-dev", "bea-dev"])(
    "the result of %s's reply names the Chief of Staff by its owner label, never its handle or name",
    async (who) => {
      const r = await reply(who, await sentBy("c", who), "answer");
      expect(r.err).toBe(false);
      expect(JSON.parse(r.text).to).toBe("Or's Chief of Staff");
      expect(r.text).not.toContain("or-chief-of-staff");
      expect(r.text).not.toContain("Ors Private Aide");
      expect(r.text).not.toContain(refs.c as string);
    },
  );

  test("a held reply's note names the Chief of Staff by its owner label only", async () => {
    await t.app.factorySettings.update({ loopGuardMessages: 2 }, ownerId, A_HUMAN);
    await sentBy("c", "or-dev");
    await sentBy("c", "or-dev");
    let held: { to: string; note: string; status: string } | undefined;
    for (let i = 0; i < 6 && !held; i++) {
      const r = await reply("or-dev", fromChief, `again ${i}`);
      const j = JSON.parse(r.text);
      if (j.status === "held") held = j;
    }
    expect(held?.to).toBe("Or's Chief of Staff");
    expect(held?.note).toContain("Or's Chief of Staff");
    expect(JSON.stringify(held)).not.toContain("or-chief-of-staff");
    expect(JSON.stringify(held)).not.toContain("Ors Private Aide");
  });

  test("a mention of a Chief of Staff the replier can't see is the unknown-ref error, nothing stored", async () => {
    const other = await t.signUpUser({ handle: "cy", name: "Cy" });
    const c2 = await t.seedAgent({ handle: "cy-chief", reportsTo: other.user.id });
    await t.sql`update agents set chief_of_staff = true where id = ${c2.id}`;
    const before = await allRows();
    const r = await reply("or-dev", fromChief, `also tell <@${c2.ref}>`);
    expect(r.err).toBe(true);
    expect(r.text).toContain(c2.ref);
    expect(r.text).not.toContain("cy-chief");
    expect(await allRows()).toEqual(before);
  });
});

/** Spec §6.1: with the owner disabled, the reply is queued, nothing starts, and the next wake delivers it. */
describe("a reply to a Chief of Staff of a disabled owner", () => {
  test("is queued without starting it, and delivered on the next wake after re-enable", async () => {
    await t.close();
    const fake = createFakeClaude({ scenario: "reply" });
    const starts = () =>
      fake.log().filter((e) => e.kind === "start" && !e.argv.includes("--version"));
    const c = await makeTestApp({ env: { FACTORY_CLAUDE_BIN: fake.bin, FACTORY_AGENT_PORT: "0" } });
    t = c;
    const admin = await c.signUpUser({ handle: "boss", name: "Boss" });
    const owner = await c.signUpUser({ handle: "pat", name: "Pat" });
    const chief = await c.seedAgent({ handle: "pat-chief", reportsTo: owner.user.id });
    await c.sql`update agents set chief_of_staff = true where id = ${chief.id}`;
    const dev = await c.seedAgent({ handle: "pat-dev", reportsTo: admin.user.id });
    const asked = await c.app.router.send({ agentId: chief.id }, [`<@${dev.ref}>`], "q", false);
    const askedId = (asked.results[0] as { id: string }).id;
    // The message wakes the replier (a real process under the fake claude); let it settle before counting starts.
    await until(() => starts().length === 1);
    await c.app.runtimes.load(dev.id).then((rt) => rt?.settled());
    const post = (path: string) =>
      c.app.inject({
        method: "POST",
        url: `/api/users/${owner.user.id}/${path}`,
        headers: { cookie: admin.cookie, origin: TEST_ORIGIN },
      });
    expect((await post("disable")).statusCode).toBe(200);
    const before = starts().length;
    const replyUrl = `http://127.0.0.1:${c.app.agentListener.port}`;
    const dtok = c.app.agentTokens.mint(dev.id).token;
    const r = await callTool(replyUrl, dtok, "reply", { message_id: askedId, body: "late answer" });
    expect(r.isError).toBeFalsy();
    await c.app.runtimes.load(chief.id).then((rt) => rt?.settled());
    await new Promise((res) => setTimeout(res, 150));
    expect(starts()).toHaveLength(before);
    const queued = () =>
      c.sql`select body from messages where to_id = ${chief.id} and kind = 'message' and state = 'pending' and from_id = ${dev.id}`;
    expect(await queued()).toEqual([{ body: "late answer" }]);

    expect((await post("enable")).statusCode).toBe(204);
    // The next wake (the owner's own message to it) delivers the queued reply too.
    await c.app.router.send(
      { userId: owner.user.id, handle: "pat" },
      [chief.ref],
      "after enable",
      false,
    );
    await until(() => starts().length === before + 1);
    await until(async () => (await queued()).length === 0);
    const stdin = fake
      .log()
      .flatMap((e) => (e.kind === "stdin" ? [e.line] : []))
      .join("\n");
    expect(stdin).toContain("late answer");
  });
});

const until = async (pred: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 250; i++) {
    if (await pred()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timeout");
};
