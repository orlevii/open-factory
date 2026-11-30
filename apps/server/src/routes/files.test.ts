import { readlinkSync, rmSync } from "node:fs";
import path from "node:path";
import { schema } from "@open-factory/db";
import type { FolderListing } from "@open-factory/shared";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { makeTestApp } from "../test/helpers.ts";
import { UNKNOWN_REF } from "../test/principals.ts";
import { seedWorkspace } from "./files.fixtures.ts";

/** Every route of the file browser, as [method, url tail]; each task appends its rows. */
export const ROUTES = [["GET", "list?path="]] as const;

let t: Awaited<ReturnType<typeof makeTestApp>>;
let cookie: string;

beforeAll(async () => {
  t = await makeTestApp();
  await t.seedAgent({ handle: "ada" });
  await t.seedAgent({ handle: "bo" });
  await t.seedAgent({ handle: "ada2" });
  seedWorkspace(t.seededWorkdir("ada"));
  seedWorkspace(t.seededWorkdir("ada2"));
  cookie = (await t.signUpUser({ handle: "or" })).cookie;
});
afterAll(() => t.close());

const url = (handle: string, tail: string) => `/api/agents/${t.seededRef(handle)}/files/${tail}`;
const call = (method: string, u: string, o: { cookie?: string } = { cookie }) =>
  t.app.inject({
    method: method as "GET",
    url: u,
    ...(o.cookie ? { headers: { cookie: o.cookie } } : {}),
  });
const list = (p: string) => call("GET", url("ada", `list?path=${encodeURIComponent(p)}`));

describe("GET /files/list", () => {
  test("the root lists folders first, then files, dotfiles included, with link kinds and targets", async () => {
    const res = await list("");
    expect(res.statusCode).toBe(200);
    const body = res.json<FolderListing>();
    const names = body.entries.map((e) => e.name);
    expect(names.slice(0, 5)).toEqual([".claude-config", "loop", "many", "notes", "outside"]);
    expect(names[5]).toBe("AGENTS.md");
    const outside = body.entries.find((e) => e.name === "outside");
    expect(outside).toMatchObject({
      isLink: true,
      kind: "folder",
      linkTarget: readlinkSync(path.join(t.seededWorkdir("ada"), "outside")),
    });
    expect(body.entries.find((e) => e.name === "gone")).toMatchObject({
      kind: "broken",
      linkTarget: "./nope",
    });
    const agents = body.entries.find((e) => e.name === "AGENTS.md");
    expect(agents?.size).toBe(8);
    expect(new Date(agents?.modifiedAt ?? "").toISOString()).toBe(agents?.modifiedAt);
  });

  test("a folder over the cap returns 1,000 entries and the full total", async () => {
    const body = (await list("many")).json<FolderListing>();
    expect(body.entries.length).toBe(1000);
    expect(body.total).toBe(1005);
    expect(body.entries.at(-1)?.name).toBe("f0999");
  });

  test("a link outside the workspace is followed", async () => {
    const body = (await list("outside")).json<FolderListing>();
    expect(body.entries.map((e) => e.name)).toEqual(["secret.txt"]);
    expect(body.linkTarget).toBeDefined();
  });

  test("walking a link cycle ends in fs_error, never a hang", async () => {
    const res = await list(`${"loop/".repeat(50)}notes`);
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("fs_error");
  });

  test("a file path is not a folder", async () => {
    const res = await list("AGENTS.md");
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("not_a_folder");
  });

  test("a missing path is path_not_found", async () => {
    const res = await list("nothing-here");
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("path_not_found");
  });

  test("a terminated agent's workspace still lists", async () => {
    await t.db
      .update(schema.agents)
      .set({ kind: "ephemeral", terminatedAt: new Date() })
      .where(eq(schema.agents.id, sql`(select id from principals where handle = ${"ada2"})`));
    const res = await call("GET", url("ada2", "list?path="));
    expect(res.statusCode).toBe(200);
  });
});

describe("the route boundary", () => {
  test.each(ROUTES)("%s %s needs a session", async (method, tail) => {
    expect((await call(method, url("ada", tail), {})).statusCode).toBe(401);
  });

  test.each(ROUTES)("%s %s refuses a .. path", async (method, tail) => {
    const res = await call(method, url("ada", `${tail.replace(/path=$/, "")}path=a/../b`));
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("invalid_path");
  });

  test.each(ROUTES)("%s %s for an unknown agent is agent_not_found", async (method, tail) => {
    const res = await call(method, `/api/agents/${UNKNOWN_REF}/files/${tail}`);
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("agent_not_found");
  });

  test.each(ROUTES)("%s %s for a missing workspace is workspace_deleted", async (method, tail) => {
    rmSync(t.seededWorkdir("bo"), { recursive: true, force: true });
    const res = await call(method, url("bo", tail));
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("workspace_deleted");
  });
});
