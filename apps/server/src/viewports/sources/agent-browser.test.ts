import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { ackUpstream, configUpstream, agentBrowserSource as src } from "./agent-browser.ts";

describe("agent-browser source", () => {
  test("path", () => {
    expect(src.path({ maxFps: 12 })).toBe("/?pacing=ack&maxFps=12");
  });
  test("a frame maps width and height from metadata.deviceWidth/Height", () => {
    expect(
      src.fromUpstream({
        type: "frame",
        data: "AAAA",
        seq: 7,
        metadata: { deviceWidth: 1366, deviceHeight: 682, scrollOffsetY: 0 },
      }),
    ).toEqual([{ type: "frame", seq: 7, jpeg: "AAAA", width: 1366, height: 682 }]);
  });
  test("tabs with an active tab becomes page{url,title}", () => {
    expect(
      src.fromUpstream({
        type: "tabs",
        tabs: [
          { active: false, url: "http://a", title: "A" },
          { active: true, url: "http://b", title: "B" },
        ],
      }),
    ).toEqual([{ type: "page", url: "http://b", title: "B" }]);
    expect(
      src.fromUpstream({ type: "tabs", tabs: [{ active: false, url: "x", title: "" }] }),
    ).toEqual([]);
  });
  test("a page's title is cut to 512 and its URL to 2048, never splitting a surrogate pair", () => {
    const url = `https://a.test/${"u".repeat(3000)}`;
    const title = `${"t".repeat(511)}😀rest`;
    const [page] = src.fromUpstream({ type: "tabs", tabs: [{ active: true, url, title }] });
    expect(page).toEqual({ type: "page", url: url.slice(0, 2048), title: "t".repeat(511) });
    const [short] = src.fromUpstream({
      type: "tabs",
      tabs: [{ active: true, url: "https://a.test/", title: `${"t".repeat(510)}😀` }],
    });
    expect(short).toMatchObject({ title: `${"t".repeat(510)}😀` });
  });
  test("status becomes source", () => {
    expect(src.fromUpstream({ type: "status", connected: true, engine: "firefox" })).toEqual([
      { type: "source", connected: true },
    ]);
  });
  test.each([
    "console",
    "unknown",
    {},
    null,
    5,
    [],
    { type: "frame" },
    { type: "frame", data: 1, seq: 1, metadata: {} },
  ])("%s upstream is dropped", (raw) => {
    expect(src.fromUpstream(raw)).toEqual([]);
  });
  test("real captured samples map", () => {
    const samples = JSON.parse(
      readFileSync(new URL("./__fixtures__/agent-browser-samples.json", import.meta.url), "utf8"),
    );
    expect(src.fromUpstream(samples.status)).toEqual([{ type: "source", connected: true }]);
    expect(src.fromUpstream(samples.tabs)[0]).toMatchObject({ type: "page" });
    expect(src.fromUpstream(samples.frame)[0]).toMatchObject({
      type: "frame",
      seq: 889,
      width: 1366,
      height: 682,
    });
  });
  test("key down with text maps to keyDown with text", () => {
    expect(src.toUpstream({ type: "key", event: "down", key: "a", text: "a" })).toEqual([
      { type: "input_keyboard", eventType: "keyDown", key: "a", text: "a" },
    ]);
    expect(
      src.toUpstream({ type: "key", event: "up", key: "a", code: "KeyA", modifiers: 2 }),
    ).toEqual([
      { type: "input_keyboard", eventType: "keyUp", key: "a", code: "KeyA", modifiers: 2 },
    ]);
  });
  test("mouse maps events and fields", () => {
    expect(
      src.toUpstream({
        type: "mouse",
        event: "press",
        x: 1,
        y: 2,
        button: "left",
        clicks: 1,
        modifiers: 0,
      }),
    ).toEqual([
      {
        type: "input_mouse",
        eventType: "mousePressed",
        x: 1,
        y: 2,
        button: "left",
        clickCount: 1,
        modifiers: 0,
      },
    ]);
    expect(
      src.toUpstream({ type: "mouse", event: "wheel", x: 1, y: 2, deltaX: 0, deltaY: 40 }),
    ).toEqual([
      { type: "input_mouse", eventType: "mouseWheel", x: 1, y: 2, deltaX: 0, deltaY: 40 },
    ]);
    expect(src.toUpstream({ type: "mouse", event: "release", x: 0, y: 0 })[0]).toMatchObject({
      eventType: "mouseReleased",
    });
    expect(src.toUpstream({ type: "mouse", event: "move", x: 0, y: 0 })[0]).toMatchObject({
      eventType: "mouseMoved",
    });
  });
  test("ack and config pass through", () => {
    expect(ackUpstream(3)).toEqual({ type: "ack", seq: 3 });
    expect(configUpstream(10)).toEqual({ type: "config", maxFps: 10 });
  });
});
