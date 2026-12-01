import { execFileSync } from "node:child_process";
import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readAuthFile, UNUSABLE_LOGIN } from "./read-auth.ts";

// Synthetic values only.
const me = { uid: process.getuid?.() ?? -1 };
let root: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "read-auth-")));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const good = (over: Record<string, unknown> = {}, tokens: Record<string, unknown> = {}) =>
  JSON.stringify({
    auth_mode: "whatever",
    OPENAI_API_KEY: null,
    tokens: {
      id_token: "FAKE-ID",
      access_token: "FAKE-ACCESS",
      refresh_token: "FAKE-REFRESH",
      account_id: "acct_123",
      ...tokens,
    },
    ...over,
  });

function put(content: string | Buffer, mode = 0o600, name = "auth.json") {
  const p = path.join(root, name);
  writeFileSync(p, content);
  chmodSync(p, mode);
  return p;
}

describe("readAuthFile", () => {
  it("returns the account id and the bytes unchanged", async () => {
    const text = good();
    const r = await readAuthFile(put(text), me);
    expect(r).toEqual({ ok: true, accountId: "acct_123", bytes: Buffer.from(text) });
  });

  it("accepts an account id that is only dots and letters inside", async () => {
    const r = await readAuthFile(put(good({}, { account_id: "a.b-c_D" })), me);
    expect(r.ok).toBe(true);
  });

  it("rejects a final symlink", async () => {
    const real = put(good(), 0o600, "real.json");
    const link = path.join(root, "auth.json");
    symlinkSync(real, link);
    expect(await readAuthFile(link, me)).toEqual({ ok: false });
  });

  it("rejects a symlinked directory component", async () => {
    mkdirSync(path.join(root, "real"));
    writeFileSync(path.join(root, "real", "auth.json"), good(), { mode: 0o600 });
    symlinkSync(path.join(root, "real"), path.join(root, "link"));
    expect(await readAuthFile(path.join(root, "link", "auth.json"), me)).toEqual({ ok: false });
  });

  it("rejects a missing file and a directory", async () => {
    expect(await readAuthFile(path.join(root, "nope.json"), me)).toEqual({ ok: false });
    mkdirSync(path.join(root, "d"));
    expect(await readAuthFile(path.join(root, "d"), me)).toEqual({ ok: false });
  });

  it.each([
    ["mode 0640", () => put(good(), 0o640)],
    ["mode 0400", () => put(good(), 0o400)],
    ["mode 0644", () => put(good(), 0o644)],
    ["too large", () => put(Buffer.alloc(65537, "a"))],
    ["not JSON", () => put("not json")],
    ["no account_id", () => put(good({}, { account_id: undefined }))],
    ["no tokens", () => put(JSON.stringify({ OPENAI_API_KEY: null }))],
    [
      "no token",
      () =>
        put(good({}, { id_token: undefined, access_token: undefined, refresh_token: undefined })),
    ],
    ["api key set", () => put(good({ OPENAI_API_KEY: "FAKE-KEY" }))],
    ["account_id ../x", () => put(good({}, { account_id: "../x" }))],
    ["account_id a/b", () => put(good({}, { account_id: "a/b" }))],
    ["account_id ..", () => put(good({}, { account_id: ".." }))],
    ["account_id .", () => put(good({}, { account_id: "." }))],
    ["account_id too long", () => put(good({}, { account_id: "a".repeat(129) }))],
  ])("rejects %s", async (_n, make) => {
    expect(await readAuthFile(make(), me)).toEqual({ ok: false });
  });

  it("rejects a FIFO without hanging", async () => {
    const p = path.join(root, "auth.json");
    execFileSync("mkfifo", [p]);
    expect(await readAuthFile(p, me)).toEqual({ ok: false });
  });

  it("rejects a hard-linked file", async () => {
    const real = put(good(), 0o600, "real.json");
    const p = path.join(root, "auth.json");
    linkSync(real, p);
    expect(await readAuthFile(p, me)).toEqual({ ok: false });
  });

  it("rejects a file owned by another uid", async () => {
    expect(await readAuthFile(put(good()), { uid: me.uid + 1 })).toEqual({ ok: false });
  });

  it("never throws, and nothing it returns carries the content", async () => {
    const p = put("FAKE-SECRET-CONTENT");
    const r = await readAuthFile(p, me);
    expect(r).toEqual({ ok: false });
    expect(JSON.stringify(r)).not.toContain("FAKE-SECRET");
    expect(UNUSABLE_LOGIN).not.toContain("FAKE-SECRET");
  });
});
