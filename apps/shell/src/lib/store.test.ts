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
});
