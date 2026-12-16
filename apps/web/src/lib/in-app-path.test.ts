import { expect, test } from "vitest";
import { inAppPath } from "./in-app-path";

const ORIGIN = "https://mindmount.example";

test.each([
  ["same origin keeps path, search and hash", `${ORIGIN}/tasks/T-1?x=1#c`, "/tasks/T-1?x=1#c"],
  ["a relative path", "/tasks/T-1", "/tasks/T-1"],
  ["another origin", "https://other.example/tasks/T-1", null],
  ["another port", "https://mindmount.example:8443/tasks", null],
  ["an api path", `${ORIGIN}/api/files/abc?sig=1`, null],
  ["the api root", `${ORIGIN}/api`, null],
  ["javascript:", "javascript:alert(1)", null],
  ["a protocol-relative host", "//evil.example/x", null],
  ["mailto:", "mailto:a@b.example", null],
  ["garbage", "http://", null],
])("%s", (_name, href, expected) => {
  expect(inAppPath(href, ORIGIN)).toBe(expected);
});
