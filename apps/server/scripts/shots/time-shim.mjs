// Test-only Node preload for `pnpm shots` (never loaded by `pnpm start`, the Dockerfile or any production path).
// Loaded as `node --import time-shim.mjs dist/index.js` by the shots runner only, so child processes (fake agents) don't inherit it.
//
// It makes the server's clock run SHOTS_TIME_SCALE times faster than real time, starting at SHOTS_TIME_EPOCH (ms),
// and shortens every timer of 5 s or more by the same factor. A 5-minute code expiry then happens after 5 s of wall
// time and the server's Date.now() agrees (it has moved 5 minutes). Short timers (I/O, retries) are left alone.
// It also answers the credential checks to OpenAI/Anthropic itself (200), so nothing real is called.
// The runner reads SHOTS_CLOCK_FILE to learn the current virtual time, so the browser can be set to match.
import { writeFileSync } from "node:fs";

const scale = Number(process.env.SHOTS_TIME_SCALE ?? "1");
const epoch = Number(process.env.SHOTS_TIME_EPOCH ?? Date.now());
const file = process.env.SHOTS_CLOCK_FILE;
const MIN_SCALED_MS = 5000;
if (!(scale >= 1)) throw new Error("SHOTS_TIME_SCALE must be a number >= 1");

const realNow = Date.now.bind(Date);
const realStart = realNow();
const virtualNow = () => epoch + (realNow() - realStart) * scale;
if (file) writeFileSync(file, JSON.stringify({ realStart, epoch, scale }));

const RealDate = Date;
class ShotsDate extends RealDate {
  constructor(...args) {
    if (args.length === 0) super(Math.floor(virtualNow()));
    else super(...args);
  }
  static now() {
    return Math.floor(virtualNow());
  }
}
globalThis.Date = ShotsDate;

const shorten = (ms) => {
  const n = Number(ms);
  return n >= MIN_SCALED_MS ? n / scale : ms;
};
const wrap = (name) => {
  const real = globalThis[name];
  globalThis[name] = (fn, ms, ...rest) => real(fn, shorten(ms), ...rest);
};
wrap("setTimeout");
wrap("setInterval");

// No real provider is ever called: credential checks against these hosts answer 200 with an empty body.
const FAKE_HOSTS = new Set(["api.openai.com", "api.anthropic.com"]);
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (FAKE_HOSTS.has(url.hostname)) {
    return Promise.resolve(
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  }
  return realFetch(input, init);
};
