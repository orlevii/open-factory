import type { ViewportInput } from "@open-factory/shared";
import { VIEWPORT_CODE_MAX, VIEWPORT_KEY_MAX, VIEWPORT_TEXT_MAX } from "@open-factory/shared";
import { useEffect, useRef } from "react";
import { mapPoint } from "./map-point";
import { useViewport } from "./viewport-context";

/**
 * Desktop input on the frame (viewport spec §8.3, amendment D). Nothing here is logged, stored or kept
 * past the message it becomes: typed input goes straight to `actions.send` and nowhere else.
 */

/** The strip's Hand back while driving: F6 moves focus there. */
export const handBackId = (agentRef: string) => `viewport-hand-back-${agentRef}`;
/** The muted "Typing goes to the browser · F6 to leave" hint that describes the driven frame. */
export const keysHintId = (agentRef: string) => `viewport-keys-hint-${agentRef}`;

type Key = Extract<ViewportInput, { type: "key" }>;
type Mouse = Extract<ViewportInput, { type: "mouse" }>;
type Mods = Pick<KeyboardEvent, "altKey" | "ctrlKey" | "metaKey" | "shiftKey">;

/** The modifiers as CDP's bitmask: Alt 1, Ctrl 2, Meta 4, Shift 8. */
export function modifierBits(e: Mods): number {
  return (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
}

const withMods = (n: number) => (n ? { modifiers: n } : {});

/** The `text` a key types, if any: one character with no Ctrl/Meta chord; Enter types a carriage return. */
function typedText(key: string, e: Mods): string | undefined {
  if (e.ctrlKey || e.metaKey) return undefined;
  if (key === "Enter") return "\r";
  return Array.from(key).length === 1 ? key : undefined;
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

/** ⌘K / Ctrl+K stays with the app (the palette), and ⌘V / Ctrl+V becomes the `paste` event. */
function leftToTheApp(e: KeyboardEvent): boolean {
  if (!(e.metaKey || e.ctrlKey)) return false;
  const k = e.key.toLowerCase();
  return k === "k" || k === "v";
}

type Button = NonNullable<Mouse["button"]>;
const BUTTON: Record<number, Button | undefined> = { 0: "left", 1: "middle", 2: "right" };
/** A wheel in lines or pages, as pixels. */
const LINE_PX = 16;
const COORD_MAX = 1e6;
const clampCoord = (n: number) => Math.max(-COORD_MAX, Math.min(COORD_MAX, n));

/**
 * The frame's desktop keyboard and mouse. Keys go to the browser only while this window drives and the
 * frame itself has focus; then Tab, Shift+Tab, Esc and Enter go remote too, F6 moves focus to Hand back,
 * and ⌘K stays with the app. IME composition never sends. Mouse moves are throttled to animation frames
 * (the latest position wins); press, release and wheel go at once, mapped with `mapPoint`.
 */
export function DesktopInput() {
  const { state, actions, meta } = useViewport();
  const driving = state.you === "driver" && state.phase === "driving";
  const live = useRef({ driving, send: actions.send });
  live.current = { driving, send: actions.send };
  const { boxRef, frameRef, agent } = meta;

  // A granted takeover focuses the frame: typing goes to the browser at once.
  useEffect(() => {
    if (driving) boxRef.current?.focus({ preventScroll: true });
  }, [driving, boxRef]);

  useEffect(() => {
    const box = boxRef.current;
    const canvas = frameRef.current;
    if (!box || !canvas) return;
    const send = (m: ViewportInput) => live.current.send(m);
    /** Keys sent down and not yet up, by code (or key): released when focus leaves the frame. */
    const held = new Map<string, Key>();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target !== box || !live.current.driving) return;
      if (e.isComposing || e.keyCode === 229) return;
      if (leftToTheApp(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "F6") {
        document.getElementById(handBackId(agent.ref))?.focus();
        return;
      }
      if (e.key.length > VIEWPORT_KEY_MAX || e.code.length > VIEWPORT_CODE_MAX) return;
      const text = typedText(e.key, e);
      const down: Key = {
        type: "key",
        event: "down",
        key: e.key,
        ...(e.code ? { code: e.code } : {}),
        ...(text !== undefined && text.length <= VIEWPORT_TEXT_MAX ? { text } : {}),
        ...withMods(modifierBits(e)),
      };
      held.set(e.code || e.key, down);
      send(down);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.target !== box) return;
      const down = held.get(e.code || e.key);
      if (!down) return;
      e.preventDefault();
      e.stopPropagation();
      held.delete(e.code || e.key);
      if (live.current.driving) send(up(down));
    };
    const up = (down: Key): Key => ({
      type: "key",
      event: "up",
      key: down.key,
      ...(down.code ? { code: down.code } : {}),
    });
    // Focus leaving the frame (F6, a click elsewhere, the window) releases what is still held remotely.
    const onBlur = () => {
      const keys = [...held.values()];
      held.clear();
      if (live.current.driving) for (const k of keys) send(up(k));
    };
    const onPaste = (e: ClipboardEvent) => {
      if (e.target !== box || !live.current.driving) return;
      e.preventDefault();
      e.stopPropagation();
      for (const m of textToKeyPairs(e.clipboardData?.getData("text") ?? "")) send(m);
    };

    // --- mouse ---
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

    box.addEventListener("keydown", onKeyDown);
    box.addEventListener("keyup", onKeyUp);
    box.addEventListener("blur", onBlur);
    box.addEventListener("paste", onPaste);
    canvas.addEventListener("mousemove", onMove);
    canvas.addEventListener("mousedown", onDown);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("mouseup", onUp);
    return () => {
      box.removeEventListener("keydown", onKeyDown);
      box.removeEventListener("keyup", onKeyUp);
      box.removeEventListener("blur", onBlur);
      box.removeEventListener("paste", onPaste);
      canvas.removeEventListener("mousemove", onMove);
      canvas.removeEventListener("mousedown", onDown);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("mouseup", onUp);
      if (raf !== null) cancelAnimationFrame(raf);
      held.clear();
    };
  }, [boxRef, frameRef, agent.ref]);

  return null;
}
