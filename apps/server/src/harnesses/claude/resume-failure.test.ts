import { expect, test } from "vitest";
import { isResumeUnrecoverable } from "./index.ts";

// "No conversation found" is the S0 fixture (verified). The two 400s are documented by the Agent SDK, unverified.
test.each([
  ["No conversation found with session ID: x", undefined, "unrecoverable"],
  ['400 {"error":{"message":"… diagnostics.previous_message_id …"}}', 400, "unrecoverable"],
  ["API Error: 400 Could not process image", 400, "unrecoverable"],
  ["API Error: 400 Could not process image", undefined, "unrecoverable"],
  ["Could not process image", 500, "ordinary"],
  ["Connection reset", undefined, "ordinary"],
] as const)("classify %s", (message, status, want) =>
  expect(
    isResumeUnrecoverable({
      type: "error",
      source: "resume",
      message,
      ...(status !== undefined ? { code: String(status) } : {}),
    }),
  ).toBe(want === "unrecoverable"),
);
