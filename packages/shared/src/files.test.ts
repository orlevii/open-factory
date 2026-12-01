import { expect, test } from "vitest";
import { fileViewSchema } from "./files.ts";

test("a text view without a hash is refused", () => {
  expect(fileViewSchema.safeParse({ kind: "text", content: "" }).success).toBe(false);
});

test("an unknown view kind is refused", () => {
  expect(fileViewSchema.safeParse({ kind: "video" }).success).toBe(false);
});
