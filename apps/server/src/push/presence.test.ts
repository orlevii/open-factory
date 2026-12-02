import { expect, test } from "vitest";
import { Presence, VISIBLE_TTL_MS } from "./presence.ts";

function make() {
  const clock = { t: 1_000 };
  return { clock, presence: new Presence(() => clock.t) };
}

test("a visible window counts until it reports hidden", () => {
  const { presence } = make();
  presence.set("u1", "s1", true);
  expect(presence.visibleCount("u1")).toBe(1);
  presence.set("u1", "s1", false);
  expect(presence.visibleCount("u1")).toBe(0);
});

test("a visible report older than 60 s no longer counts", () => {
  const { clock, presence } = make();
  presence.set("u1", "s1", true);
  clock.t += VISIBLE_TTL_MS - 1;
  expect(presence.visibleCount("u1")).toBe(1);
  clock.t += 1;
  expect(presence.visibleCount("u1")).toBe(0);
  presence.set("u1", "s1", true); // a refresh counts again
  expect(presence.visibleCount("u1")).toBe(1);
});

test("a dropped socket no longer counts", () => {
  const { presence } = make();
  presence.set("u1", "s1", true);
  presence.drop("u1", "s1");
  expect(presence.visibleCount("u1")).toBe(0);
});

test("two windows of one user count separately; another user's never count", () => {
  const { presence } = make();
  presence.set("u1", "s1", true);
  presence.set("u1", "s2", true);
  presence.set("u2", "s3", true);
  expect(presence.visibleCount("u1")).toBe(2);
  presence.drop("u1", "s1");
  expect(presence.visibleCount("u1")).toBe(1);
  expect(presence.visibleCount("u2")).toBe(1);
  expect(presence.visibleCount("nobody")).toBe(0);
});
