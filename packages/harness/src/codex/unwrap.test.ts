import { expect, test } from "vitest";
import { unwrapShell } from "./unwrap.ts";

test.each([
  ["/usr/bin/zsh -lc 'echo spike-ok && ls -a'", "echo spike-ok && ls -a"],
  ["/bin/bash -lc 'sleep 25'", "sleep 25"],
  ["/bin/sh -lc 'ls'", "ls"],
  ["/bin/bash -lc 'printf \"a\\nb\"\nexit 3'", 'printf "a\\nb"\nexit 3'],
])("the exact wrapper is taken off: %j", (wrapped, inner) => {
  expect(unwrapShell(wrapped)).toBe(inner);
});

test.each([
  // an inner quote (escaped the shell way) is not the exact wrapper
  "/bin/bash -lc 'echo '\\''hi'\\'''",
  "bash -lc 'ls'",
  "/bin/fish -lc 'ls'",
  "/bin/bash -c 'ls'",
  "/bin/bash -lc 'ls' && rm x",
  "/bin/bash -lc ls",
  "echo hello",
  "",
])("anything else is returned as is: %j", (command) => {
  expect(unwrapShell(command)).toBe(command);
});
