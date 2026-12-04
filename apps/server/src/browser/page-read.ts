import type { SessionClock } from "../viewports/sessions.ts";
import type { CdpClient } from "./cdp-client.ts";

/**
 * Reads into a page for the view (spec §5.3, §7.4): only through an isolated world (`Page.createIsolatedWorld` plus
 * `Runtime.evaluate{contextId}`), never `Runtime.enable`, so the page can't observe them (HANDOFF: leak-free). Every
 * expression is a constant of this file; the only arguments are numbers, written with `JSON.stringify` of a finite
 * number, never anything from the page. Page content is never logged.
 */

export type Rect = { x: number; y: number; width: number; height: number };

/** How long an out-of-process iframe gets to answer a focus or hit read before it counts as editable (§7.4). */
export const IFRAME_READ_TIMEOUT_MS = 50;
/** Nested frames followed at most (same-origin documents and out-of-process iframes together). */
const MAX_FRAME_DEPTH = 8;
/** Nested open shadow roots followed at most per element. */
const MAX_SHADOW_DEPTH = 32;
/** How long the top frame gets to answer a focus or hit read (a JS dialog freezes it) before it counts as editable. */
export const PAGE_READ_TIMEOUT_MS = 1000;

/** `document.visibilityState` of the frame. */
export const VISIBILITY_EXPR = "document.visibilityState";

/** Shared by the focus and hit reads: what counts as a text field (§7.4), and a box offset by the frames above. */
const COMMON = `
  const TEXT = ["text", "search", "email", "url", "tel", "password", "number"];
  const tag = (el) => String((el && el.tagName) || "").toUpperCase();
  const editable = (el) => {
    if (!el) return false;
    if (el.isContentEditable) return true;
    if (tag(el) === "TEXTAREA") return !el.disabled && !el.readOnly;
    if (tag(el) === "INPUT")
      return TEXT.includes(String(el.type || "text").toLowerCase()) && !el.disabled && !el.readOnly;
    return false;
  };
  const isFrame = (el) => tag(el) === "IFRAME" || tag(el) === "FRAME";
  const box = (r, ox, oy) => ({ x: r.left + ox, y: r.top + oy, width: r.width, height: r.height });
  const inner = (el) => {
    try {
      return el.contentDocument || null;
    } catch {
      return null;
    }
  };
`;

/**
 * The focused element (spec §7.4): `document.activeElement` through open shadow roots and same-origin frames. Mode 0
 * answers `{editable, rect?}` (rect in CSS pixels of the top frame), or `{frame: true, rect}` for a frame it can't
 * enter (an out-of-process iframe: read through its own session). Mode 1 answers that frame element itself.
 */
const FOCUS_FN = `(mode) => {
  ${COMMON}
  let doc = document;
  let ox = 0;
  let oy = 0;
  for (let depth = 0; depth < ${MAX_FRAME_DEPTH}; depth++) {
    let el = doc.activeElement;
    for (let s = 0; el && el.shadowRoot && el.shadowRoot.activeElement && s < ${MAX_SHADOW_DEPTH}; s++)
      el = el.shadowRoot.activeElement;
    if (!el) break;
    if (isFrame(el)) {
      const r = el.getBoundingClientRect();
      const d = inner(el);
      if (d) {
        doc = d;
        ox += r.left + (el.clientLeft || 0);
        oy += r.top + (el.clientTop || 0);
        continue;
      }
      if (mode === 1) return el;
      return {
        editable: false,
        frame: true,
        rect: box(
          { left: r.left + (el.clientLeft || 0), top: r.top + (el.clientTop || 0), width: r.width, height: r.height },
          ox,
          oy,
        ),
      };
    }
    if (mode === 1) return null;
    return editable(el) ? { editable: true, rect: box(el.getBoundingClientRect(), ox, oy) } : { editable: false };
  }
  return mode === 1 ? null : { editable: false };
}`;

/**
 * What's under (x, y), CSS pixels of the frame (spec §7.4): `elementFromPoint` through open shadow roots and
 * same-origin frames; a label counts as its control. Mode 0 answers `{editable}`, or `{frame: true, x, y}` (the point
 * inside that frame's content) for a frame it can't enter. Mode 1 answers that frame element itself.
 */
const HIT_FN = `(x, y, mode) => {
  ${COMMON}
  let doc = document;
  for (let depth = 0; depth < ${MAX_FRAME_DEPTH}; depth++) {
    let el = doc.elementFromPoint(x, y);
    for (let s = 0; el && el.shadowRoot && s < ${MAX_SHADOW_DEPTH}; s++) {
      const deeper = el.shadowRoot.elementFromPoint(x, y);
      if (!deeper || deeper === el) break;
      el = deeper;
    }
    if (!el) break;
    if (isFrame(el)) {
      const r = el.getBoundingClientRect();
      x -= r.left + (el.clientLeft || 0);
      y -= r.top + (el.clientTop || 0);
      const d = inner(el);
      if (d) {
        doc = d;
        continue;
      }
      if (mode === 1) return el;
      return { editable: false, frame: true, x, y };
    }
    if (mode === 1) return null;
    const label = el.closest ? el.closest("label") : null;
    return { editable: editable(el) || editable(label && label.control) };
  }
  return mode === 1 ? null : { editable: false };
}`;

/** The focus read; mode 1 returns the frame element to read through (by reference, for `DOM.describeNode`). */
export const focusedExpr = (mode: 0 | 1) => `(${FOCUS_FN})(${num(mode)})`;
/** The hit read at (x, y); mode 1 returns the frame element under the point. */
export const hitExpr = (x: number, y: number, mode: 0 | 1) =>
  `(${HIT_FN})(${num(x)}, ${num(y)}, ${num(mode)})`;

/** A number argument, as JSON: never anything but a finite number reaches an expression. */
function num(n: number): string {
  if (typeof n !== "number" || !Number.isFinite(n)) throw new Error("page read: not a number");
  return JSON.stringify(n);
}

/** `p`, or `fallback` after `ms` on `clock` (the late answer is dropped). */
export function within<T, F>(clock: SessionClock, p: Promise<T>, ms: number, fallback: F) {
  return new Promise<T | F>((resolve) => {
    const cancel = clock.set(() => resolve(fallback), ms);
    p.then(
      (v) => {
        cancel();
        resolve(v);
      },
      () => {
        cancel();
        resolve(fallback);
      },
    );
  });
}

export type TargetSession = {
  sessionId: string;
  targetId: string;
  type: string;
  /** The session it was attached under (an iframe's page); undefined for the browser level. */
  parent?: string;
};

type AttachedToTarget = { sessionId?: string; targetInfo?: { targetId?: string; type?: string } };

/**
 * The sessions the controller's auto-attach made (spec §5.1), from `Target.attachedToTarget` and
 * `Target.detachedFromTarget`. Created on the connection before auto-attach is turned on, so no target is missed.
 */
export class TargetSessions {
  private readonly bySession = new Map<string, TargetSession>();
  private readonly listeners = new Set<() => void>();

  constructor(cdp: CdpClient) {
    cdp.on("Target.attachedToTarget", (p: AttachedToTarget, parent?: string) => {
      const sessionId = p.sessionId;
      const targetId = p.targetInfo?.targetId;
      if (typeof sessionId !== "string" || typeof targetId !== "string") return;
      this.bySession.set(sessionId, {
        sessionId,
        targetId,
        type: String(p.targetInfo?.type ?? ""),
        ...(parent ? { parent } : {}),
      });
      this.changed();
    });
    cdp.on("Target.detachedFromTarget", (p: { sessionId?: string }) => {
      if (typeof p.sessionId === "string" && this.bySession.delete(p.sessionId)) this.changed();
    });
    cdp.onClose(() => {
      this.bySession.clear();
      this.changed();
    });
  }

  get(sessionId: string): TargetSession | undefined {
    return this.bySession.get(sessionId);
  }

  /** The browser-level session of a page. */
  pageSession(targetId: string): string | undefined {
    for (const s of this.bySession.values())
      if (s.targetId === targetId && s.parent === undefined) return s.sessionId;
    return undefined;
  }

  /** An out-of-process frame's session (its targetId is its frameId), preferably the one under `parent`. */
  frameSession(frameId: string, parent: string): string | undefined {
    let any: string | undefined;
    for (const s of this.bySession.values()) {
      if (s.targetId !== frameId) continue;
      if (s.parent === parent) return s.sessionId;
      any ??= s.sessionId;
    }
    return any;
  }

  /** Runs on every attach and detach. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed() {
    for (const fn of [...this.listeners]) {
      try {
        fn();
      } catch {
        // One listener's bug never stops the others.
      }
    }
  }
}

type EvalResult = {
  result?: { type?: string; value?: unknown; objectId?: string; subtype?: string };
  exceptionDetails?: unknown;
};

/**
 * The view's page reads. One isolated world per frame, cached by frameId (a world is made once per document: a new
 * one per read would pile up). A read whose world went away (a navigation) makes a new one and tries once more; a
 * frame's world is also dropped when its target's URL changes (a navigation, which may reuse context ids in a new
 * process).
 */
export class PageRead {
  readonly sessions: TargetSessions;
  private readonly cdp: CdpClient;
  private readonly clock: SessionClock;
  private readonly worlds = new Map<string, Promise<number>>();
  private readonly urls = new Map<string, string>();

  constructor(d: { cdp: CdpClient; clock: SessionClock; sessions: TargetSessions }) {
    this.cdp = d.cdp;
    this.clock = d.clock;
    this.sessions = d.sessions;
    // Title changes fire this too: only a new URL drops the world (a reload on the same URL is covered by the retry).
    d.cdp.on(
      "Target.targetInfoChanged",
      (p: { targetInfo?: { targetId?: string; url?: string } }) => {
        const id = p.targetInfo?.targetId;
        if (typeof id !== "string") return;
        const url = String(p.targetInfo?.url ?? "");
        if (this.urls.get(id) !== url) this.worlds.delete(id);
        this.urls.set(id, url);
      },
    );
    d.cdp.on("Target.targetDestroyed", (p: { targetId?: string }) => {
      if (typeof p.targetId !== "string") return;
      this.worlds.delete(p.targetId);
      this.urls.delete(p.targetId);
    });
    d.cdp.onClose(() => {
      this.worlds.clear();
      this.urls.clear();
    });
  }

  async visibility(sessionId: string): Promise<"visible" | "hidden"> {
    const r = await this.evaluate(sessionId, VISIBILITY_EXPR, true);
    return r?.value === "visible" ? "visible" : "hidden";
  }

  /** The focused element: editable, with its box in CSS pixels of the page's viewport. */
  focused(sessionId: string): Promise<{ editable: boolean; rect?: Rect }> {
    return within(this.clock, this.focusedIn(sessionId, 0), PAGE_READ_TIMEOUT_MS, {
      editable: true,
    });
  }

  /** Whether the element at (x, y), CSS pixels of the page's viewport, is editable. */
  hit(sessionId: string, x: number, y: number): Promise<{ editable: boolean }> {
    return within(this.clock, this.hitIn(sessionId, x, y, 0), PAGE_READ_TIMEOUT_MS, {
      editable: true,
    });
  }

  private async focusedIn(
    sessionId: string,
    depth: number,
  ): Promise<{ editable: boolean; rect?: Rect }> {
    const v = (await this.evaluate(sessionId, focusedExpr(0), true))?.value;
    if (!isRecord(v)) return { editable: false };
    const rect = asRect(v.rect);
    if (v.frame !== true)
      return v.editable === true && rect
        ? { editable: true, rect }
        : { editable: v.editable === true };
    // An iframe we can't enter: its own session answers, or it counts as editable (a needless keyboard beats a
    // missing one on a sign-in, §8.6).
    const unanswered = { editable: true, ...(rect ? { rect } : {}) };
    if (depth >= MAX_FRAME_DEPTH) return unanswered;
    const read = (async () => {
      const child = await this.frameSessionOf(sessionId, focusedExpr(1));
      if (!child) return unanswered;
      const r = await this.focusedIn(child, depth + 1);
      if (!r.rect || !rect) return r;
      return {
        editable: r.editable,
        rect: { ...r.rect, x: r.rect.x + rect.x, y: r.rect.y + rect.y },
      };
    })();
    return within(this.clock, read, IFRAME_READ_TIMEOUT_MS, unanswered);
  }

  private async hitIn(
    sessionId: string,
    x: number,
    y: number,
    depth: number,
  ): Promise<{ editable: boolean }> {
    const v = (await this.evaluate(sessionId, hitExpr(x, y, 0), true))?.value;
    if (!isRecord(v)) return { editable: false };
    if (v.frame !== true) return { editable: v.editable === true };
    const unanswered = { editable: true };
    const fx = v.x;
    const fy = v.y;
    if (depth >= MAX_FRAME_DEPTH || !isNum(fx) || !isNum(fy)) return unanswered;
    const read = (async () => {
      const child = await this.frameSessionOf(sessionId, hitExpr(x, y, 1));
      return child ? this.hitIn(child, fx, fy, depth + 1) : unanswered;
    })();
    return within(this.clock, read, IFRAME_READ_TIMEOUT_MS, unanswered);
  }

  /** The session of the frame element `expr` returns (by reference), through `DOM.describeNode`'s frameId. */
  private async frameSessionOf(sessionId: string, expr: string): Promise<string | undefined> {
    const objectId = (await this.evaluate(sessionId, expr, false))?.objectId;
    if (typeof objectId !== "string") return undefined;
    try {
      const d = await this.cdp.send<{ node?: { frameId?: unknown } }>(
        "DOM.describeNode",
        { objectId },
        sessionId,
      );
      const frameId = d.node?.frameId;
      return typeof frameId === "string"
        ? this.sessions.frameSession(frameId, sessionId)
        : undefined;
    } finally {
      this.cdp.send("Runtime.releaseObject", { objectId }, sessionId).catch(() => {});
    }
  }

  private async evaluate(sessionId: string, expression: string, byValue: boolean) {
    const frameId = this.sessions.get(sessionId)?.targetId;
    if (!frameId) throw new Error("page read: unknown session");
    for (let attempt = 0; ; attempt++) {
      const world = this.world(sessionId, frameId);
      try {
        const contextId = await world;
        const r = await this.cdp.send<EvalResult>(
          "Runtime.evaluate",
          { expression, contextId, returnByValue: byValue, silent: true },
          sessionId,
        );
        // The details may quote the page: never passed on.
        // A thrown expression is the page's doing: the world is fine.
        if (r.exceptionDetails) return undefined;
        return r.result;
      } catch (err) {
        if (this.worlds.get(frameId) === world) this.worlds.delete(frameId);
        if (attempt >= 1) throw err;
      }
    }
  }

  private world(sessionId: string, frameId: string): Promise<number> {
    let w = this.worlds.get(frameId);
    if (!w) {
      w = this.cdp
        .send<{ executionContextId?: unknown }>(
          "Page.createIsolatedWorld",
          { frameId, worldName: "", grantUniveralAccess: false },
          sessionId,
        )
        .then((r) => {
          if (typeof r.executionContextId !== "number") throw new Error("page read: no world");
          return r.executionContextId;
        });
      this.worlds.set(frameId, w);
    }
    return w;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function asRect(v: unknown): Rect | undefined {
  if (!isRecord(v)) return undefined;
  const { x, y, width, height } = v;
  return isNum(x) && isNum(y) && isNum(width) && isNum(height)
    ? { x, y, width, height }
    : undefined;
}
