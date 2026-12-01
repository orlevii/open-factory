import { expect, test } from "vitest";
import { toArgv, toLine } from "./forbidden-line";

const CASES: string[][] = [
  ["git", "push", "--force"],
  ["sh", "-c", "rm -rf /"],
  ["a b"],
  ["a", "b"],
  ["echo", ""],
  ["say", 'he said "hi"'],
  ["it's"],
  ["back\\slash", "tab\there"],
  ["", ""],
  ["--flag=a b", "'quoted'", '"dq"'],
  ["multi\nline"],
];

test("a line reads back as the entry it was made from, for spaced, quoted and empty tokens", () => {
  for (const argv of CASES) expect(toArgv(toLine(argv))).toEqual(argv);
});

test("a plain entry is shown bare and a spaced token is quoted", () => {
  expect(toLine(["git", "push", "--force"])).toBe("git push --force");
  expect(toLine(["sh", "-c", "rm -rf /"])).toBe('sh -c "rm -rf /"');
  expect(toLine(["echo", ""])).toBe('echo ""');
});

test("typed lines: runs of whitespace separate, double quotes take JSON escapes, single quotes are literal", () => {
  expect(toArgv("  git   push ")).toEqual(["git", "push"]);
  expect(toArgv('sh -c "rm -rf /"')).toEqual(["sh", "-c", "rm -rf /"]);
  expect(toArgv("sh -c 'rm -rf /'")).toEqual(["sh", "-c", "rm -rf /"]);
  expect(toArgv("echo 'a\\nb'")).toEqual(["echo", "a\\nb"]);
  expect(toArgv('echo "a\\tb"')).toEqual(["echo", "a\tb"]);
  expect(toArgv("echo ''")).toEqual(["echo", ""]);
  expect(toArgv("")).toEqual([]);
});

test("an unterminated quote is an error, not a guess", () => {
  expect(toArgv('sh -c "rm -rf /')).toEqual({ error: expect.stringMatching(/quote/i) });
  expect(toArgv("sh -c 'rm")).toEqual({ error: expect.stringMatching(/quote/i) });
  expect(toArgv('echo "a\\"')).toEqual({ error: expect.stringMatching(/quote/i) });
});
