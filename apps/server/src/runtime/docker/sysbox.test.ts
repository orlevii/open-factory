import { describe, expect, test, vi } from "vitest";
import { sysboxSupport } from "./sysbox.ts";
import { FakeDockerClient } from "./testing/fake-docker.ts";

const daemon = (runtimes: string[]) => {
  const docker = new FakeDockerClient();
  docker.runtimes = runtimes;
  return docker;
};

describe("sysboxSupport", () => {
  test.each([
    ["lists only runc", ["runc"], "absent"],
    ["lists runc and sysbox-runc", ["runc", "sysbox-runc"], "present"],
  ] as const)("a daemon that %s is %s", async (_n, runtimes, expected) => {
    expect(await sysboxSupport({ docker: daemon([...runtimes]) })).toBe(expected);
  });

  test("a daemon that can't be asked is unknown", async () => {
    const docker = daemon(["runc", "sysbox-runc"]);
    docker.down = new Error("connect ENOENT /var/run/docker.sock");
    expect(await sysboxSupport({ docker })).toBe("unknown");
  });

  test("an answer holds for 60 s, then the daemon is asked again", async () => {
    const docker = daemon(["runc"]);
    let now = 0;
    const o = { now: () => now };
    expect(await sysboxSupport({ docker }, o)).toBe("absent");
    docker.runtimes = ["runc", "sysbox-runc"];
    now = 59_999;
    expect(await sysboxSupport({ docker }, o)).toBe("absent");
    now = 60_000;
    expect(await sysboxSupport({ docker }, o)).toBe("present");
  });

  test("fresh skips a cached answer and reads the daemon", async () => {
    const docker = daemon(["runc"]);
    const o = { now: () => 0 };
    expect(await sysboxSupport({ docker }, o)).toBe("absent");
    docker.runtimes = ["runc", "sysbox-runc"];
    expect(await sysboxSupport({ docker }, { ...o, fresh: true })).toBe("present");
  });

  test("an unknown answer is never cached: the next read asks the daemon again", async () => {
    const docker = daemon(["runc", "sysbox-runc"]);
    const o = { now: () => 0 };
    docker.down = new Error("connect ENOENT /var/run/docker.sock");
    expect(await sysboxSupport({ docker }, o)).toBe("unknown");
    docker.down = undefined;
    expect(await sysboxSupport({ docker }, o)).toBe("present");
  });

  test("a daemon that never answers reads unknown within 3 s, and is not cached", async () => {
    vi.useFakeTimers();
    try {
      const docker = daemon(["runc", "sysbox-runc"]);
      docker.info = () => new Promise(() => {});
      const pending = sysboxSupport({ docker }, { now: () => 0 });
      await vi.advanceTimersByTimeAsync(3000);
      expect(await pending).toBe("unknown");
      docker.info = FakeDockerClient.prototype.info.bind(docker);
      expect(await sysboxSupport({ docker }, { now: () => 0 })).toBe("present");
    } finally {
      vi.useRealTimers();
    }
  });
});
