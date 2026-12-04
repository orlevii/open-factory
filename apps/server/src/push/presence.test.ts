import { expect, test } from "vitest";
import { Presence, VISIBLE_TTL_MS } from "./presence.ts";

function make() {
  const clock = { t: 1_000 };
  return { clock, presence: new Presence(() => clock.t) };
}
const chatA = { kind: "chat", agent: "a" } as const;
const taskT2 = { kind: "task", key: "T-2" } as const;

test("a visible window's view counts until it reports hidden", () => {
  const { presence } = make();
  presence.set("u1", "s1", true, chatA);
  expect(presence.visibleViews("u1")).toEqual([chatA]);
  presence.set("u1", "s1", false, chatA);
  expect(presence.visibleViews("u1")).toEqual([]);
});

test("a window's newest report replaces its view", () => {
  const { presence } = make();
  presence.set("u1", "s1", true, chatA);
  presence.set("u1", "s1", true, taskT2);
  expect(presence.visibleViews("u1")).toEqual([taskT2]);
  presence.set("u1", "s1", true, null); // a page that shows nothing a push is about
  expect(presence.visibleViews("u1")).toEqual([]);
});

test("a visible report older than 60 s no longer counts", () => {
  const { clock, presence } = make();
  presence.set("u1", "s1", true, chatA);
  clock.t += VISIBLE_TTL_MS - 1;
  expect(presence.visibleViews("u1")).toEqual([chatA]);
  clock.t += 1;
  expect(presence.visibleViews("u1")).toEqual([]);
  presence.set("u1", "s1", true, chatA); // a refresh counts again
  expect(presence.visibleViews("u1")).toEqual([chatA]);
});

test("a dropped socket no longer counts", () => {
  const { presence } = make();
  presence.set("u1", "s1", true, chatA);
  presence.drop("u1", "s1");
  expect(presence.visibleViews("u1")).toEqual([]);
});

test("two windows of one user count separately; another user's never count", () => {
  const { presence } = make();
  presence.set("u1", "s1", true, chatA);
  presence.set("u1", "s2", true, taskT2);
  presence.set("u2", "s3", true, chatA);
  expect(presence.visibleViews("u1")).toEqual([chatA, taskT2]);
  presence.drop("u1", "s1");
  expect(presence.visibleViews("u1")).toEqual([taskT2]);
  expect(presence.visibleViews("u2")).toEqual([chatA]);
  expect(presence.visibleViews("nobody")).toEqual([]);
});

test("visible sessions are the devices with a fresh visible window, whatever it shows", () => {
  const { clock, presence } = make();
  presence.set("u1", "w1", true, null, "laptop");
  presence.set("u1", "w2", false, chatA, "phone");
  presence.set("u1", "w3", true, chatA); // no session known
  presence.set("u2", "w4", true, chatA, "other-user");
  expect([...presence.visibleSessions("u1")]).toEqual(["laptop"]);
  clock.t += VISIBLE_TTL_MS;
  expect([...presence.visibleSessions("u1")]).toEqual([]);
});
