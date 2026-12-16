import { useEffect, useRef, useState } from "react";
import { onInstalledChange } from "~/lib/installed.ts";
import { readEnvironment, type ShellEnvironment, sameShellEnvironment } from "./shell-state.ts";

/**
 * The page's side of every shell-state, kept current: the theme (`<html data-theme>`), the safe-area insets, the
 * page's visibility, the notification permission and whether this is the installed app. The insets come from a
 * fixed, invisible probe whose padding is `env(safe-area-inset-*)`, read at load and on every resize.
 * `notifyDevice` (the device switch) is read again whenever it changes, with the permission (a change made in the
 * browser's settings, or the page coming back to the front): that is what the frames' `notifications` follows.
 * `pushed` changes after every push call, which may have asked the browser (Safari fires no permission event).
 */
export function useShellEnvironment(notifyDevice: boolean, pushed: unknown): ShellEnvironment {
  const [env, setEnv] = useState(() => readEnvironment(null, notifyDevice));
  const switchRef = useRef(notifyDevice);
  const refreshRef = useRef<() => void>(() => {});

  useEffect(() => {
    const probe = document.createElement("div");
    probe.setAttribute("aria-hidden", "true");
    Object.assign(probe.style, {
      position: "fixed",
      top: "0",
      left: "0",
      width: "0",
      height: "0",
      visibility: "hidden",
      pointerEvents: "none",
      paddingTop: "env(safe-area-inset-top, 0px)",
      paddingRight: "env(safe-area-inset-right, 0px)",
      paddingBottom: "env(safe-area-inset-bottom, 0px)",
      paddingLeft: "env(safe-area-inset-left, 0px)",
    });
    document.body.append(probe);

    const refresh = () => {
      const next = readEnvironment(probe, switchRef.current);
      setEnv((prev) => (sameShellEnvironment(prev, next) ? prev : next));
    };
    refreshRef.current = refresh;
    refresh();

    window.addEventListener("resize", refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    const theme = new MutationObserver(refresh);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const offInstalled = onInstalledChange(refresh);
    // A permission change made in the browser's site settings: where the Permissions API can say so.
    let permission: PermissionStatus | null = null;
    let gone = false;
    navigator.permissions
      ?.query({ name: "notifications" })
      .then((status) => {
        if (gone) return;
        permission = status;
        status.addEventListener("change", refresh);
      })
      .catch(() => {});

    return () => {
      gone = true;
      refreshRef.current = () => {};
      window.removeEventListener("resize", refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      theme.disconnect();
      offInstalled();
      permission?.removeEventListener("change", refresh);
      probe.remove();
    };
  }, []);

  useEffect(() => {
    switchRef.current = notifyDevice;
    refreshRef.current();
    void pushed;
  }, [notifyDevice, pushed]);

  return env;
}
