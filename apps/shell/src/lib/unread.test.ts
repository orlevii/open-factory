import { describe, expect, test, vi } from "vitest";
import { workspace } from "~/test-shell.tsx";
import { fetchUnread } from "./api.ts";
import { badgeOf, pollUnread, titleOf } from "./unread.ts";

const A = workspace("a.example", 0, { token: "ta" });
const B = workspace("b.example", 1, { token: "tb" });

/** A fetch that answers every call with `answer()`. */
const serving = (answer: () => Response | Promise<Response>) =>
  vi.fn<typeof fetch>(async () => answer());

describe("fetchUnread", () => {
  test("sends the bearer to the stored origin only, with no cookies, referrer or redirects", async () => {
    const f = serving(() => Response.json({ count: 3 }));
    expect(await fetchUnread("https://a.example", "ta", f)).toEqual({ count: 3 });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] ?? [];
    expect(String(url)).toBe("https://a.example/api/shell/unread");
    expect(init).toMatchObject({
      method: "GET",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      headers: { authorization: "Bearer ta" },
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  test("an origin that isn't a bare origin gets no bearer", async () => {
    const f = serving(() => Response.json({ count: 3 }));
    for (const origin of [
      "https://a.example/x",
      "https://a.example/",
      "not a url",
      "https://u@a.example",
    ]) {
      expect(await fetchUnread(origin, "ta", f)).toBeNull();
    }
    expect(f).not.toHaveBeenCalled();
  });

  test("a 401 is signed out", async () => {
    const f = serving(() => new Response(null, { status: 401 }));
    expect(await fetchUnread("https://a.example", "ta", f)).toEqual({ signedOut: true });
  });

  test("any other failure is nothing", async () => {
    const answers: (() => Response | Promise<Response>)[] = [
      () => new Response(null, { status: 500 }),
      () => new Response(null, { status: 403 }),
      () => new Response("not json", { status: 200 }),
      () => Response.json({ count: "3" }),
      () => Response.json({ count: -1 }),
      () => Response.json({ count: 1.5 }),
      () => Response.json({}),
      () => {
        throw new TypeError("Failed to fetch");
      },
    ];
    for (const answer of answers) {
      expect(await fetchUnread("https://a.example", "ta", serving(answer))).toBeNull();
    }
  });

  test("the count is clamped to a million", async () => {
    const f = serving(() => Response.json({ count: 5_000_000 }));
    expect(await fetchUnread("https://a.example", "ta", f)).toEqual({ count: 1_000_000 });
  });
});

describe("pollUnread", () => {
  test("a workspace with a live frame is not polled", async () => {
    const f = serving(() => Response.json({ count: 1 }));
    const results = await pollUnread({
      workspaces: [A, B],
      live: new Set(["a.example"]),
      fetchImpl: f,
    });
    expect(f.mock.calls.map((c) => String(c[0]))).toEqual(["https://b.example/api/shell/unread"]);
    expect(results).toEqual({ "b.example": { count: 1 } });
  });

  test("a workspace without a token is not polled", async () => {
    const f = serving(() => Response.json({ count: 1 }));
    const results = await pollUnread({
      workspaces: [workspace("a.example", 0), B],
      live: new Set(),
      fetchImpl: f,
    });
    expect(f).toHaveBeenCalledTimes(1);
    expect(results).toEqual({ "b.example": { count: 1 } });
  });

  test("each bearer goes to its own workspace's stored origin", async () => {
    const f = serving(() => Response.json({ count: 0 }));
    await pollUnread({ workspaces: [A, B], live: new Set(), fetchImpl: f });
    const sent = f.mock.calls.map(([url, init]) => [
      new URL(String(url)).origin,
      (init?.headers as Record<string, string> | undefined)?.authorization,
    ]);
    expect(sent.sort()).toEqual([
      ["https://a.example", "Bearer ta"],
      ["https://b.example", "Bearer tb"],
    ]);
  });

  test("a 401 reads as signed out; a failure leaves the workspace out", async () => {
    const f = vi.fn<typeof fetch>(async (url) =>
      String(url).startsWith("https://a.example")
        ? new Response(null, { status: 401 })
        : Response.json({ nope: 1 }),
    );
    expect(await pollUnread({ workspaces: [A, B], live: new Set(), fetchImpl: f })).toEqual({
      "a.example": { signedOut: true },
    });
  });
});

describe("badgeOf", () => {
  test("sums the unread of the workspaces that aren't muted", () => {
    const C = workspace("c.example", 2, { muted: true });
    expect(badgeOf([A, B, C], { "a.example": 2, "b.example": 3, "c.example": 7 })).toBe(5);
  });

  test("a muted workspace adds nothing; an unknown host isn't counted", () => {
    const muted = workspace("a.example", 0, { muted: true });
    expect(badgeOf([muted], { "a.example": 4, "pending.example": 9 })).toBe(0);
  });
});

describe("titleOf", () => {
  test("the count, then the frame's title or the workspace's name", () => {
    expect(titleOf(3, "Inbox · mindmount")).toBe("(3) Inbox · mindmount");
    expect(titleOf(0, "mindmount")).toBe("mindmount");
  });

  test("with no workspace on screen it is Brownie", () => {
    expect(titleOf(0, null)).toBe("Brownie");
  });
});
