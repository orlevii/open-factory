import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { deliverCodexAccount, deliverCodexKey, releaseCodexKey } from "./credential.ts";

let state: string;
beforeEach(() => {
  state = mkdtempSync(path.join(tmpdir(), "bwn-codex-cred-"));
});
afterEach(() => rmSync(state, { recursive: true, force: true }));

/** `<BROWNIE_HOME>/state`, the Brownie home inside the test's own folder. */
const st = () => path.join(state, "fh", "state");
const file = () => path.join(st(), "workspaces", "r1", "keys", "r1.json");
const deliver = (key: string) =>
  deliverCodexKey({
    stateDir: st(),
    ownerRef: "r1",
    ref: "r1",
    workdir: "/ws",
    codexHome: "/ws/.codex-home",
    key,
  });

test("delivery writes exactly the apikey json at mode 0600 and names the bind mount, with no env", () => {
  const d = deliver("sk-test-FAKE-1");
  expect(readFileSync(file(), "utf8")).toBe(
    '{"auth_mode":"apikey","OPENAI_API_KEY":"sk-test-FAKE-1"}',
  );
  expect(statSync(file()).mode & 0o777).toBe(0o600);
  expect(d.env).toEqual({});
  expect(d.files).toEqual([
    {
      hostPath: path.dirname(file()),
      mountTarget: "/ws/.bwn-keys",
      readOnly: true,
      keys: { file: "r1.json", link: "/ws/.codex-home/auth.json" },
    },
  ]);
});

test("a second delivery keeps the same inode and holds only the new key", () => {
  deliver("sk-test-FAKE-1");
  const ino = statSync(file()).ino;
  deliver("sk-test-FAKE-22222");
  expect(statSync(file()).ino).toBe(ino);
  const text = readFileSync(file(), "utf8");
  expect(text).toBe('{"auth_mode":"apikey","OPENAI_API_KEY":"sk-test-FAKE-22222"}');
  expect(text).not.toContain('FAKE-1"');
});

test("a delivery repairs a loose mode on an existing file", () => {
  deliver("sk-test-FAKE-1");
  chmodSync(file(), 0o644);
  deliver("sk-test-FAKE-1");
  expect(statSync(file()).mode & 0o777).toBe(0o600);
});

test("a symlink where the key file belongs is refused, and its target is not written", () => {
  deliver("sk-test-FAKE-1");
  rmSync(file());
  const victim = path.join(state, "victim");
  writeFileSync(victim, "keep");
  symlinkSync(victim, file());
  expect(() => deliver("sk-test-FAKE-1")).toThrow();
  expect(readFileSync(victim, "utf8")).toBe("keep");
});

test("a FIFO or a directory where the key file belongs is refused without blocking or writing", () => {
  mkdirSync(path.dirname(file()), { recursive: true });
  execFileSync("mkfifo", [file()]);
  expect(() => deliver("sk-test-FAKE-1")).toThrow(); // ENXIO: no reader, and it never blocks
  rmSync(file());
  mkdirSync(file());
  expect(() => deliver("sk-test-FAKE-1")).toThrow();
});

test("release(stop) empties the file in place; release(remove) deletes it; both are idempotent", async () => {
  deliver("sk-test-FAKE-1");
  const ino = statSync(file()).ino;
  await releaseCodexKey(st(), "r1", "r1", "stop");
  expect(statSync(file()).size).toBe(0);
  expect(statSync(file()).ino).toBe(ino);
  await releaseCodexKey(st(), "r1", "r1", "stop");
  await releaseCodexKey(st(), "r1", "r1", "remove");
  expect(existsSync(file())).toBe(false);
  await releaseCodexKey(st(), "r1", "r1", "remove");
  await releaseCodexKey(st(), "never", "never", "stop");
});

test("a ref that is not one path segment is refused", () => {
  expect(() =>
    deliverCodexKey({
      stateDir: st(),
      ownerRef: "r1",
      ref: "../x",
      workdir: "/w",
      codexHome: "/h",
      key: "sk-test-FAKE",
    }),
  ).toThrow();
  expect(() =>
    deliverCodexKey({
      stateDir: st(),
      ownerRef: "../x",
      ref: "r1",
      workdir: "/w",
      codexHome: "/h",
      key: "sk-test-FAKE",
    }),
  ).toThrow();
});

test("two processes of one workspace: one mount, a file each, and a release touches only its own", async () => {
  const session = deliverCodexKey({
    stateDir: st(),
    ownerRef: "r1",
    ref: "r2",
    workdir: "/ws",
    codexHome: "/ws/.codex-home-r2",
    key: "sk-test-FAKE-2",
  });
  const owner = deliver("sk-test-FAKE-1");
  const sibling = path.join(path.dirname(file()), "r2.json");
  expect(session.files.map(({ keys, ...m }) => m)).toEqual(owner.files.map(({ keys, ...m }) => m));
  expect(session.files[0]?.keys).toEqual({ file: "r2.json", link: "/ws/.codex-home-r2/auth.json" });
  expect(statSync(sibling).mode & 0o777).toBe(0o600);
  // Each process's CODEX_HOME in the owner's workspace holds a file Codex left in place of its link.
  const ws = path.join(state, "fh", "agents", "r1", "workspace");
  for (const home of [".codex-home", ".codex-home-r2"]) {
    mkdirSync(path.join(ws, home), { recursive: true });
    writeFileSync(path.join(ws, home, "auth.json"), `left-${home}`);
  }
  await releaseCodexKey(st(), "r1", "r2", "stop");
  expect(readFileSync(sibling, "utf8")).toBe("");
  expect(readFileSync(path.join(ws, ".codex-home-r2", "auth.json"), "utf8")).toBe("");
  expect(readFileSync(file(), "utf8")).toContain("sk-test-FAKE-1");
  expect(readFileSync(path.join(ws, ".codex-home", "auth.json"), "utf8")).toBe("left-.codex-home");
  await releaseCodexKey(st(), "r1", "r1", "remove");
  expect(existsSync(file())).toBe(false);
  expect(existsSync(sibling)).toBe(true);
});

test("release also takes back a key file an earlier version left at state/agents/<ref>/codex-auth.json", async () => {
  const legacy = path.join(st(), "agents", "r1", "codex-auth.json");
  mkdirSync(path.dirname(legacy), { recursive: true });
  writeFileSync(legacy, '{"OPENAI_API_KEY":"sk-test-FAKE-old"}');
  await releaseCodexKey(st(), "r1", "r1", "stop");
  expect(readFileSync(legacy, "utf8")).toBe("");
  await releaseCodexKey(st(), "r1", "r1", "remove");
  expect(existsSync(legacy)).toBe(false);
});

test("a link in place of the keys folder is refused, and nothing is written through it", () => {
  const victim = path.join(state, "victim");
  mkdirSync(victim);
  mkdirSync(path.join(st(), "workspaces", "r1"), { recursive: true });
  symlinkSync(victim, path.dirname(file()));
  expect(() => deliver("sk-test-FAKE-1")).toThrow();
  expect(existsSync(path.join(victim, "r1.json"))).toBe(false);
});

test("release empties a regular auth.json in the workspace (Codex replaced the link), leaves a link alone, for stop and remove", async () => {
  // The workspace sits at <brownieHome>/agents/<ref>/workspace, the state dir at <brownieHome>/state.
  const brownieHome = path.join(state, "fh");
  const stateDir = path.join(brownieHome, "state");
  mkdirSync(path.join(stateDir, "agents", "r1"), { recursive: true });
  const ws = path.join(brownieHome, "agents", "r1", "workspace", ".codex-home");
  mkdirSync(ws, { recursive: true });
  for (const how of ["stop", "remove"] as const) {
    writeFileSync(path.join(ws, "auth.json"), '{"OPENAI_API_KEY":"sk-leaked"}');
    await releaseCodexKey(stateDir, "r1", "r1", how);
    expect(readFileSync(path.join(ws, "auth.json"), "utf8")).toBe("");
  }
  rmSync(path.join(ws, "auth.json"));
  const key = path.join(stateDir, "workspaces", "r1", "keys", "r1.json");
  mkdirSync(path.dirname(key), { recursive: true });
  writeFileSync(key, "keep-until-release");
  symlinkSync(key, path.join(ws, "auth.json"));
  await releaseCodexKey(stateDir, "r1", "r1", "stop");
  expect(readFileSync(key, "utf8")).toBe("");
});

test("release never follows a symlinked .codex-home or workspace into another directory", async () => {
  const brownieHome = path.join(state, "fh");
  const stateDir = path.join(brownieHome, "state");
  mkdirSync(path.join(stateDir, "agents", "r1"), { recursive: true });
  const victim = path.join(state, "victim");
  mkdirSync(victim, { recursive: true });
  writeFileSync(path.join(victim, "auth.json"), "sk-test-FAKE");
  const wsDir = path.join(brownieHome, "agents", "r1", "workspace");
  mkdirSync(wsDir, { recursive: true });
  symlinkSync(victim, path.join(wsDir, ".codex-home"));
  await releaseCodexKey(stateDir, "r1", "r1", "stop");
  expect(readFileSync(path.join(victim, "auth.json"), "utf8")).toBe("sk-test-FAKE");
  // The workspace itself a link to a directory that holds a real .codex-home.
  rmSync(wsDir, { recursive: true });
  const other = path.join(state, "other");
  mkdirSync(path.join(other, ".codex-home"), { recursive: true });
  writeFileSync(path.join(other, ".codex-home", "auth.json"), "sk-test-FAKE");
  symlinkSync(other, wsDir);
  await releaseCodexKey(stateDir, "r1", "r1", "remove");
  expect(readFileSync(path.join(other, ".codex-home", "auth.json"), "utf8")).toBe("sk-test-FAKE");
});

/** An account file under `<brownieHome>/state/credentials/codex/<id>/auth.json`, the state dir at `<brownieHome>/state`. */
function accountFixture(id = "acct-1") {
  const brownieHome = path.join(state, "fh");
  const stateDir = path.join(brownieHome, "state");
  const account = path.join(stateDir, "credentials", "codex", id, "auth.json");
  mkdirSync(path.dirname(account), { recursive: true });
  writeFileSync(account, '{"tokens":{"account_id":"acct-1"}}');
  return { brownieHome, stateDir, account };
}

test("a chatgpt credential mounts its one account file read-write onto the agent's auth.json", () => {
  const { stateDir, account } = accountFixture();
  const d = deliverCodexAccount({
    stateDir,
    codexHome: "/ws/.codex-home",
    accountKey: "acct-1",
  });
  expect(d.env).toEqual({});
  expect(d.unset).toContain("OPENAI_API_KEY");
  expect(d.files).toEqual([
    {
      hostPath: account,
      mountTarget: "/ws/.codex-home/auth.json",
      readOnly: false,
      account: true,
    },
  ]);
  expect(existsSync(path.join(stateDir, "agents"))).toBe(false);
});

test("a chatgpt delivery whose account file is missing fails with the fixed message and the credentials fix, no id", () => {
  const stateDir = path.join(state, "fh", "state");
  mkdirSync(stateDir, { recursive: true });
  let err: unknown;
  try {
    deliverCodexAccount({ stateDir, codexHome: "/ws/.codex-home", accountKey: "acct-secret-id" });
  } catch (e) {
    err = e;
  }
  expect(err).toBeInstanceOf(Error);
  expect((err as Error).message).toBe(
    "The ChatGPT sign-in for this credential is missing. Sign in again.",
  );
  expect((err as { fix?: string }).fix).toBe("credentials");
  expect((err as Error).message).not.toContain("acct-secret-id");
});

test("release leaves the shared account file untouched when the workspace auth.json links to it (local runtime), for stop and remove", async () => {
  const { brownieHome, stateDir, account } = accountFixture();
  const ws = path.join(brownieHome, "agents", "r1", "workspace", ".codex-home");
  mkdirSync(ws, { recursive: true });
  symlinkSync(account, path.join(ws, "auth.json"));
  const before = readFileSync(account);
  const ino = statSync(account).ino;
  for (const how of ["stop", "remove"] as const) {
    await releaseCodexKey(stateDir, "r1", "r1", how);
    expect(readFileSync(account).equals(before)).toBe(true);
    expect(statSync(account).size).toBeGreaterThan(0);
    expect(statSync(account).ino).toBe(ino);
  }
});

test("a chatgpt delivery refuses an account key that is not a path segment", () => {
  expect(() =>
    deliverCodexAccount({ stateDir: state, codexHome: "/ws/.codex-home", accountKey: "../x" }),
  ).toThrow();
});
