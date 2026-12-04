import {
  normalizeBrowserUrl,
  VIEWPORT_TABS_MAX,
  VIEWPORT_TABS_MORE_MAX,
  VIEWPORT_TITLE_MAX,
  VIEWPORT_URL_MAX,
} from "@open-factory/shared";
import type { SessionClock } from "../viewports/sessions.ts";
import type { CdpClient } from "./cdp-client.ts";
import { type PageRead, within } from "./page-read.ts";

/** The id isn't one of the browser's pages (spec §7.3: every id is checked against the current list). */
export class NotATab extends Error {
  constructor() {
    super("not a tab");
    this.name = "NotATab";
  }
}
/** Closing the only page would quit headful Chromium (spec §5.4). */
export class LastTab extends Error {
  constructor() {
    super("the last tab");
    this.name = "LastTab";
  }
}
/** Not an http(s) URL after normalising (spec §7.3). */
export class BadUrl extends Error {
  constructor() {
    super("bad url");
    this.name = "BadUrl";
  }
}

export type Tab = { id: string; url: string; title: string };
export type TabsState = {
  tabs: Tab[];
  active: string | null;
  /** Pages past the first `VIEWPORT_TABS_MAX`, left out of `tabs`. */
  more?: number;
  activeSession?: string;
};

/** The foreground tab is re-read this often while someone watches (spec §5.3, F11). */
export const VISIBILITY_POLL_MS = 1000;
/** A page held by a JavaScript dialog never answers a read: it counts as unknown after this. */
const VISIBILITY_TIMEOUT_MS = 1000;

type TargetInfo = { targetId?: unknown; type?: unknown; url?: unknown; title?: unknown };

/** The page's own text is the page's to set: cut to the wire's limits, never splitting a surrogate pair. */
export function cut(s: string, max: number): string {
  if (s.length <= max) return s;
  const end = /[\uD800-\uDBFF]/.test(s.charAt(max - 1)) ? max - 1 : max;
  return s.slice(0, end);
}

/**
 * The browser's pages and the foreground tab (spec §5.3): the page list from `Target.setDiscoverTargets`, and the
 * foreground tab as the one page whose `document.visibilityState` is `visible`, read through an isolated world on
 * every target event and every second, only while watched. The list sent is cut to the protocol's caps (50 tabs, URL
 * 2048, title 512); titles and URLs are page content and never logged.
 */
export class Tabs {
  private readonly cdp: CdpClient;
  private readonly clock: SessionClock;
  private readonly read: PageRead;
  private readonly watchers = new Set<{ fn: (t: TabsState) => void }>();
  /** Pages by targetId, in the order they appeared. */
  private readonly pages = new Map<string, { url: string; title: string }>();
  private active: string | null = null;
  private offs: (() => void)[] = [];
  private cancelPoll: (() => void) | undefined;
  /** Bumped on every start and stop: a read from an older watch does nothing. */
  private run = 0;
  /** The first foreground read of this watch is done: nothing is sent before it (no flash of "no active tab"). */
  private ready = false;
  private refreshing = false;
  private again = false;
  private state: TabsState | undefined;
  private sent: string | undefined;

  constructor(d: { cdp: CdpClient; clock: SessionClock; read: PageRead }) {
    this.cdp = d.cdp;
    this.clock = d.clock;
    this.read = d.read;
  }

  /** `onChange` gets the list now (once known) and on every change. The reads run only while someone watches. */
  watch(onChange: (t: TabsState) => void): () => void {
    const w = { fn: onChange };
    this.watchers.add(w);
    if (this.watchers.size === 1) this.start();
    else if (this.state) {
      const s = this.state;
      queueMicrotask(() => {
        if (this.watchers.has(w)) this.call(w, s);
      });
    }
    return () => {
      if (this.watchers.delete(w) && this.watchers.size === 0) this.stop();
    };
  }

  /** Brings the page to the front, for the agent too (spec §7.3). */
  async activate(targetId: string): Promise<void> {
    if (!(await this.pageIds()).includes(targetId)) throw new NotATab();
    await this.cdp.send("Target.activateTarget", { targetId });
    void this.refresh();
  }

  /** Closes a page; never the only one (spec §5.4). */
  async close(targetId: string): Promise<void> {
    const ids = await this.pageIds();
    if (!ids.includes(targetId)) throw new NotATab();
    if (ids.length <= 1) throw new LastTab();
    await this.cdp.send("Target.closeTarget", { targetId });
  }

  /** Loads a typed URL in the foreground tab: http(s) only, `https://` when it has no scheme (spec §7.3). */
  async navigate(url: string): Promise<void> {
    const n = normalizeBrowserUrl(url);
    if (!n.ok) throw new BadUrl();
    const session = this.active ? this.read.sessions.pageSession(this.active) : undefined;
    if (!session) throw new NotATab();
    await this.cdp.send("Page.navigate", { url: n.url }, session);
  }

  private start() {
    this.run++;
    this.ready = false;
    this.offs = [
      this.cdp.on("Target.targetCreated", (p: { targetInfo?: TargetInfo }) =>
        this.info(p.targetInfo),
      ),
      this.cdp.on("Target.targetInfoChanged", (p: { targetInfo?: TargetInfo }) =>
        this.info(p.targetInfo),
      ),
      this.cdp.on("Target.targetDestroyed", (p: { targetId?: unknown }) => {
        if (typeof p.targetId !== "string" || !this.pages.delete(p.targetId)) return;
        if (this.active === p.targetId) this.active = null;
        this.changed();
      }),
      // A page's session arriving (or going) can change which page can be read.
      this.read.sessions.onChange(() => void this.refresh()),
    ];
    // Also announces every existing target. Iframes too: their info changes drop their page-read worlds.
    this.cdp
      .send("Target.setDiscoverTargets", {
        discover: true,
        filter: [{ type: "page" }, { type: "iframe" }],
      })
      .then(() => this.refresh())
      .catch(() => {}); // the connection is gone: its close ends the view
    this.schedulePoll(this.run);
  }

  private stop() {
    this.run++;
    for (const off of this.offs) off();
    this.offs = [];
    this.cancelPoll?.();
    this.cancelPoll = undefined;
    this.pages.clear();
    this.active = null;
    this.state = undefined;
    this.sent = undefined;
    this.cdp.send("Target.setDiscoverTargets", { discover: false }).catch(() => {});
  }

  private schedulePoll(run: number) {
    this.cancelPoll = this.clock.set(() => {
      if (run !== this.run) return;
      void this.refresh();
      this.schedulePoll(run);
    }, VISIBILITY_POLL_MS);
  }

  private info(t: TargetInfo | undefined) {
    if (!t || typeof t.targetId !== "string") return;
    if (t.type !== "page") {
      // A page that became something else (never seen in practice) leaves the list.
      if (this.pages.delete(t.targetId)) this.changed();
      return;
    }
    const url = cut(typeof t.url === "string" ? t.url : "", VIEWPORT_URL_MAX);
    const title = cut(typeof t.title === "string" ? t.title : "", VIEWPORT_TITLE_MAX);
    this.pages.set(t.targetId, { url, title });
    this.changed();
  }

  /** The list changed: sent now with the foreground as known, then the foreground is read again. */
  private changed() {
    this.emit();
    void this.refresh();
  }

  /** Reads the foreground; a read asked for while one runs runs once more after it. */
  private async refresh(): Promise<void> {
    if (this.watchers.size === 0) return;
    if (this.refreshing) {
      this.again = true;
      return;
    }
    this.refreshing = true;
    try {
      do {
        this.again = false;
        await this.readForeground(this.run);
      } while (this.again && this.watchers.size > 0);
    } finally {
      this.refreshing = false;
    }
  }

  private async readForeground(run: number) {
    const ids = [...this.pages.keys()];
    const seen = await Promise.all(
      ids.map((id) => {
        const s = this.read.sessions.pageSession(id);
        if (!s) return undefined;
        return within(this.clock, this.read.visibility(s), VISIBILITY_TIMEOUT_MS, undefined);
      }),
    );
    if (run !== this.run) return;
    const visible = ids.filter((id, i) => seen[i] === "visible" && this.pages.has(id));
    // One page is visible (F11); while two are (a switch in progress) the current one stays until it isn't.
    if (!(this.active && visible.includes(this.active))) {
      const next = visible[0];
      if (next) this.active = next;
      else if (this.active && !this.pages.has(this.active)) this.active = null;
      // None visible and the current one still there: a read that timed out, it stays.
    }
    this.ready = true;
    this.emit();
  }

  private emit() {
    if (!this.ready || this.watchers.size === 0) return;
    const tabs: Tab[] = [];
    for (const [id, p] of this.pages) {
      if (tabs.length >= VIEWPORT_TABS_MAX) break;
      tabs.push({ id, url: p.url, title: p.title });
    }
    const activeSession = this.active ? this.read.sessions.pageSession(this.active) : undefined;
    const more = Math.min(this.pages.size - tabs.length, VIEWPORT_TABS_MORE_MAX);
    const state: TabsState = {
      tabs,
      active: this.active,
      ...(more > 0 ? { more } : {}),
      ...(activeSession ? { activeSession } : {}),
    };
    const key = JSON.stringify(state);
    if (key === this.sent) return;
    this.sent = key;
    this.state = state;
    for (const w of [...this.watchers]) this.call(w, state);
  }

  private call(w: { fn: (t: TabsState) => void }, s: TabsState) {
    try {
      w.fn(s);
    } catch {
      // A watcher's bug never stops the others.
    }
  }

  /** The pages now: the live list while watched, else asked. */
  private async pageIds(): Promise<string[]> {
    if (this.watchers.size > 0 && this.ready) return [...this.pages.keys()];
    const r = await this.cdp.send<{ targetInfos?: TargetInfo[] }>("Target.getTargets");
    return (r.targetInfos ?? [])
      .filter((t) => t.type === "page" && typeof t.targetId === "string")
      .map((t) => t.targetId as string);
  }
}
