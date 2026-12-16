// The provider's push lifecycle across sessions, removes and mutes, with the fake push browser and servers.
import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fromFrame, msg, post, resetDb, setupPushShell, workspace } from "~/test-shell.tsx";

const A = workspace("a.example", 0, { token: "tok-a" });
const B = workspace("b.example", 1, { token: "tok-b" });

let undo: (() => void) | null = null;
beforeEach(async () => {
  await resetDb();
  localStorage.clear();
});
afterEach(() => {
  undo?.();
  undo = null;
  vi.restoreAllMocks();
});

/** A shell on `url` whose browser granted notifications and whose device switch is on. */
async function grantedShell(list = [A, B], url = "/w/b.example/") {
  const mounted = await setupPushShell(url, list);
  undo = mounted.undo;
  mounted.browser.state.permission = "granted";
  await mounted.store.setApp({ notifyDevice: true });
  return mounted;
}

const subscribedWith = (
  calls: { method: string; url: string; headers: Record<string, string> }[],
) =>
  calls
    .filter((c) => c.method === "POST" && c.url === "https://a.example/api/push/subscriptions")
    .map((c) => new Headers(c.headers).get("authorization"));

describe("a workspace whose session expired", () => {
  test("a poll's 401 drops its subscription, and signing in again subscribes it anew", async () => {
    const { value, browser, servers, store } = await grantedShell();
    await act(() => value().actions.notifications.setDevice(true));
    await waitFor(() => expect(browser.subs.has("a.example")).toBe(true));
    expect((await store.get("a.example"))?.pushSubscriptionId).toBe("sub-a.example");

    // The unread poll was refused: A's session expired (the server dropped its row with it).
    await act(() => value().actions.markSignedOut("a.example", "tok-a"));
    await waitFor(() => expect(browser.subs.has("a.example")).toBe(false));
    await waitFor(async () =>
      expect(await store.get("a.example")).toMatchObject({ token: null, pushSubscriptionId: null }),
    );

    // The person opens A and signs in again.
    act(() => value().actions.open("a.example"));
    post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(A));
    post(msg("signed-out"), fromFrame(A));
    post(msg("signed-in", { token: "tok-a2" }), fromFrame(A));
    await waitFor(() => expect(browser.subs.has("a.example")).toBe(true));
    await waitFor(async () =>
      expect(await store.get("a.example")).toMatchObject({
        token: "tok-a2",
        pushSubscriptionId: "sub-a.example",
      }),
    );
    expect(subscribedWith(servers.calls).at(-1)).toBe("Bearer tok-a2");
  });

  test("a subscription id saved under another session is not trusted: a new sign-in subscribes again", async () => {
    // A record left signed out with its old session's subscription id (by an older build).
    const stale = workspace("a.example", 0, { token: null, pushSubscriptionId: "sub-old" });
    const { value, browser, servers, store } = await grantedShell([stale, B]);
    act(() => value().actions.open("a.example"));
    post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(stale));
    post(msg("signed-in", { token: "tok-new" }), fromFrame(stale));
    await waitFor(() => expect(subscribedWith(servers.calls)).toEqual(["Bearer tok-new"]));
    await waitFor(async () =>
      expect((await store.get("a.example"))?.pushSubscriptionId).toBe("sub-a.example"),
    );
    expect(browser.subs.has("a.example")).toBe(true);
  });
});
