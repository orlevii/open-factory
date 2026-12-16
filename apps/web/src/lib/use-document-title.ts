import { useEffect } from "react";
import { useEmbeddedSend } from "@/lib/embedded";
import { documentTitleOf, useTeamIdentity } from "@/lib/team-identity";

/** The contract's cap on a `title` message. */
const MAX_TITLE = 200;

/** Sets the tab title to `page · team`; when embedded, the shell is sent it too (its window title). */
export function useDocumentTitle(page: string): void {
  const { name } = useTeamIdentity();
  const send = useEmbeddedSend();
  useEffect(() => {
    const title = documentTitleOf(page, name);
    document.title = title;
    send?.({ type: "title", title: title.slice(0, MAX_TITLE) });
  }, [page, name, send]);
}
