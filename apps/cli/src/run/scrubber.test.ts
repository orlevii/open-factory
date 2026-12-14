import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { buildPatterns, type Pattern } from "./patterns.ts";
import { Scrubber } from "./scrubber.ts";

const V = "synthetic-gh-0123456789";
const { patterns: GH } = buildPatterns([{ name: "GH_TOKEN", value: V }]);

function pat(bytes: string, label: string): Pattern {
  return { bytes: Buffer.from(bytes), label: Buffer.from(label) };
}

/** Sorted longest first, as buildPatterns returns them. */
function pats(...ps: Pattern[]): Pattern[] {
  return [...ps].sort((a, b) => b.bytes.length - a.bytes.length);
}

function collect(patterns: Pattern[], opts?: { idleMs?: number }) {
  const parts: Buffer[] = [];
  const s = new Scrubber(patterns, (b) => parts.push(Buffer.from(b)), opts);
  return {
    s,
    parts,
    text: () => Buffer.concat(parts).toString("utf8"),
    bytes: () => Buffer.concat(parts),
  };
}

function run(patterns: Pattern[], chunks: (string | Buffer)[]): Buffer {
  const c = collect(patterns);
  for (const ch of chunks) c.s.push(typeof ch === "string" ? Buffer.from(ch) : ch);
  c.s.end();
  return c.bytes();
}

/** Deterministic PRNG (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("Scrubber", () => {
  test("replaces a raw value in one chunk", () => {
    expect(run(GH, [`token=${V}\n`]).toString()).toBe("token=••••GH_TOKEN\n");
  });

  test("emits everything but the held tail after each push", () => {
    const c = collect(GH);
    c.s.push(Buffer.from(`token=${V}\n`));
    expect(c.text()).toBe("token=••••GH_TOKEN\n");
    c.s.end();
  });

  test("catches a value split at every byte offset across two pushes", () => {
    const line = `token=${V}\n`;
    const buf = Buffer.from(line);
    for (let off = 1; off < buf.length; off++) {
      const out = run(GH, [buf.subarray(0, off), buf.subarray(off)]).toString();
      expect(out, `offset ${off}`).toBe("token=••••GH_TOKEN\n");
    }
  });

  test("catches every pattern variant split at every offset", () => {
    for (const p of GH) {
      const buf = Buffer.concat([Buffer.from("x="), p.bytes, Buffer.from("\n")]);
      for (let off = 1; off < buf.length; off++) {
        const out = run(GH, [buf.subarray(0, off), buf.subarray(off)]).toString();
        expect(out, `${p.bytes} @${off}`).not.toContain(p.bytes.toString());
        expect(out, `${p.bytes} @${off}`).toContain("••••GH_TOKEN");
      }
    }
  });

  test("catches a value split across three pushes", () => {
    const buf = Buffer.from(`a ${V} b`);
    for (let i = 1; i < buf.length - 1; i++) {
      for (let j = i + 1; j < buf.length; j++) {
        const out = run(GH, [buf.subarray(0, i), buf.subarray(i, j), buf.subarray(j)]).toString();
        expect(out, `${i},${j}`).toBe("a ••••GH_TOKEN b");
      }
    }
  });

  test("catches a value fed one byte at a time", () => {
    const buf = Buffer.from(`${V}${V}`);
    const chunks = [...buf].map((b) => Buffer.from([b]));
    expect(run(GH, chunks).toString()).toBe("••••GH_TOKEN••••GH_TOKEN");
  });

  test("a newline-terminated line that is not a pattern prefix is emitted immediately", () => {
    vi.useFakeTimers();
    try {
      const c = collect(GH);
      const msg = '{"jsonrpc":"2.0","id":1}\n';
      c.s.push(Buffer.from(msg));
      expect(c.text()).toBe(msg);
      c.s.push(Buffer.from("partial line, no newline"));
      expect(c.text()).toBe(`${msg}partial line, no newline`);
      expect(vi.getTimerCount()).toBe(0);
      c.s.end();
    } finally {
      vi.useRealTimers();
    }
  });

  test("longest pattern wins at a position", () => {
    const ps = pats(pat("abcdef", "<S>"), pat("abcdefgh", "<L>"));
    expect(run(ps, ["xabcdefghy"]).toString()).toBe("x<L>y");
    expect(run(ps, ["xabcdefy"]).toString()).toBe("x<S>y");
    const buf = Buffer.from("xabcdefghy");
    for (let off = 1; off < buf.length; off++) {
      expect(run(ps, [buf.subarray(0, off), buf.subarray(off)]).toString(), `${off}`).toBe("x<L>y");
    }
  });

  test("the substring case: a short pattern inside a longer one", () => {
    // "cdef" is a substring of "abcdefgh"; the long one starts first and wins whole.
    const ps = pats(pat("cdefgh", "<S>"), pat("abcdefghij", "<L>"));
    expect(run(ps, ["-abcdefghij-"]).toString()).toBe("-<L>-");
    expect(run(ps, ["-abcdefghi-"]).toString()).toBe("-ab<S>i-");
    for (const s of ["-abcdefghij-", "-abcdefghi-"]) {
      const want = run(ps, [s]).toString();
      const buf = Buffer.from(s);
      for (let off = 1; off < buf.length; off++) {
        expect(run(ps, [buf.subarray(0, off), buf.subarray(off)]).toString(), `${s}@${off}`).toBe(
          want,
        );
      }
    }
  });

  test("a complete short match is held while a longer pattern could still complete", () => {
    const ps = pats(pat("abcdef", "<S>"), pat("abcdefgh", "<L>"));
    const c = collect(ps);
    c.s.push(Buffer.from("xabcdefg"));
    expect(c.text()).toBe("x");
    c.s.push(Buffer.from("h!"));
    expect(c.text()).toBe("x<L>!");
    c.s.end();
  });

  test("a held complete short match resolves to the short label at end", () => {
    const ps = pats(pat("abcdef", "<S>"), pat("abcdefgh", "<L>"));
    const c = collect(ps);
    c.s.push(Buffer.from("xabcdefg"));
    c.s.end();
    expect(c.text()).toBe("x<S>g");
  });

  test("with no patterns it is a pass-through", () => {
    const c = collect([]);
    const b = Buffer.from([0, 1, 2, 255, 10]);
    c.s.push(b);
    expect(c.bytes().equals(b)).toBe(true);
    c.s.end();
  });

  test("binary passthrough: random bytes without patterns come out byte-identical", () => {
    const r = rng(42);
    const data = Buffer.alloc(256 * 1024);
    for (let i = 0; i < data.length; i++) data[i] = Math.floor(r() * 256);
    const chunks: Buffer[] = [];
    for (let i = 0; i < data.length; ) {
      const n = 1 + Math.floor(r() * 5000);
      chunks.push(data.subarray(i, i + n));
      i += n;
    }
    expect(run(GH, chunks).equals(data)).toBe(true);
  });

  test("5 MB with a value every 4 KB in 64 KB chunks is scrubbed in under 1 s", () => {
    const filler = "f".repeat(4096 - V.length);
    const block = Buffer.from(filler + V);
    const blocks = Math.ceil((5 * 1024 * 1024) / block.length);
    const data = Buffer.concat(Array.from({ length: blocks }, () => block));
    const start = performance.now();
    const c = collect(GH);
    for (let i = 0; i < data.length; i += 64 * 1024) c.s.push(data.subarray(i, i + 64 * 1024));
    c.s.end();
    const ms = performance.now() - start;
    const out = c.text();
    expect(out).not.toContain(V);
    expect(out.split("••••GH_TOKEN").length - 1).toBe(blocks);
    expect(ms).toBeLessThan(1000);
  });

  test("randomized differential: chunked output equals single-chunk output", () => {
    const { patterns } = buildPatterns([
      { name: "A", value: "synthetic-alpha-0001" },
      { name: "B", value: "alpha-0001" },
      { name: "C", value: "synthetic-sigma+/?=" },
      { name: "D", value: "zzzzzzzz" },
    ]);
    const extra = pats(...patterns, pat("synthe", "<P>"));
    const r = rng(1234);
    const frags = [
      ...extra.map((p) => p.bytes),
      Buffer.from("synth"),
      Buffer.from("z"),
      Buffer.from("\n"),
    ];
    for (let round = 0; round < 300; round++) {
      const parts: Buffer[] = [];
      const n = 1 + Math.floor(r() * 20);
      for (let i = 0; i < n; i++) {
        if (r() < 0.5) {
          const f = frags[Math.floor(r() * frags.length)] as Buffer;
          // Sometimes only a piece of a fragment, to make near-misses.
          parts.push(r() < 0.3 ? f.subarray(0, Math.floor(r() * f.length)) : f);
        } else {
          parts.push(Buffer.from([Math.floor(r() * 256)]));
        }
      }
      const data = Buffer.concat(parts);
      const want = run(extra, [data]);
      const chunks: Buffer[] = [];
      for (let i = 0; i < data.length; ) {
        const k = 1 + Math.floor(r() * 8);
        chunks.push(data.subarray(i, i + k));
        i += k;
      }
      const got = run(extra, chunks);
      expect(got.toString("hex"), `round ${round}`).toBe(want.toString("hex"));
    }
  });

  test("single-chunk scrubbing leaves no pattern from the raw input", () => {
    const { patterns } = buildPatterns([{ name: "A", value: "synthetic-alpha-0001" }]);
    const data = Buffer.concat(patterns.map((p) => Buffer.concat([p.bytes, Buffer.from(" ")])));
    const out = run(patterns, [data]);
    for (const p of patterns) expect(out.includes(p.bytes)).toBe(false);
  });

  test("a stalled loop: data already due when the idle timer fires is read before the flush", async () => {
    // Both timers are due in the same timers phase once the loop is free again: the
    // scrubber's idle timer first, then the rest of the value. The flush must yield to it.
    const c = collect(GH, { idleMs: 10 });
    c.s.push(Buffer.from(`${".".repeat(100)}${V.slice(0, 9)}`));
    setTimeout(() => c.s.push(Buffer.from(`${V.slice(9)}\n`)), 10);
    const until = Date.now() + 40;
    while (Date.now() < until) {}
    await new Promise((r) => setTimeout(r, 50));
    c.s.end();
    expect(c.text()).not.toContain(V);
    expect(c.text()).toBe(`${".".repeat(100)}••••GH_TOKEN\n`);
  });

  describe("idle flush", () => {
    // setImmediate stays real: a fired idle timer defers its flush by one, so each step
    // advances the fake clock, then lets one real immediate run.
    beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
    afterEach(() => vi.useRealTimers());
    const idle = async (ms: number) => {
      vi.advanceTimersByTime(ms);
      await new Promise((r) => setImmediate(r));
    };

    test("flushes a held prefix after 100 ms idle", async () => {
      const c = collect(GH);
      c.s.push(Buffer.from("abc synth"));
      expect(c.text()).toBe("abc ");
      await idle(99);
      expect(c.text()).toBe("abc ");
      await idle(1);
      expect(c.text()).toBe("abc synth");
      expect(vi.getTimerCount()).toBe(0);
      c.s.end();
    });

    test("a push restarts the idle timer", async () => {
      const c = collect(GH);
      c.s.push(Buffer.from("synth"));
      await idle(80);
      c.s.push(Buffer.from("etic"));
      await idle(80);
      expect(c.text()).toBe("");
      c.s.push(Buffer.from("-gh-0123456789!"));
      expect(c.text()).toBe("••••GH_TOKEN!");
      expect(vi.getTimerCount()).toBe(0);
      c.s.end();
    });

    test("the idle flush scrubs the held tail", async () => {
      const ps = pats(pat("abcdef", "<S>"), pat("abcdefgh", "<L>"));
      const c = collect(ps);
      c.s.push(Buffer.from("abcdefg"));
      await idle(100);
      expect(c.text()).toBe("<S>g");
      c.s.end();
    });

    test("respects a custom idleMs", async () => {
      const c = collect(GH, { idleMs: 10 });
      c.s.push(Buffer.from("synth"));
      await idle(10);
      expect(c.text()).toBe("synth");
      c.s.end();
    });

    test("no timer is armed when nothing is held", async () => {
      const c = collect(GH);
      c.s.push(Buffer.from("hello\n"));
      expect(vi.getTimerCount()).toBe(0);
      c.s.end();
    });

    test("end() flushes and stops the timer", async () => {
      const c = collect(GH);
      c.s.push(Buffer.from("abc synth"));
      expect(vi.getTimerCount()).toBe(1);
      c.s.end();
      expect(c.text()).toBe("abc synth");
      expect(vi.getTimerCount()).toBe(0);
      await idle(1000);
      expect(c.text()).toBe("abc synth");
    });

    test("pause() suspends the idle flush; resume() re-arms a fresh idleMs", async () => {
      const c = collect(GH);
      c.s.push(Buffer.from("abc synth"));
      await idle(50);
      c.s.pause();
      expect(vi.getTimerCount()).toBe(0);
      await idle(1000);
      expect(c.text()).toBe("abc ");
      // A push while paused holds as usual but arms no timer.
      c.s.push(Buffer.from("et"));
      expect(vi.getTimerCount()).toBe(0);
      await idle(1000);
      expect(c.text()).toBe("abc ");
      c.s.resume();
      await idle(99);
      expect(c.text()).toBe("abc ");
      await idle(1);
      expect(c.text()).toBe("abc synthet");
      expect(vi.getTimerCount()).toBe(0);
      c.s.end();
    });

    test("resume() with nothing held arms no timer; end() while paused flushes", async () => {
      const c = collect(GH);
      c.s.pause();
      c.s.resume();
      expect(vi.getTimerCount()).toBe(0);
      c.s.push(Buffer.from("x synth"));
      c.s.pause();
      c.s.end();
      expect(c.text()).toBe("x synth");
      c.s.resume();
      expect(vi.getTimerCount()).toBe(0);
    });

    test("a push or pause between the timer firing and the deferred flush cancels it", async () => {
      const c = collect(GH);
      c.s.push(Buffer.from("synth"));
      vi.advanceTimersByTime(100); // fired; the flush waits for the next immediate
      c.s.push(Buffer.from("etic-gh-0123456789!"));
      await new Promise((r) => setImmediate(r));
      expect(c.text()).toBe("••••GH_TOKEN!");
      c.s.push(Buffer.from("x synth"));
      vi.advanceTimersByTime(100);
      c.s.pause();
      await new Promise((r) => setImmediate(r));
      expect(c.text()).toBe("••••GH_TOKEN!x ");
      c.s.end();
      expect(c.text()).toBe("••••GH_TOKEN!x synth");
    });

    test("end() is idempotent and push after end throws", async () => {
      const c = collect(GH);
      c.s.push(Buffer.from(`x ${V.slice(0, 5)}`));
      c.s.end();
      c.s.end();
      expect(c.text()).toBe(`x ${V.slice(0, 5)}`);
      expect(() => c.s.push(Buffer.from("more"))).toThrow();
    });
  });
});
