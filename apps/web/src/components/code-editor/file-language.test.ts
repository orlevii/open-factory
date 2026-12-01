import { describe, expect, test } from "vitest";
import { describeFile } from "./file-language";

describe("describeFile", () => {
  test.each([
    ["main.py", "Python"],
    ["app.tsx", "TSX"],
    ["Dockerfile", "Dockerfile"],
    ["run.sh", "Shell"],
  ])("%s is %s", (fileName, name) => {
    expect(describeFile(fileName)?.name).toBe(name);
  });

  test("an unknown extension has no language", () => {
    expect(describeFile("notes.zzz")).toBeNull();
  });
});
