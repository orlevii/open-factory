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
  ["an asset", `${ORIGIN}/assets/index-abc.js`, null],
  ["an icon", `${ORIGIN}/icons/icon-192.png`, null],
  ["the service worker", `${ORIGIN}/sw.js`, null],
  ["the manifest", `${ORIGIN}/manifest.webmanifest`, null],
  ["the offline page", `${ORIGIN}/offline.html?x=1`, null],
  ["the favicon", `${ORIGIN}/favicon.svg`, null],
  [
    "a workspace file view",
    `${ORIGIN}/agents/ab12cd34/files/notes.md#L3`,
    "/agents/ab12cd34/files/notes.md#L3",
  ],
  ["a skill file view", `${ORIGIN}/library/host/demo/SKILL.md`, "/library/host/demo/SKILL.md"],
  ["a dot in a non-last segment", `${ORIGIN}/a.b/tasks`, "/a.b/tasks"],
])("%s", (_name, href, expected) => {
  expect(inAppPath(href, ORIGIN)).toBe(expected);
});
