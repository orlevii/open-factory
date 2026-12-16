import { useEffect } from "react";
import { documentTitleOf, useTeamIdentity } from "@/lib/team-identity";

/** Sets the tab title to `page · team`. (Embedded mode, Task 11, also sends it to the shell.) */
export function useDocumentTitle(page: string): void {
  const { name } = useTeamIdentity();
  useEffect(() => {
    document.title = documentTitleOf(page, name);
  }, [page, name]);
}
