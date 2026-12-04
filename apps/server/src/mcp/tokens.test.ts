import { expect, test } from "vitest";
import { AgentTokens } from "./tokens.ts";

test("a token belongs to one process; revoked tokens fail even when a newer one exists", () => {
  const t = new AgentTokens();
  const a = t.mint("ag1");
  expect(a.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(t.verify(a.token)).toEqual({ agentId: "ag1", generation: a.generation });
  const b = t.mint("ag1");
  t.revoke("ag1", a.generation);
  expect(t.verify(a.token)).toBeUndefined();
  expect(t.verify(b.token)?.generation).toBe(b.generation);
  expect(t.verify(undefined)).toBeUndefined();
  expect(t.verify("nope")).toBeUndefined();
  t.revokeAll();
  expect(t.verify(b.token)).toBeUndefined();
});

test("only a digest is held: the plaintext appears nowhere in the instance", () => {
  const t = new AgentTokens();
  const { token } = t.mint("ag1");
  expect(
    JSON.stringify([...(t as never as { byHash: Map<string, unknown> }).byHash]),
  ).not.toContain(token);
});

test("onRevoke tells each listener the agent whose token was revoked, revokeAll included; unsubscribe stops it", () => {
  const t = new AgentTokens();
  const seen: string[] = [];
  const off = t.onRevoke((id) => seen.push(id));
  const a = t.mint("ag1");
  t.mint("ag2");
  t.revoke("ag1", a.generation);
  // A revoke that matched nothing tells no one.
  t.revoke("ag1", a.generation);
  expect(seen).toEqual(["ag1"]);
  t.mint("ag1");
  t.revokeAll();
  expect(seen.sort()).toEqual(["ag1", "ag1", "ag2"]);
  off();
  t.revoke("ag2", t.mint("ag2").generation);
  expect(seen).toHaveLength(3);
});

test("a throwing revoke listener doesn't stop the revoke or the other listeners", () => {
  const t = new AgentTokens();
  const seen: string[] = [];
  t.onRevoke(() => {
    throw new Error("boom");
  });
  t.onRevoke((id) => seen.push(id));
  const a = t.mint("ag1");
  t.revoke("ag1", a.generation);
  expect(t.verify(a.token)).toBeUndefined();
  expect(seen).toEqual(["ag1"]);
});
