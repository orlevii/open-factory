import { beforeEach, describe, expect, test } from "vitest";
import { openStore, type Workspace } from "./store";

function workspace(host: string, patch: Partial<Workspace> = {}): Workspace {
  return {
    host,
    origin: `https://${host}`,
    name: host,
    iconUrl: null,
    order: 0,
    muted: false,
    token: null,
    pushSubscriptionId: null,
    contract: { version: 1, min: 1 },
    lastPath: "/",
    lastSeen: "2026-12-16T00:00:00.000Z",
    ...patch,
  };
}

beforeEach(async () => {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase("brownie-shell");
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
});

describe("the workspace store", () => {
  test("workspaces come back in their order", async () => {
    const store = await openStore();
    // Host order (a, b) is the opposite of the display order, so key order can't pass this.
    await store.put(workspace("a.example", { order: 2 }));
    await store.put(workspace("b.example", { order: 1 }));
    expect((await store.list()).map((w) => w.host)).toEqual(["b.example", "a.example"]);
  });

  test("remove deletes the token with the workspace", async () => {
    const store = await openStore();
    await store.put(workspace("a.example", { token: "secret-token" }));
    expect((await store.get("a.example"))?.token).toBe("secret-token");
    await store.remove("a.example");
    expect(await store.get("a.example")).toBeUndefined();
    expect(await store.list()).toEqual([]);
  });

  test("a stored workspace survives reopening the database", async () => {
    await (await openStore()).put(workspace("a.example", { token: "t", order: 3 }));
    const reopened = await openStore();
    expect(await reopened.get("a.example")).toEqual(
      workspace("a.example", { token: "t", order: 3 }),
    );
  });

  test("putting a host again overwrites the earlier record", async () => {
    const store = await openStore();
    await store.put(workspace("a.example", { name: "Old", token: "old" }));
    await store.put(workspace("a.example", { name: "New", token: null }));
    const all = await store.list();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ name: "New", token: null });
  });

  test("nextOrder is 0 when empty and one past the highest order", async () => {
    const store = await openStore();
    expect(await store.nextOrder()).toBe(0);
    await store.put(workspace("a.example", { order: 4 }));
    await store.put(workspace("b.example", { order: 1 }));
    expect(await store.nextOrder()).toBe(5);
  });

  test("app settings default on an empty database", async () => {
    const store = await openStore();
    expect(await store.app()).toEqual({
      notifyDevice: false,
      stripDismissedAt: null,
      stripDismissals: 0,
    });
  });

  test("setApp merges a patch into the settings and persists it", async () => {
    const store = await openStore();
    await store.setApp({ stripDismissals: 2 });
    await store.setApp({ notifyDevice: true });
    const expected = { notifyDevice: true, stripDismissedAt: null, stripDismissals: 2 };
    expect(await store.app()).toEqual(expected);
    expect(await (await openStore()).app()).toEqual(expected);
  });

  test("each workspace's unread count is kept by host, and a later count replaces it", async () => {
    const store = await openStore();
    await store.put(workspace("a.example"));
    await store.put(workspace("b.example"));
    await store.setUnread("a.example", 3);
    await store.setUnread("b.example", 1);
    await store.setUnread("a.example", 4);
    expect(await store.unreadAll()).toEqual({ "a.example": 4, "b.example": 1 });
  });

  test("a count for a host that isn't stored is never kept (a late write can't bring a removed one back)", async () => {
    const store = await openStore();
    await store.put(workspace("gone.example"));
    await store.remove("gone.example");
    await store.setUnread("gone.example", 3);
    expect(await store.unreadAll()).toEqual({});
  });

  test("a count is stored as a whole number from 0 to a million", async () => {
    const store = await openStore();
    for (const host of ["a.example", "b.example", "c.example", "d.example"])
      await store.put(workspace(host));
    await store.setUnread("a.example", -4);
    await store.setUnread("b.example", 2.7);
    await store.setUnread("c.example", 5_000_000);
    await store.setUnread("d.example", Number.NaN);
    expect(await store.unreadAll()).toEqual({
      "a.example": 0,
      "b.example": 2,
      "c.example": 1_000_000,
      "d.example": 0,
    });
  });

  test("removing a workspace forgets its unread count", async () => {
    const store = await openStore();
    await store.put(workspace("a.example"));
    await store.setUnread("a.example", 3);
    await store.remove("a.example");
    expect(await store.unreadAll()).toEqual({});
  });

  test("a closed store lets the database be deleted at once", async () => {
    const store = await openStore();
    store.close();
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase("brownie-shell");
      req.onblocked = () => reject(new Error("blocked"));
      req.onsuccess = () => resolve();
    });
  });

  test("the first version's database opens with its workspaces kept", async () => {
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open("brownie-shell", 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore("workspaces", { keyPath: "host" });
        req.result.createObjectStore("app");
        req.transaction?.objectStore("workspaces").put(workspace("a.example", { token: "t" }));
      };
      req.onsuccess = () => {
        req.result.close();
        resolve();
      };
      req.onerror = () => reject(req.error);
    });
    const store = await openStore();
    expect((await store.get("a.example"))?.token).toBe("t");
    await store.setUnread("a.example", 2);
    expect(await store.unreadAll()).toEqual({ "a.example": 2 });
  });
});
