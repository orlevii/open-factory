import { afterEach, describe, expect, test, vi } from "vitest";
import { BROWSER_NETWORK, browserContainerName, browserCreateOptions } from "./spec.ts";

const base = {
  ref: "abc123",
  agentId: "agent-1",
  imageId: "sha256:aaa",
  workdir: "/home/u/open-factory/agents/abc123/workspace",
  profileDir: "/home/u/open-factory/state/agents/abc123/browser-profile",
  runDir: "/home/u/open-factory/state/agents/abc123/browser-run",
  uid: 1000,
  gid: 1001,
  tz: "Europe/Berlin",
  lang: "en_US.UTF-8",
};

afterEach(() => {
  vi.doUnmock("./seccomp.ts");
  vi.resetModules();
});

describe("browserCreateOptions", () => {
  test("the spec mounts the profile rw at /profile, the workdir ro at its own path, workdir/downloads rw, the run dir ro at /run/browser, and nothing else", () => {
    const { options } = browserCreateOptions(base);
    const mounts = (options.HostConfig?.Mounts ?? []).map((m) => ({
      s: m.Source,
      t: m.Target,
      ro: m.ReadOnly ?? false,
    }));
    expect(mounts).toEqual([
      { s: base.profileDir, t: "/profile", ro: false },
      { s: base.workdir, t: base.workdir, ro: true },
      { s: `${base.workdir}/downloads`, t: `${base.workdir}/downloads`, ro: false },
      { s: base.runDir, t: "/run/browser", ro: true },
    ]);
    expect(options.HostConfig?.Binds ?? []).toEqual([]);
  });

  test("it runs as uid:gid with CapDrop ALL, no-new-privileges and the chromium seccomp JSON", () => {
    const { options } = browserCreateOptions(base);
    const h = options.HostConfig;
    expect(options.User).toBe("1000:1001");
    expect(options.Image).toBe("sha256:aaa");
    expect(h?.CapDrop).toEqual(["ALL"]);
    expect(h?.NetworkMode).toBe(BROWSER_NETWORK);
    expect(h?.ShmSize).toBe(1024 ** 3);
    expect(h?.SecurityOpt).toContain("no-new-privileges");
    const sec = h?.SecurityOpt?.find((s: string) => s.startsWith("seccomp="));
    const profile = JSON.parse((sec as string).slice("seccomp=".length));
    const names = profile.syscalls.flatMap((s: { names: string[] }) => s.names);
    expect(names).toEqual(expect.arrayContaining(["unshare", "setns", "clone3"]));
    expect(options.name).toBe(browserContainerName("abc123"));
    expect(options.Env).toEqual(
      expect.arrayContaining(["TZ=Europe/Berlin", "LANG=en_US.UTF-8", "HOME=/tmp/home"]),
    );
  });

  test("it publishes 9410 on 127.0.0.1 only", () => {
    const { options } = browserCreateOptions(base);
    expect(options.ExposedPorts).toEqual({ "9410/tcp": {} });
    expect(options.HostConfig?.PortBindings).toEqual({
      "9410/tcp": [{ HostIp: "127.0.0.1", HostPort: "0" }],
    });
  });

  test("the spec hash changes with the image id, the proxy type, the time zone, the language and the seccomp profile, and not with the token or the proxy password", () => {
    const h = (o: Partial<typeof base> & { proxy?: { type: "http" | "socks5" } }) =>
      browserCreateOptions({ ...base, ...o }).specHash;
    const ref = h({});
    expect(h({})).toBe(ref);
    expect(h({ imageId: "sha256:bbb" })).not.toBe(ref);
    expect(h({ proxy: { type: "http" } })).not.toBe(ref);
    expect(h({ proxy: { type: "socks5" } })).not.toBe(h({ proxy: { type: "http" } }));
    // the whole spec is hashed: a time zone or language change reaches an existing container too
    expect(h({ tz: "Asia/Tokyo" })).not.toBe(ref);
    expect(h({ lang: "de_DE.UTF-8" })).not.toBe(ref);
    // a token or password is not an input at all: extra fields don't move the hash
    const withSecrets = { ...base, token: "t1", proxy: { type: "http", password: "p1" } };
    const withOther = { ...base, token: "t2", proxy: { type: "http", password: "p2" } };
    expect(browserCreateOptions(withSecrets as never).specHash).toBe(
      browserCreateOptions(withOther as never).specHash,
    );
    const a = browserCreateOptions(base);
    expect(a.options.Labels?.["io.open-factory.spec-hash"]).toBe(a.specHash);
  });

  test("the seccomp profile feeds the spec hash", async () => {
    const hashWith = async (seccompHash: string) => {
      vi.resetModules();
      vi.doMock("./seccomp.ts", () => ({ SECCOMP_PROFILE: "{}", seccompHash }));
      const mod = await import("./spec.ts");
      return mod.browserCreateOptions(base).specHash;
    };
    const one = await hashWith("a".repeat(64));
    expect(await hashWith("a".repeat(64))).toBe(one);
    expect(await hashWith("b".repeat(64))).not.toBe(one);
  });

  test("BROWSER_PROXY=1 only with a proxy", () => {
    const without = browserCreateOptions(base).options.Env ?? [];
    const withP = browserCreateOptions({ ...base, proxy: { type: "http" } }).options.Env ?? [];
    expect(without.some((e) => e.startsWith("BROWSER_PROXY"))).toBe(false);
    expect(withP).toContain("BROWSER_PROXY=1");
  });

  test("no label is io.open-factory.agent-id", () => {
    const labels = browserCreateOptions(base).options.Labels ?? {};
    expect(labels).not.toHaveProperty("io.open-factory.agent-id");
    expect(labels["io.open-factory.browser-of"]).toBe("agent-1");
    expect(labels["io.open-factory.image-id"]).toBe("sha256:aaa");
  });
});
