import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { fileHash } from "../profiles/profile-index.ts";
import {
  listSkillFolder,
  openSkillFile,
  rawSkillFile,
  readSkillMdText,
  SHOWN_FILE_CAP,
  TEXT_CAP,
  walkSkill,
} from "./skill-files.ts";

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
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const refusal = (p: Promise<unknown>) =>
  p.then(
    () => undefined,
    (e: { status: number; code: string }) => ({ status: e.status, code: e.code }),
  );

describe("listSkillFolder", () => {
  test("lists the root folders first, hiding .git, links and FIFOs", async () => {
    const walk = await walkSkill(root);
    const l = await listSkillFolder(root, "", walk);
    expect(l.entries.map((e) => e.name)).toEqual([
      "references",
      "scripts",
      "SKILL.md",
      "big.txt",
      "bin.dat",
      "logo.svg",
      "pic.png",
    ]);
    expect(l.entries.every((e) => e.isLink === false)).toBe(true);
    expect(l.total).toBe(7);
    const scripts = await listSkillFolder(root, "scripts", walk);
    expect(scripts.entries[0]).toMatchObject({ name: "run.sh", executable: true });
    expect(l.entries.find((e) => e.name === "SKILL.md")?.executable).toBe(false);
  });
});

describe("paths", () => {
  test.each(["../x", "a/../../x", "/etc/passwd", "a//b", "./x", "a\u0000b"])(
    "%j is invalid_path",
    async (p) => {
      expect(await refusal(openSkillFile(root, p))).toEqual({ status: 400, code: "invalid_path" });
      expect(await refusal(rawSkillFile(root, p))).toEqual({ status: 400, code: "invalid_path" });
    },
  );
  test.each([
    ".git/config",
    ".GIT/config",
    "link-out",
    "link-out/passwd",
    "references/link-file",
    "nope.md",
    "a\\b",
  ])("%j is path_not_found", async (p) => {
    expect(await refusal(openSkillFile(root, p))).toEqual({ status: 404, code: "path_not_found" });
    expect(await refusal(rawSkillFile(root, p))).toEqual({ status: 404, code: "path_not_found" });
  });
});

describe("openSkillFile", () => {
  test("text", async () => {
    const f = await openSkillFile(root, "SKILL.md");
    expect(f.view).toEqual({
      kind: "text",
      content: SKILL_MD,
      hash: fileHash(Buffer.from(SKILL_MD)),
    });
    expect(f.executable).toBe(false);
  });
  test("image, svg, too large, binary, folder", async () => {
    expect((await openSkillFile(root, "pic.png")).view).toEqual({
      kind: "image",
      mime: "image/png",
      width: 1,
      height: 1,
    });
    expect((await openSkillFile(root, "logo.svg")).view).toEqual({ kind: "svg" });
    expect((await openSkillFile(root, "big.txt")).view).toEqual({ kind: "file", tooLarge: true });
    expect((await openSkillFile(root, "bin.dat")).view).toEqual({ kind: "file", tooLarge: false });
    expect((await openSkillFile(root, "scripts")).view).toEqual({ kind: "folder" });
    expect((await openSkillFile(root, "scripts/run.sh")).executable).toBe(true);
  });
  test("a FIFO is refused without hanging", async () => {
    expect(await refusal(openSkillFile(root, "pipe"))).toEqual({
      status: 422,
      code: "not_a_regular_file",
    });
    expect(await refusal(rawSkillFile(root, "pipe"))).toEqual({
      status: 422,
      code: "not_a_regular_file",
    });
  });
  test("a link swapped in after the walk is not followed", async () => {
    await walkSkill(root);
    unlinkSync(path.join(root, "scripts", "run.sh"));
    symlinkSync(path.join(tmp, "outside.txt"), path.join(root, "scripts", "run.sh"));
    writeFileSync(path.join(tmp, "outside.txt"), "secret");
    expect(await refusal(openSkillFile(root, "scripts/run.sh"))).toEqual({
      status: 404,
      code: "path_not_found",
    });
    expect(await refusal(rawSkillFile(root, "scripts/run.sh"))).toEqual({
      status: 404,
      code: "path_not_found",
    });
  });
});

describe("rawSkillFile", () => {
  test("streams the file, flagging images and svg; a folder is not_a_file", async () => {
    const png = await rawSkillFile(root, "pic.png");
    expect(png).toMatchObject({
      size: PNG.length,
      name: "pic.png",
      image: "image/png",
      svg: false,
    });
    png.stream?.destroy();
    const svg = await rawSkillFile(root, "logo.svg");
    expect(svg.svg).toBe(true);
    svg.stream?.destroy();
    expect(await refusal(rawSkillFile(root, "scripts"))).toEqual({
      status: 422,
      code: "not_a_file",
    });
  });
});

describe("the cap", () => {
  test("counts every file but shows 2,000", async () => {
    const big = path.join(tmp, "big-skill");
    mkdirSync(path.join(big, "many"), { recursive: true });
    for (let i = 0; i < 2050; i++)
      writeFileSync(path.join(big, "many", `f${String(i).padStart(4, "0")}`), "x");
    const walk = await walkSkill(big);
    expect(walk.total).toBe(2050);
    expect(SHOWN_FILE_CAP).toBe(2000);
    const many = await listSkillFolder(big, "many", walk);
    expect(many.entries).toHaveLength(2000);
    expect(many.entries.at(-1)?.name).toBe("f1999");
    const top = await listSkillFolder(big, "", walk);
    expect(top.entries.map((e) => e.name)).toContain("many");
  });
});

describe("readSkillMdText", () => {
  test("reads SKILL.md", async () => {
    expect(await readSkillMdText(root)).toEqual({ text: SKILL_MD, cut: false });
  });
});
