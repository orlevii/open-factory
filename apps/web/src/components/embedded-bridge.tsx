import { useQueryClient } from "@tanstack/react-query";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { useUnreadCount } from "@/features/inbox/api";
import { signOut } from "@/features/session/sign-out";
import { stripEmbedParams, useEmbeddedSend, useShellMessage } from "@/lib/embedded";
import { sameOriginPath } from "@/lib/service-worker";

const selectHref = (s: { location: { href: string } }) => s.location.href;

/**
 * What the frame tells its shell and does for it on every page (spec §5.4): `route` on every navigation, and the
 * shell's `navigate` and `sign-out`. Renders nothing, and does nothing outside embedded mode.
 */
export function EmbeddedBridge() {
  const router = useRouter();
  const qc = useQueryClient();
  const send = useEmbeddedSend();
  const href = useRouterState({ select: selectHref });
  useEffect(() => {
    send?.({ type: "route", path: stripEmbedParams(href) });
  }, [send, href]);
  useShellMessage("navigate", (m) => void router.navigate({ href: sameOriginPath(m.path) }));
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
