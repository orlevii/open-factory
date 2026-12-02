import { expect, test } from "vitest";
import { splitFrontmatter } from "./frontmatter";

test("a name/description block gives two rows and the body without it", () => {
  const r = splitFrontmatter("---\nname: x\ndescription: does y\n---\n# Body\n");
  expect(r.error).toBeNull();
  expect(r.rows).toEqual([
    { key: "name", value: "x" },
    { key: "description", value: "does y" },
  ]);
  expect(r.body).toBe("# Body\n");
});

test("broken YAML sets error, no rows, and keeps the whole text", () => {
  const text = "---\nname: [unclosed\n---\nbody";
  const r = splitFrontmatter(text);
  expect(r.rows).toBeNull();
  expect(r.error).toEqual(expect.any(String));
  expect(r.body).toBe(text);
});

test("a block that is not a map is an error", () => {
  const text = "---\n- a\n- b\n---\nbody";
  const r = splitFrontmatter(text);
  expect(r.rows).toBeNull();
  expect(r.error).not.toBeNull();
  expect(r.body).toBe(text);
});

test("no block is no rows and no error", () => {
  expect(splitFrontmatter("# Just text\n")).toEqual({
    rows: null,
    error: null,
    body: "# Just text\n",
  });
});

test("the error is one line and does not end with a colon (no YAML code frame)", () => {
  const r = splitFrontmatter("---\nname: [unclosed\n---\nbody");
  expect(r.error).toEqual(expect.any(String));
  expect(r.error).not.toContain("\n");
  expect(r.error?.endsWith(":")).toBe(false);
});

test("a self-referencing alias is shown as unrepresentable, not thrown", () => {
  const r = splitFrontmatter("---\nname: x\nmetadata: &x [*x]\n---\nbody");
  expect(r.error).toBeNull();
  expect(r.rows).toEqual([
    { key: "name", value: "x" },
    { key: "metadata", value: "[unrepresentable]" },
  ]);
});
