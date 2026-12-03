// Handoff requests (viewport plan Task 3.3): the Inbox row and pane in each state, and the Browser view's request
// line. `pnpm shots apps/server/scripts/shots/viewport-handoff.capture.mjs`.
//
// The requests are rows written as `request_handoff` writes them (the request, its `system` notice and the Inbox
// item; viewport spec §6.2): the shots server has no agent token to call the tool with. Resolved ones carry the
// resolution a hand-back, a newer request or an archive writes. Written before the agent's runtime loads, so the
// runtime reads the open one as `live.handoff`, as after a restart.
import { randomUUID } from "node:crypto";
import { viewportKit } from "./viewport.lib.mjs";

const kit = viewportKit();
const REASON =
  "Log in to the vendor portal (accounts.example.com) with the team account; it asks for a 2FA code from the authenticator app.";
/** The Inbox item ids, by state, for the pane shots' routes. */
const items = {};
let S;
let dana = "";
let ada = "";

const q = (s) => `'${String(s).replaceAll("'", "''")}'`;
const idOf = async (where) => {
  const [row] = await S.sql(`select id from principals where ${where}`);
  if (!row) throw new Error(`no principal where ${where}`);
  return row.id;
};

/**
 * One request from agent `agentId` to `userId`, made `minutes` ago, with its notice and Inbox item; `resolved` (when
 * given) is `{resolution, by, minutes}`. Returns the Inbox item's id.
 */
async function request(agentId, agentRef, userId, { reason = REASON, minutes, resolved }) {
  const req = randomUUID();
  const msg = randomUUID();
  const item = randomUUID();
  const at = `now() - interval '${minutes} minutes'`;
  const resolvedAt = resolved ? `now() - interval '${resolved.minutes} minutes'` : "null";
  await S.sql(`insert into handoff_requests (id, agent_id, user_id, reason, created_at, resolved_at, resolved_by, resolution)
    values (${q(req)}, ${q(agentId)}, ${q(userId)}, ${q(reason)}, ${at}, ${resolvedAt},
      ${resolved?.by ? q(resolved.by) : "null"}, ${resolved ? q(resolved.resolution) : "null"})`);
  await S.sql(`insert into messages (id, kind, from_id, notice, subject_agent_id, handoff_request_id, to_id, body, urgent,
      state, created_at, delivered_at)
    values (${q(msg)}, 'system', ${q(agentId)}, 'handoff_requested', ${q(agentId)}, ${q(req)}, ${q(userId)},
      ${q(`<@${agentRef}> asked you to take over its browser.`)}, false, 'delivered', ${at}, ${at})`);
  await S.sql(`update handoff_requests set message_id = ${q(msg)} where id = ${q(req)}`);
  await S.sql(`insert into inbox_items (id, user_id, kind, message_id, created_at, read_at)
    values (${q(item)}, ${q(userId)}, 'message', ${q(msg)}, ${at}, ${resolved ? resolvedAt : "null"})`);
  return item;
}

/** An agent with no browser, for the Inbox's requests (never loaded by a shot, so nothing resolves them). */
async function inboxAgent(handle, displayName) {
  const { agent } = await S.agent({
    handle,
    displayName,
    description: "Signs in to vendor portals and files the weekly reports.",
    harness: "claude",
    credential: "claude-main",
    runtime: "local",
  });
  return { id: await idOf(`ref = ${q(agent.ref)}`), ref: agent.ref };
}

/** The Inbox items the strip shots' requests made (to Dana): dropped before each Inbox shot, so every variant of
 *  the Inbox shows the same seeded rows. */
const stripItems = [];
async function stripRequest(agent, userId) {
  const id = await idOf(`ref = ${q(agent.ref)}`);
  stripItems.push(await request(id, agent.ref, userId, { minutes: 3 }));
}

/** An Inbox shot: the strip shots' items dropped, then `path` (a function: the item ids are known after the seed). */
const shot = (name, path, wait) => ({
  name,
  route: "/",
  setup: [
    async (page) => {
      if (stripItems.length)
        await S.sql(`delete from inbox_items where id in (${stripItems.map(q).join(", ")})`);
      await page.goto(`${S.base}${path()}`, { waitUntil: "load" });
      await page.locator(wait).first().waitFor({ timeout: 15_000 });
    },
  ],
});
const pane = (state) => () => `/inbox?item=${items[state]}`;

export default {
  async seed(s) {
    S = s;
    await kit.init(s);
    dana = (await s.api("GET", "/api/me")).json.id;
    ada = await idOf(`id = (select id from users where email = 'ada@example.com')`);
    const scout = await inboxAgent("scout", "Scout");
    const ledger = await inboxAgent("ledger", "Ledger");
    const harbor = await inboxAgent("harbor", "Harbor");
    const relay = await inboxAgent("relay", "Relay");
    // Oldest first: the Inbox lists newest first, so the open request heads it.
    items.ended = await request(relay.id, relay.ref, dana, {
      reason: "Approve the payout batch in the bank portal.",
      minutes: 240,
      resolved: { resolution: "agent_ended", minutes: 200 },
    });
    items.replaced = await request(scout.id, scout.ref, dana, {
      reason: "Log in to the vendor portal.",
      minutes: 150,
      resolved: { resolution: "replaced", by: scout.id, minutes: 30 },
    });
    items.byFactory = await request(harbor.id, harbor.ref, dana, {
      reason: "Accept the new terms on the shipping dashboard.",
      minutes: 120,
      resolved: { resolution: "handed_back", minutes: 100 },
    });
    items.byName = await request(harbor.id, harbor.ref, dana, {
      reason: "Solve the captcha on the customs form.",
      minutes: 90,
      resolved: { resolution: "handed_back", by: ada, minutes: 80 },
    });
    items.byYou = await request(ledger.id, ledger.ref, dana, {
      reason: "Sign in to the accounting app; the session expired.",
      minutes: 60,
      resolved: { resolution: "handed_back", by: dana, minutes: 45 },
    });
    items.markdown = await request(ledger.id, ledger.ref, dana, {
      reason:
        "**Log in** to [the portal](https://evil.example) as <@abc> _now_ and paste `the code`.",
      minutes: 40,
      resolved: { resolution: "replaced", by: ledger.id, minutes: 30 },
    });
    items.open = await request(scout.id, scout.ref, dana, { minutes: 30 });
  },
  shots: kit.only([
    shot("inbox-rows", () => "/inbox", "text=asked you to take over its browser"),
    shot("pane-open", pane("open"), "text=Open browser"),
    shot("pane-handed-back-by-you", pane("byYou"), "text=You handed it back"),
    shot("pane-handed-back-by-name", pane("byName"), "text=Handed back by"),
    shot("pane-handed-back-by-factory", pane("byFactory"), "text=Handed back ·"),
    shot("pane-replaced", pane("replaced"), "text=Replaced by a newer request"),
    shot("pane-ended", pane("ended"), "text=was archived or terminated"),
    shot("pane-markdown-literal", pane("markdown"), "text=Replaced by a newer request"),
    {
      // The request line above a live strip: Scout asked Dana.
      name: "strip-request-you",
      route: "/",
      setup: [
        async (page) => {
          const a = await kit.agent();
          await stripRequest(a, dana);
          await kit.open(page, a.ref);
          await kit.live(page);
          await page.getByText("Scout asked you:").waitFor();
        },
      ],
    },
    {
      // Scout asked Ada: Dana sees her name.
      name: "strip-request-other",
      route: "/",
      setup: [
        async (page) => {
          const a = await kit.agent();
          await stripRequest(a, ada);
          await kit.open(page, a.ref);
          await kit.live(page);
          await page.getByText("Scout asked Ada Lovelace:").waitFor();
        },
      ],
    },
    {
      // An open request with no shared browser: the request line above the empty state.
      name: "strip-request-no-browser",
      route: "/",
      setup: [
        async (page) => {
          const a = await kit.agent("none");
          await stripRequest(a, dana);
          await kit.open(page, a.ref);
          await page.getByText("Scout asked you:").waitFor();
        },
      ],
    },
  ]),
};
