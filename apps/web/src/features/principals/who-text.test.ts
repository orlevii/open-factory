import { expect, test } from "vitest";
import { whoText } from "./who-text";

test.each([
  ["a handle", "lead", "@lead"],
  ["a spawned agent's handle", "tech-lead-ab12", "@tech-lead-ab12"],
  // A hidden Chief of Staff: the row's handle field holds its owner label, which never gets an "@".
  ["an owner label", "Or's Chief of Staff", "Or's Chief of Staff"],
  ["an owner label with no apostrophe", "Ines Chief of Staff", "Ines Chief of Staff"],
])("whoText names %s as %s", (_what, handle, shown) => {
  expect(whoText({ handle })).toBe(shown);
});
