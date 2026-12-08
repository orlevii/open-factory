import { describe, expect, test, vi } from "vitest";
import { peekSysbox, refreshSysbox, sysboxSupport } from "./sysbox.ts";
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

describe("peekSysbox", () => {
  test("reads undefined before any reading", () => {
    expect(peekSysbox(daemon(["runc"]))).toBeUndefined();
  });

  test("returns the last reading after its 60 s TTL, without asking the daemon", async () => {
    const docker = daemon(["runc", "sysbox-runc"]);
    await sysboxSupport({ docker }, { now: () => 0 });
    docker.runtimes = ["runc"];
    const asked = docker.ops().length;
    expect(peekSysbox(docker)).toBe("present");
    expect(docker.ops()).toHaveLength(asked);
  });

  test("returns unknown when the daemon could not be asked on the last read", async () => {
    const docker = daemon(["runc", "sysbox-runc"]);
    docker.down = new Error("connect ENOENT /var/run/docker.sock");
    await sysboxSupport({ docker });
    expect(peekSysbox(docker)).toBe("unknown");
  });
});

describe("refreshSysbox", () => {
  test("concurrent refreshes share one ask of the daemon", async () => {
    const docker = daemon(["runc", "sysbox-runc"]);
    const [a, b] = [refreshSysbox({ docker }), refreshSysbox({ docker })];
    expect(await Promise.all([a, b])).toEqual(["present", "present"]);
    expect(docker.ops().filter((op) => op === "info")).toHaveLength(1);
  });

  test("a refresh records its reading for peek, even when it is unknown", async () => {
    const docker = daemon(["runc"]);
    docker.down = new Error("connect ENOENT /var/run/docker.sock");
    expect(await refreshSysbox({ docker })).toBe("unknown");
    expect(peekSysbox(docker)).toBe("unknown");
  });
});
