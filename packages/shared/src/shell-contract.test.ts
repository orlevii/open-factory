import { describe, expect, expectTypeOf, test } from "vitest";
import {
  envelopeOf,
  frameToShellSchema,
  parseEnvelope,
  pushDismissPayloadSchema,
  pushNotificationPayloadSchema,
  SHELL_CONTRACT_VERSION,
  shellClaimBodySchema,
  shellClaimResponseSchema,
  shellDiscoverySchema,
  shellToFrameSchema,
  shellUnreadSchema,
} from "./shell-contract.ts";

const state = {
  type: "shell-state",
  theme: "dark",
  insets: { top: 0, right: 0, bottom: 34, left: 0 },
  visible: true,
  othersUnread: 3,
  notifications: "on",
  installed: true,
  shortcuts: true,
} as const;

const wrap = (msg: object, v = 1) => ({ brownie: "shell", v, ...msg });

describe("envelopes", () => {
  test("a message the other side wrapped comes back out of the envelope", () => {
    const sent = envelopeOf(SHELL_CONTRACT_VERSION, { type: "route", path: "/inbox?x=1#y" });
    expect(sent).toEqual({ brownie: "shell", v: 1, type: "route", path: "/inbox?x=1#y" });
    expect(parseEnvelope(sent, frameToShellSchema, 1)).toEqual({
      type: "route",
      path: "/inbox?x=1#y",
    });
  });

  test("a wrapped message is typed with its marker, version and payload", () => {
    const sent = envelopeOf(SHELL_CONTRACT_VERSION, { type: "token", token: "t" });
    expectTypeOf(sent).toEqualTypeOf<
      { brownie: "shell"; v: number } & { type: "token"; token: string }
    >();
    expect(sent.brownie).toBe("shell");
    expect(sent.token).toBe("t");
  });

  test("a message with an unknown type is ignored, not an error", () => {
    expect(parseEnvelope(wrap({ type: "nope" }), frameToShellSchema, 1)).toBeNull();
  });

  test("a message for another version is ignored", () => {
    expect(parseEnvelope(wrap({ type: "signed-out" }, 2), frameToShellSchema, 1)).toBeNull();
  });

  test("a message without the shell marker, or not an object, is ignored", () => {
    expect(parseEnvelope({ v: 1, type: "signed-out" }, frameToShellSchema, 1)).toBeNull();
    expect(
      parseEnvelope({ brownie: "other", v: 1, type: "signed-out" }, frameToShellSchema, 1),
    ).toBeNull();
    expect(parseEnvelope("signed-out", frameToShellSchema, 1)).toBeNull();
    expect(parseEnvelope(null, frameToShellSchema, 1)).toBeNull();
  });

  test("a frame message is not taken for a shell message", () => {
    expect(parseEnvelope(wrap({ type: "signed-out" }), shellToFrameSchema, 1)).toBeNull();
  });
});

describe("frame to shell", () => {
  test.each(["//evil.example/x", "/\\evil", "https://evil.example/", "x", `/${"a".repeat(2048)}`])(
    "a route path that leaves the origin is refused: %s",
    (path) => {
      expect(parseEnvelope(wrap({ type: "route", path }), frameToShellSchema, 1)).toBeNull();
      expect(parseEnvelope(wrap({ type: "open-popup", path }), frameToShellSchema, 1)).toBeNull();
    },
  );

  test.each([
    "/\t/evil.example",
    "/\n/evil.example",
    "/\r/evil.example",
    "/inbox\u0000",
    "/inbox\u001f",
    "/inbox\u007f",
  ])("a route path with a control character is refused: %j", (path) => {
    expect(parseEnvelope(wrap({ type: "route", path }), frameToShellSchema, 1)).toBeNull();
    expect(parseEnvelope(wrap({ type: "open-popup", path }), frameToShellSchema, 1)).toBeNull();
    expect(parseEnvelope(wrap({ type: "navigate", path }), shellToFrameSchema, 1)).toBeNull();
  });

  test("a route path of exactly 2048 characters is accepted", () => {
    const path = `/${"a".repeat(2047)}`;
    expect(path).toHaveLength(2048);
    expect(parseEnvelope(wrap({ type: "route", path }), frameToShellSchema, 1)).toEqual({
      type: "route",
      path,
    });
  });

  test.each(["0", "k", "10"])("key accepts only 1–9: %s is refused", (key) => {
    expect(parseEnvelope(wrap({ type: "key", key }), frameToShellSchema, 1)).toBeNull();
  });

  test("key 1 and 9 are accepted", () => {
    expect(parseEnvelope(wrap({ type: "key", key: "1" }), frameToShellSchema, 1)).toEqual({
      type: "key",
      key: "1",
    });
    expect(parseEnvelope(wrap({ type: "key", key: "9" }), frameToShellSchema, 1)).not.toBeNull();
  });

  test("othersUnread is capped at a million like unread", () => {
    const parse = (othersUnread: number) =>
      parseEnvelope(wrap({ ...state, othersUnread }), shellToFrameSchema, 1);
    expect(parse(1_000_000)).not.toBeNull();
    expect(parse(1_000_001)).toBeNull();
  });

  test("an unread count must be a whole number from 0 to a million", () => {
    const parse = (count: unknown) =>
      parseEnvelope(wrap({ type: "unread", count }), frameToShellSchema, 1);
    expect(parse(0)).toEqual({ type: "unread", count: 0 });
    expect(parse(1_000_000)).not.toBeNull();
    expect(parse(-1)).toBeNull();
    expect(parse(1.5)).toBeNull();
    expect(parse(1_000_001)).toBeNull();
  });

  test("a title over 200 characters and a token over 512 are refused", () => {
    expect(parseEnvelope(wrap({ type: "title", title: "" }), frameToShellSchema, 1)).not.toBeNull();
    expect(
      parseEnvelope(wrap({ type: "title", title: "t".repeat(201) }), frameToShellSchema, 1),
    ).toBeNull();
    expect(parseEnvelope(wrap({ type: "signed-in", token: "" }), frameToShellSchema, 1)).toBeNull();
    expect(
      parseEnvelope(wrap({ type: "signed-in", token: "t".repeat(513) }), frameToShellSchema, 1),
    ).toBeNull();
  });

  test("ready carries the contract range only", () => {
    const msg = wrap({ type: "ready", contract: { version: 1, min: 1 } });
    expect(parseEnvelope(msg, frameToShellSchema, 1)).toEqual({
      type: "ready",
      contract: { version: 1, min: 1 },
    });
  });

  test("a ready whose min is above its version is refused", () => {
    const msg = wrap({ type: "ready", contract: { version: 1, min: 2 } });
    expect(parseEnvelope(msg, frameToShellSchema, 1)).toBeNull();
  });

  test("a ready that still carries signedIn parses, and the field is dropped", () => {
    const msg = wrap({ type: "ready", signedIn: true, contract: { version: 1, min: 1 } });
    expect(parseEnvelope(msg, frameToShellSchema, 1)).toEqual({
      type: "ready",
      contract: { version: 1, min: 1 },
    });
  });
});

describe("shell to frame", () => {
  test("unknown fields are kept compatible", () => {
    expect(parseEnvelope(wrap({ ...state, foo: 1 }), shellToFrameSchema, 1)).toMatchObject(state);
  });

  test("insets beyond 0..200 and an unknown notifications state are refused", () => {
    const bad = { ...state, insets: { ...state.insets, top: 201 } };
    expect(parseEnvelope(wrap(bad), shellToFrameSchema, 1)).toBeNull();
    expect(
      parseEnvelope(wrap({ ...state, notifications: "maybe" }), shellToFrameSchema, 1),
    ).toBeNull();
  });

  test("navigate refuses a path to another origin", () => {
    expect(
      parseEnvelope(wrap({ type: "navigate", path: "//evil.example" }), shellToFrameSchema, 1),
    ).toBeNull();
    expect(
      parseEnvelope(wrap({ type: "navigate", path: "/tasks/1" }), shellToFrameSchema, 1),
    ).toEqual({ type: "navigate", path: "/tasks/1" });
  });
});

describe("HTTP shapes", () => {
  const discovery = {
    contract: { version: 1, min: 1 },
    server: { version: "0.0.1" },
    origin: "https://team.example",
    team: { name: "Brownie", iconUrl: null, maskableIconUrl: null },
    push: { key: "BPublicKey" },
    allowed: false,
    apps: { origins: [] },
  };

  test("discovery parses, with fields a newer server adds", () => {
    expect(shellDiscoverySchema.parse({ ...discovery, later: true })).toMatchObject(discovery);
  });

  test("discovery with a contract version below 1 is not a Brownie server", () => {
    expect(
      shellDiscoverySchema.safeParse({ ...discovery, contract: { version: 0, min: 1 } }).success,
    ).toBe(false);
  });

  test("a contract range whose min is above its version is not a Brownie server", () => {
    expect(
      shellDiscoverySchema.safeParse({ ...discovery, contract: { version: 1, min: 2 } }).success,
    ).toBe(false);
    expect(
      shellDiscoverySchema.safeParse({ ...discovery, contract: { version: 2, min: 1 } }).success,
    ).toBe(true);
    expect(
      shellDiscoverySchema.safeParse({ ...discovery, contract: { version: 2, min: 2 } }).success,
    ).toBe(true);
  });

  test("unread is a whole number from 0", () => {
    expect(shellUnreadSchema.safeParse({ count: 4 }).success).toBe(true);
    expect(shellUnreadSchema.safeParse({ count: -1 }).success).toBe(false);
  });

  test("a claim needs a code of 1 to 200 characters and answers with the account", () => {
    expect(shellClaimBodySchema.safeParse({ code: "" }).success).toBe(false);
    expect(shellClaimBodySchema.safeParse({ code: "c".repeat(201) }).success).toBe(false);
    expect(shellClaimBodySchema.safeParse({ code: "abc" }).success).toBe(true);
    const answer = { token: "t", user: { name: "Dana", email: "dana@example.com" } };
    expect(shellClaimResponseSchema.parse(answer)).toEqual(answer);
    expect(shellClaimResponseSchema.safeParse({ token: "t" }).success).toBe(false);
  });
});

describe("push payloads", () => {
  test("the server's push payload today parses with the contract schema", () => {
    // The literal shape push-service.ts builds (apps/server/src/push/push-service.ts, PushPayload in sender.ts).
    const today = {
      title: "@cto: Review the login fix",
      body: "2 new",
      tag: "agent:cto",
      key: "agent:cto",
      newestId: "m_8f2",
      url: "/agents/cto",
      itemIds: ["i1", "i2"],
    };
    expect(pushNotificationPayloadSchema.parse(today)).toEqual(today);
    expect(pushNotificationPayloadSchema.parse({ ...today, unread: 3, team: "" })).toEqual({
      ...today,
      unread: 3,
      team: "",
    });
    expect(pushNotificationPayloadSchema.safeParse({ ...today, unread: -1 }).success).toBe(false);
  });

  test("the server's dismiss payload today parses, and may carry unread", () => {
    const today = { type: "dismiss", tags: [["agent:cto", "m_8f2"]] };
    expect(pushDismissPayloadSchema.parse(today)).toEqual(today);
    expect(pushDismissPayloadSchema.parse({ ...today, unread: 0 })).toEqual({
      ...today,
      unread: 0,
    });
    expect(pushDismissPayloadSchema.safeParse({ type: "dismiss", tags: [["one"]] }).success).toBe(
      false,
    );
  });
});
