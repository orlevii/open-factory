import { PassThrough, Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import type { ExecStream } from "../runtime/docker/client.ts";
import { bridgeDuplex, VIEWPORT_BRIDGE } from "./bridge.ts";

/** An exec as the Docker client hands it over: stdin, demuxed stdout and stderr, closeStdin and the exit. */
function exec(stdin: Writable = new PassThrough()) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let exited: (code: number | null) => void = () => {};
  const exit = new Promise<number | null>((r) => {
    exited = r;
  });
  const out = {
    stdin,
    stdout,
    stderr,
    closedStdin: 0,
    closeStdin: () => {
      out.closedStdin++;
      stdin.end();
    },
    exit,
    exited: (code: number | null) => exited(code),
  };
  return out satisfies ExecStream & object;
}

describe("VIEWPORT_BRIDGE", () => {
  it("is the fixed one-liner, reading the port from argv", () => {
    expect(VIEWPORT_BRIDGE).toBe(
      'const s=require("net").connect(+process.argv[1],"127.0.0.1");process.stdin.pipe(s);s.pipe(process.stdout);s.on("error",()=>process.exit(1));s.on("close",()=>process.exit(0))',
    );
  });
});

describe("bridgeDuplex", () => {
  it("writes go to the exec's stdin and its stdout is what we read", async () => {
    const e = exec();
    const d = bridgeDuplex(e, () => {});
    const written: string[] = [];
    e.stdin.on("data", (c: Buffer) => written.push(String(c)));
    d.write("up");
    e.stdout.write("down");
    expect(await new Promise((r) => d.once("data", (c) => r(String(c))))).toBe("down");
    await expect.poll(() => written).toEqual(["up"]);
    d.destroy();
  });

  it("stderr is logged once, never its text", async () => {
    const e = exec();
    const logged: unknown[] = [];
    const d = bridgeDuplex(e, () => logged.push("stderr"));
    e.stderr.write("typed-secret frame-body");
    e.stderr.write("more");
    await expect.poll(() => logged).toEqual(["stderr"]);
    d.destroy();
  });

  it("destroying our end closes the exec's stdin, once", async () => {
    const e = exec();
    const d = bridgeDuplex(e, () => {});
    d.destroy();
    await expect.poll(() => e.closedStdin).toBe(1);
    d.destroy();
    await new Promise((r) => setImmediate(r));
    expect(e.closedStdin).toBe(1);
  });

  it("the exec's stdout ending closes its stdin and our end", async () => {
    const e = exec();
    const d = bridgeDuplex(e, () => {});
    d.resume();
    e.stdout.end();
    await expect.poll(() => e.closedStdin).toBe(1);
    await expect.poll(() => d.destroyed).toBe(true);
  });

  it("the exec exiting (the container stopped) tears our end down", async () => {
    const e = exec();
    const d = bridgeDuplex(e, () => {});
    e.exited(null);
    await expect.poll(() => d.destroyed).toBe(true);
    expect(e.closedStdin).toBe(1);
  });

  it("an exec stream error tears our end down", async () => {
    const e = exec();
    const d = bridgeDuplex(e, () => {});
    d.on("error", () => {});
    e.stdout.destroy(new Error("socket hang up"));
    await expect.poll(() => d.destroyed).toBe(true);
    expect(e.closedStdin).toBe(1);
  });

  it("a slow exec stdin pushes back on our writes", async () => {
    let release: () => void = () => {};
    const slow = new Writable({
      highWaterMark: 4,
      write(_c, _e, cb) {
        release = cb;
      },
    });
    const d = bridgeDuplex(exec(slow), () => {});
    // One small write at a time, each given time to finish: only a stdin that holds them makes ours say wait.
    const answers: boolean[] = [];
    for (let i = 0; i < 20; i++) {
      answers.push(d.write("x".repeat(4096)));
      await new Promise((r) => setImmediate(r));
    }
    expect(answers.at(-1)).toBe(false);
    release();
    d.destroy();
  });
});
