import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import { hintDue, notNow, readHint, writeHint } from "../install/hint-policy";
import { HintStrip, useFirstPaintHint } from "../install/hint-strip";
import { isStandalone } from "../install/install-state";
import { turnOn, usePushState } from "./push-state";

const KEY = "bwn-notify-hint";

/**
 * The notification suggestion at the top of the Inbox (docs/designs/pwa-ux.md §1): the installed app only
 * (so never beside the install strip), while the switch is off and the browser has not been asked, from the
 * first launch on, present on first paint or not at all in this visit. `ruled` is for an empty Inbox.
 */
export function NotifyStrip({ ruled }: { ruled?: boolean }) {
  const mobile = useIsMobile();
  const push = usePushState();
  const due = useFirstPaintHint(
    () =>
      isStandalone() &&
      typeof Notification !== "undefined" &&
      Notification.permission === "default" &&
      hintDue(readHint(KEY), Date.now(), 1),
  );
  const [closed, setClosed] = useState(false);

  if (!mobile || !due || closed || push.kind !== "off") return null;
  return (
    <HintStrip.Root ruled={ruled}>
      <HintStrip.Text>
        Get notified when an agent writes to you, even when the app is closed.
      </HintStrip.Text>
      <HintStrip.Actions>
        <Button
          variant="ghost"
          className="h-10"
          onClick={() => {
            writeHint(KEY, notNow(readHint(KEY), Date.now()));
            setClosed(true);
          }}
        >
          Not now
        </Button>
        {/* turnOn writes the decision once it succeeds; a denied prompt leaves the state blocked. */}
        <Button className="h-10" onClick={() => void turnOn()}>
          Turn on
        </Button>
      </HintStrip.Actions>
    </HintStrip.Root>
  );
}
