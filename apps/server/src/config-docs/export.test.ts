import { strToU8, zipSync } from "fflate";
import { expect, test } from "vitest";
import { exportBundle, importBundle } from "./export.ts";

const manifest = (over: object) =>
  strToU8(JSON.stringify({ format: 1, kind: "profile", name: "writer", documents: {}, ...over }));

test("an export then an import gives back the kind, name and every document", () => {
  const docs = { "profile.yaml": "description: W.\nharness: claude\n", "AGENTS.md": "# Writer\n" };
  const got = importBundle(exportBundle("profile", "writer", docs));
  expect(got).toMatchObject({ kind: "profile", name: "writer", documents: docs });
  expect(got.files.size).toBe(0);
});

test("a zip whose format isn't 1 is 422 bad_export", () => {
  const zip = zipSync({ "brownie-export.json": manifest({ format: 2 }) });
  expect(() => importBundle(zip)).toThrow(
    expect.objectContaining({ status: 422, code: "bad_export" }),
  );
});

test("a zip without the manifest is 422 bad_export", () => {
  const zip = zipSync({ "files/a.txt": strToU8("a") });
  expect(() => importBundle(zip)).toThrow(
    expect.objectContaining({ status: 422, code: "bad_export" }),
  );
});

test("bytes that aren't a zip are 422 bad_export", () => {
  expect(() => importBundle(strToU8("not a zip at all"))).toThrow(
    expect.objectContaining({ status: 422, code: "bad_export" }),
  );
});

test.each([
  "files/../escape.txt",
  "../escape.txt",
  "/abs/escape.txt",
  "files\\..\\escape.txt",
  "files//double.txt",
])("an entry named %s is refused with 422 bad_export", (entry) => {
  const zip = zipSync({ "brownie-export.json": manifest({}), [entry]: strToU8("x") });
  expect(() => importBundle(zip)).toThrow(
    expect.objectContaining({ status: 422, code: "bad_export" }),
  );
});

test("files under files/ come back by their path", () => {
  const zip = zipSync({
    "brownie-export.json": manifest({}),
    "files/notes/a.txt": strToU8("a"),
  });
  expect([...importBundle(zip).files.keys()]).toEqual(["notes/a.txt"]);
});
