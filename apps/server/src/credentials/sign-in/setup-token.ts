// biome-ignore-all lint/suspicious/noControlCharactersInRegex: matching terminal escape codes is the point
// Spec §5.3. Pure parsers for the `claude setup-token` terminal screen, and the runner that drives them. Nothing here
// throws CLI text, logs or echoes input: the buffer can hold the sign-in URL, the code and the minted token.
import type { PtyRun } from "./host-pty.ts";

export const AUTH_URLS = [
  "https://claude.ai/oauth/authorize",
  "https://claude.com/cai/oauth/authorize",
] as const;
export const TOKEN_BEFORE = "Your OAuth token (valid for 1 year):";
export const TOKEN_AFTER = "Store this token securely. You won't be able to see it again.";

const PREAMBLE = /the url below to sign in/i;
const URL_START = /^https:\/\/claude\.(?:ai|com)\//;
const URL_LINE = /^[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+$/;
const PROMPT_LINE = /^Paste code here if prompted[>* ]*$/;
const COPY_HINT = /^Hold Shift while selecting/i;
const TOKEN_LINE = /^[A-Za-z0-9_-]+$/;
const TOKEN = /^sk-ant-oat01-[A-Za-z0-9_-]{20,}$/;

const OPAQUE_ID = /^[A-Za-z0-9_-]{16,256}$/;

const URL_WINDOW = 512;
const MAX_URL_CHARS = 2048;

/** Terminal escape codes out, plain text in. Ink lays words out by column, so cursor moves become one space. */
export function stripTerminal(text: string): string {
  return text
    .replace(
      /\x1b\]8;[^;\x1b\x07]*;([^\x1b\x07]*)(?:\x1b\\|\x07)[\s\S]*?\x1b\]8;[^;\x1b\x07]*;(?:\x1b\\|\x07)/g,
      "$1",
    )
    .replace(/\x1b\][^\x1b\x07]*(?:\x1b\\|\x07)/g, "")
    .replace(/\x1b\[[0-9;]*[GC]/g, " ")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\r\n|\r/g, "\n");
}

/** Fail closed: no `#`, no `sk-ant-`, the exact origin and path, then one opaque id and nothing else. */
function validUrl(url: string): boolean {
  if (url.length > MAX_URL_CHARS || url.toLowerCase().includes("sk-ant-") || url.includes("#"))
    return false;
  const base = AUTH_URLS.find((u) => url.startsWith(`${u}?`));
  // Claude Code 2.1.331+ prints a short link: the exact origin and path plus one opaque id, no query keys.
  return base !== undefined && OPAQUE_ID.test(url.slice(base.length + 1));
}

export function parsePrompt(buf: string): { url: string } | null {
  const lines = stripTerminal(buf)
    .split("\n")
    .map((l) => l.trim());
  const pre = lines.findIndex((l) => PREAMBLE.test(l));
  if (pre < 0) return null;
  let offset = 0;
  let start = -1;
  for (let i = pre + 1; i < lines.length && offset <= URL_WINDOW; i++) {
    if (URL_START.test(lines[i]!)) {
      start = i;
      break;
    }
    offset += lines[i]!.length + 1;
  }
  if (start < 0) return null;

  // The link is one line: the CLI runs in a 200-column window and the short link is far narrower.
  const url = lines[start]!;
  if (!URL_LINE.test(url) || !validUrl(url)) return null;
  const end = start + 1;

  for (let i = end; i < lines.length; i++) {
    const line = lines[i]!;
    if (line === "" || line === url || COPY_HINT.test(line)) continue;
    return PROMPT_LINE.test(line) ? { url } : null;
  }
  return null;
}

export function parseToken(buf: string): string | null {
  const lines = stripTerminal(buf)
    .split("\n")
    .map((l) => l.trim());
  const before = lines.flatMap((l, i) => (l === TOKEN_BEFORE ? [i] : []));
  const after = lines.flatMap((l, i) => (l === TOKEN_AFTER ? [i] : []));
  if (before.length !== 1 || after.length !== 1 || before[0]! >= after[0]!) return null;
  const body = lines.slice(before[0]! + 1, after[0]!).filter((l) => l !== "");
  if (!body.every((l) => TOKEN_LINE.test(l))) return null;
  const token = body.join("");
  return TOKEN.test(token) ? token : null;
}

export function hasOAuthError(buf: string): boolean {
  return /OAuth\s+error\s*:/.test(stripTerminal(buf));
}

export type RunFailure = "start_failed" | "code_rejected" | "exchange_failed" | "aborted";

/** Carries only the fixed reason, never CLI text. */
export class RunFailed extends Error {
  constructor(readonly reason: RunFailure) {
    super(reason);
  }
}

export interface SetupTokenRun {
  readonly prompt: Promise<{ url: string }>;
  submit(code: string): Promise<string>;
  abort(): void;
}

const BUFFER_CAP = 64 * 1024;

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  promise.catch(() => {}); // a rejection nobody awaits is not an unhandled rejection
  return { promise, resolve, reject };
}

export function runSetupToken(
  pty: PtyRun,
  o: {
    settleMs?: number;
    startMs?: number;
    exchangeMs?: number;
    setTimer?: typeof setTimeout;
  } = {},
): SetupTokenRun {
  const { settleMs = 150, startMs = 30_000, exchangeMs = 60_000, setTimer = setTimeout } = o;
  type State = "starting" | "awaiting_code" | "settling" | "exchanging" | "done";
  let state: State = "starting";
  let failure: RunFailure | null = null;
  let buf = "";
  const timers: ReturnType<typeof setTimeout>[] = [];
  const prompt = deferred<{ url: string }>();
  const token = deferred<string>();
  let submitted = false;

  const clearTimers = () => {
    for (const t of timers.splice(0)) clearTimeout(t);
  };
  const finish = (reason: RunFailure | null, value?: string) => {
    if (state === "done") return;
    const was = state;
    state = "done";
    failure = reason;
    buf = "";
    clearTimers();
    pty.kill();
    if (reason === null) token.resolve(value as string);
    else if (was === "starting") prompt.reject(new RunFailed(reason));
    else token.reject(new RunFailed(reason));
  };
  // A failure maps by the state it happens in: before the prompt it is start_failed, after it exchange_failed.
  const fail = (reason: RunFailure) =>
    finish(reason === "exchange_failed" && state === "starting" ? "start_failed" : reason);

  timers.push(setTimer(() => fail("exchange_failed"), startMs));

  pty.onData((chunk) => {
    if (state === "starting") {
      buf = (buf + chunk).slice(-BUFFER_CAP);
      const found = parsePrompt(buf);
      if (!found) return;
      buf = "";
      state = "awaiting_code";
      clearTimers();
      prompt.resolve(found);
    } else if (state === "exchanging") {
      buf = (buf + chunk).slice(-BUFFER_CAP);
      const t = parseToken(buf);
      if (t) return finish(null, t);
      if (hasOAuthError(buf)) return finish("code_rejected");
      // Anything but a token that parses strictly between the anchors ends the attempt (Q12).
      if (stripTerminal(buf).includes(TOKEN_AFTER)) finish("exchange_failed");
    }
  });
  void pty.exit.then(() => fail("exchange_failed"));

  return {
    prompt: prompt.promise,
    submit(code) {
      if (state !== "awaiting_code" || submitted)
        return Promise.reject(new RunFailed(failure ?? "exchange_failed"));
      submitted = true;
      state = "settling";
      pty.write(code);
      timers.push(
        setTimer(() => {
          if (state !== "settling") return;
          pty.write("\r");
          state = "exchanging";
          timers.push(setTimer(() => fail("exchange_failed"), exchangeMs));
        }, settleMs),
      );
      return token.promise;
    },
    abort() {
      finish("aborted");
    },
  };
}
