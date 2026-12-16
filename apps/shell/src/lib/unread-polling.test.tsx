import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { openStore } from "~/lib/store.ts";
import { fromFrame, msg, post, resetDb, setupShell, workspace } from "~/test-shell.tsx";
import { UNREAD_MIN_GAP_MS, UNREAD_POLL_MS } from "./unread.ts";

const A = workspace("a.example", 0, { token: "ta" });
const B = workspace("b.example", 1, { token: "tb" });
const C = workspace("c.example", 2, { token: "tc" });

let visibility: DocumentVisibilityState = "visible";
function setVisibility(v: DocumentVisibilityState) {
  visibility = v;
  document.dispatchEvent(new Event("visibilitychange"));
}

type Badging = {
  setAppBadge?: (n?: number) => Promise<void>;
  clearAppBadge?: () => Promise<void>;
};
const nav = navigator as Navigator & Badging;

beforeEach(async () => {
  await resetDb();
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
});
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(document, "visibilityState");
  Reflect.deleteProperty(nav, "setAppBadge");
  Reflect.deleteProperty(nav, "clearAppBadge");
  document.title = "Brownie";
});

/** A fetch that answers each workspace's unread from `counts` (a number, or a status code as `{ status }`). */
function unreadServer(counts: Record<string, number | { status: number }>) {
  return vi.fn<typeof fetch>(async (url) => {
    const host = new URL(String(url)).host;
    const c = counts[host];
    if (c === undefined) throw new TypeError("Failed to fetch");
    return typeof c === "number"
      ? Response.json({ count: c })
      : new Response(null, { status: c.status });
  });
}
const polled = (f: ReturnType<typeof unreadServer>) =>
  f.mock.calls.map((c) => new URL(String(c[0])).host).sort();

const fakeTimers = () => vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });

describe("unread polling", () => {
  test("polls the workspaces without a live frame at start and every 60 s while visible", async () => {
    fakeTimers();
    const f = unreadServer({ "a.example": 9, "b.example": 2, "c.example": 4 });
    const { value } = await setupShell("/w/a.example/", [A, B, C], undefined, f);
    await waitFor(() => expect(value().state.unread).toEqual({ "b.example": 2, "c.example": 4 }));
    expect(polled(f)).toEqual(["b.example", "c.example"]);
    f.mockClear();
    await act(() => vi.advanceTimersByTimeAsync(UNREAD_POLL_MS - 1));
    expect(f).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(polled(f)).toEqual(["b.example", "c.example"]);
  });

  test("polls on focus and on online", async () => {
    fakeTimers();
    const f = unreadServer({ "b.example": 1 });
    await setupShell("/w/a.example/", [A, B], undefined, f);
    await waitFor(() => expect(f).toHaveBeenCalledTimes(1));
    await act(() => vi.advanceTimersByTimeAsync(UNREAD_MIN_GAP_MS));
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(f).toHaveBeenCalledTimes(2));
    await act(() => vi.advanceTimersByTimeAsync(UNREAD_MIN_GAP_MS));
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(f).toHaveBeenCalledTimes(3));
  });

  test("focus and online poll at most once per 15 s; the timer and becoming visible still do", async () => {
    fakeTimers();
    const f = unreadServer({ "b.example": 1 });
    await setupShell("/w/a.example/", [A, B], undefined, f);
    await waitFor(() => expect(f).toHaveBeenCalledTimes(1));
    for (const name of ["focus", "online", "focus"]) {
      await act(async () => {
        window.dispatchEvent(new Event(name));
      });
    }
    await act(() => vi.advanceTimersByTimeAsync(UNREAD_MIN_GAP_MS - 1));
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(f).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1));
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(f).toHaveBeenCalledTimes(2));
    // Becoming visible polls at once, even right after a poll.
    act(() => setVisibility("hidden"));
    act(() => setVisibility("visible"));
    await waitFor(() => expect(f).toHaveBeenCalledTimes(3));
    await act(() => vi.advanceTimersByTimeAsync(UNREAD_POLL_MS));
    expect(f.mock.calls.length).toBeGreaterThanOrEqual(4);
  });

  test("a hidden shell stops polling, and polls again when visible", async () => {
    fakeTimers();
    const f = unreadServer({ "b.example": 1 });
    await setupShell("/w/a.example/", [A, B], undefined, f);
    await waitFor(() => expect(f).toHaveBeenCalledTimes(1));
    act(() => setVisibility("hidden"));
    await act(() => vi.advanceTimersByTimeAsync(UNREAD_POLL_MS * 3));
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(f).toHaveBeenCalledTimes(1);
    act(() => setVisibility("visible"));
    await waitFor(() => expect(f).toHaveBeenCalledTimes(2));
  });

  test("polls never overlap", async () => {
    fakeTimers();
    let release = () => {};
    const f = vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(Response.json({ count: 1 }));
        }),
    );
    await setupShell("/w/a.example/", [A, B], undefined, f);
    await waitFor(() => expect(f).toHaveBeenCalledTimes(1));
    await act(() => vi.advanceTimersByTimeAsync(UNREAD_MIN_GAP_MS));
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await act(() => vi.advanceTimersByTimeAsync(UNREAD_POLL_MS));
    expect(f).toHaveBeenCalledTimes(1);
    await act(async () => release());
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(f).toHaveBeenCalledTimes(2));
  });

  test("a 401 signs the workspace out: its token is dropped and the rail shows it", async () => {
    const f = unreadServer({ "b.example": { status: 401 } });
    const { value, store } = await setupShell("/w/a.example/", [A, B], undefined, f);
    await waitFor(() => expect(value().state.status["b.example"]).toBe("signed-out"));
    expect(value().state.workspaces.find((w) => w.host === "b.example")?.token).toBeNull();
    await waitFor(async () => expect((await store.get("b.example"))?.token).toBeNull());
    // The live workspace is untouched.
    expect((await store.get("a.example"))?.token).toBe("ta");
  });

  test("a malformed answer keeps the count it had", async () => {
    fakeTimers();
    let body: unknown = { count: 5 };
    const f = vi.fn<typeof fetch>(async () => Response.json(body));
    const { value } = await setupShell("/w/a.example/", [A, B], undefined, f);
    await waitFor(() => expect(value().state.unread["b.example"]).toBe(5));
    body = { count: "lots" };
    await act(() => vi.advanceTimersByTimeAsync(UNREAD_POLL_MS));
    expect(f).toHaveBeenCalledTimes(2);
    expect(value().state.unread["b.example"]).toBe(5);
  });

  test("a frame that went live keeps its own count over a late poll", async () => {
    let release = () => {};
    const f = vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(Response.json({ count: 40 }));
        }),
    );
    const { value } = await setupShell("/w/a.example/", [A, B], undefined, f);
    await waitFor(() => expect(f).toHaveBeenCalledTimes(1));
    act(() => value().actions.open("b.example"));
    post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(B));
    post(msg("unread", { count: 2 }), fromFrame(B));
    expect(value().state.unread["b.example"]).toBe(2);
    await act(async () => release());
    expect(value().state.unread["b.example"]).toBe(2);
  });
});

describe("the app badge and the title", () => {
  test("the badge is the sum over the workspaces that aren't muted, and 0 clears it", async () => {
    const setAppBadge = vi.fn(async (_n?: number) => {});
    const clearAppBadge = vi.fn(async () => {});
    Object.assign(nav, { setAppBadge, clearAppBadge });
    const muted = workspace("c.example", 2, { token: "tc", muted: true });
    const f = unreadServer({ "b.example": 2, "c.example": 7 });
    await setupShell("/w/a.example/", [A, B, muted], undefined, f);
    await waitFor(() => expect(setAppBadge).toHaveBeenLastCalledWith(2));
    expect(clearAppBadge).toHaveBeenCalled(); // before any count arrived
    post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(A));
    post(msg("unread", { count: 3 }), fromFrame(A));
    await waitFor(() => expect(setAppBadge).toHaveBeenLastCalledWith(5));
  });

  // One source of truth (spec §8.5): every count the page learns is stored, and the page sets the badge from the
  // same stored sum as the workers.
  test("a count read in the frame clears what a push left, and a later mute doesn't bring it back", async () => {
    const setAppBadge = vi.fn(async (_n?: number) => {});
    const clearAppBadge = vi.fn(async () => {});
    Object.assign(nav, { setAppBadge, clearAppBadge });
    // A push left A at 5 while the app was closed (the worker stored it).
    const seed = await openStore();
    await seed.put(A);
    await seed.setUnread("a.example", 5);
    seed.close();
    const f = unreadServer({ "b.example": 0 });
    const { value, store } = await setupShell("/w/a.example/", [A, B], undefined, f);
    await waitFor(() => expect(setAppBadge).toHaveBeenLastCalledWith(5));
    expect(value().state.unread["a.example"]).toBe(5);
    // The person reads everything in A's frame.
    post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(A));
    post(msg("unread", { count: 0 }), fromFrame(A));
    await waitFor(async () => expect((await store.unreadAll())["a.example"]).toBe(0));
    await waitFor(() =>
      expect(clearAppBadge.mock.invocationCallOrder.at(-1)).toBeGreaterThan(
        setAppBadge.mock.invocationCallOrder.at(-1) ?? 0,
      ),
    );
    setAppBadge.mockClear();
    await act(() => value().actions.setMuted("b.example", true));
    expect(setAppBadge).not.toHaveBeenCalled();
    expect((await store.unreadAll())["a.example"]).toBe(0);
  });

  test("a polled count and a pushed count add up in the badge", async () => {
    const setAppBadge = vi.fn(async (_n?: number) => {});
    const clearAppBadge = vi.fn(async () => {});
    Object.assign(nav, { setAppBadge, clearAppBadge });
    // A push said A has 1 unread (the worker stored it); the poll says B has 3.
    const seed = await openStore();
    await seed.put(A);
    await seed.setUnread("a.example", 1);
    seed.close();
    const f = unreadServer({ "b.example": 3 });
    const { store } = await setupShell("/w/a.example/", [A, B], undefined, f);
    await waitFor(async () => expect((await store.unreadAll())["b.example"]).toBe(3));
    await waitFor(() => expect(setAppBadge).toHaveBeenLastCalledWith(4));
    await waitFor(() => expect(document.title).toBe("(4) Team a.example"));
  });

  test("a count for a workspace removed meanwhile is never stored again", async () => {
    let release = () => {};
    const f = vi.fn<typeof fetch>(async (url) =>
      String(url).includes("/api/shell/unread")
        ? new Promise<Response>((resolve) => {
            release = () => resolve(Response.json({ count: 6 }));
          })
        : new Response(null, { status: 204 }),
    );
    const { value, store } = await setupShell("/w/a.example/", [A, B], undefined, f);
    await waitFor(() => expect(f).toHaveBeenCalledTimes(1));
    await act(() => value().actions.remove("b.example"));
    await act(async () => release());
    await act(async () => {});
    expect(await store.unreadAll()).toEqual({});
  });

  test("a refused badge is ignored", async () => {
    Object.assign(nav, {
      setAppBadge: vi.fn(async () => {
        throw new DOMException("no", "NotAllowedError");
      }),
      clearAppBadge: vi.fn(async () => {
        throw new DOMException("no", "NotAllowedError");
      }),
    });
    const f = unreadServer({ "b.example": 2 });
    const { value } = await setupShell("/w/a.example/", [A, B], undefined, f);
    await waitFor(() => expect(value().state.unread["b.example"]).toBe(2));
  });

  test("the title is the count, then the frame's title or the workspace's name", async () => {
    const f = unreadServer({ "b.example": 3 });
    const { value } = await setupShell("/w/a.example/", [A, B], undefined, f);
    await waitFor(() => expect(document.title).toBe("(3) Team a.example"));
    post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(A));
    post(msg("title", { title: "Inbox · mindmount" }), fromFrame(A));
    await waitFor(() => expect(document.title).toBe("(3) Inbox · mindmount"));
    expect(value().state.titles["a.example"]).toBe("Inbox · mindmount");
  });

  test("with no workspace on screen the title is Brownie", async () => {
    document.title = "something";
    await setupShell("/add", [workspace("a.example", 0)]);
    await waitFor(() => expect(document.title).toBe("Brownie"));
  });
});
