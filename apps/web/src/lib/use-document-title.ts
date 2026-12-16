import { useEffect } from "react";
import { useEmbeddedSend } from "@/lib/embedded";
import { documentTitleOf, useTeamIdentity } from "@/lib/team-identity";

/** The contract's cap on a `title` message, in UTF-16 code units. */
const MAX_TITLE = 200;

/** `title` cut to the cap, never through the middle of a surrogate pair. */
function capTitle(title: string): string {
  if (title.length <= MAX_TITLE) return title;
  const last = title.charCodeAt(MAX_TITLE - 1);
  const splitsPair = last >= 0xd800 && last <= 0xdbff;
  return title.slice(0, splitsPair ? MAX_TITLE - 1 : MAX_TITLE);
}

/** Sets the tab title to `page · team`; when embedded, the shell is sent it too (its window title). */
export function useDocumentTitle(page: string): void {
  const { name } = useTeamIdentity();
  const send = useEmbeddedSend();
  useEffect(() => {
    const title = documentTitleOf(page, name);
    document.title = title;
    send?.({ type: "title", title: capTitle(title) });
  }, [page, name, send]);
}
