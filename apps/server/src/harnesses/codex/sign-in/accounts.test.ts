import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { ChatgptAccounts } from "./accounts.ts";

let home: string;
let accounts: ChatgptAccounts;
beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "accounts-"));
  accounts = new ChatgptAccounts({ factoryHome: home });
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

test("the path is state/credentials/codex/<id>/auth.json", () => {
  expect(accounts.pathOf("acct-1")).toBe(
    path.join(home, "state", "credentials", "codex", "acct-1", "auth.json"),
  );
});

test("a first save makes a 0700 dir and a 0600 file and leaves no temp file", async () => {
  await accounts.save("a", Buffer.from("one"));
  const file = accounts.pathOf("a");
  expect(statSync(path.dirname(file)).mode & 0o777).toBe(0o700);
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(readdirSync(path.dirname(file))).toEqual(["auth.json"]);
});

test("a later save keeps the inode and leaves no tail", async () => {
  await accounts.save("a", Buffer.from("a long first value"));
  const ino = statSync(accounts.pathOf("a")).ino;
  await accounts.save("a", Buffer.from("short"));
  expect(statSync(accounts.pathOf("a")).ino).toBe(ino);
  expect(readFileSync(accounts.pathOf("a"), "utf8")).toBe("short");
});

test("account ids that could leave the folder are refused and create nothing", async () => {
  for (const id of ["..", ".", "a/b", "../x", "", "a".repeat(129)]) {
    await expect(accounts.save(id, Buffer.from("x"))).rejects.toThrow();
    expect(() => accounts.pathOf(id)).toThrow();
  }
  expect(() => readdirSync(path.join(home, "state"))).toThrow();
});

test("a symlinked auth.json is refused, not written through", async () => {
  await accounts.save("a", Buffer.from("x"));
  const file = accounts.pathOf("a");
  const other = path.join(home, "other");
  rmSync(file);
  symlinkSync(other, file);
  await expect(accounts.save("a", Buffer.from("y"))).rejects.toThrow();
});

test("remove deletes the folder and is quiet when it is gone", async () => {
  await accounts.save("a", Buffer.from("x"));
  await accounts.remove("a");
  await accounts.remove("a");
  expect(readdirSync(path.join(home, "state", "credentials", "codex"))).toEqual([]);
});

test("a store failure's message carries neither the account id nor the path", async () => {
  const id = "secret-acct-id";
  await accounts.save(id, Buffer.from("x"));
  const file = accounts.pathOf(id);
  rmSync(file);
  symlinkSync(path.join(home, "other"), file);
  const err = await accounts.save(id, Buffer.from("y")).catch((e: Error) => e);
  expect(err).toBeInstanceOf(Error);
  const e = err as Error;
  expect(e.message).not.toContain(id);
  expect(e.message).not.toContain(home);
  expect(e.cause).toBeUndefined();
});

test("a symlinked account dir is refused", async () => {
  await accounts.save("a", Buffer.from("x"));
  const dir = path.dirname(accounts.pathOf("a"));
  rmSync(dir, { recursive: true });
  symlinkSync(home, dir);
  await expect(accounts.save("a", Buffer.from("y"))).rejects.toThrow("Could not store");
});

test("an existing dir is tightened to 0700", async () => {
  await accounts.save("a", Buffer.from("x"));
  chmodSync(path.dirname(accounts.pathOf("a")), 0o755);
  await accounts.save("a", Buffer.from("y"));
  expect(statSync(path.dirname(accounts.pathOf("a"))).mode & 0o777).toBe(0o700);
});
