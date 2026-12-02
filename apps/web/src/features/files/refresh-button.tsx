import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useFileRoot } from "@/features/files/root";

/** The header's Refresh for a root that can change under you: it refetches everything the root reads, and whatever
 *  else the root names (a skill's detail). */
export function RefreshButton() {
  const root = useFileRoot();
  const qc = useQueryClient();
  const [pressed, setPressed] = useState(false);
  const fetching = useIsFetching({ queryKey: root.key }) > 0;
  const refreshing = pressed && fetching;
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-disabled={refreshing || undefined}
      onClick={() => {
        if (refreshing) return;
        setPressed(true);
        const keys = [root.key, ...(root.alsoRefresh ?? [])];
        void Promise.all(keys.map((queryKey) => qc.invalidateQueries({ queryKey }))).finally(() =>
          setPressed(false),
        );
      }}
    >
      {refreshing ? <Spinner /> : <RefreshCw aria-hidden="true" />}
      <span className="@max-[40rem]:sr-only">{refreshing ? "Refreshing…" : "Refresh"}</span>
    </Button>
  );
}
