import type { HarnessEvent } from "@open-factory/shared";
import { expect, test } from "vitest";
import { classifyClaudeCredentialError } from "./index.ts";

type ErrorEvent = Extract<HarnessEvent, { type: "error" }>;
const authFailed: ErrorEvent = {
  type: "error",
  source: "api",
  message: "Invalid bearer token",
  code: "authentication_failed",
  fix: "credentials",
};
const who = (kind: string) => ({ handle: "dev", credential: { kind, name: "main" } });

test("an authentication_failed turn rejects a token with Verify's copy, no silent restart", () => {
  expect(classifyClaudeCredentialError(authFailed, who("oauth_token"))).toEqual({
    message: "Claude rejected this token.",
    rejected: true,
  });
});

test("an API key gets the API-key copy", () => {
  expect(classifyClaudeCredentialError(authFailed, who("api_key"))).toEqual({
    message: "Claude rejected this API key.",
    rejected: true,
  });
});

test("an unknown credential (its row gone) still rejects, with the token copy", () => {
  expect(classifyClaudeCredentialError(authFailed, { handle: "dev" })).toEqual({
    message: "Claude rejected this token.",
    rejected: true,
  });
});

test("any other error is not the credential's", () => {
  const { fix: _, ...noFix } = authFailed;
  expect(classifyClaudeCredentialError(noFix, who("oauth_token"))).toBeUndefined();
  expect(
    classifyClaudeCredentialError({ ...authFailed, code: "rate_limit" }, who("oauth_token")),
  ).toBeUndefined();
});
