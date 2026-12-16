/**
 * The workspaces: the stored records, which frames are live, and what each frame reports (state / actions / meta).
 *
 * The URL is the source of truth for the current workspace: `current` is derived from the router's history on every
 * render, never copied into state. A change of the URL's host (a switch, or Back across one) makes that workspace's
 * frame live (LRU, spec §8.4); a change of only its path does nothing, because the frame moved first and the URL is
 * mirroring it (spec §5.5). The shell never pushes for a frame's navigation: a `route` from the current frame is a
 * `replace`, and a switch is the one push.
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
import { type FrameBus, routeMessage } from "~/frames/bus.ts";
import type { AddResult } from "~/lib/add-checks.ts";
import { negotiate } from "~/lib/contract.ts";
import { FrameUrlError, parseShellPath, shellPath } from "~/lib/frame-url.ts";
import { touchLru } from "~/lib/lru.ts";
import type { Store, Workspace } from "~/lib/store.ts";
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
  /** Every stored workspace, in rail order. */
  workspaces: Workspace[];
  /** The workspace the URL names, when it is stored and its path can be framed; else null. */
  current: string | null;
  /** Hosts with a loaded frame, most recently used first. */
  live: string[];
  status: Record<string, WorkspaceStatus>;
  unread: Record<string, number>;
  titles: Record<string, string>;
};

export type WorkspacesActions = {
  /** Switches to `host` (the one push), at `path` or else where it was. On the current workspace, `path` is a jump. */
  open(host: string, path?: string): void;
  /** Stores a workspace that passed the add checks and opens it. */
  add(result: Extract<AddResult, { ok: true }>, token?: string): Promise<void>;
  remove(host: string): Promise<void>;
  signOut(host: string): Promise<void>;
  move(host: string, delta: -1 | 1): Promise<void>;
  setMuted(host: string, muted: boolean): Promise<void>;
};

export type WorkspacesMeta = { shellOrigin: string; store: Store };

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
};

export const FrameRegistryContext = createContext<FrameRegistry | null>(null);

export function useFrameRegistry(): FrameRegistry {
  const ctx = use(FrameRegistryContext);
  if (!ctx) throw new Error("useFrameRegistry outside <WorkspacesProvider>");
  return ctx;
}

type ShellRouter = Pick<ReturnType<typeof createShellRouter>, "navigate" | "history">;

/** Task 9's seam: every accepted message other than `route`, `title` and `unread` goes here. */
export type FrameMessageHandler = (
  host: string,
  message: FrameToShell,
  io: { bus: FrameBus | undefined },
) => void;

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
};

function activate(
  prev: Frames,
  host: string | null,
  path: string,
  workspaces: readonly Workspace[],
): Frames {
  if (host === null) return { ...prev, seen: null };
  if (prev.live.includes(host)) {
    return { ...prev, seen: host, live: touchLru(prev.live, host).live };
  }
  const { live, evicted } = touchLru(prev.live, host);
  const paths = { ...prev.paths, [host]: path };
  const status = { ...prev.status };
  const ws = workspaces.find((w) => w.host === host);
  const n = ws ? negotiate(ws.contract) : null;
  status[host] =
    n?.kind === "too-old"
      ? "too-old"
      : n?.kind === "needs-newer-app"
        ? "needs-newer-app"
        : "loading";
  for (const gone of evicted) {
    delete paths[gone];
    delete status[gone];
  }
  return { seen: host, live, paths, status };
}

const byOrder = (a: Workspace, b: Workspace) => a.order - b.order;

const clampCount = (n: number) => Math.min(1_000_000, Math.max(0, Math.floor(n)));

export function WorkspacesProvider({
  store,
  router,
  initial,
  shellOrigin = window.location.origin,
  onFrameMessage,
  children,
}: {
  store: Store;
  router: ShellRouter;
  /** The stored workspaces, read once before the first render. */
  initial: Workspace[];
  shellOrigin?: string;
  onFrameMessage?: FrameMessageHandler;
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

  const href = useSyncExternalStore(
    useCallback((onChange: () => void) => router.history.subscribe(onChange), [router]),
    () => router.history.location.href,
  );
  const here = locate(href, workspaces);
  const current = here?.host ?? null;

  const [frames, setFrames] = useState<Frames>(() =>
    activate({ seen: null, live: [], paths: {}, status: {} }, current, here?.path ?? "/", sorted),
  );
  // A switch (or Back across one): adjust the live set while rendering, not in an effect, so the frame shows in the
  // same commit as the URL that names it.
  if (frames.seen !== current) {
    setFrames((prev) => activate(prev, current, here?.path ?? "/", workspaces));
  }

  const [unread, setUnread] = useState<Record<string, number>>({});
  const [titles, setTitles] = useState<Record<string, string>>({});

  const buses = useRef(new Map<string, FrameBus>());

  // Store writes go one at a time, so a later write of a record never lands before an earlier one.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const persist = useCallback(<T,>(write: () => Promise<T>): Promise<T> => {
    const p = queue.current.then(write);
    queue.current = p.catch(() => {});
    return p;
  }, []);

  /** Patches a record in memory, then stores the patched record. */
  const update = useCallback(
    (host: string, patch: Partial<Workspace>): Promise<void> => {
      setList((list) => list.map((w) => (w.host === host ? { ...w, ...patch } : w)));
      const next = listRef.current.find((w) => w.host === host);
      return next ? persist(() => store.put(next)) : Promise.resolve();
    },
    [persist, setList, store],
  );

  /** The host the URL names right now (read from the history, not from the last render). */
  const hostInUrl = useCallback(
    () => parseShellPath(splitHref(router.history.location.href).pathname)?.host ?? null,
    [router],
  );

  const handle = (host: string, m: FrameToShell) => {
    switch (m.type) {
      case "route": {
        const safe = safeShellPath(host, m.path);
        if (safe === null) return; // refused by the URL builder: dropped
        update(host, { lastPath: safe.path }).catch(() => {
          // A lost lastPath only reopens an unloaded frame somewhere older; the next route writes it again.
        });
        if (hostInUrl() === host) router.history.replace(safe.href);
        return;
      }
      case "title":
        setTitles((t) => ({ ...t, [host]: m.title.slice(0, 200) }));
        return;
      case "unread":
        setUnread((u) => ({ ...u, [host]: clampCount(m.count) }));
        return;
      default:
        // Task 9: ready (token then shell-state), signed-in, signed-out, open-popup, key and the rest.
        onFrameMessage?.(host, m, { bus: buses.current.get(host) });
    }
  };
  const handleRef = useRef(handle);
  useEffect(() => {
    handleRef.current = handle;
  });

  const registry = useMemo<FrameRegistry>(
    () => ({
      register(host, bus) {
        buses.current.set(host, bus);
        return () => {
          if (buses.current.get(host) === bus) buses.current.delete(host);
        };
      },
      deliver: (host, m) => handleRef.current(host, m),
    }),
    [],
  );

  // The shell's one `message` listener: each live frame's bus checks origin, window and version, and the first
  // whose frame sent the event takes it.
  useEffect(() => {
    const listener = (e: MessageEvent) => routeMessage(e, buses.current.values());
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, []);

  const actions = useMemo<WorkspacesActions>(() => {
    const find = (host: string) => listRef.current.find((w) => w.host === host);
    return {
      open(host, path) {
        const ws = find(host);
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
        await persist(() => store.put(record));
        // The list must hold the record before the URL names it, or the route reads "nothing here" for a render.
        flushSync(() =>
          setList((list) => [...list.filter((w) => w.host !== record.host), record].sort(byOrder)),
        );
        // Replace, not push: Back from the new workspace shouldn't land on a finished add form.
        router.history.replace(shellPath(record.host, "/"));
      },
      async remove(host) {
        await persist(() => store.remove(host));
        const wasCurrent = hostInUrl() === host;
        setList((list) => list.filter((w) => w.host !== host));
        setFrames((prev) => {
          const { [host]: _p, ...paths } = prev.paths;
          const { [host]: _s, ...status } = prev.status;
          return { ...prev, live: prev.live.filter((h) => h !== host), paths, status };
        });
        setUnread(({ [host]: _u, ...rest }) => rest);
        setTitles(({ [host]: _t, ...rest }) => rest);
        // `/` opens the first remaining workspace, or first run.
        if (wasCurrent) await router.navigate({ to: "/", replace: true });
      },
      async signOut(host) {
        // Task 9: post `sign-out` to a live frame and end the session on the server.
        await update(host, { token: null });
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
      },
    };
  }, [hostInUrl, persist, router, setList, store, update]);

  const value = useMemo<WorkspacesContextValue>(
    () => ({
      state: {
        workspaces,
        current,
        live: frames.live,
        status: frames.status,
        unread,
        titles,
      },
      actions,
      meta: { shellOrigin, store },
    }),
    [workspaces, current, frames, unread, titles, actions, shellOrigin, store],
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
