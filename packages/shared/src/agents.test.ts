import { describe, expect, it, test } from "vitest";
import {
  agentListQuerySchema,
  agentSummarySchema,
  configureAgentBodySchema,
  createAgentBodySchema,
  identityChangesSchema,
  queueItemSchema,
  sendMessagesBodySchema,
  spawnAgentToolSchema,
  terminateAgentToolSchema,
} from "./agents.ts";

test("PATCH body is strict: an unknown field is rejected, not dropped", () => {
  expect(identityChangesSchema.safeParse({ description: "x" }).success).toBe(true);
  expect(identityChangesSchema.safeParse({}).success).toBe(true);
  expect(identityChangesSchema.safeParse({ template: "lead" }).success).toBe(false);
  expect(identityChangesSchema.safeParse({ handle: "boss", description: "x" }).success).toBe(true);
  expect(identityChangesSchema.safeParse({ handle: "Boss" }).success).toBe(false);
});

test("spawn tool schema: enum from the caller's profiles, suffix pattern, required fields", () => {
  const s = spawnAgentToolSchema(["tech-lead", "developer"]);
  expect(s.safeParse({ profile: "developer", description: "d", prompt: "p" }).success).toBe(true);
  expect(s.safeParse({ profile: "ghost", description: "d", prompt: "p" }).success).toBe(false);
  expect(
    s.safeParse({ profile: "developer", suffix: "Bad", description: "d", prompt: "p" }).success,
  ).toBe(false);
  expect(s.safeParse({ profile: "developer", description: "d" }).success).toBe(false);
  expect(
    s.safeParse({ profile: "developer", description: "d", prompt: "p", extra: 1 }).success,
  ).toBe(false);
});
test("terminate tool schema", () => {
  expect(terminateAgentToolSchema.safeParse({ target: "@tech-lead-ab12" }).success).toBe(true);
  expect(terminateAgentToolSchema.safeParse({}).success).toBe(false);
});
test("list query: ended defaults to exclude", () => {
  expect(agentListQuerySchema.parse({})).toEqual({ ended: "exclude" });
});

test("agent summary avatarVersion defaults to null", () => {
  const base = agentSummarySchema.shape;
  expect(base.avatarVersion.parse(undefined)).toBeNull();
  expect(base.avatarVersion.parse("v1")).toBe("v1");
});

test("queue items accept the stopping wait reason and a client id", () => {
  const q = queueItemSchema.parse({
    id: "m1",
    kind: "message",
    from: "@or",
    fromKind: "human",
    createdAt: "2026-11-21T10:00:00.000Z",
    waitReason: "stopping",
    clientMessageId: crypto.randomUUID(),
  });
  expect(q.waitReason).toBe("stopping");
  expect(q.fromKind).toBe("human");
  expect(
    queueItemSchema.safeParse({ id: "m1", kind: "message", from: "@or", createdAt: "x" }).success,
  ).toBe(false);
});
test("send body: clientMessageId is an optional UUID (the idempotency key)", () => {
  const id = crypto.randomUUID();
  expect(
    sendMessagesBodySchema.parse({ to: ["dev"], body: "hi", clientMessageId: id }).clientMessageId,
  ).toBe(id);
  expect(sendMessagesBodySchema.parse({ to: ["dev"], body: "hi" }).clientMessageId).toBeUndefined();
  expect(
    sendMessagesBodySchema.safeParse({ to: ["dev"], body: "hi", clientMessageId: "not-a-uuid" })
      .success,
  ).toBe(false);
});

test("PATCH colour is an int 1..12 or null", () => {
  for (const color of [1, 12, null])
    expect(identityChangesSchema.safeParse({ color }).success).toBe(true);
  for (const color of [0, 13, 1.5, "3"])
    expect(identityChangesSchema.safeParse({ color }).success).toBe(false);
});

test("PATCH manageOrg must be a boolean", () => {
  expect(identityChangesSchema.safeParse({ manageOrg: "yes" }).success).toBe(false);
  expect(identityChangesSchema.safeParse({ manageOrg: true }).success).toBe(true);
});

test("create body accepts manageOrg as a boolean", () => {
  const valid = {
    profile: "lead",
    handle: "boss",
    displayName: "Boss",
    description: "",
    reportsTo: "k7x2m9qd",
    credential: "default",
  };
  expect(createAgentBodySchema.parse({ ...valid, manageOrg: true }).manageOrg).toBe(true);
  expect(createAgentBodySchema.safeParse({ ...valid, manageOrg: "yes" }).success).toBe(false);
});

test.each([
  ["k7x2m9qd", "k7x2m9qd"],
  [" K7X2M9QD ", "k7x2m9qd"],
  ["abidef23", "ab1def23"],
])("a manager reference %j is read as the ref %j", (given, ref) => {
  expect(identityChangesSchema.parse({ reportsTo: given }).reportsTo).toBe(ref);
});

test.each(["or", "@or", "k7x2m9q", "k7x2m9qdd"])(
  "a manager that is not a ref (%j) is refused",
  (given) => {
    expect(identityChangesSchema.safeParse({ reportsTo: given }).success).toBe(false);
  },
);

test.each([null, "", "  "])("a create body without a manager (%j) is refused", (reportsTo) => {
  const body = {
    profile: "lead",
    handle: "boss",
    displayName: "Boss",
    description: "",
    reportsTo,
    credential: "default",
  };
  expect(createAgentBodySchema.safeParse(body).success).toBe(false);
});

describe("configureAgentBodySchema", () => {
  it("needs at least one non-empty part", () => {
    expect(configureAgentBodySchema.safeParse({}).success).toBe(false);
    expect(configureAgentBodySchema.safeParse({ files: {} }).success).toBe(false);
    expect(configureAgentBodySchema.safeParse({ identity: { version: "v" } }).success).toBe(true);
    expect(
      configureAgentBodySchema.safeParse({
        files: { "agent.yaml": { content: "a", baseHash: null } },
      }).success,
    ).toBe(true);
  });
});

test("create body: profile is optional, kits are names", () => {
  const base = { handle: "boss", reportsTo: "k7x2m9qd" };
  expect(createAgentBodySchema.safeParse(base).success).toBe(true);
  expect(createAgentBodySchema.safeParse({ ...base, kits: ["github"] }).success).toBe(true);
  expect(createAgentBodySchema.safeParse({ ...base, kits: ["Bad Name"] }).success).toBe(false);
});
