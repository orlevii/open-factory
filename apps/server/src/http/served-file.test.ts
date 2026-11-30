import { expect, test } from "vitest";
import { contentDisposition } from "./served-file.ts";

test("contentDisposition: the ASCII name stays in filename=, the original goes UTF-8 encoded in filename*", () => {
  expect(contentDisposition("attachment", "notes.md", "notes.md")).toBe(
    "attachment; filename=\"notes.md\"; filename*=UTF-8''notes.md",
  );
  expect(contentDisposition("inline", "_.png", "café (1)!.png")).toBe(
    "inline; filename=\"_.png\"; filename*=UTF-8''caf%C3%A9%20%281%29%21.png",
  );
});
