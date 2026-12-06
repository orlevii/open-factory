import { afterEach, beforeEach, expect, test } from "vitest";
import type { UnreadChat } from "../inbox/inbox-store.ts";
import { SYSTEM } from "../principals/viewer.ts";
import { makeTestApp, signUp } from "../test/helpers.ts";
import { enrichChats } from "./notify-page.ts";

let h: Awaited<ReturnType<typeof makeTestApp>>;
beforeEach(async () => {
  h = await makeTestApp();
  await signUp(h.app, { handle: "or" });
  const lead = await h.seedAgent({ handle: "lead" });
  await h.seedAgent({ handle: "dev", reportsTo: lead.id });
  await h.seedAgent({ handle: "gone" });
  await h.sql`update agents set archived_at = now() where id = (select id from principals where handle = 'gone')`;
});
afterEach(() => h.close());

const chat = (ref: string, n: number): UnreadChat => ({
  ref,
  unread: n,
  latest: {
    messageId: `m${n}`,
    preview: "hi",
    createdAt: "2026-12-04T10:00:00.000Z",
    urgent: false,
  },
  firstUnreadId: `m${n}`,
  body: "**hi**",
});

test("each chat row carries its agent's summary fields, in the chats' order, archived agents included", async () => {
  const refs = ["dev", "gone", "lead"].map((handle) => h.seededRef(handle));
  const rows = await enrichChats(
    h.app.agents,
    refs.map((ref, i) => chat(ref, i + 1)),
    SYSTEM,
  );
  const summaries = await Promise.all(refs.map((ref) => h.app.agents.summary(ref, SYSTEM)));
  expect(rows).toEqual(
    summaries.map((a, i) => ({
      unread: i + 1,
      latest: chat(a.ref, i + 1).latest,
      firstUnreadId: `m${i + 1}`,
      agent: {
        ref: a.ref,
        handle: a.handle,
        displayName: a.displayName,
        avatarVersion: a.avatarVersion,
        color: a.color,
        kind: a.kind,
        status: a.status,
        archivedAt: a.archivedAt,
      },
    })),
  );
  expect(rows.map((r) => r.agent.handle)).toEqual(["dev", "gone", "lead"]);
  expect(rows[1]?.agent.archivedAt).not.toBeNull();
});

test("a chat with an agent that doesn't exist is a 404", async () => {
  await expect(enrichChats(h.app.agents, [chat("zzzzzzzz", 1)], SYSTEM)).rejects.toMatchObject({
    status: 404,
  });
});
