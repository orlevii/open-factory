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
  state = mkdtempSync(path.join(tmpdir(), "of-codex-cred-"));
});
afterEach(() => rmSync(state, { recursive: true, force: true }));

const file = () => path.join(state, "agents", "r1", "codex-auth.json");
const deliver = (key: string) =>
  deliverCodexKey({ stateDir: state, ref: "r1", codexHome: "/ws/.codex-home", key });

test("delivery writes exactly the apikey json at mode 0600 and names the bind mount, with no env", () => {
  const d = deliver("sk-test-FAKE-1");
  expect(readFileSync(file(), "utf8")).toBe(
    '{"auth_mode":"apikey","OPENAI_API_KEY":"sk-test-FAKE-1"}',
  );
  expect(statSync(file()).mode & 0o777).toBe(0o600);
  expect(d.env).toEqual({});
  expect(d.files).toEqual([
    { hostPath: file(), mountTarget: "/ws/.codex-home/auth.json", readOnly: true },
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
  await releaseCodexKey(state, "r1", "stop");
  expect(statSync(file()).size).toBe(0);
  expect(statSync(file()).ino).toBe(ino);
  await releaseCodexKey(state, "r1", "stop");
  await releaseCodexKey(state, "r1", "remove");
  expect(existsSync(file())).toBe(false);
  await releaseCodexKey(state, "r1", "remove");
  await releaseCodexKey(state, "never", "stop");
});

test("a ref that is not one path segment is refused", () => {
  expect(() =>
    deliverCodexKey({ stateDir: state, ref: "../x", codexHome: "/h", key: "sk-test-FAKE" }),
  ).toThrow();
});

test("release empties a regular auth.json in the workspace (Codex replaced the link), leaves a link alone, for stop and remove", async () => {
  // The workspace sits at <factoryHome>/agents/<ref>/workspace, the state dir at <factoryHome>/state.
  const factoryHome = path.join(state, "fh");
  const stateDir = path.join(factoryHome, "state");
  mkdirSync(path.join(stateDir, "agents", "r1"), { recursive: true });
  const ws = path.join(factoryHome, "agents", "r1", "workspace", ".codex-home");
  mkdirSync(ws, { recursive: true });
  for (const how of ["stop", "remove"] as const) {
    writeFileSync(path.join(ws, "auth.json"), '{"OPENAI_API_KEY":"sk-leaked"}');
    await releaseCodexKey(stateDir, "r1", how);
    expect(readFileSync(path.join(ws, "auth.json"), "utf8")).toBe("");
  }
  rmSync(path.join(ws, "auth.json"));
  writeFileSync(path.join(stateDir, "agents", "r1", "codex-auth.json"), "keep-until-release");
  symlinkSync(path.join(stateDir, "agents", "r1", "codex-auth.json"), path.join(ws, "auth.json"));
  await releaseCodexKey(stateDir, "r1", "stop");
  expect(readFileSync(path.join(stateDir, "agents", "r1", "codex-auth.json"), "utf8")).toBe("");
});

test("release never follows a symlinked .codex-home or workspace into another directory", async () => {
  const factoryHome = path.join(state, "fh");
  const stateDir = path.join(factoryHome, "state");
  mkdirSync(path.join(stateDir, "agents", "r1"), { recursive: true });
  const victim = path.join(state, "victim");
  mkdirSync(victim, { recursive: true });
  writeFileSync(path.join(victim, "auth.json"), "sk-test-FAKE");
  const wsDir = path.join(factoryHome, "agents", "r1", "workspace");
  mkdirSync(wsDir, { recursive: true });
  symlinkSync(victim, path.join(wsDir, ".codex-home"));
  await releaseCodexKey(stateDir, "r1", "stop");
  expect(readFileSync(path.join(victim, "auth.json"), "utf8")).toBe("sk-test-FAKE");
  // The workspace itself a link to a directory that holds a real .codex-home.
  rmSync(wsDir, { recursive: true });
  const other = path.join(state, "other");
  mkdirSync(path.join(other, ".codex-home"), { recursive: true });
  writeFileSync(path.join(other, ".codex-home", "auth.json"), "sk-test-FAKE");
  symlinkSync(other, wsDir);
  await releaseCodexKey(stateDir, "r1", "remove");
  expect(readFileSync(path.join(other, ".codex-home", "auth.json"), "utf8")).toBe("sk-test-FAKE");
});

test("a chatgpt credential mounts its one account file read-write onto the agent's auth.json", () => {
  const d = deliverCodexAccount({
    stateDir: state,
    codexHome: "/ws/.codex-home",
    accountKey: "acct-1",
  });
  expect(d.env).toEqual({});
  expect(d.unset).toContain("OPENAI_API_KEY");
  expect(d.files).toEqual([
    {
      hostPath: path.join(state, "..", "state", "credentials", "codex", "acct-1", "auth.json"),
      mountTarget: "/ws/.codex-home/auth.json",
      readOnly: false,
      account: true,
    },
  ]);
  expect(existsSync(path.join(state, "agents"))).toBe(false);
});

test("a chatgpt delivery refuses an account key that is not a path segment", () => {
  expect(() =>
    deliverCodexAccount({ stateDir: state, codexHome: "/ws/.codex-home", accountKey: "../x" }),
  ).toThrow();
});
