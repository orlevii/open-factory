import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import { decided, hintDue, notNow, readHint, writeHint } from "./hint-policy";
import { HintStrip, useFirstPaintHint } from "./hint-strip";
import { openAddToHome, promptInstall, useInstall } from "./install-state";

const KEY = "of-install-hint";

/**
 * The install suggestion at the top of the Inbox (docs/designs/pwa-ux.md §1): mobile only, after a
 * second day of use, present on first paint or not at all in this visit. After a click the store's
 * `kind` drops to "none" (the browser's prompt event is single-use), so a click settles the hint
 * itself and a local flag removes the strip. `above` names what sits under it, for the text's alignment.
 */
export function InstallStrip({ above = "rows" }: { above?: "rows" | "line" }) {
  const mobile = useIsMobile();
  const { kind, installed } = useInstall();
  const [firstKind] = useState(kind);
  const due = useFirstPaintHint(
    () => kind !== "none" && !installed && hintDue(readHint(KEY), Date.now(), 2),
  );
  const [closed, setClosed] = useState(false);

  const dismiss = () => {
    writeHint(KEY, notNow(readHint(KEY), Date.now()));
    setClosed(true);
  };
  const install = async () => {
    const outcome = await promptInstall();
    if (outcome === "dismissed") dismiss();
    else {
      writeHint(KEY, decided(readHint(KEY)));
      setClosed(true);
    }
  };

  return mobile && due && !closed && !installed ? (
    <HintStrip.Root>
      <HintStrip.Text inset={above}>
        {firstKind === "ios"
          ? "Add Open Factory to your Home Screen for notifications and one-tap access."
          : "Install Open Factory for one-tap access and notifications."}
      </HintStrip.Text>
      <HintStrip.Actions>
        <Button variant="ghost" className="h-10" onClick={dismiss}>
          Not now
        </Button>
        {firstKind === "ios" ? (
          <Button className="h-10" onClick={openAddToHome}>
            Show me
          </Button>
        ) : (
          <Button className="h-10" onClick={() => void install()}>
            Install
          </Button>
        )}
      </HintStrip.Actions>
    </HintStrip.Root>
  ) : null;
}
