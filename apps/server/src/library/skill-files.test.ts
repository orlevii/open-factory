import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fileHash } from "../profiles/profile-index.ts";
import { isSvg } from "../uploads/sniff.ts";
import {
  listSkillFolder,
  openSkillFile,
  rawSkillFile,
  readSkillMdText,
  TEXT_CAP,
  walkSkill,
} from "./skill-files.ts";

// Lets a test run code just before the real open, to play a swap that lands between the lstat walk and the open.
const hooks = vi.hoisted(() => ({ beforeOpen: undefined as undefined | (() => void) }));
vi.mock("node:fs/promises", async (orig) => {
  const actual = await orig<typeof import("node:fs/promises")>();
  return {
    ...actual,
    open: ((...args: Parameters<typeof actual.open>) => {
      const hook = hooks.beforeOpen;
      hooks.beforeOpen = undefined;
      hook?.();
      return actual.open(...args);
    }) as typeof actual.open,
  };
});

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const SKILL_MD = "---\nname: skill\n---\n# Skill\n";

let tmp: string;
let root: string;
beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "of-skillfiles-"));
  root = path.join(tmp, "skill");
  mkdirSync(path.join(root, "scripts"), { recursive: true });
  mkdirSync(path.join(root, "references"));
  mkdirSync(path.join(root, ".git"));
  writeFileSync(path.join(root, "SKILL.md"), SKILL_MD);
  writeFileSync(path.join(root, "scripts", "run.sh"), "#!/bin/sh\n");
  chmodSync(path.join(root, "scripts", "run.sh"), 0o755);
  writeFileSync(path.join(root, "references", "a.md"), "# a\n");
  writeFileSync(path.join(root, "pic.png"), PNG);
  writeFileSync(path.join(root, "logo.svg"), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  writeFileSync(path.join(root, "bin.dat"), Buffer.from([1, 2, 0, 3]));
  writeFileSync(path.join(root, "big.txt"), "a".repeat(TEXT_CAP + 1));
  writeFileSync(path.join(root, ".git", "config"), "[remote]\n");
  symlinkSync("/etc", path.join(root, "link-out"));
  symlinkSync("../SKILL.md", path.join(root, "references", "link-file"));
  execFileSync("mkfifo", [path.join(root, "pipe")]);
});
afterEach(() => {
  hooks.beforeOpen = undefined;
  rmSync(tmp, { recursive: true, force: true });
});

const refusal = (p: Promise<unknown>) =>
  p.then(
    () => undefined,
    (e: { status: number; code: string }) => ({ status: e.status, code: e.code }),
  );

const NOT_FOUND = { status: 404, code: "path_not_found" };
const INVALID = { status: 400, code: "invalid_path" };
const NOT_REGULAR = { status: 422, code: "not_a_regular_file" };

describe("listSkillFolder", () => {
  test("lists the root folders first, then files by name", async () => {
    const l = await listSkillFolder(root, "", await walkSkill(root));
    expect(l.entries.map((e) => e.name)).toEqual([
      "references",
      "scripts",
      "SKILL.md",
      "big.txt",
      "bin.dat",
      "logo.svg",
      "pic.png",
    ]);
    expect(l.total).toBe(7);
  });
  test.each([".git", "link-out", "pipe"])("hides %s", async (name) => {
    const l = await listSkillFolder(root, "", await walkSkill(root));
    expect(l.entries.map((e) => e.name)).not.toContain(name);
  });
  test("isLink is always false", async () => {
    const l = await listSkillFolder(root, "references", await walkSkill(root));
    expect(l.entries.map((e) => e.name)).toEqual(["a.md"]);
    expect(l.entries.every((e) => e.isLink === false)).toBe(true);
  });
  test("marks executables", async () => {
    const walk = await walkSkill(root);
    const scripts = await listSkillFolder(root, "scripts", walk);
    expect(scripts.entries[0]).toMatchObject({ name: "run.sh", executable: true });
  });
  test("marks non-executables", async () => {
    const l = await listSkillFolder(root, "", await walkSkill(root));
    expect(l.entries.find((e) => e.name === "SKILL.md")?.executable).toBe(false);
  });
});

describe("paths", () => {
  test.each(["../x", "a/../../x", "/etc/passwd", "a//b", "./x", "a\u0000b"])(
    "open of %j is invalid_path",
    async (p) => {
      expect(await refusal(openSkillFile(root, p))).toEqual(INVALID);
    },
  );
  test.each(["../x", "a/../../x", "/etc/passwd", "a//b", "./x", "a\u0000b"])(
    "raw of %j is invalid_path",
    async (p) => {
      expect(await refusal(rawSkillFile(root, p))).toEqual(INVALID);
    },
  );
  const missing = [
    ".git/config",
    ".GIT/config",
    "scripts/.Git/x",
    "link-out",
    "link-out/passwd",
    "references/link-file",
    "nope.md",
    "a\\b",
  ];
  test.each(missing)("open of %j is path_not_found", async (p) => {
    expect(await refusal(openSkillFile(root, p))).toEqual(NOT_FOUND);
  });
  test.each(missing)("raw of %j is path_not_found", async (p) => {
    expect(await refusal(rawSkillFile(root, p))).toEqual(NOT_FOUND);
  });
});

describe("openSkillFile", () => {
  test("text with exact content and hash", async () => {
    const f = await openSkillFile(root, "SKILL.md");
    expect(f.view).toEqual({
      kind: "text",
      content: SKILL_MD,
      hash: fileHash(Buffer.from(SKILL_MD)),
    });
    expect(f.executable).toBe(false);
  });
  test.each([
    ["pic.png", { kind: "image", mime: "image/png", width: 1, height: 1 }],
    ["logo.svg", { kind: "svg" }],
    ["big.txt", { kind: "file", tooLarge: true }],
    ["bin.dat", { kind: "file", tooLarge: false }],
    ["scripts", { kind: "folder" }],
  ])("%s opens as its view", async (p, view) => {
    expect((await openSkillFile(root, p)).view).toEqual(view);
  });
  test("an executable file says so", async () => {
    expect((await openSkillFile(root, "scripts/run.sh")).executable).toBe(true);
  });
  test("open of a FIFO is refused without hanging", async () => {
    expect(await refusal(openSkillFile(root, "pipe"))).toEqual(NOT_REGULAR);
  });
  test("raw of a FIFO is refused without hanging", async () => {
    expect(await refusal(rawSkillFile(root, "pipe"))).toEqual(NOT_REGULAR);
  });
});

describe("swaps after the walk", () => {
  test("a file replaced by a link is not followed (open)", async () => {
    await walkSkill(root);
    swapFileForLink();
    expect(await refusal(openSkillFile(root, "scripts/run.sh"))).toEqual(NOT_FOUND);
  });
  test("a file replaced by a link is not followed (raw)", async () => {
    await walkSkill(root);
    swapFileForLink();
    expect(await refusal(rawSkillFile(root, "scripts/run.sh"))).toEqual(NOT_FOUND);
  });
  test("a folder in the middle swapped for a link just before the open is refused (open)", async () => {
    await walkSkill(root);
    hooks.beforeOpen = swapFolderForLink;
    expect(await refusal(openSkillFile(root, "scripts/run.sh"))).toEqual(NOT_FOUND);
  });
  test("a folder in the middle swapped for a link just before the open is refused (raw)", async () => {
    await walkSkill(root);
    hooks.beforeOpen = swapFolderForLink;
    expect(await refusal(rawSkillFile(root, "scripts/run.sh"))).toEqual(NOT_FOUND);
  });
  test("a folder swapped for a link before the call is refused", async () => {
    await walkSkill(root);
    swapFolderForLink();
    expect(await refusal(openSkillFile(root, "scripts/run.sh"))).toEqual(NOT_FOUND);
  });
});

function swapFileForLink() {
  unlinkSync(path.join(root, "scripts", "run.sh"));
  writeFileSync(path.join(tmp, "outside.txt"), "secret");
  symlinkSync(path.join(tmp, "outside.txt"), path.join(root, "scripts", "run.sh"));
}

function swapFolderForLink() {
  const outside = path.join(tmp, "outside-dir");
  mkdirSync(outside, { recursive: true });
  writeFileSync(path.join(outside, "run.sh"), "secret");
  renameSync(path.join(root, "scripts"), path.join(tmp, "scripts-moved"));
  symlinkSync(outside, path.join(root, "scripts"));
}

describe("rawSkillFile", () => {
  test("flags an image", async () => {
    const png = await rawSkillFile(root, "pic.png");
    png.stream?.destroy();
    expect(png).toMatchObject({
      size: PNG.length,
      name: "pic.png",
      image: "image/png",
      svg: false,
    });
  });
  test("flags an svg", async () => {
    const svg = await rawSkillFile(root, "logo.svg");
    svg.stream?.destroy();
    expect(svg.svg).toBe(true);
  });
  test("a folder is not_a_file", async () => {
    expect(await refusal(rawSkillFile(root, "scripts"))).toEqual({
      status: 422,
      code: "not_a_file",
    });
  });
  test("a zero-byte file has no stream", async () => {
    writeFileSync(path.join(root, "empty"), "");
    const r = await rawSkillFile(root, "empty");
    expect(r).toMatchObject({ size: 0, name: "empty", svg: false });
    expect(r.stream).toBeUndefined();
  });
});

describe("isSvg", () => {
  test.each([
    ['<svg xmlns="x"/>', true],
    ['<?xml version="1.0"?><svg/>', true],
    ["<!DOCTYPE svg PUBLIC>", true],
    ["<html></html>", false],
    ["plain text", false],
  ])("%j is %s", (text, expected) => {
    expect(isSvg(Buffer.from(text))).toBe(expected);
  });
});

describe("the cap", () => {
  let big: string;
  beforeEach(() => {
    big = path.join(tmp, "big-skill");
    mkdirSync(path.join(big, "many"), { recursive: true });
    for (let i = 0; i < 2050; i++)
      writeFileSync(path.join(big, "many", `f${String(i).padStart(4, "0")}`), "x");
  });
  test("counts every file", async () => {
    expect((await walkSkill(big)).total).toBe(2050);
  });
  test("lists only the 2,000 shown", async () => {
    const many = await listSkillFolder(big, "many", await walkSkill(big));
    expect(many.entries).toHaveLength(2000);
    expect(many.entries.at(-1)?.name).toBe("f1999");
  });
  test("the root lists the folder", async () => {
    const top = await listSkillFolder(big, "", await walkSkill(big));
    expect(top.entries.map((e) => e.name)).toContain("many");
  });
});

describe("readSkillMdText", () => {
  test("reads SKILL.md", async () => {
    expect(await readSkillMdText(root)).toEqual({ text: SKILL_MD, cut: false });
  });
  test("cuts a large SKILL.md to 256 KB on a character boundary", async () => {
    writeFileSync(path.join(root, "SKILL.md"), "é".repeat(TEXT_CAP));
    const { text, cut } = await readSkillMdText(root);
    expect(cut).toBe(true);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(TEXT_CAP);
    expect(Buffer.byteLength(text)).toBeGreaterThan(TEXT_CAP - 4);
  });
  test("a SKILL.md that is a link reads as empty", async () => {
    rmSync(path.join(root, "SKILL.md"));
    writeFileSync(path.join(tmp, "secret.txt"), "outside\n");
    symlinkSync(path.join(tmp, "secret.txt"), path.join(root, "SKILL.md"));
    expect(await readSkillMdText(root)).toEqual({ text: "", cut: false });
  });
  test("a SKILL.md that is a FIFO reads as empty without blocking", async () => {
    rmSync(path.join(root, "SKILL.md"));
    execFileSync("mkfifo", [path.join(root, "SKILL.md")]);
    const r = await Promise.race([
      readSkillMdText(root),
      new Promise<"timed out">((res) => setTimeout(() => res("timed out"), 3000)),
    ]);
    expect(r).toEqual({ text: "", cut: false });
  });
});
