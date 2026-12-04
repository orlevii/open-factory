import type { ViewportInput } from "@open-factory/shared";
import { VIEWPORT_CODE_MAX, VIEWPORT_KEY_MAX, VIEWPORT_TEXT_MAX } from "@open-factory/shared";
import { droppedShortcut } from "@open-factory/shared/browser-shortcuts";
import { useEffect, useRef } from "react";
import { useMedia } from "@/lib/breakpoints";
import { clampCoord, mapPoint } from "./map-point";
import { PasteSink } from "./paste-sink";
import { isLive, useViewport, type ViewportActions } from "./viewport-context";

/**
 * Desktop input on the frame (viewport spec §8.3, amendment D). Nothing here is logged, stored or kept
 * past the message it becomes: typed input goes straight to `actions.send` and nowhere else.
 */

/** The strip's Hand back while driving: F6 moves focus there. */
export const handBackId = (agentRef: string) => `viewport-hand-back-${agentRef}`;
/** The hand-back note's field, which replaces Hand back while it is open: F6 goes there instead. */
export const handBackNoteId = (agentRef: string) => `viewport-hand-back-note-${agentRef}`;
/** The most characters (code points) one paste typed as key pairs sends (the phone keyboard's); the strip
 *  says when a paste was cut. */
export const PASTE_MAX = 2000;
/** Messages sent per task while a paste goes out (200 key pairs), so a long paste doesn't freeze the tab. */
const SEND_BATCH = 400;
/** The muted "Typing goes to the browser · F6 to leave" hint that describes the driven frame. */
export const keysHintId = (agentRef: string) => `viewport-keys-hint-${agentRef}`;

type Key = Extract<ViewportInput, { type: "key" }>;
type Mouse = Extract<ViewportInput, { type: "mouse" }>;
type Mods = Pick<KeyboardEvent, "altKey" | "ctrlKey" | "metaKey" | "shiftKey">;
type KeyEv = Mods & Pick<KeyboardEvent, "key" | "code" | "getModifierState">;

/** The modifiers as CDP's bitmask: Alt 1, Ctrl 2, Meta 4, Shift 8. */
export function modifierBits(e: Mods): number {
  return (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
}

const withMods = (n: number) => (n ? { modifiers: n } : {});

const oneChar = (key: string) => Array.from(key).length === 1;

/** The character a key would type with no modifier but Shift, for letter and digit keys. */
function plainChar(code: string): string | undefined {
  const m = /^(?:Key([A-Z])|Digit(\d))$/.exec(code);
  return m ? (m[1]?.toLowerCase() ?? m[2]) : undefined;
}

/**
 * AltGr typed this key: the browser says so (`AltGraph`), or, as Windows reports AltGr, Ctrl+Alt gave a
 * character its letter or digit key doesn't plainly type (`@` on Q in German, `ą` on A in Polish, `\` on
 * ß). Ctrl+Alt+A stays a chord. The cost: Ctrl+Alt on a punctuation key types it.
 */
function isAltGr(e: KeyEv): boolean {
  if (e.getModifierState?.("AltGraph")) return true;
  if (!(e.ctrlKey && e.altKey) || e.metaKey || !oneChar(e.key)) return false;
  return e.key.toLowerCase() !== plainChar(e.code);
}

/** The `text` a key types, if any: one character with no Ctrl/Meta chord (AltGr isn't one); Enter types a
 *  carriage return. */
function typedText(e: KeyEv, altGr: boolean): string | undefined {
  if (altGr) return oneChar(e.key) ? e.key : undefined;
  if (e.ctrlKey || e.metaKey) return undefined;
  if (e.key === "Enter") return "\r";
  return oneChar(e.key) ? e.key : undefined;
}

/**
 * One key down/up pair per character of pasted text, in order. Characters are code points
 * (`Array.from`), so a surrogate pair (an emoji) is one key. A line break is Enter (a CRLF is one) and
 * a tab is Tab. Every message fits the wire limits: a code point is at most 2 UTF-16 units.
 */
export function textToKeyPairs(text: string): Key[] {
  const out: Key[] = [];
  const chars = Array.from(text);
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i] as string;
    if (c === "\r" && chars[i + 1] === "\n") continue;
    const down: Key =
      c === "\n" || c === "\r"
        ? { type: "key", event: "down", key: "Enter", text: "\r" }
        : c === "\t"
          ? { type: "key", event: "down", key: "Tab" }
          : { type: "key", event: "down", key: c, text: c };
    out.push(down, { type: "key", event: "up", key: down.key });
  }
  return out;
}

/** What an input queue reads at send time: the latest render's drive and actions. */
type LiveInput = {
  readonly current: Pick<ViewportActions, "send" | "notify"> & { driving: boolean };
};

/**
 * The frame's outgoing input, shared by the desktop keys and mouse and the phone's touch and keyboard.
 * Input sends at once, except behind a paste still going out: then it queues and follows in order, in
 * batches of `SEND_BATCH` messages, one batch per task (`setTimeout`, so a background tab still finishes).
 * Nothing is sent once the drive has ended.
 *
 * - `sendText`: one key pair per character (`textToKeyPairs`), cut at `PASTE_MAX` code points, with the
 *   strip's notice when cut.
 * - `cancel`: drops what is still queued (the frame or field lost focus); while driving, a key already
 *   sent down gets its up first.
 * - `forget`: drops everything, sending nothing (the drive ended).
 */
export function createInputQueue(live: LiveInput) {
  let queue: ViewportInput[] = [];
  let drainTimer: ReturnType<typeof setTimeout> | null = null;
  /** The last message the queue sent: a key down whose up is still queued must not stay down remotely. */
  let lastDrained: ViewportInput | null = null;
  const drain = () => {
    drainTimer = null;
    if (!live.current.driving) {
      queue = [];
      return;
    }
    for (const m of queue.splice(0, SEND_BATCH)) {
      live.current.send(m);
      lastDrained = m;
    }
    if (queue.length > 0) drainTimer = setTimeout(drain, 0);
  };
  const forget = () => {
    queue = [];
    lastDrained = null;
    if (drainTimer !== null) clearTimeout(drainTimer);
    drainTimer = null;
  };
  const cancel = () => {
    const next = queue[0];
    const last = lastDrained;
    forget();
    if (
      live.current.driving &&
      last?.type === "key" &&
      last.event === "down" &&
      next?.type === "key" &&
      next.event === "up" &&
      next.key === last.key &&
      next.code === last.code
    )
      live.current.send(next);
  };
  const send = (m: ViewportInput) => {
    if (queue.length > 0) queue.push(m);
    else live.current.send(m);
  };
  const sendAll = (ms: ViewportInput[]) => {
    const idle = queue.length === 0;
    queue = queue.concat(ms);
    if (idle) drain();
  };
  const sendText = (text: string) => {
    const chars = Array.from(text);
    if (chars.length > PASTE_MAX) live.current.notify({ kind: "paste_truncated", max: PASTE_MAX });
    sendAll(textToKeyPairs(chars.slice(0, PASTE_MAX).join("")));
  };
  return { send, sendAll, sendText, cancel, forget };
}

/**
 * ⌘K / Ctrl+K stays with the app (the palette), and ⌘V / Ctrl+V and Shift+Insert become the paste sink's
 * `paste` event. V is matched by its key or its place (`KeyV`), so Ctrl+V on a Cyrillic or Greek layout
 * pastes too.
 */
function leftToTheApp(e: KeyboardEvent): boolean {
  if (e.shiftKey && e.key === "Insert") return true;
  if (!(e.metaKey || e.ctrlKey)) return false;
  const k = e.key.toLowerCase();
  return k === "k" || k === "v" || e.code === "KeyV";
}

/** ⌘L / Ctrl+L: the address bar, as in every browser (design N7, A10). L by its key or its place. */
function toTheAddress(e: KeyboardEvent): boolean {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return false;
  return e.key.toLowerCase() === "l" || e.code === "KeyL";
}

type Button = NonNullable<Mouse["button"]>;
const BUTTON: Record<number, Button | undefined> = { 0: "left", 1: "middle", 2: "right" };
/** A wheel in lines or pages, as pixels. */
const LINE_PX = 16;
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * The frame's desktop keyboard and mouse. Keys go to the browser only while this window drives and the
 * frame has focus (the box, or its paste sink, which holds the box's focus with a fine pointer: browser
 * spec §8.5); then Tab, Shift+Tab, Esc and Enter go remote too, F6 moves focus to Hand back, and ⌘K stays
 * with the app. IME composition never sends. Mouse moves are throttled to animation frames (the latest
 * position wins); press, release and wheel go at once, mapped with `mapPoint`.
 */
export function DesktopInput() {
  const { state, actions, meta } = useViewport();
  const driving = state.you === "driver" && state.phase === "driving";
  const live = useRef({ driving, send: actions.send, notify: actions.notify });
  live.current = { driving, send: actions.send, notify: actions.notify };
  const { boxRef, frameRef, addressRef, startAddressEdit, agent } = meta;
  // "Desktop" is the pointer in use, not the absence of a touch screen (an iPad with a keyboard types
  // through the phone's keyboard field, which handles its paste).
  const fine = !useMedia("(pointer: coarse)");
  const sinkRef = useRef<HTMLTextAreaElement | null>(null);
  /** Forgets what the last drive held or still had to send: set by the listeners' effect. */
  const forget = useRef<() => void>(undefined);

  // The drive ended: what it held is gone with it, so nothing is released later in another drive.
  useEffect(() => {
    if (!driving) forget.current?.();
  }, [driving]);

  // A granted takeover focuses the frame: typing goes to the browser at once.
  useEffect(() => {
    if (driving) boxRef.current?.focus({ preventScroll: true });
  }, [driving, boxRef]);

  useEffect(() => {
    const box = boxRef.current;
    const canvas = frameRef.current;
    if (!box || !canvas) return;
    const { send, forget: forgetQueue } = createInputQueue(live);
    /** The frame holds the keys: the box itself, or its paste sink. */
    const ours = (t: EventTarget | null) => t === box || (t !== null && t === sinkRef.current);
    /** Keys sent down and not yet up, by code (or key): released when focus leaves the frame. */
    const held = new Map<string, Key>();

    const up = (down: Key): Key => ({
      type: "key",
      event: "up",
      key: down.key,
      ...(down.code ? { code: down.code } : {}),
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (!ours(e.target) || !live.current.driving) return;
      if (e.isComposing || e.keyCode === 229) return;
      if (leftToTheApp(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (toTheAddress(e)) {
        // The phone's row has no field until its edit mode starts (a phone or tablet with a keyboard).
        if (addressRef.current) addressRef.current.focus();
        else startAddressEdit.current?.();
        return;
      }
      if (e.key === "F6") {
        // While the hand-back note is open its field stands in for Hand back: F6 always leaves the frame.
        for (const id of [handBackId(agent.ref), handBackNoteId(agent.ref)]) {
          const el = document.getElementById(id);
          if (el && !(el as HTMLButtonElement).disabled) el.focus();
          if (!box.contains(document.activeElement)) return;
        }
        // Neither is there: never a trap, go to the nearest focusable element outside the frame.
        const after = (n: Element) =>
          box.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING;
        const out = [...document.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
          (n) => !box.contains(n) && n !== box,
        );
        (out.find(after) ?? out.at(-1))?.focus();
        return;
      }
      if (e.key.length > VIEWPORT_KEY_MAX || e.code.length > VIEWPORT_CODE_MAX) return;
      const altGr = isAltGr(e);
      const text = typedText(e, altGr);
      // AltGr is how the character is typed, not a chord: its Ctrl and Alt don't go remote.
      const mods = modifierBits(e) & (altGr ? ~3 : ~0);
      // A chord that acts on Chromium's own UI (a tab, a window, a browser page) never goes up: the server
      // drops it too. Not held, so its key-up stays here as well.
      if (droppedShortcut({ key: e.key, code: e.code, modifiers: mods })) return;
      const down: Key = {
        type: "key",
        event: "down",
        key: e.key,
        ...(e.code ? { code: e.code } : {}),
        ...(text !== undefined && text.length <= VIEWPORT_TEXT_MAX ? { text } : {}),
        ...withMods(mods),
      };
      held.set(e.code || e.key, down);
      send(down);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (!ours(e.target)) return;
      const down = held.get(e.code || e.key);
      if (!down) return;
      e.preventDefault();
      e.stopPropagation();
      held.delete(e.code || e.key);
      if (live.current.driving) send(up(down));
    };
    // The box's focus moves into the paste sink while there is one (its tabindex, a click, a granted
    // takeover, focus coming back from the strip or the address bar).
    const onFocus = () => sinkRef.current?.focus({ preventScroll: true });

    // --- mouse ---
    // `rect` is the canvas's own on-screen box. A phone zoom (`useZoom`) is a translate-and-scale transform
    // on the canvas, so this rect is already the zoomed image's and the zoom passed is fit: mapping it is
    // the same as mapping the box's rect through the zoom. Never pass both, which would zoom twice.
    const point = (e: MouseEvent) =>
      mapPoint(
        e.clientX,
        e.clientY,
        canvas.getBoundingClientRect(),
        { width: canvas.width, height: canvas.height },
        { scale: 1, x: 0, y: 0 },
      );
    let pendingMove: { x: number; y: number; modifiers: number } | null = null;
    let raf: number | null = null;
    let last: { x: number; y: number } | null = null;
    const pressed = new Set<Button>();
    const flushMove = () => {
      raf = null;
      const m = pendingMove;
      pendingMove = null;
      if (!m || !live.current.driving) return;
      send({ type: "mouse", event: "move", x: m.x, y: m.y, ...withMods(m.modifiers) });
    };
    /** A press, release or wheel carries its own point: a move still waiting would only arrive late. */
    const dropMove = () => {
      pendingMove = null;
    };
    const onMove = (e: MouseEvent) => {
      if (!live.current.driving) return;
      const p = point(e);
      if (!p) return;
      last = p;
      pendingMove = { ...p, modifiers: modifierBits(e) };
      raf ??= requestAnimationFrame(flushMove);
    };
    const button = (e: MouseEvent, ev: "press" | "release") => {
      const b = BUTTON[e.button];
      if (!b) return;
      const p = point(e) ?? (ev === "release" && pressed.has(b) ? last : null);
      if (!p) return;
      dropMove();
      last = p;
      if (ev === "press") pressed.add(b);
      else if (!pressed.delete(b)) return;
      send({
        type: "mouse",
        event: ev,
        x: p.x,
        y: p.y,
        button: b,
        clicks: Math.min(10, Math.max(1, e.detail)),
        ...withMods(modifierBits(e)),
      });
    };
    const onDown = (e: MouseEvent) => {
      if (!live.current.driving) return;
      // No text selection or native drag on the frame; the click focuses it (keys go here).
      e.preventDefault();
      box.focus({ preventScroll: true });
      button(e, "press");
    };
    // On the window: a release after the pointer left the image still lets go of the remote button.
    const onUp = (e: MouseEvent) => {
      if (!live.current.driving || pressed.size === 0) return;
      button(e, "release");
    };
    const onWheel = (e: WheelEvent) => {
      if (!live.current.driving) return;
      const p = point(e);
      if (!p) return;
      e.preventDefault();
      dropMove();
      const unit = e.deltaMode === 1 ? LINE_PX : e.deltaMode === 2 ? canvas.height : 1;
      send({
        type: "mouse",
        event: "wheel",
        x: p.x,
        y: p.y,
        deltaX: clampCoord(e.deltaX * unit),
        deltaY: clampCoord(e.deltaY * unit),
        ...withMods(modifierBits(e)),
      });
    };
    const onContextMenu = (e: MouseEvent) => {
      if (live.current.driving) e.preventDefault();
    };

    // Focus leaving the frame (F6, a click elsewhere, the window) releases what is still held remotely:
    // keys, and mouse buttons at the last point. Focus moving between the box and its sink stays in it.
    const onBlur = (e: FocusEvent) => {
      if (e.relatedTarget instanceof Node && box.contains(e.relatedTarget)) return;
      const keys = [...held.values()];
      const buttons = [...pressed];
      held.clear();
      pressed.clear();
      if (!live.current.driving) return;
      for (const k of keys) send(up(k));
      if (last)
        for (const b of buttons)
          send({ type: "mouse", event: "release", x: last.x, y: last.y, button: b, clicks: 1 });
    };
    forget.current = () => {
      held.clear();
      pressed.clear();
      pendingMove = null;
      forgetQueue();
    };

    box.addEventListener("keydown", onKeyDown);
    box.addEventListener("keyup", onKeyUp);
    box.addEventListener("focus", onFocus);
    box.addEventListener("focusout", onBlur);
    canvas.addEventListener("mousemove", onMove);
    canvas.addEventListener("mousedown", onDown);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("mouseup", onUp);
    return () => {
      box.removeEventListener("keydown", onKeyDown);
      box.removeEventListener("keyup", onKeyUp);
      box.removeEventListener("focus", onFocus);
      box.removeEventListener("focusout", onBlur);
      canvas.removeEventListener("mousemove", onMove);
      canvas.removeEventListener("mousedown", onDown);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("mouseup", onUp);
      if (raf !== null) cancelAnimationFrame(raf);
      forget.current?.();
      forget.current = undefined;
    };
  }, [boxRef, frameRef, addressRef, startAddressEdit, agent.ref]);

  // Only while there is a browser to type into: the ring and the keys go with it.
  const sink = driving && fine && isLive(state) && !state.gaveUp;
  return sink ? <PasteSink field={sinkRef} /> : null;
}
