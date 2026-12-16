/**
 * The workspaces: the stored records, which frames are live, and what each frame reports (state / actions / meta).
 *
 * The URL is the source of truth for the current workspace: `current` is derived from the router's history on every
 * render, never copied into state. A change of the URL's host (a switch, or Back across one) makes that workspace's
 * frame live (LRU, spec §8.4); a change of only its path does nothing, because the frame moved first and the URL is
 * mirroring it (spec §5.5). The shell never pushes for a frame's navigation: a `route` from the current frame is a
 * `replace`, and a switch is the one push.
 *
 * An add stores nothing until the server reports signed-in (design §4.3). Until then the workspace is `pending`: in
 * memory only, with status `pending-add`, framed and routable like a stored one (it is `current` at its URL) but
 * not in `workspaces` (the rail's list) and never written. Its frame's `signed-in` stores the full record once, with
 * the token; a `signed-out` keeps it pending (the trust bar stays over the sign-in page). Leaving its URL (another
 * workspace, `/add`, Back), `cancelPending`, `remove` or a reload discards it.
 */
import type { FrameToShell } from "@brownie/shared";
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import { notify } from "@/components/ui/toaster";
import { deviceName } from "@/features/notifications/device-name";
import { STORE_REFUSED } from "~/copy.ts";
import { type FrameBus, routeMessage } from "~/frames/bus.ts";
import {
  discoveryStatus,
  onFrameMessage,
  openSignInWindow,
  popupUrl,
  type SessionIO,
} from "~/frames/session.ts";
import { buildShellState, type ShellStateMessage, sameShellState } from "~/frames/shell-state.ts";
import { useShellEnvironment } from "~/frames/use-shell-environment.ts";
import type { AddResult } from "~/lib/add-checks.ts";
import { signOutRemote } from "~/lib/api.ts";
import { negotiate } from "~/lib/contract.ts";
import { discover as discoverServer } from "~/lib/discovery.ts";
import { FrameUrlError, parseShellPath, shellPath } from "~/lib/frame-url.ts";
import { isInstalled } from "~/lib/installed.ts";
import { digitOfCode, isMacPlatform, workspaceForKey } from "~/lib/keys.ts";
import { touchLru } from "~/lib/lru.ts";
import { isPhoneNow } from "~/lib/phone.ts";
import type { Store, Workspace } from "~/lib/store.ts";
import { setBadgeFromStore } from "~/push/badge.ts";
import type { DeviceState } from "~/push/device-state.ts";
import { listenForWorkerOpen, openTarget } from "~/push/open-listener.ts";
import { createPush, type PushDeps, type PushResult } from "~/push/subscriptions.ts";
import type { createShellRouter } from "~/router.tsx";

export type WorkspaceStatus =
  | "loading"
  | "ready"
  | "pending-add"
  | "signed-out"
  | "unreachable"
  | "too-old"
  | "not-allowed"
  | "needs-newer-app";

export type WorkspacesState = {
  /** Every stored workspace, in rail order. Never the pending add. */
  workspaces: Workspace[];
  /** The add waiting for its first sign-in: framed and routable, never stored (status `pending-add`). */
  pending: Workspace | null;
  /** The workspace the URL names, when it is stored (or the pending add) and its path can be framed; else null. */
  current: string | null;
  /** Hosts with a loaded frame, most recently used first. */
  live: string[];
  status: Record<string, WorkspaceStatus>;
  unread: Record<string, number>;
  titles: Record<string, string>;
  /** A sign-in popup the shell opened for this workspace is open (the trust bar's "Waiting for the sign-in window…"). */
  waitingForPopup: Record<string, boolean>;
  /** The browser blocked the sign-in popup this workspace asked for (the trust bar's blocked line, with Try again). */
  popupBlocked: Record<string, boolean>;
  /** The Brownie version each server last reported in discovery (this session; the too-old panel names it). */
  serverVersion: Record<string, string>;
  /** Counts the reloads of each live frame: it is the frame's key, so a lifted failure remounts it. */
  reloads: Record<string, number>;
  /** The phone's workspace switcher drawer is open (opened by its header or by the current frame's `open-switcher`). */
  switcherOpen: boolean;
  /** The shell's Notifications sheet is open (the app menu's item, or the current frame's `open-notifications`). */
  notificationsOpen: boolean;
  /** The "Add to Home Screen" how-to drawer (iOS in the browser) is open; at most one of it and the sheet is. */
  addToHomeOpen: boolean;
  /** What this device can do about notifications (push/device-state.ts); it follows the permission and the switch. */
  device: DeviceState;
  /** The device switch (AppSettings.notifyDevice): this device notifies, for the workspaces that aren't muted. */
  notifyDevice: boolean;
  /** What the last push call did for each workspace (on, failed, …), for the Notifications sheet's rows. */
  push: Record<string, PushResult>;
};

/** The Notifications UI's actions (Task 6's strip and sheet). Each resolves with a result per workspace it touched. */
export type NotificationActions = {
  /**
   * Registers the workspaces' workers and reads their servers' keys ahead of a Turn on (call it when the strip or
   * the sheet mounts), so the tap's first async step is the browser's `subscribe` (Safari's rule).
   */
  prepare(): Promise<void>;
  /** The Turn on tap: the one permission prompt, from the current workspace's subscribe; then the others. */
  turnOn(): Promise<Record<string, PushResult>>;
  /** The device switch: on subscribes every workspace that isn't muted, off unsubscribes all (mutes kept). */
  setDevice(on: boolean): Promise<Record<string, PushResult>>;
  sendTest(host: string): Promise<"sent" | "stopped" | "error">;
};

export type WorkspacesActions = {
  /** Switches to `host` (the one push), at `path` or else where it was. On the current workspace, `path` is a jump. */
  open(host: string, path?: string): void;
  /**
   * Opens a workspace that passed the add checks, as the pending add (stored on its first signed-in). With a token
   * (a claimed invite) it is signed in already, and is stored at once.
   */
  add(result: Extract<AddResult, { ok: true }>, token?: string): Promise<void>;
  /** Discards the pending add without storing it, and leaves its URL (the trust bar's Cancel). */
  cancelPending(): void;
  remove(host: string): Promise<void>;
  signOut(host: string): Promise<void>;
  move(host: string, delta: -1 | 1): Promise<void>;
  setMuted(host: string, muted: boolean): Promise<void>;
  /**
   * Runs discovery again (Try again, Check again, the retry timer) and sets the status it implies: a failure state,
   * or `loading` (it may load) in place of a failure state. Returns that status.
   */
  recheck(host: string): Promise<WorkspaceStatus>;
  /** Loads this workspace's frame again (the menu's Reload). A frame that isn't live has nothing to reload. */
  reload(host: string): void;
  /** Opens again the sign-in popup this workspace last asked for (Try again after a blocked popup). */
  retryPopup(host: string): void;
  notifications: NotificationActions;
  /** Closes this workspace's sign-in popup and stops waiting for it (the trust bar's Cancel). */
  cancelPopup(host: string): void;
  setSwitcherOpen(open: boolean): void;
  setNotificationsOpen(open: boolean): void;
  /** Opening it closes the Notifications sheet (one overlay at a time). */
  setAddToHomeOpen(open: boolean): void;
  /**
   * A polled unread count (lib/unread.ts) for a stored workspace without a live frame. Dropped for a live frame,
   * which reports its own.
   */
  setPolledUnread(host: string, count: number): void;
  /**
   * The server refused `token` (a poll's 401): a stored workspace without a live frame is signed out, its token
   * dropped and its count forgotten. Nothing happens when the record holds another token by now, or the frame is
   * live (it reports its own session).
   */
  markSignedOut(host: string, token: string): Promise<void>;
};

export type WorkspacesMeta = {
  shellOrigin: string;
  store: Store;
  /** The fetch for the shell's calls with a bearer (the unread poll). */
  fetch: typeof fetch;
};

export type WorkspacesContextValue = {
  state: WorkspacesState;
  actions: WorkspacesActions;
  meta: WorkspacesMeta;
};

export const WorkspacesContext = createContext<WorkspacesContextValue | null>(null);

export function useWorkspaces(): WorkspacesContextValue {
  const ctx = use(WorkspacesContext);
  if (!ctx) throw new Error("useWorkspaces outside <WorkspacesProvider>");
  return ctx;
}

/** How a live frame's bus reaches the provider's one `message` listener (internal: frames/workspace-frame.tsx). */
export type FrameRegistry = {
  /** Adds a live frame's bus; the returned function removes it. */
  register(host: string, bus: FrameBus): () => void;
  /** A message the frame's bus accepted (origin, window and version already checked). */
  deliver(host: string, message: FrameToShell): void;
  /**
   * The frame loaded a new document that hasn't said `ready`: it hears no shell-state until its `ready` is answered
   * (token, then shell-state).
   */
  unboot(host: string): void;
};

export const FrameRegistryContext = createContext<FrameRegistry | null>(null);

export function useFrameRegistry(): FrameRegistry {
  const ctx = use(FrameRegistryContext);
  if (!ctx) throw new Error("useFrameRegistry outside <WorkspacesProvider>");
  return ctx;
}

type ShellRouter = Pick<ReturnType<typeof createShellRouter>, "navigate" | "history">;

/** The contract version this shell speaks with a workspace, or null when there is none (too old or too new). */
export function frameVersion(ws: Pick<Workspace, "contract">): number | null {
  const n = negotiate(ws.contract);
  return n.kind === "ok" ? n.v : null;
}

function splitHref(href: string): { pathname: string; rest: string } {
  const i = href.search(/[?#]/);
  return i < 0 ? { pathname: href, rest: "" } : { pathname: href.slice(0, i), rest: href.slice(i) };
}

/** `shellPath(host, path)` as `{ href, path }` (the normalized server path), or null when the builder refuses it. */
function safeShellPath(host: string, path: string): { href: string; path: string } | null {
  try {
    const href = shellPath(host, path);
    return { href, path: href.slice(`/w/${host}`.length) || "/" };
  } catch (error) {
    if (error instanceof FrameUrlError) return null;
    throw error;
  }
}

/** A stored workspace or the pending add, by host. */
export function findWorkspace(
  state: Pick<WorkspacesState, "workspaces" | "pending">,
  host: string,
): Workspace | undefined {
  return (
    state.workspaces.find((w) => w.host === host) ??
    (state.pending?.host === host ? state.pending : undefined)
  );
}

/**
 * The workspace a shell URL names and its server path, or null. `parseShellPath` accepts some paths the frame URL
 * builder refuses (`/.//evil`), so the path is also run through `shellPath`, and a refusal is "nothing here".
 */
function locate(
  href: string,
  workspaces: readonly Workspace[],
): { host: string; path: string } | null {
  const { pathname, rest } = splitHref(href);
  const parsed = parseShellPath(pathname);
  if (parsed === null || !workspaces.some((w) => w.host === parsed.host)) return null;
  const safe = safeShellPath(parsed.host, parsed.path + rest);
  return safe === null ? null : { host: parsed.host, path: safe.path };
}

type Frames = {
  /** The current host the live set last saw: a different `current` is a switch. */
  seen: string | null;
  live: string[];
  /** Where each live frame was loaded; its `src` is computed once from this. */
  paths: Record<string, string>;
  status: Record<string, WorkspaceStatus>;
  reloads: Record<string, number>;
};

function activate(
  prev: Frames,
  host: string | null,
  path: string,
  workspaces: readonly Workspace[],
  pendingHost: string | null,
): Frames {
  if (host === null) return { ...prev, seen: null };
  if (prev.live.includes(host)) {
    return { ...prev, seen: host, live: touchLru(prev.live, host).live };
  }
  const { live, evicted } = touchLru(prev.live, host);
  const paths = { ...prev.paths, [host]: path };
  const status = { ...prev.status };
  const reloads = { ...prev.reloads };
  const ws = workspaces.find((w) => w.host === host);
  const n = ws ? negotiate(ws.contract) : null;
  status[host] =
    n?.kind === "too-old"
      ? "too-old"
      : n?.kind === "needs-newer-app"
        ? "needs-newer-app"
        : host === pendingHost
          ? "pending-add"
          : "loading";
  for (const gone of evicted) {
    delete paths[gone];
    delete status[gone];
    delete reloads[gone];
  }
  return { seen: host, live, paths, status, reloads };
}

const byOrder = (a: Workspace, b: Workspace) => a.order - b.order;

/** The states a recheck may lift: anything else is the frame's to change. */
const FAILED: ReadonlySet<WorkspaceStatus> = new Set([
  "unreachable",
  "too-old",
  "not-allowed",
  "needs-newer-app",
]);

/** How often the shell looks whether its sign-in popup was closed (a cross-origin window has no close event). */
const POPUP_POLL_MS = 500;

/** The sign-in popup the shell opened last, watched only to see it close (it has no opener, and isn't heard). */
type Popup = { host: string; win: Window; timer: ReturnType<typeof setInterval> };

export function WorkspacesProvider({
  store,
  router,
  initial,
  shellOrigin = window.location.origin,
  fetch: fetchImpl,
  discover = discoverServer,
  push: pushOverrides,
  children,
}: {
  store: Store;
  router: ShellRouter;
  /** The stored workspaces, read once before the first render. */
  initial: Workspace[];
  shellOrigin?: string;
  /** For tests: the shell's calls with a bearer (sign-out, the unread poll). */
  fetch?: typeof fetch;
  /** For tests: discovery, for `recheck` and the servers' push keys. */
  discover?: typeof discoverServer;
  /** For tests: the push subscriptions' browser side (the service worker container, the permission). */
  push?: Partial<Pick<PushDeps, "container" | "permission" | "badge">>;
  children: ReactNode;
}) {
  // The list lives in state for rendering and in a ref for the actions and the message handler, which run outside
  // render and must see the latest list. Every change goes through `setList`, which keeps the two in step.
  const [sorted] = useState(() => [...initial].sort(byOrder));
  const listRef = useRef(sorted);
  const [workspaces, setWorkspacesState] = useState(sorted);
  const setList = useCallback((fn: (list: Workspace[]) => Workspace[]) => {
    listRef.current = fn(listRef.current);
    setWorkspacesState(listRef.current);
  }, []);

  // The pending add, likewise in state and in a ref. Never written to the store.
  const pendingRef = useRef<Workspace | null>(null);
  const [pending, setPendingState] = useState<Workspace | null>(null);
  const setPending = useCallback((ws: Workspace | null) => {
    pendingRef.current = ws;
    setPendingState(ws);
  }, []);
  /** A stored workspace or the pending add, as the actions and the message handler see them now. */
  const findNow = useCallback(
    (host: string) =>
      findWorkspace({ workspaces: listRef.current, pending: pendingRef.current }, host),
    [],
  );
  const isPending = useCallback((host: string) => pendingRef.current?.host === host, []);

  const href = useSyncExternalStore(
    useCallback((onChange: () => void) => router.history.subscribe(onChange), [router]),
    () => router.history.location.href,
  );
  const known = useMemo(
    () => (pending === null ? workspaces : [...workspaces, pending]),
    [workspaces, pending],
  );
  const here = locate(href, known);
  const current = here?.host ?? null;

  const [frames, setFrames] = useState<Frames>(() =>
    activate(
      { seen: null, live: [], paths: {}, status: {}, reloads: {} },
      current,
      here?.path ?? "/",
      sorted,
      null,
    ),
  );
  // A switch (or Back across one): adjust the live set while rendering, not in an effect, so the frame shows in the
  // same commit as the URL that names it.
  if (frames.seen !== current) {
    setFrames((prev) => activate(prev, current, here?.path ?? "/", known, pending?.host ?? null));
  }

  const [unread, setUnread] = useState<Record<string, number>>({});
  /** The live set as last rendered, for the polled counts, which arrive outside render. */
  const liveRef = useRef(frames.live);
  useEffect(() => {
    liveRef.current = frames.live;
  });
  const bearerFetch = useMemo<typeof fetch>(
    () => fetchImpl ?? ((...args) => fetch(...args)),
    [fetchImpl],
  );
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [addToHomeOpen, setAddToHomeOpenState] = useState(false);
  const setAddToHomeOpen = useCallback((open: boolean) => {
    if (open) setNotificationsOpen(false);
    setAddToHomeOpenState(open);
  }, []);
  const [notifyDevice, setNotifyDevice] = useState(false);
  const [pushResults, setPushResults] = useState<Record<string, PushResult>>({});
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [serverVersion, setServerVersion] = useState<Record<string, string>>({});

  const buses = useRef(new Map<string, FrameBus>());
  /**
   * Counts the messages each frame sent. A recheck that started before the frame last spoke may not paint a failure
   * over it: the frame is there.
   */
  const heard = useRef(new Map<string, number>());
  /** The last shell-state each frame got. A frame is in here once its `ready` was answered, and only then. */
  const sent = useRef(new Map<string, ShellStateMessage>());
  const popupRef = useRef<Popup | null>(null);
  const [popupFlags, setPopupFlags] = useState<Record<string, "waiting" | "blocked">>({});
  const env = useShellEnvironment(notifyDevice, pushResults);

  // Store writes go one at a time, so a later write of a record never lands before an earlier one.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const persist = useCallback(<T,>(write: () => Promise<T>): Promise<T> => {
    const p = queue.current.then(write);
    queue.current = p.catch(() => {});
    return p;
  }, []);

  /** Patches a record in memory, then stores the patched record. The pending add is patched in memory only. */
  /** Hosts being removed: nothing they report is written again (a late write would bring the record back). */
  const removing = useRef(new Set<string>());

  const update = useCallback(
    (host: string, patch: Partial<Workspace>): Promise<void> => {
      if (removing.current.has(host)) return Promise.resolve();
      const p = pendingRef.current;
      if (p?.host === host) {
        setPending({ ...p, ...patch });
        return Promise.resolve();
      }
      setList((list) => list.map((w) => (w.host === host ? { ...w, ...patch } : w)));
      const next = listRef.current.find((w) => w.host === host);
      return next ? persist(() => store.put(next)) : Promise.resolve();
    },
    [persist, setList, setPending, store],
  );

  /** Sets the app badge from the stored counts: the same sum the workers set it from (spec §8.5). */
  const syncBadge = useCallback(() => setBadgeFromStore(store), [store]);
  /**
   * A count the page learned (a frame's report, a poll, a sign-out's 0): kept in memory for the rail and the title,
   * and stored, in turn with the record writes (so a remove queued first wins: the store drops a count for a host it
   * no longer has), then the badge is set from the stored sum. The pending add is in memory only.
   */
  const learnUnread = useCallback(
    (host: string, count: number | null) => {
      if (removing.current.has(host)) return;
      setUnread((u) => {
        if (count === null) {
          if (!(host in u)) return u;
          const { [host]: _u, ...rest } = u;
          return rest;
        }
        return u[host] === count ? u : { ...u, [host]: count };
      });
      if (pendingRef.current?.host === host || !listRef.current.some((w) => w.host === host))
        return;
      persist(() => store.setUnread(host, count ?? 0))
        .then(syncBadge)
        .catch(() => {});
    },
    [persist, store, syncBadge],
  );
  // The counts stored since the app last ran (the workers' pushes) show at once, and the badge is set from them.
  useEffect(() => {
    let stale = false;
    store
      .unreadAll()
      .then((saved) => {
        if (stale) return;
        setUnread((u) => {
          const next = { ...u };
          for (const w of listRef.current) {
            const n = saved[w.host];
            if (!(w.host in next) && n !== undefined) next[w.host] = n;
          }
          return next;
        });
      })
      .catch(() => {});
    void syncBadge();
    return () => {
      stale = true;
    };
  }, [store, syncBadge]);

  // Push per workspace (spec §9.1): each workspace's subscription, made with its own server's key (from its
  // discovery) and registered with that server only. Records change through `update`, so memory and the store agree.
  // The overrides are a test's, fixed for the provider's life.
  // biome-ignore lint/correctness/useExhaustiveDependencies: pushOverrides is read once
  const push = useMemo(
    () =>
      createPush({
        container: () =>
          typeof navigator !== "undefined" && "serviceWorker" in navigator
            ? navigator.serviceWorker
            : undefined,
        fetch: bearerFetch,
        permission: () =>
          typeof Notification === "undefined" ? "unsupported" : Notification.permission,
        keyOf: async (ws) => {
          const found = await discover(ws.origin);
          return found.kind === "ok" ? found.info.push.key : null;
        },
        patch: update,
        // The stored record as the page holds it now (never the pending add, which is never subscribed).
        current: (host) => listRef.current.find((w) => w.host === host),
        settings: store,
        deviceName,
        timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
        badge: syncBadge,
        ...pushOverrides,
      }),
    [bearerFetch, discover, store, syncBadge, update],
  );
  /** Records what a push call did, and the device switch as stored now. */
  const pushDone = useCallback(
    (results: Record<string, PushResult>) => {
      // A workspace removed while its call ran has no row to show it on.
      const kept = Object.entries(results).filter(([host]) =>
        listRef.current.some((w) => w.host === host),
      );
      setPushResults((prev) => ({ ...prev, ...Object.fromEntries(kept) }));
      store
        .app()
        .then((app) => setNotifyDevice(app.notifyDevice))
        .catch(() => {});
    },
    [store],
  );
  useEffect(() => {
    store
      .app()
      .then((app) => setNotifyDevice(app.notifyDevice))
      .catch(() => {});
  }, [store]);
  /**
   * A workspace stored or signed in again: subscribed silently when the device is on (design §7.2). It runs on every
   * new token, even with a subscription id on the record: that id was registered under another session (the server
   * drops it with its session), so it isn't trusted. Subscribing again keeps the browser's subscription when it is
   * there, makes it when it isn't, and registers it with the new session (the server keys it by endpoint).
   */
  const pushAdded = useCallback(
    (host: string) => {
      const ws = listRef.current.find((w) => w.host === host);
      if (!ws) return;
      push
        .added(ws)
        .then((result) => pushDone({ [host]: result }))
        .catch(() => {});
    },
    [push, pushDone],
  );

  /** The host the URL names right now (read from the history, not from the last render). */
  const hostInUrl = useCallback(
    () => parseShellPath(splitHref(router.history.location.href).pathname)?.host ?? null,
    [router],
  );

  const setStatusOf = useCallback((host: string, status: WorkspaceStatus) => {
    setFrames((prev) =>
      prev.status[host] === status ? prev : { ...prev, status: { ...prev.status, [host]: status } },
    );
  }, []);

  const setPopupFlag = useCallback((host: string, flag: "waiting" | "blocked" | null) => {
    setPopupFlags((prev) => {
      if ((prev[host] ?? null) === flag) return prev;
      const { [host]: _, ...rest } = prev;
      return flag === null ? rest : { ...rest, [host]: flag };
    });
  }, []);

  /** Forgets the sign-in popup (the window itself is left alone) and stops waiting for it. */
  const endPopup = useCallback(() => {
    const popup = popupRef.current;
    if (popup === null) return;
    clearInterval(popup.timer);
    popupRef.current = null;
    setPopupFlags((prev) => {
      if (prev[popup.host] !== "waiting") return prev;
      const { [popup.host]: _, ...rest } = prev;
      return rest;
    });
  }, []);

  /** The path each workspace last asked a sign-in popup for, for Try again. */
  const popupPaths = useRef(new Map<string, string>());

  /**
   * `open-popup` (spec §7.3), only for the workspace on screen: the shell opens the path on the workspace's own
   * origin, with no opener (session.ts), and waits for the window to close. Nothing the popup says reaches the shell:
   * a token relay through the shell comes with the first provider that needs it (R15).
   */
  const openPopup = useCallback(
    (host: string, path: string) => {
      const ws = findNow(host);
      const v = ws ? frameVersion(ws) : null;
      if (!ws || v === null || hostInUrl() !== host) return;
      let url: URL;
      try {
        url = popupUrl(ws.origin, path, { shellOrigin, v });
      } catch (error) {
        if (error instanceof FrameUrlError) return; // off the workspace's origin: nothing opens
        throw error;
      }
      popupPaths.current.set(host, path);
      endPopup();
      const win = openSignInWindow(url);
      if (win === null) {
        setPopupFlag(host, "blocked");
        return;
      }
      setPopupFlag(host, "waiting");
      const popup: Popup = {
        host,
        win,
        timer: setInterval(() => {
          if (win.closed && popupRef.current === popup) endPopup();
        }, POPUP_POLL_MS),
      };
      popupRef.current = popup;
    },
    [endPopup, findNow, hostInUrl, setPopupFlag, shellOrigin],
  );

  /** Unloads a workspace's frame and forgets what it reported. */
  const forget = useCallback(
    (host: string) => {
      if (popupRef.current?.host === host) endPopup();
      setPopupFlag(host, null);
      popupPaths.current.delete(host);
      setFrames((prev) => {
        const { [host]: _p, ...paths } = prev.paths;
        const { [host]: _s, ...status } = prev.status;
        const { [host]: _r, ...reloads } = prev.reloads;
        return { ...prev, live: prev.live.filter((h) => h !== host), paths, status, reloads };
      });
      setUnread(({ [host]: _u, ...rest }) => rest);
      setTitles(({ [host]: _t, ...rest }) => rest);
    },
    [endPopup, setPopupFlag],
  );

  /** Drops the pending add without storing it. */
  const discardPending = useCallback(() => {
    const p = pendingRef.current;
    if (p === null) return;
    setPending(null);
    forget(p.host);
  }, [forget, setPending]);

  /** The pending add signed in: its full record is stored, once, with the token. */
  const promote = useCallback(
    (host: string, token: string): Promise<void> => {
      const p = pendingRef.current;
      if (p?.host !== host) return Promise.resolve();
      const record: Workspace = { ...p, token, lastSeen: new Date().toISOString() };
      // One batch: the workspace never leaves the known list, so its URL and frame stay put.
      setPending(null);
      setList((list) => [...list.filter((w) => w.host !== host), record].sort(byOrder));
      setStatusOf(host, "ready");
      // It stays in memory and works until the app closes; a refused write is said once, not left silent.
      return persist(() => store.put(record)).then(
        () => pushAdded(host),
        () => {
          notify({ id: "store-refused", text: STORE_REFUSED });
        },
      );
    },
    [persist, pushAdded, setList, setPending, setStatusOf, store],
  );

  // Leaving the pending add's URL (a switch, `/add`, Back) discards it.
  useEffect(
    () =>
      router.history.subscribe(() => {
        const p = pendingRef.current;
        if (p !== null && hostInUrl() !== p.host) discardPending();
      }),
    [router, hostInUrl, discardPending],
  );

  useEffect(() => endPopup, [endPopup]);

  const stateFor = (host: string) => buildShellState({ ...env, host, current, workspaces, unread });

  const ioFor = (host: string, bus: FrameBus): SessionIO => ({
    bus,
    saveToken: (token) => {
      if (!isPending(host)) {
        const before = findNow(host);
        return update(host, { token }).then(() => {
          // Signed in again: subscribed silently when the device is on. Signed out: the server's row went with the
          // session, and the browser's subscription goes too (no subscription that nothing pushes to).
          if (token !== null) pushAdded(host);
          else if (before?.pushSubscriptionId)
            push
              .unsubscribeWorkspace({ ...before, token: null })
              .then(() => pushDone({ [host]: "signed-out" }))
              .catch(() => {});
        });
      }
      // The pending add's first signed-in stores it; a signed-out has nothing to drop.
      return token === null ? Promise.resolve() : promote(host, token);
    },
    setStatus: (status) => {
      if (status === "ready") setPopupFlag(host, null);
      // The pending add stays `pending-add` (signed-out included) until its signed-in stores it (`promote`).
      if (!isPending(host)) setStatusOf(host, status);
    },
    shellState: () => {
      const state = stateFor(host);
      sent.current.set(host, state);
      return state;
    },
    setTitle: (title) => setTitles((t) => ({ ...t, [host]: title })),
    setUnread: (count) => learnUnread(host, count),
    mirrorRoute: (path) => {
      const safe = safeShellPath(host, path);
      if (safe === null) return; // refused by the URL builder: dropped
      update(host, { lastPath: safe.path }).catch(() => {
        // A lost lastPath only reopens an unloaded frame somewhere older; the next route writes it again.
      });
      if (hostInUrl() === host) router.history.replace(safe.href);
    },
    openPopup: (path) => openPopup(host, path),
    // Only the workspace on screen may open the shell's UI (a hidden frame is not the user's), and only on a phone:
    // from 768px the rail is the switcher.
    openSwitcher: () => {
      if (hostInUrl() === host && isPhoneNow()) setSwitcherOpen(true);
    },
    // The Notifications sheet, from the workspace on screen only (a hidden frame is not the user's), at any width.
    openNotifications: () => {
      if (hostInUrl() === host) setNotificationsOpen(true);
    },
    // Only the workspace on screen speaks for the keyboard (a hidden frame is not the user's), only while the shell
    // owns the shortcuts (the `shortcuts` this frame is told: the installed app), and only as "switch to workspace
    // n" through the same mapping as the shell's own keydown. The message carries no modifier, so it reads as the
    // platform's own (the frame forwards only a ⌘/Ctrl press).
    switchKey: (digit) => {
      if (hostInUrl() !== host) return;
      const mac = isMacPlatform();
      const to = workspaceForKey(
        { key: digit, metaKey: mac, ctrlKey: !mac },
        stateFor(host).shortcuts,
        mac,
        listRef.current.map((w) => w.host),
      );
      if (to !== null) actions.open(to);
    },
  });

  const handle = (host: string, m: FrameToShell) => {
    const ws = findNow(host);
    const bus = buses.current.get(host);
    if (!ws || !bus) return;
    heard.current.set(host, (heard.current.get(host) ?? 0) + 1);
    onFrameMessage(ws, m, ioFor(host, bus)).catch(() => {
      // A store write failed: the record in memory has the change, and the frame reports again on its next boot.
    });
  };
  const handleRef = useRef(handle);
  useEffect(() => {
    handleRef.current = handle;
  });

  const registry = useMemo<FrameRegistry>(
    () => ({
      register(host, bus) {
        buses.current.set(host, bus);
        sent.current.delete(host);
        return () => {
          if (buses.current.get(host) !== bus) return;
          buses.current.delete(host);
          sent.current.delete(host);
        };
      },
      deliver: (host, m) => handleRef.current(host, m),
      unboot: (host) => {
        sent.current.delete(host);
      },
    }),
    [],
  );

  // A frame that has booted hears again whenever its shell-state changes: the theme, the insets, the shell's
  // visibility, which workspace is on screen, the others' unread, the notification permission.
  useEffect(() => {
    for (const [host, bus] of buses.current) {
      const last = sent.current.get(host);
      if (last === undefined) continue;
      const next = stateFor(host);
      if (sameShellState(last, next)) continue;
      sent.current.set(host, next);
      bus.post(next);
    }
  });

  // The shell's one `message` listener: each live frame's bus checks origin, window and version, and the first whose
  // window sent the event takes it.
  useEffect(() => {
    const listener = (e: MessageEvent) => routeMessage(e, buses.current.values());
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, []);

  const actions = useMemo<WorkspacesActions>(() => {
    const find = (host: string) => listRef.current.find((w) => w.host === host);
    const leavePending = async (host: string) => {
      // `/` opens the first stored workspace, or first run; leaving the URL discards the pending add.
      if (hostInUrl() === host) await router.navigate({ to: "/", replace: true });
      discardPending();
    };
    return {
      open(host, path) {
        const ws = findNow(host);
        if (!ws) return;
        if (hostInUrl() === host) {
          if (path === undefined) return;
          // A jump that starts in the shell (a deep link, a notification): the frame routes itself.
          const safe = safeShellPath(host, path);
          if (safe === null) return;
          buses.current.get(host)?.post({ type: "navigate", path: safe.path });
          router.history.replace(safe.href);
          return;
        }
        const safe =
          (path === undefined ? null : safeShellPath(host, path)) ??
          safeShellPath(host, ws.lastPath) ??
          safeShellPath(host, "/");
        if (safe === null) return;
        // A live frame stays where it was unless the jump names a path.
        if (path !== undefined)
          buses.current.get(host)?.post({ type: "navigate", path: safe.path });
        router.history.push(safe.href);
      },
      async add(result, token) {
        const record: Workspace = {
          host: result.host,
          origin: result.origin,
          name: result.info.team.name,
          iconUrl: result.info.team.iconUrl,
          order: await store.nextOrder(),
          muted: false,
          token: token ?? null,
          pushSubscriptionId: null,
          contract: { version: result.info.contract.version, min: result.info.contract.min },
          lastPath: "/",
          lastSeen: new Date().toISOString(),
        };
        discardPending();
        setServerVersion((v) => ({ ...v, [record.host]: result.info.server.version }));
        if (token !== undefined) {
          // A claimed invite is signed in already: stored at once.
          await persist(() => store.put(record));
          flushSync(() =>
            setList((list) =>
              [...list.filter((w) => w.host !== record.host), record].sort(byOrder),
            ),
          );
          pushAdded(record.host);
        } else {
          // Stored on its first signed-in. Known before the URL names it, or the route reads "nothing here" for
          // a render (and the history listener would discard it).
          flushSync(() => setPending(record));
        }
        // Replace, not push: Back from the new workspace shouldn't land on a finished add form.
        router.history.replace(shellPath(record.host, "/"));
      },
      cancelPending() {
        const p = pendingRef.current;
        if (p !== null) void leavePending(p.host);
      },
      async remove(host) {
        if (isPending(host)) return leavePending(host);
        const ws = find(host);
        const wasCurrent = hostInUrl() === host;
        // Out of memory first, and its frame unloaded, so a `route` or `signed-in` that arrives while the store
        // removes it can't queue a write that brings the record (and its token) back.
        removing.current.add(host);
        setList((list) => list.filter((w) => w.host !== host));
        forget(host);
        try {
          await persist(() => store.remove(host));
        } finally {
          removing.current.delete(host);
        }
        // Removing ends its notifications (its subscription on the server and in the browser, then its worker) and
        // signs this device's session out on the server (spec §4.5, §9.1); the record is gone either way. The
        // subscription goes first: deleting it needs the session.
        const signedOut = ws
          ? push
              .remove(ws)
              .catch(() => {})
              .then(() => (ws.token ? signOutRemote(ws.origin, ws.token, bearerFetch) : undefined))
          : undefined;
        setPushResults(({ [host]: _p, ...rest }) => rest);
        // `/` opens the first remaining workspace, or first run.
        if (wasCurrent) await router.navigate({ to: "/", replace: true });
        await signedOut;
      },
      async signOut(host) {
        const ws = find(host);
        if (!ws) return;
        // The frame signs itself out and reports signed-out; the shell ends the session on the server too, in case
        // the frame isn't live or doesn't answer.
        buses.current.get(host)?.post({ type: "sign-out" });
        if (popupRef.current?.host === host) endPopup();
        if (ws.token === null) return;
        // Its notifications end with the session (design §10): the subscription goes first, while the token works.
        if (ws.pushSubscriptionId !== null) {
          await push.unsubscribeWorkspace(ws).catch(() => {});
          pushDone({ [host]: "signed-out" });
        }
        await Promise.all([
          update(host, { token: null }),
          signOutRemote(ws.origin, ws.token, bearerFetch),
        ]);
      },
      async move(host, delta) {
        const list = listRef.current;
        const i = list.findIndex((w) => w.host === host);
        const a = list[i];
        const b = list[i + delta];
        if (!a || !b) return;
        await Promise.all([update(a.host, { order: b.order }), update(b.host, { order: a.order })]);
        setList((l) => [...l].sort(byOrder));
      },
      async setMuted(host, muted) {
        await update(host, { muted });
        // Mute = no subscription (spec §9.1): muting removes it on the server and in the browser; unmuting
        // subscribes again when the device is on.
        const ws = find(host);
        if (!ws) return;
        if (muted) await push.mute(ws);
        pushDone({ [host]: muted ? "muted" : await push.unmute(ws) });
      },
      async recheck(host) {
        const ws = findNow(host);
        if (!ws) return "unreachable";
        const heardBefore = heard.current.get(host) ?? 0;
        const found = await discover(ws.origin);
        const status = discoveryStatus(found);
        if (found.kind === "ok") {
          const reported = found.info.server.version;
          setServerVersion((v) => (v[host] === reported ? v : { ...v, [host]: reported }));
          // The server's contract range may have moved (an upgrade): the record follows it.
          const { version, min } = found.info.contract;
          if (version !== ws.contract.version || min !== ws.contract.min)
            await update(host, { contract: { version, min } });
        }
        if (!findNow(host)) return status;
        setFrames((prev) => {
          const was = prev.status[host];
          if (was === status) return prev;
          // `loading` only lifts a failure: a frame that is loading, ready or signed out keeps its own status.
          if (status === "loading" && (was === undefined || !FAILED.has(was))) return prev;
          // A failure covers only a frame that hasn't spoken since the check started (a late answer must not cover a
          // frame that has since said ready or signed in), and never a ready or signed-out one.
          if (
            status !== "loading" &&
            ((heard.current.get(host) ?? 0) !== heardBefore ||
              was === "ready" ||
              was === "signed-out")
          )
            return prev;
          // A lifted failure reloads the frame: it never loaded (or was never mounted), so it starts afresh.
          const reloads =
            status === "loading" && prev.live.includes(host)
              ? { ...prev.reloads, [host]: (prev.reloads[host] ?? 0) + 1 }
              : prev.reloads;
          // The pending add's lifted failure goes back to its sign-in, not to a bare `loading`.
          const next = status === "loading" && isPending(host) ? "pending-add" : status;
          return { ...prev, status: { ...prev.status, [host]: next }, reloads };
        });
        return status;
      },
      reload(host) {
        setFrames((prev) => {
          if (!prev.live.includes(host)) return prev;
          // Too old / needs-newer-app come from the stored contract, which a reload doesn't change.
          const was = prev.status[host];
          const status =
            was === "too-old" || was === "needs-newer-app"
              ? was
              : isPending(host)
                ? "pending-add"
                : "loading";
          return {
            ...prev,
            status: { ...prev.status, [host]: status },
            reloads: { ...prev.reloads, [host]: (prev.reloads[host] ?? 0) + 1 },
          };
        });
      },
      retryPopup(host) {
        const path = popupPaths.current.get(host);
        if (path !== undefined) openPopup(host, path);
      },
      cancelPopup(host) {
        const popup = popupRef.current;
        if (popup?.host === host) {
          endPopup();
          popup.win.close();
        }
        setPopupFlag(host, null);
      },
      setSwitcherOpen,
      setNotificationsOpen,
      setAddToHomeOpen,
      notifications: {
        prepare: () => push.prepare(listRef.current),
        turnOn() {
          // No await before push.turnOn: its first step is the browser's subscribe, in the tap.
          const list = listRef.current;
          const here = hostInUrl();
          const current = list.find((w) => w.host === here) ?? list[0];
          if (!current) return Promise.resolve({});
          const run = push.turnOn(
            current,
            list.filter((w) => w !== current),
          );
          void run.then(pushDone, () => {});
          return run;
        },
        setDevice(on) {
          const list = listRef.current;
          const here = hostInUrl();
          // The current workspace first: turning on may prompt, and its subscribe is the one that asks.
          const ordered = [
            ...list.filter((w) => w.host === here),
            ...list.filter((w) => w.host !== here),
          ];
          const run = push.setDevice(on, ordered);
          void run.then(pushDone, () => {});
          return run;
        },
        async sendTest(host) {
          const ws = find(host);
          if (!ws) return "error";
          const sent = await push.sendTest(ws);
          if (sent === "stopped") pushDone({ [host]: "failed" });
          return sent;
        },
      },
      setPolledUnread(host, count) {
        // A live frame (or one mounting) speaks for itself, and only a stored workspace is counted.
        if (liveRef.current.includes(host) || buses.current.has(host) || !find(host)) return;
        learnUnread(host, count);
      },
      async markSignedOut(host, token) {
        if (liveRef.current.includes(host) || buses.current.has(host)) return;
        const before = find(host);
        if (before?.token !== token) return;
        setStatusOf(host, "signed-out");
        learnUnread(host, null);
        await update(host, { token: null }).catch(() => {
          // Signed out in memory all the same; the stored token is one the server refuses.
        });
        // As a frame's signed-out: the server's row went with the session, and the browser's subscription goes too,
        // with its id (a later sign-in subscribes anew).
        if (before.pushSubscriptionId !== null) {
          await push.unsubscribeWorkspace({ ...before, token: null }).catch(() => {});
          pushDone({ [host]: "signed-out" });
        }
      },
    };
  }, [
    discardPending,
    discover,
    endPopup,
    bearerFetch,
    findNow,
    forget,
    hostInUrl,
    isPending,
    learnUnread,
    openPopup,
    persist,
    push,
    pushAdded,
    pushDone,
    router,
    setList,
    setAddToHomeOpen,
    setPending,
    setPopupFlag,
    setStatusOf,
    store,
    update,
  ]);

  // A notification click in a window that is open already: the worker focuses it and says which page to show. A live
  // frame is told to navigate (no reload); any other workspace opens at the page. One push, as any switch.
  useEffect(
    () =>
      listenForWorkerOpen(navigator.serviceWorker, (url) => {
        const target = openTarget(url, (host) => listRef.current.some((w) => w.host === host));
        if (target !== null) actions.open(target.host, target.path);
      }),
    [actions],
  );

  // ⌘1–9 (Ctrl elsewhere) on the shell's own page: the rail, the Add page, a state panel (design §2.4). A focused
  // frame's keys never reach this window; the frame forwards them as `key` (above). The browser's default (its own
  // tab switch) is stopped only for a press that names a workspace.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.isComposing) return;
      const digit = digitOfCode(e.code);
      if (digit === null) return;
      const to = workspaceForKey(
        {
          key: digit,
          metaKey: e.metaKey,
          ctrlKey: e.ctrlKey,
          altKey: e.altKey,
          shiftKey: e.shiftKey,
        },
        isInstalled(),
        isMacPlatform(),
        listRef.current.map((w) => w.host),
      );
      if (to === null) return;
      e.preventDefault();
      actions.open(to);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [actions]);

  const popupState = useMemo(() => {
    const waitingForPopup: Record<string, boolean> = {};
    const popupBlocked: Record<string, boolean> = {};
    for (const [host, flag] of Object.entries(popupFlags)) {
      if (flag === "waiting") waitingForPopup[host] = true;
      else popupBlocked[host] = true;
    }
    return { waitingForPopup, popupBlocked };
  }, [popupFlags]);

  const value = useMemo<WorkspacesContextValue>(
    () => ({
      state: {
        workspaces,
        pending,
        current,
        live: frames.live,
        status: frames.status,
        unread,
        titles,
        serverVersion,
        reloads: frames.reloads,
        switcherOpen,
        notificationsOpen,
        addToHomeOpen,
        device: env.notifications,
        notifyDevice,
        push: pushResults,
        ...popupState,
      },
      actions,
      meta: { shellOrigin, store, fetch: bearerFetch },
    }),
    [
      workspaces,
      pending,
      current,
      frames,
      unread,
      titles,
      serverVersion,
      switcherOpen,
      notificationsOpen,
      addToHomeOpen,
      env.notifications,
      notifyDevice,
      pushResults,
      popupState,
      actions,
      shellOrigin,
      store,
      bearerFetch,
    ],
  );

  return (
    <WorkspacesContext value={value}>
      <FrameRegistryContext value={registry}>
        <FramePathsContext value={frames.paths}>{children}</FramePathsContext>
      </FrameRegistryContext>
    </WorkspacesContext>
  );
}

/** Where each live frame was loaded (internal: frames-host.tsx). */
export const FramePathsContext = createContext<Record<string, string>>({});
