import { Button } from "@/components/ui/button";
import { RELOAD, STORAGE_FAILED } from "~/copy.ts";
import { Column } from "~/features/add/column.tsx";

/** IndexedDB wouldn't open on start-up (a private window, a full disk, a blocked upgrade): say so, offer a reload. */
export function StorageFailed() {
  return (
    <Column>
      <p role="alert" className="mb-4 text-sm">
        {STORAGE_FAILED}
      </p>
      <Button type="button" variant="outline" onClick={() => window.location.reload()}>
        {RELOAD}
      </Button>
    </Column>
  );
}
