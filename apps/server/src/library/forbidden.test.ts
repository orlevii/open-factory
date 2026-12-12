import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { MSG } from "@brownie/shared";
import { beforeEach, describe, expect, test } from "vitest";
import { FieldError } from "../errors.ts";
import { checkSkillFolder, forbiddenSet } from "./forbidden.ts";

const tmp = (p: string) => realpathSync(mkdtempSync(path.join(os.tmpdir(), p)));

let home: string;
let brownieHome: string;
let sock: string;
let ctx: { home: string; brownieHome: string; dockerSockets: string[] };

beforeEach(() => {
  home = tmp("bwn-forbidden-home-");
  brownieHome = path.join(home, "brownie");
  mkdirSync(path.join(brownieHome, "state"), { recursive: true });
  mkdirSync(path.join(home, "code/skills"), { recursive: true });
  sock = path.join(tmp("bwn-sock-"), "docker.sock");
  writeFileSync(sock, "");
  ctx = { home, brownieHome, dockerSockets: [sock] };
});

const refusal = async (real: string, c = ctx) => {
  const err = await checkSkillFolder(real, c).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(FieldError);
  return (err as FieldError).message;
};

describe("forbiddenSet", () => {
  test("names the home, BROWNIE_HOME, its state and each Docker socket", async () => {
    const set = await forbiddenSet(ctx);
    const named = (name: string) => set.filter((f) => f.name === name).map((f) => f.path);
    expect(named("the host home directory")).toContain(home);
    expect(named("BROWNIE_HOME")).toContain(brownieHome);
    expect(named("the factory state directory")).toContain(path.join(brownieHome, "state"));
    expect(named("a Docker socket")).toContain(sock);
  });

  test("a linked spelling of a path is forbidden under its real path too", async () => {
    const alias = path.join(tmp("bwn-alias-"), "fh");
    symlinkSync(brownieHome, alias);
    const set = await forbiddenSet({ ...ctx, brownieHome: alias });
    const paths = set.filter((f) => f.name === "BROWNIE_HOME").map((f) => f.path);
    expect(paths).toEqual(expect.arrayContaining([alias, brownieHome]));
  });
});

describe("checkSkillFolder", () => {
  test("allows a folder under the home that isn't the factory's", async () => {
    await expect(checkSkillFolder(path.join(home, "code/skills"), ctx)).resolves.toBeUndefined();
  });

  test("refuses the home and its ancestors with the home message", async () => {
    expect(await refusal(home)).toBe(MSG.folderHome);
    expect(await refusal(path.dirname(home))).toBe(MSG.folderHome);
  });

  test("refuses BROWNIE_HOME, anything under it and its ancestors with the factory message", async () => {
    const elsewhere = tmp("bwn-fh-");
    const c = { ...ctx, brownieHome: path.join(elsewhere, "deep/fh") };
    mkdirSync(path.join(c.brownieHome, "x"), { recursive: true });
    expect(await refusal(c.brownieHome, c)).toBe(MSG.folderFactory);
    expect(await refusal(path.join(c.brownieHome, "x"), c)).toBe(MSG.folderFactory);
    expect(await refusal(path.join(elsewhere, "deep"), c)).toBe(MSG.folderFactory);
    expect(await refusal(elsewhere, c)).toBe(MSG.folderFactory);
  });

  test("refuses a path under BROWNIE_HOME even when the factory sits inside the home", async () => {
    mkdirSync(path.join(brownieHome, "agents/bob"), { recursive: true });
    expect(await refusal(path.join(brownieHome, "agents/bob"))).toBe(MSG.folderFactory);
    expect(await refusal(path.join(brownieHome, "state"))).toBe(MSG.folderFactory);
  });

  test("refuses the root, a Docker socket and its ancestors with the generic message", async () => {
    expect(await refusal("/")).toBe(MSG.folderShare);
    expect(await refusal(sock)).toBe(MSG.folderShare);
    expect(await refusal(path.dirname(sock))).toBe(MSG.folderShare);
  });
});
