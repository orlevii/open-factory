import { useEffect, useRef, useState } from "react";
import { LoadingMark } from "@/components/wordmark";
import { STATES } from "~/copy.ts";
import { FrameUrlError, frameUrl } from "~/lib/frame-url.ts";
import { useFrameRegistry, useWorkspaces } from "~/workspaces/provider.tsx";
import { createFrameBus } from "./bus.ts";

/**
 * Spec §8.3, exactly. Never removed; a break gets the narrowest added flag (never a top-navigation one without
 * user activation), or goes to the tech lead.
 */
const SANDBOX =
  "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals allow-forms";
const ALLOW = "clipboard-read; clipboard-write; fullscreen";

/** No `ready` this long after the frame's `load` event: the shell asks discovery whether the server is there. */
export const READY_TIMEOUT_MS = 20_000;
/**
 * No `load` (nor `ready`) this long after the frame mounts: the same check. Firefox fires neither `load` nor `error`
 * on an iframe whose connection is refused, so a stopped server would otherwise stay loading for good.
 */
export const LOAD_TIMEOUT_MS = 30_000;
/** The loading mark shows after this (nothing if the frame is faster). */
const MARK_DELAY_MS = 300;

/**
 * One workspace's frame. Its `src` is computed once, at mount, from `initialPath`: after that the frame owns its
 * navigation and the shell's URL only mirrors it, so a later URL change must never reload it. An inactive frame is
 * `hidden` and keeps running (its unread stays live).
 */
export function WorkspaceFrame({
  host,
  origin,
  name,
  v,
  initialPath,
  hidden,
  loading,
  covered,
}: {
  host: string;
  origin: string;
  /** The team name: the frame's accessible title. */
  name: string;
  /** The negotiated contract version. */
  v: number;
  initialPath: string;
  hidden: boolean;
  /** The workspace's status is `loading` or `pending-add`: the mark shows until the frame has loaded. */
  loading: boolean;
  /** A state panel is drawn over this frame: it is out of the tab order and the accessibility tree. */
  covered: boolean;
}) {
  const { meta, actions } = useWorkspaces();
  const { recheck } = actions;
  const [loaded, setLoaded] = useState(false);
  const [markDue, setMarkDue] = useState(false);
  const watchdog = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /**
   * Whose `ready` was it? A document can post `ready` before its own `load` fires (its subresources still loading).
   * `loadedReady`: the document of the last `load` has said ready. A `ready` after that (or before any `load`) is the
   * next document's: `earlyReady`, and that document's `load` then neither arms the ready timeout nor ends its boot.
   */
  const loadedReady = useRef(true);
  const earlyReady = useRef(false);
  const registry = useFrameRegistry();
  const ref = useRef<HTMLIFrameElement>(null);
  const [src] = useState(() => {
    const embed = { shellOrigin: meta.shellOrigin, v };
    for (const path of [initialPath, "/"]) {
      try {
        return frameUrl(origin, path, embed).href;
      } catch (error) {
        if (!(error instanceof FrameUrlError)) throw error;
      }
    }
    return null;
  });

  // This frame's bus: messages count only from its own window and origin, at its version.
  useEffect(
    () =>
      registry.register(
        host,
        createFrameBus({
          origin,
          v,
          window: () => ref.current?.contentWindow ?? null,
          onMessage: (m) => {
            // The frame spoke, so it is there: the watchdog's job is done.
            if (m.type === "ready") {
              clearTimeout(watchdog.current);
              if (loadedReady.current) earlyReady.current = true;
              else loadedReady.current = true;
            }
            registry.deliver(host, m);
          },
        }),
      ),
    [registry, host, origin, v],
  );

  // The load watchdog: no `ready` within 20 s of `load` (or an `error`) asks discovery. A server that answers is
  // left alone (its page, a 5xx included, is the state); one that doesn't is Unreachable.
  const stuck = () => {
    clearTimeout(watchdog.current);
    void recheck(host);
  };
  // Armed at mount; `load` re-arms it for the ready timeout, and `ready` clears it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per frame; `stuck` only reads a ref and `recheck`
  useEffect(() => {
    if (src === null) return;
    watchdog.current = setTimeout(stuck, LOAD_TIMEOUT_MS);
    return () => clearTimeout(watchdog.current);
  }, []);
  // React doesn't attach `error` to an iframe, so the element is listened to directly.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `stuck` only reads a ref and `recheck`
  useEffect(() => {
    const el = ref.current;
    el?.addEventListener("error", stuck);
    return () => el?.removeEventListener("error", stuck);
  }, [recheck, host]);

  const showMark = loading && !loaded && !hidden;
  useEffect(() => {
    if (!showMark) {
      setMarkDue(false);
      return;
    }
    const t = setTimeout(() => setMarkDue(true), MARK_DELAY_MS);
    return () => clearTimeout(t);
  }, [showMark]);

  if (src === null) return null;
  return (
    <>
      <iframe
        ref={ref}
        src={src}
        title={name}
        data-host={host}
        sandbox={SANDBOX}
        allow={ALLOW}
        referrerPolicy="no-referrer"
        hidden={hidden}
        inert={covered}
        className="size-full border-0"
        onLoad={() => {
          setLoaded(true);
          clearTimeout(watchdog.current);
          // A new document. If it hasn't said `ready` yet, it hears nothing until it does, and has 20 s to.
          loadedReady.current = earlyReady.current;
          earlyReady.current = false;
          if (!loadedReady.current) {
            registry.unboot(host);
            watchdog.current = setTimeout(stuck, READY_TIMEOUT_MS);
          }
        }}
      />
      {showMark && markDue ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <LoadingMark className="size-8" />
        </div>
      ) : null}
      {/* Always rendered, only its text swapped, so a screen reader announces the change. */}
      {hidden ? null : (
        <span className="sr-only" role="status">
          {showMark && markDue ? STATES.loading : ""}
        </span>
      )}
    </>
  );
}
