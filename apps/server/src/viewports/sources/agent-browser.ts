import {
  VIEWPORT_TITLE_MAX,
  VIEWPORT_URL_MAX,
  type ViewportInput,
  type ViewportServerMessage,
} from "@open-factory/shared";
import type { ViewportSource } from "./types.ts";

const MOUSE_EVENT = {
  press: "mousePressed",
  release: "mouseReleased",
  move: "mouseMoved",
  wheel: "mouseWheel",
} as const;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** The page's own text is the agent's to set, so it is cut to the wire's limits, never splitting a surrogate pair. */
const cut = (s: string, max: number) => {
  if (s.length <= max) return s;
  const end = /[\uD800-\uDBFF]/.test(s.charAt(max - 1)) ? max - 1 : max;
  return s.slice(0, end);
};

/** The ack the browser sends after it draws frame `seq`, forwarded upstream (the relay never acks on receipt). */
export const ackUpstream = (seq: number) => ({ type: "ack", seq });
export const configUpstream = (maxFps: number) => ({ type: "config", maxFps });

/** Viewport spec §3.2: agent-browser's stream adapter. Never logs message bodies (typed input stays private). */
export const agentBrowserSource: ViewportSource = {
  kind: "agent-browser",
  path: ({ maxFps }) => `/?pacing=ack&maxFps=${maxFps}`,

  fromUpstream(raw: unknown): ViewportServerMessage[] {
    if (!isRecord(raw)) return [];
    switch (raw.type) {
      case "frame": {
        const m = raw.metadata;
        if (
          typeof raw.data !== "string" ||
          !num(raw.seq) ||
          !Number.isInteger(raw.seq) ||
          !isRecord(m) ||
          !num(m.deviceWidth) ||
          !num(m.deviceHeight)
        )
          return [];
        return [
          {
            type: "frame",
            seq: raw.seq,
            jpeg: raw.data,
            width: m.deviceWidth,
            height: m.deviceHeight,
          },
        ];
      }
      // Spec §3.2 lists a `url` upstream message, but agent-browser reports the page through `tabs`
      // (the captured samples have no `url` message), so `url` has no case here.
      case "tabs": {
        if (!Array.isArray(raw.tabs)) return [];
        const tab = raw.tabs.find((t) => isRecord(t) && t.active === true);
        if (!isRecord(tab) || typeof tab.url !== "string") return [];
        return [
          {
            type: "page",
            url: cut(tab.url, VIEWPORT_URL_MAX),
            title: cut(typeof tab.title === "string" ? tab.title : "", VIEWPORT_TITLE_MAX),
          },
        ];
      }
      case "status":
        return typeof raw.connected === "boolean"
          ? [{ type: "source", connected: raw.connected }]
          : [];
      default:
        return [];
    }
  },

  toUpstream(i: ViewportInput): unknown[] {
    if (i.type === "mouse") {
      return [
        {
          type: "input_mouse",
          eventType: MOUSE_EVENT[i.event],
          x: i.x,
          y: i.y,
          ...(i.button !== undefined && { button: i.button }),
          ...(i.clicks !== undefined && { clickCount: i.clicks }),
          ...(i.deltaX !== undefined && { deltaX: i.deltaX }),
          ...(i.deltaY !== undefined && { deltaY: i.deltaY }),
          ...(i.modifiers !== undefined && { modifiers: i.modifiers }),
        },
      ];
    }
    return [
      {
        type: "input_keyboard",
        eventType: i.event === "down" ? "keyDown" : "keyUp",
        key: i.key,
        ...(i.code !== undefined && { code: i.code }),
        ...(i.text !== undefined && { text: i.text }),
        ...(i.modifiers !== undefined && { modifiers: i.modifiers }),
      },
    ];
  },
};
