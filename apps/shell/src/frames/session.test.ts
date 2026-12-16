import type { FrameToShell, ShellToFrame } from "@brownie/shared";
import { describe, expect, test, vi } from "vitest";
import type { Workspace } from "~/lib/store.ts";
import type { FrameBus } from "./bus.ts";
import { onFrameMessage, type SessionIO, signOutRemote } from "./session.ts";
import type { ShellStateMessage } from "./shell-state.ts";

const STATE: ShellStateMessage = {
  type: "shell-state",
  theme: "light",
  insets: { top: 0, right: 0, bottom: 0, left: 0 },
  visible: true,
  othersUnread: 0,
  notifications: "off",
  installed: false,
  shortcuts: false,
};

function workspace(patch: Partial<Workspace> = {}): Workspace {
  return {
    host: "a.example",
    origin: "https://a.example",
    name: "Team A",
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

/**
 * A workspace record and the io around it, the way the provider wires them: `saveToken` changes the record the next
 * message sees, and every post is recorded in order.
 */
function setup(patch: Partial<Workspace> = {}) {
  let ws = workspace(patch);
  const posts: ShellToFrame[] = [];
  const bus: FrameBus = { handle: () => false, post: (m) => posts.push(m) };
  const io = {
    bus,
    saveToken: vi.fn(async (token: string | null) => {
      ws = { ...ws, token };
    }),
    setStatus: vi.fn(),
    shellState: vi.fn(() => STATE),
    setTitle: vi.fn(),
    setUnread: vi.fn(),
    mirrorRoute: vi.fn(),
    openPopup: vi.fn(),
    openSwitcher: vi.fn(),
    switchKey: vi.fn(),
  } satisfies SessionIO;
  const send = (m: FrameToShell) => onFrameMessage(ws, m, io);
  return { io, posts, send, ws: () => ws };
}

const ready: FrameToShell = { type: "ready", contract: { version: 1, min: 1 } };

describe("boot", () => {
  test("the token goes before shell-state", async () => {
    const { posts, send, io } = setup({ token: "t" });
    await send(ready);
    expect(posts).toEqual([{ type: "token", token: "t" }, STATE]);
    // Status stays loading until the frame reports its session check.
    expect(io.setStatus).not.toHaveBeenCalled();
  });

  test("with no token, ready gets only shell-state", async () => {
    const { posts, send } = setup();
    await send(ready);
    expect(posts).toEqual([STATE]);
  });

  test("a token is never sent to a frame that signed out", async () => {
    const { posts, send, io, ws } = setup({ token: "t" });
    await send(ready);
    await send({ type: "signed-out" });
    expect(io.setStatus).toHaveBeenLastCalledWith("signed-out");
    expect(ws().token).toBeNull();
    posts.length = 0;
    await send(ready);
    expect(posts).toEqual([STATE]);
  });

  test("an expired token is dropped when the frame reports signed-out after boot", async () => {
    const { send, io, ws } = setup({ token: "expired" });
    await send(ready);
    await send({ type: "signed-out" });
    expect(io.saveToken).toHaveBeenCalledWith(null);
    expect(ws().token).toBeNull();
    expect(io.setStatus).toHaveBeenCalledWith("signed-out");
  });

  test("a stored token the contract can't carry is not posted", async () => {
    const { posts, send } = setup({ token: "x".repeat(513) });
    await send(ready);
    expect(posts).toEqual([STATE]);
  });
});

describe("signed-in", () => {
  test("stores the frame's token and makes the workspace ready", async () => {
    const { send, io, ws } = setup();
    await send({ type: "signed-in", token: "new" });
    expect(io.saveToken).toHaveBeenCalledWith("new");
    expect(ws().token).toBe("new");
    expect(io.setStatus).toHaveBeenCalledWith("ready");
  });

  test("after a boot with the token the shell already holds, nothing is written again", async () => {
    const { send, io } = setup({ token: "t" });
    await send(ready);
    await send({ type: "signed-in", token: "t" });
    expect(io.saveToken).not.toHaveBeenCalled();
    expect(io.setStatus).toHaveBeenCalledWith("ready");
  });

  test("a signed-out with no token held writes nothing", async () => {
    const { send, io } = setup();
    await send({ type: "signed-out" });
    expect(io.saveToken).not.toHaveBeenCalled();
    expect(io.setStatus).toHaveBeenCalledWith("signed-out");
  });
});

describe("what goes to the provider", () => {
  test("title, unread, route and open-popup pass through, and nothing is posted back", async () => {
    const { send, io, posts } = setup();
    await send({ type: "title", title: "Inbox" });
    await send({ type: "unread", count: 4 });
    await send({ type: "route", path: "/tasks" });
    await send({ type: "open-popup", path: "/sign-in/google" });
    expect(io.setTitle).toHaveBeenCalledWith("Inbox");
    expect(io.setUnread).toHaveBeenCalledWith(4);
    expect(io.mirrorRoute).toHaveBeenCalledWith("/tasks");
    expect(io.openPopup).toHaveBeenCalledWith("/sign-in/google");
    expect(posts).toEqual([]);
  });

  test("a title is capped at 200 characters and an unread count is clamped", async () => {
    const { send, io } = setup();
    // The bus's schema already refuses these; the clamp holds even if a message got past it.
    await send({ type: "title", title: "t".repeat(500) });
    await send({ type: "unread", count: 2.7 });
    await send({ type: "unread", count: -3 });
    await send({ type: "unread", count: 5_000_000 });
    expect(io.setTitle).toHaveBeenCalledWith("t".repeat(200));
    expect(io.setUnread.mock.calls).toEqual([[2], [0], [1_000_000]]);
  });

  test("open-switcher asks the provider to open the switcher (it decides whether the workspace may)", async () => {
    const { send, io } = setup();
    await send({ type: "open-switcher" });
    expect(io.openSwitcher).toHaveBeenCalledOnce();
  });

  test("open-notifications does nothing until PR4's sheet, and doesn't throw", async () => {
    const { send, io, posts } = setup();
    await expect(send({ type: "open-notifications" })).resolves.toBeUndefined();
    for (const fn of Object.values(io))
      if (typeof fn === "function") expect(fn).not.toHaveBeenCalled();
    expect(posts).toEqual([]);
  });

  test("key passes only its digit to the provider (it decides whether the workspace may switch)", async () => {
    const { send, io, posts } = setup();
    // Anything else a frame puts in the message is not read: it can't name a host, a path or modifiers.
    await send({
      type: "key",
      key: "2",
      host: "c.example",
      path: "/x",
      metaKey: false,
      ctrlKey: true,
    } as FrameToShell);
    expect(io.switchKey.mock.calls).toEqual([["2"]]);
    expect(posts).toEqual([]);
  });

  test("a key that isn't a digit 1 to 9 never reaches the provider", async () => {
    const { send, io } = setup();
    for (const key of ["0", "10", "²", "２", "", "__proto__"])
      await send({ type: "key", key } as unknown as FrameToShell);
    expect(io.switchKey).not.toHaveBeenCalled();
  });
});

describe("signOutRemote", () => {
  test("posts the bearer to the server's sign-out route without cookies", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }));
    await signOutRemote("https://a.example", "t", fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe("https://a.example/api/auth/sign-out");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer t");
    expect(init?.credentials).toBe("omit");
  });

  test("a network failure is swallowed", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(signOutRemote("https://a.example", "t", fetchImpl)).resolves.toBeUndefined();
  });
});
