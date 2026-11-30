import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { schema } from "@open-factory/db";
import { type FolderListing, MAX_TEXT_BYTES, type OpenFile } from "@open-factory/shared";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { makeTestApp } from "../test/helpers.ts";
import { UNKNOWN_REF } from "../test/principals.ts";
import { seedWorkspace } from "./files.fixtures.ts";

/** Every route of the file browser, as [method, url tail]; each task appends its rows. */
export const ROUTES = [
  ["GET", "list?path="],
  ["GET", "file?path="],
  ["GET", "raw?path="],
] as const;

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
const open = (p: string, handle = "ada") =>
  call("GET", url(handle, `file?path=${encodeURIComponent(p)}`));
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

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

describe("GET /files/file", () => {
  test("a text file opens with its content and hash", async () => {
    const res = await open("AGENTS.md");
    expect(res.statusCode).toBe(200);
    const body = res.json<OpenFile>();
    expect(body).toMatchObject({ path: "AGENTS.md", size: 8 });
    expect(body.view).toEqual({
      kind: "text",
      content: "# Agent\n",
      hash: sha256("# Agent\n"),
    });
  });

  test("exactly 1 MiB is text; one byte more is a too-large file", async () => {
    const exact = (await open("exact.txt")).json<OpenFile>();
    expect(exact.view).toMatchObject({ kind: "text" });
    expect(exact.view.kind === "text" && exact.view.content.length).toBe(MAX_TEXT_BYTES);
    const big = (await open("big.txt")).json<OpenFile>();
    expect(big.view).toEqual({ kind: "file", tooLarge: true });
  });

  test("an empty file is empty text", async () => {
    const body = (await open("empty.txt")).json<OpenFile>();
    expect(body.view).toEqual({ kind: "text", content: "", hash: sha256("") });
  });

  test("an image within the upload limits opens as an image", async () => {
    const body = (await open("pic.png")).json<OpenFile>();
    expect(body.view).toEqual({ kind: "image", mime: "image/png", width: 2, height: 3 });
  });

  test.each(["bin.dat", "page.html"])("%s is download-only", async (name) => {
    const body = (await open(name)).json<OpenFile>();
    expect(body.view).toEqual({ kind: "file", tooLarge: false });
  });

  test("a folder answers folder", async () => {
    const body = (await open("notes")).json<OpenFile>();
    expect(body.view).toEqual({ kind: "folder" });
  });

  test("a FIFO is download-only and opening it doesn't hang", async () => {
    const fifo = path.join(t.seededWorkdir("ada"), "pipe");
    rmSync(fifo, { force: true });
    execFileSync("mkfifo", [fifo]);
    const body = (await open("pipe")).json<OpenFile>();
    expect(body.view).toEqual({ kind: "file", tooLarge: false });
  });

  test("a file through a link carries the link target", async () => {
    symlinkSync("todo.md", path.join(t.seededWorkdir("ada"), "notes", "link.md"));
    const body = (await open("notes/link.md")).json<OpenFile>();
    expect(body).toMatchObject({ path: "notes/link.md", linkTarget: "todo.md" });
    expect(body.view).toEqual({ kind: "text", content: "- one\n", hash: sha256("- one\n") });
  });
});

describe("GET /files/raw", () => {
  const raw = (p: string, extra = "") =>
    call("GET", url("ada", `raw?path=${encodeURIComponent(p)}${extra}`));
  const onDisk = (name: string) => readFileSync(path.join(t.seededWorkdir("ada"), name));
  const makeFifo = (name: string) => {
    const fifo = path.join(t.seededWorkdir("ada"), name);
    rmSync(fifo, { force: true });
    execFileSync("mkfifo", [fifo]);
  };

  test("an image is served inline with its sniffed type", async () => {
    const res = await raw("pic.png");
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("image/png");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["content-security-policy"]).toBe("default-src 'none'; sandbox");
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(String(res.headers["content-disposition"])).toMatch(/^inline/);
    expect(res.headers["content-length"]).toBe(String(onDisk("pic.png").length));
    expect(res.rawPayload.equals(onDisk("pic.png"))).toBe(true);
  });

  test.each(["AGENTS.md", "page.html", "bin.dat", "big.txt"])(
    "%s downloads as an octet-stream attachment",
    async (name) => {
      const res = await raw(name);
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toBe("application/octet-stream");
      expect(String(res.headers["content-disposition"])).toMatch(/^attachment/);
      expect(res.rawPayload.equals(onDisk(name))).toBe(true);
    },
  );

  test("download=1 makes an image an attachment", async () => {
    const res = await raw("pic.png", "&download=1");
    expect(res.headers["content-type"]).toBe("application/octet-stream");
    expect(String(res.headers["content-disposition"])).toMatch(/^attachment/);
    expect(res.rawPayload.equals(onDisk("pic.png"))).toBe(true);
  });

  test("a non-ASCII name keeps its original in filename*", async () => {
    writeFileSync(path.join(t.seededWorkdir("ada"), "ü.txt"), "u\n");
    const res = await raw("ü.txt");
    expect(res.statusCode).toBe(200);
    expect(String(res.headers["content-disposition"])).toContain("filename*=UTF-8''%C3%BC.txt");
  });

  test("a FIFO is refused, not streamed", async () => {
    makeFifo("raw-pipe");
    const res = await raw("raw-pipe");
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("not_a_regular_file");
  });

  test("a folder is not a file", async () => {
    const res = await raw("notes");
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("not_a_file");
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
