import { expect, test } from "vitest";
import { sameOriginPath } from "./service-worker";

test.each([
  ["/agents/cto/chat?message=m1", "/agents/cto/chat?message=m1"],
  ["/", "/"],
  ["//evil.example/x", "/"],
  ["/\\evil.example", "/"],
  ["https://evil.example", "/"],
  ["/\t/evil.example", "/"],
  ["/\n/evil.example", "/"],
  ["", "/"],
])("sameOriginPath(%j) is %j", (input, expected) => {
  expect(sameOriginPath(input)).toBe(expected);
});
