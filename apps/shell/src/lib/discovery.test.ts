import { afterEach, describe, expect, test, vi } from "vitest";
import { discover } from "./discovery.ts";

const origin = "https://a.example";
const info = {
  contract: { version: 1, min: 1 },
  server: { version: "0.0.1" },
  origin,
  team: { name: "Team A", iconUrl: null, maskableIconUrl: null },
  push: { key: "BPublicKey" },
  allowed: true,
  apps: { origins: [] },
};

const answering = (body: unknown, status = 200) =>
  vi.fn<typeof fetch>(async () =>
    typeof body === "string" ? new Response(body, { status }) : Response.json(body, { status }),
  );

afterEach(() => {
  vi.restoreAllMocks();
});

describe("discover", () => {
  test("a Brownie server's discovery comes back as ok, from a simple CORS GET", async () => {
    const fetchImpl = answering(info);
    expect(await discover(origin, fetchImpl)).toEqual({ kind: "ok", info });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe("https://a.example/api/shell");
    // No custom headers and no credentials, so the request never preflights.
    expect(init?.credentials).toBe("omit");
    expect(init?.headers).toBeUndefined();
    expect(init?.method ?? "GET").toBe("GET");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  test("a network error is unreachable", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await discover(origin, fetchImpl)).toEqual({ kind: "unreachable" });
  });

  test("a timeout is unreachable", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    });
    expect(await discover(origin, fetchImpl)).toEqual({ kind: "unreachable" });
  });

  test("a timeout while the body arrives is unreachable", async () => {
    const res = new Response("{}");
    vi.spyOn(res, "json").mockRejectedValue(
      new DOMException("The operation timed out.", "TimeoutError"),
    );
    expect(
      await discover(
        origin,
        vi.fn<typeof fetch>(async () => res),
      ),
    ).toEqual({
      kind: "unreachable",
    });
  });

  test("a redirect is not followed and is not Brownie", async () => {
    // A fake fetch that redirects the way a browser does: followed unless the request says otherwise. The
    // target answers as a Brownie server, so following it would pass the check for another server's page.
    const fetchImpl = vi.fn<typeof fetch>(async (_url, init) =>
      init?.redirect === "manual"
        ? Response.redirect("https://sso.example/login", 302)
        : Response.json(info),
    );
    expect(await discover(origin, fetchImpl)).toEqual({ kind: "not-brownie" });
  });

  test("a 404 is not Brownie", async () => {
    expect(await discover(origin, answering({ error: "nope" }, 404))).toEqual({
      kind: "not-brownie",
    });
  });

  test("an empty object is not Brownie", async () => {
    expect(await discover(origin, answering({}))).toEqual({ kind: "not-brownie" });
  });

  test("a body that isn't JSON is not Brownie", async () => {
    expect(await discover(origin, answering("<html></html>"))).toEqual({ kind: "not-brownie" });
  });

  test("a server must not claim another's identity", async () => {
    const fetchImpl = answering({ ...info, origin: "https://b.example" });
    expect(await discover(origin, fetchImpl)).toEqual({ kind: "not-brownie" });
  });

  test("offline is offline, without a request", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const fetchImpl = answering(info);
    expect(await discover(origin, fetchImpl)).toEqual({ kind: "offline" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
