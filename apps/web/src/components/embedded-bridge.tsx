import { useQueryClient } from "@tanstack/react-query";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { useUnreadCount } from "@/features/inbox/api";
import { signOut } from "@/features/session/sign-out";
import { routePathOf, useEmbedded, useEmbeddedSend, useShellMessage } from "@/lib/embedded";
import { sameOriginPath } from "@/lib/service-worker";
import { applyResolvedTheme } from "@/lib/theme";

const selectHref = (s: { location: { href: string } }) => s.location.href;

/**
 * What the frame tells its shell and does for it on every page (spec §5.4): `route` on every navigation, and the
 * shell's `navigate`, `token` and `sign-out`. Renders nothing, and does nothing outside embedded mode.
 */
export function EmbeddedBridge() {
  const router = useRouter();
  const qc = useQueryClient();
  const send = useEmbeddedSend();
  const href = useRouterState({ select: selectHref });
  useEffect(() => {
    const path = routePathOf(href);
    if (path !== null) send?.({ type: "route", path });
  }, [send, href]);
  useShellMessage("navigate", (m) => void router.navigate({ href: sameOriginPath(m.path) }));
  // The shell handed a (new) token: lib/embedded.ts holds it, and the session is checked again with it.
  useShellMessage("token", () => void qc.invalidateQueries({ queryKey: ["session"] }));
  // signOut tells the shell `signed-out` only when the server ended the session.
  useShellMessage("sign-out", async () => {
    await signOut(qc);
    await router.navigate({ to: "/sign-in" });
  });
  return null;
}

/** The contract's cap on an `unread` count. */
const MAX_UNREAD = 1_000_000;

/** Tells the shell the Inbox's unread count on every change (signed-in pages only). Renders nothing. */
export function EmbeddedUnread() {
  const send = useEmbeddedSend();
  const { data: count } = useUnreadCount();
  useEffect(() => {
    if (count !== undefined) send?.({ type: "unread", count: Math.min(count, MAX_UNREAD) });
  }, [send, count]);
  return null;
}

const SIDES = ["top", "right", "bottom", "left"] as const;

/**
 * Embedded mode's look, from every `shell-state`: the shell's theme (applied, never stored: the server's own
 * choice is untouched) and its safe-area insets, as the `--safe-*` properties the page's padding reads. Renders
 * nothing, and does nothing outside embedded mode.
 */
export function EmbeddedAppearance() {
  const state = useEmbedded();
  useEffect(() => {
    if (state) applyResolvedTheme(state.theme);
  }, [state]);
  useEffect(() => {
    if (!state) return;
    const { insets } = state;
    const style = document.documentElement.style;
    for (const side of SIDES) style.setProperty(`--safe-${side}`, `${insets[side]}px`);
    return () => {
      for (const side of SIDES) style.removeProperty(`--safe-${side}`);
    };
  }, [state]);
  return null;
}
