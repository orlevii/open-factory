import type { PushView } from "@brownie/shared";
import type { WsConnection } from "./ws";

/** The server counts a visible report for 60 s; refreshing at half that survives one missed beat. */
export const VISIBLE_REFRESH_MS = 30_000;

/** The current view and a way to hear when it changes (the router's location). */
export type ViewSource = {
  current(): PushView | null;
  subscribe(onChange: () => void): () => void;
};

const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/**
 * What a location shows that a push can be about: an agent's chat, any other page of that agent, a task, or one Inbox
 * item's pane (`/inbox?item=<id>`, a form request's card). Every other page (the Inbox list, lists, settings) shows
 * none, so it suppresses no push.
 */
export function viewOfPath(
  pathname: string,
  search?: Readonly<Record<string, unknown>>,
): PushView | null {
  const [first, id, page] = pathname.split("/").filter(Boolean).map(decode);
  if (first === "inbox" && !id) {
    const item = search?.item;
    // The server refuses a view over its cap (pushViewSchema): such a pane shows nothing a push is about.
    return typeof item === "string" && item !== "" && item.length <= 200
      ? { kind: "inbox", item }
      : null;
  }
  if (!id) return null;
  if (first === "agents") return { kind: page === "chat" ? "chat" : "agent", agent: id };
  if (first === "tasks") return { kind: "task", key: id };
  return null;
}

/** Whether this window is visible: its own tab's document visibility. */
export const defaultVisible = () => document.visibilityState === "visible";

/**
 * Tells the server whether this window is visible and what it shows: now, on every visibility change or navigation,
 * and every 30 s while visible. `isVisible` decides visibility (a frame also asks its shell, spec §7.2), and
 * `subscribeVisible` hears possible changes to it beyond the document's own (reported only when it did change).
 */
export function reportVisibility(
  conn: Pick<WsConnection, "send">,
  view: ViewSource,
  isVisible: () => boolean = defaultVisible,
  subscribeVisible?: (onChange: () => void) => () => void,
): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  let lastVisible: boolean | undefined;
  const report = () => {
    const visible = isVisible();
    lastVisible = visible;
    conn.send({ type: "visibility", visible, view: view.current() });
    clearInterval(timer);
    timer = visible ? setInterval(report, VISIBLE_REFRESH_MS) : undefined;
  };
  report();
  document.addEventListener("visibilitychange", report);
  const unsubscribe = view.subscribe(report);
  // The shell's every `shell-state` lands here: only a change of visibility is news.
  const unsubscribeVisible = subscribeVisible?.(() => {
    if (isVisible() !== lastVisible) report();
  });
  return () => {
    document.removeEventListener("visibilitychange", report);
    unsubscribe();
    unsubscribeVisible?.();
    clearInterval(timer);
  };
}
