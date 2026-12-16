import { describe, expect, test, vi } from "vitest";
import { createFrameBus, routeMessage } from "./bus.ts";

const fakeWindow = () =>
  ({ postMessage: vi.fn() }) as unknown as Window & {
    postMessage: ReturnType<typeof vi.fn>;
  };
const event = (data: unknown, origin: string, source: unknown) =>
  ({ data, origin, source }) as unknown as MessageEvent;
const unread = (count: number, v = 1) => ({ brownie: "shell", v, type: "unread", count });

function setup(origin = "https://a.example", now?: () => number) {
  const win = fakeWindow();
  const onMessage = vi.fn();
  const bus = createFrameBus({ origin, v: 1, window: () => win, onMessage, now });
  return { win, onMessage, bus };
}

describe("createFrameBus", () => {
  test("a message from the right origin but another window is dropped", () => {
    const { bus, onMessage } = setup();
    expect(bus.handle(event(unread(1), "https://a.example", fakeWindow()))).toBe(false);
    expect(onMessage).not.toHaveBeenCalled();
  });

  test("a message from the right window but another origin is dropped", () => {
    const { bus, win, onMessage } = setup();
    expect(bus.handle(event(unread(1), "https://evil.example", win))).toBe(false);
    expect(onMessage).not.toHaveBeenCalled();
  });

  test("a message with another contract version is dropped", () => {
    const { bus, win, onMessage } = setup();
    bus.handle(event(unread(1, 2), "https://a.example", win));
    expect(onMessage).not.toHaveBeenCalled();
  });

  test("an unknown type is ignored without error", () => {
    const { bus, win, onMessage } = setup();
    const data = { brownie: "shell", v: 1, type: "launch-missiles" };
    expect(() => bus.handle(event(data, "https://a.example", win))).not.toThrow();
    for (const junk of [null, undefined, "unread", 7, { type: "unread", count: 1 }]) {
      expect(() => bus.handle(event(junk, "https://a.example", win))).not.toThrow();
    }
    expect(onMessage).not.toHaveBeenCalled();
  });

  test("a null window drops everything", () => {
    const onMessage = vi.fn();
    const bus = createFrameBus({
      origin: "https://a.example",
      v: 1,
      window: () => null,
      onMessage,
    });
    expect(bus.handle(event(unread(1), "https://a.example", null))).toBe(false);
    expect(onMessage).not.toHaveBeenCalled();
    expect(() => bus.post({ type: "sign-out" })).not.toThrow();
  });

  test("a valid unread message reaches only its own workspace", () => {
    const a = setup("https://a.example");
    const b = setup("https://b.example");
    // The event's origin is neither frame's: attribution goes by source, and a mismatched origin drops it.
    routeMessage(event(unread(3), "https://c.example", b.win), [a.bus, b.bus]);
    expect(a.onMessage).not.toHaveBeenCalled();
    expect(b.onMessage).not.toHaveBeenCalled();

    routeMessage(event(unread(3), "https://b.example", b.win), [a.bus, b.bus]);
    expect(a.onMessage).not.toHaveBeenCalled();
    expect(b.onMessage).toHaveBeenCalledExactlyOnceWith({ type: "unread", count: 3 });
  });

  test("routeMessage stops at the first bus that claims the event", () => {
    const a = setup("https://a.example");
    const second = { handle: vi.fn(() => true), post: vi.fn() };
    routeMessage(event(unread(1), "https://a.example", a.win), [a.bus, second]);
    expect(a.onMessage).toHaveBeenCalledOnce();
    expect(second.handle).not.toHaveBeenCalled();
  });

  test("a token is posted only to the frame's own origin", () => {
    const { bus, win } = setup();
    bus.post({ type: "token", token: "t" });
    expect(win.postMessage).toHaveBeenCalledExactlyOnceWith(
      { brownie: "shell", v: 1, type: "token", token: "t" },
      "https://a.example",
    );
    expect(win.postMessage.mock.calls[0]?.[1]).not.toBe("*");
  });

  test("more than 50 messages in a second are dropped", () => {
    let t = 10_000;
    const { bus, win, onMessage } = setup("https://a.example", () => t);
    for (let i = 0; i < 60; i++) {
      bus.handle(event(unread(i), "https://a.example", win));
      t += 10; // 60 messages over 600 ms
    }
    expect(onMessage).toHaveBeenCalledTimes(50);
    // The window rolls: a second after the first message, room opens up one by one.
    t = 11_000;
    bus.handle(event(unread(99), "https://a.example", win));
    expect(onMessage).toHaveBeenCalledTimes(51);
    bus.handle(event(unread(100), "https://a.example", win));
    expect(onMessage).toHaveBeenCalledTimes(51);
  });
});
