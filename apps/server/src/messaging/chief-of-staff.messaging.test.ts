import { unknownRefError } from "@open-factory/shared/mentions";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { FakeDriver } from "../agents/testing/fake-driver.ts";
import { callTool } from "../mcp/testing/mcp-client.ts";
import { makeTestApp } from "../test/helpers.ts";
import { CHIEF_TO_HUMAN_REFUSAL } from "./router.ts";

/**
 * Vis rows 9, 11 and 13, §6.3 and peer events: agents (B's, and O's own) can't reach, list or mention a Chief of Staff
 * C owned by O, and C itself may message its owner but no other human. One app, one set of people.
 */
type T = Awaited<ReturnType<typeof makeTestApp>>;
let t: T;
let url: string;
const ids: Record<string, string> = {};
const refs: Record<string, string> = {};
const tok: Record<string, string> = {};
const C_HANDLE = "or-chief-of-staff";
const C_NAME = "Ors Private Aide";

beforeAll(async () => {
  t = await makeTestApp({
    harnesses: { claude: { driver: new FakeDriver() } },
    env: { FACTORY_AGENT_PORT: "0" },
  });
  url = `http://127.0.0.1:${t.app.agentListener.port}`;
  const o = await t.signUpUser({ handle: "or", name: "Or Levi" });
  const b = await t.signUpUser({ handle: "bea", name: "Bea Stone" });
  ids.or = o.user.id;
  ids.bea = b.user.id;
  const c = await t.seedAgent({ handle: C_HANDLE, reportsTo: o.user.id });
  await t.sql`update agents set chief_of_staff = true, display_name = ${C_NAME} where id = ${c.id}`;
  for (const [handle, owner] of [
    ["or-dev", o.user.id],
    ["or-qa", o.user.id],
    ["bea-dev", b.user.id],
  ] as const) {
    const a = await t.seedAgent({ handle, reportsTo: owner });
    ids[handle] = a.id;
    refs[handle] = a.ref;
  }
  ids.c = c.id;
  refs.c = c.ref;
  for (const h of ["c", "or-dev", "bea-dev"])
    tok[h] = t.app.agentTokens.mint(ids[h] as string).token;
});
afterAll(() => t.close());

const call = async (who: string, name: string, args: object) => {
  const r = await callTool(url, tok[who] as string, name, args);
  return { err: r.isError === true, text: r.content[0]?.text ?? "" };
};
const rowsToC = () => t.sql`select id from messages where to_id = ${ids.c as string}`;

/** Another agent: B's, or one reporting to O. Both see no Chief of Staff (vis §2). */
const others = [
  ["B's agent", "bea-dev"],
  ["O's other agent", "or-dev"],
] as const;

describe("row 9: send_message to a Chief of Staff", () => {
  test.each(
    others.flatMap(([who, h]) => [
      [who, h, "handle"],
      [who, h, "mention"],
    ]),
  )("%s (%s) naming it by its %s gets not found and nothing is stored", async (_who, h, how) => {
    const c = refs.c as string;
    const to = how === "handle" ? `@${C_HANDLE}` : `<@${c}>`;
    const r = await call(h, "send_message", { to: [to], body: "hello chief" });
    // Every recipient refused: the tool's error, in the same sentences as for a name or a ref nobody holds.
    expect(r.err).toBe(true);
    expect(r.text).toBe(
      how === "handle"
        ? `No agent or user named '${C_HANDLE}'. Call list_peers to see who you can message.`
        : unknownRefError(c),
    );
    expect(r.text).not.toContain(C_NAME);
    expect(r.text).not.toContain("Chief of Staff");
    expect(await rowsToC()).toEqual([]);
  });
});

describe("row 11: list_peers", () => {
  test.each(
    others.flatMap(([who, h]) => [
      [who, h, "neighborhood"],
      [who, h, "all"],
    ]),
  )("%s (%s) with relation %s doesn't list the Chief of Staff", async (_who, h, relation) => {
    const r = await call(h, "list_peers", relation === "all" ? { relation: "all" } : {});
    expect(r.err).toBe(false);
    const handles = JSON.parse(r.text).peers.map((p: { handle: string }) => p.handle);
    expect(handles).not.toContain(`@${C_HANDLE}`);
    expect(r.text).not.toContain(refs.c);
    expect(r.text).not.toContain(C_NAME);
    // The list isn't empty for another reason: O's other agent is there.
    if (h === "or-dev" || relation === "all") expect(handles).toContain("@or-qa");
  });

  test("the Chief of Staff itself lists its owner's agents", async () => {
    const r = await call("c", "list_peers", {});
    const handles = JSON.parse(r.text).peers.map((p: { handle: string }) => p.handle);
    expect(handles).toEqual(expect.arrayContaining(["@or-dev", "@or-qa"]));
  });
});

describe("row 13: a mention of a Chief of Staff in written text", () => {
  test.each(others)(
    "%s writing its mention in a task body gets the unknown-ref error and nothing is stored",
    async (_who, h) => {
      const title = `ask the chief (${h})`;
      const r = await call(h, "create_task", { title, body: `please ask <@${refs.c}> about it` });
      expect(r.err).toBe(true);
      expect(r.text).toContain(unknownRefError(refs.c as string));
      expect(r.text).not.toContain(C_HANDLE);
      expect(await t.sql`select id from tasks where title = ${title}`).toEqual([]);
      expect(await t.sql`select id from tasks where body like ${`%${refs.c}%`}`).toEqual([]);
    },
  );
});

describe("§6.3: a Chief of Staff messaging humans", () => {
  test.each([
    ["its owner", "or", true],
    ["another human", "bea", false],
  ] as const)("to %s: delivered %s", async (_who, handle, delivered) => {
    const body = `from the chief to ${handle}`;
    const r = await call("c", "send_message", { to: [`@${handle}`], body });
    const stored = await t.sql`select to_id from messages where body = ${body}`;
    if (delivered) {
      expect(JSON.parse(r.text).results[0]).toMatchObject({ kind: "human", status: "inbox" });
      expect(stored).toEqual([{ to_id: ids.or }]);
    } else {
      expect(r.err).toBe(true);
      expect(r.text).toBe(CHIEF_TO_HUMAN_REFUSAL);
      expect(stored).toEqual([]);
    }
  });

  test("to agents it is not refused", async () => {
    const r = await call("c", "send_message", {
      to: ["@bea-dev"],
      body: "from the chief to an agent",
    });
    expect(JSON.parse(r.text).results[0]).toMatchObject({ kind: "agent", status: "queued" });
  });
});

describe("peer events (vis §1, §2): no agent is told about a Chief of Staff", () => {
  const notices = (subject: string) =>
    t.sql`select to_id, body from messages where subject_agent_id = ${subject} and kind in ('peer_joined', 'peer_left')`;

  test.each([
    ["joined", { kind: "joined" } as const],
    ["left", { kind: "left", reason: "archived" } as const],
  ])("%s: none for the Chief of Staff; one for an ordinary agent", async (_kind, change) => {
    for (const subject of ["c", "or-qa"]) {
      const before = await t.app.router.snapshot(t.db, ids[subject] as string);
      await t.app.router.peerEvents(ids[subject] as string, change, before);
    }
    const aboutC = await notices(ids.c as string);
    expect(aboutC).toEqual([]);
    const all = await t.sql`select body from messages where kind in ('peer_joined', 'peer_left')`;
    for (const m of all) {
      expect(m.body).not.toContain(C_NAME);
      expect(m.body).not.toContain(refs.c);
    }
    // The positive half: O's other agent hears about or-qa.
    expect((await notices(ids["or-qa"] as string)).map((m) => m.to_id)).toContain(ids["or-dev"]);
  });
});

describe("row 11 with a Chief of Staff among the caller's own peers", () => {
  test("B's agent doesn't list B's own Chief of Staff, a same-manager peer, with either relation", async () => {
    const bea = await t.sql`select reports_to from agents where id = ${ids["bea-dev"] as string}`;
    const mine = await t.seedAgent({
      handle: "bea-chief",
      reportsTo: bea[0]?.reports_to as string,
    });
    await t.sql`update agents set chief_of_staff = true, display_name = 'Beas Private Aide' where id = ${mine.id}`;
    for (const relation of ["neighborhood", "all"]) {
      const r = await call("bea-dev", "list_peers", relation === "all" ? { relation: "all" } : {});
      expect(r.err).toBe(false);
      expect(r.text).not.toContain("bea-chief");
      expect(r.text).not.toContain(mine.ref);
      expect(r.text).not.toContain("Beas Private Aide");
    }
  });
});
