import { shellCodeResponseSchema } from "@brownie/shared";
import { notify } from "@/components/ui/toaster";
import { apiFetch } from "@/lib/api-fetch";

/** Not in the design's copy list (§11): the one line for every way opening the app can fail. */
export const OPEN_IN_APP_ERROR = "Couldn't open the Brownie app. Try again.";

function isWebUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Adds this server to the Brownie app in a new tab, signed in: asks the server for a one-time link and sends the tab
 * to it. The tab is opened first, synchronously inside the click (call this straight from the handler, before any
 * await), so a popup blocker allows it, and is sent to the link once the server answers. It never keeps a handle to
 * this page (`opener` is null) and the link, which carries the code, is never logged or shown. A failure (blocked
 * pop-up, the mint refused or unreachable) closes the blank tab and shows one error toast; this never rejects.
 */
export async function openInApp(): Promise<void> {
  const tab = window.open("about:blank", "_blank");
  if (!tab) {
    notify({ text: OPEN_IN_APP_ERROR });
    return;
  }
  tab.opener = null;
  try {
    const { url } = await apiFetch("/api/shell/codes", {
      method: "POST",
      schema: shellCodeResponseSchema,
    });
    if (!isWebUrl(url)) throw new Error("not a web address");
    tab.location.replace(url);
  } catch {
    tab.close();
    notify({ text: OPEN_IN_APP_ERROR });
  }
}
