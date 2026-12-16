import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { NOTIFY_STRIP } from "~/copy.ts";
import { useInstallPrompt } from "~/lib/install-prompt.ts";
import type { AppSettings } from "~/lib/store.ts";
import { useWorkspaces } from "~/workspaces/provider.tsx";
import { useDeviceState } from "./use-device-state.ts";

const SNOOZE_MS = 14 * 86_400_000;

/** Not now hides the strip 14 days, and the second time for good (design §7.2). */
export function stripDue(
  app: Pick<AppSettings, "stripDismissedAt" | "stripDismissals">,
  now: number,
) {
  if (app.stripDismissals >= 2) return false;
  if (app.stripDismissedAt === null) return true;
  const at = Date.parse(app.stripDismissedAt);
  return Number.isNaN(at) || now >= at + SNOOZE_MS;
}

/**
 * The one notification ask (design §7.2): a line on the page ground over the current frame, shown once a workspace
 * has signed in (the layout mounts it then) while the browser hasn't been asked and the device is off. It is
 * apps/web's notify strip in the shell's own markup: no box, no icon, no close and no animation. The frame area
 * shrinks by its height; it never covers the frame.
 *
 * Turn on is the Turn on tap that asks the browser: its first step is the provider's `turnOn`, which subscribes with
 * the workspaces prepared when the strip mounted (Safari takes the prompt only from the first async step of a tap).
 * Deciding (granted or blocked) ends the strip, because it then isn't "off with an undecided browser" any more.
 */
export function NotifyStrip({ workspaceName }: { workspaceName: string }) {
  const { actions, meta } = useWorkspaces();
  const device = useDeviceState();
  const { canInstall, install } = useInstallPrompt();
  const [app, setApp] = useState<AppSettings | null>(null);
  const { store } = meta;
  useEffect(() => {
    let live = true;
    store
      .app()
      .then((a) => live && setApp(a))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [store]);

  // Undecided: the browser can be asked (it reads "default"), or it is iOS in a tab, which has no Notification at all.
  const undecided =
    device === "install-first" ||
    (device === "off" &&
      typeof Notification !== "undefined" &&
      Notification.permission === "default");
  const shown = app !== null && undecided && stripDue(app, Date.now());
  const { prepare } = actions.notifications;
  useEffect(() => {
    if (shown && device === "off") void prepare();
  }, [shown, device, prepare]);
  if (!shown) return null;

  const notNow = () => {
    const next = {
      stripDismissedAt: new Date().toISOString(),
      stripDismissals: app.stripDismissals + 1,
    };
    setApp({ ...app, ...next });
    void store.setApp(next).catch(() => {});
  };

  const installFirst = device === "install-first";
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b px-4 py-1.5">
      <p className="min-w-48 flex-1 text-[0.8125rem] text-muted-foreground">
        {installFirst ? NOTIFY_STRIP.installFirst : NOTIFY_STRIP.ask(workspaceName)}
      </p>
      <div className="ml-auto flex items-center gap-2">
        <Button variant="ghost" size="sm" onClick={notNow}>
          {NOTIFY_STRIP.notNow}
        </Button>
        {installFirst ? (
          <Button
            size="sm"
            onClick={() => {
              // The browser's own prompt where it offered one; iOS Safari never does, so the how-to drawer explains.
              if (canInstall) void install();
              else actions.setAddToHomeOpen(true);
            }}
          >
            {NOTIFY_STRIP.install}
          </Button>
        ) : (
          // The first call in the tap is `turnOn`: no await, no state read, before it asks the browser.
          <Button size="sm" onClick={() => void actions.notifications.turnOn()}>
            {NOTIFY_STRIP.turnOn}
          </Button>
        )}
      </div>
    </div>
  );
}
