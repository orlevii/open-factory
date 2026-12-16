import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { frameOf, SHELL_ORIGIN, setupShell, workspace } from "~/test-shell.tsx";
import { listenForWorkerOpen, openTarget } from "./open-listener.ts";

const stored = (host: string) => host === "a.example" || host === "b.example";

describe("the worker's open URL, read as untrusted", () => {
  test.each([
    ["/w/a.example/tasks/T-1", { host: "a.example", path: "/tasks/T-1" }],
    ["/w/a.example/s?q=a%20b#h", { host: "a.example", path: "/s?q=a%20b#h" }],
    ["/w/b.example", { host: "b.example", path: "/" }],
  ])("%s opens that workspace's page", (url, target) => {
    expect(openTarget(url, stored, SHELL_ORIGIN)).toEqual(target);
  });

  test.each([
    ["/", "the app: the window stays on its workspace"],
    ["/w/gone.example/tasks", "a workspace no longer stored"],
    ["//evil.example/w/a.example/", "another origin"],
    ["https://evil.example/w/a.example/", "an absolute URL"],
    [`${SHELL_ORIGIN}/w/a.example/`, "an absolute URL, even of this origin"],
    ["/\\evil.example", "a backslash"],
    ["/w/a.example/%2F%2Fevil.example", "a path the frame URL builder refuses"],
    ["/add", "a page that isn't a workspace's"],
    ["/w/a.example/../b.example/settings", "a dot segment that crosses to another workspace"],
    ["/w/a.example/%2e%2e/b.example/x", "an encoded dot segment"],
    ["/w/a.example/%2E%2E/b.example/x", "an encoded dot segment, upper case"],
    ["/w/a.example/x/..", "a trailing dot segment"],
    ["/w/a.example/./x", "a single dot segment"],
    ["/w/./b.example/x", "a dot segment before the host"],
    ["/w/a.example%2f..%2fb.example/x", "an encoded slash"],

    [42, "not a string"],
    [undefined, "nothing"],
  ] as [unknown, string][])("%s opens nothing (%s)", (url) => {
    expect(openTarget(url, stored, SHELL_ORIGIN)).toBeNull();
  });
});

describe("listening for the worker", () => {
  test("only an `open` message reaches the handler, with its URL", () => {
    const container = new EventTarget() as EventTarget & { startMessages?: () => void };
    container.startMessages = vi.fn();
    const onOpen = vi.fn();
    const stop = listenForWorkerOpen(container as unknown as ServiceWorkerContainer, onOpen);
    expect(container.startMessages).toHaveBeenCalled();
    container.dispatchEvent(new MessageEvent("message", { data: { type: "open", url: "/w/a/" } }));
    container.dispatchEvent(new MessageEvent("message", { data: { type: "other", url: "/x" } }));
    container.dispatchEvent(new MessageEvent("message", { data: "open" }));
    expect(onOpen.mock.calls).toEqual([["/w/a/"]]);
    stop();
    container.dispatchEvent(new MessageEvent("message", { data: { type: "open", url: "/w/a/" } }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  test("a browser without service workers listens to nothing", () => {
    expect(() => listenForWorkerOpen(undefined, vi.fn())()).not.toThrow();
  });
});

describe("a notification click in an open shell", () => {
  const A = workspace("a.example", 0);
  const B = workspace("b.example", 1);
  let container: EventTarget;

  beforeEach(async () => {
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase("brownie-shell");
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
    container = new EventTarget();
    Object.defineProperty(navigator, "serviceWorker", { value: container, configurable: true });
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, "serviceWorker");
  });

  const open = (url: unknown) =>
    act(() => {
      container.dispatchEvent(new MessageEvent("message", { data: { type: "open", url } }));
    });

  test("a click for a live workspace navigates its frame without reloading it", async () => {
    const { history, value } = await setupShell("/w/b.example/", [A, B]);
    act(() => value().actions.open("a.example"));
    await waitFor(() => expect(history.location.pathname).toBe("/w/a.example/"));
    const el = frameOf(B);
    const src = el.getAttribute("src");
    const post = vi.spyOn(el.contentWindow as Window, "postMessage");
    open("/w/b.example/tasks/T-1");
    await waitFor(() => expect(history.location.pathname).toBe("/w/b.example/tasks/T-1"));
    expect(post).toHaveBeenCalledWith(
      { brownie: "shell", v: 1, type: "navigate", path: "/tasks/T-1" },
      B.origin,
    );
    expect(frameOf(B)).toBe(el);
    expect(el.getAttribute("src")).toBe(src);
  });

  test("a click for a workspace without a frame opens it at the page", async () => {
    const { history } = await setupShell("/w/a.example/", [A, B]);
    open("/w/b.example/tasks/T-1");
    await waitFor(() => expect(history.location.pathname).toBe("/w/b.example/tasks/T-1"));
    expect(frameOf(B).getAttribute("src")).toBe(
      `https://b.example/tasks/T-1?embed=${encodeURIComponent(SHELL_ORIGIN)}&v=1`,
    );
  });

  test("a click for a removed workspace, or a URL from elsewhere, leaves the shell where it is", async () => {
    const { history } = await setupShell("/w/a.example/inbox", [A, B]);
    const length = history.length;
    for (const url of [
      "/",
      "/w/gone.example/x",
      "//evil.example/",
      "https://evil.example/w/b.example/",
    ])
      open(url);
    await act(async () => {});
    expect(history.location.href).toBe("/w/a.example/inbox");
    expect(history.length).toBe(length);
  });
});
