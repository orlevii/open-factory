import { ApiError, type OpenFile } from "@open-factory/shared";
import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ErrorLine } from "@/components/error-line";
import { ConflictBlock } from "@/components/forms/conflict-block";
import { Button } from "@/components/ui/button";

export const WORKSPACE_GONE = "This workspace was deleted. Your edits are kept.";

const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : undefined);

/** The one note about the disk above the editor, derived in render from the open-file query (the disk), the
 *  draft's base hash and the save state. A conflict replaces every other note; nothing shows while a save is in
 *  flight. The query never touches the draft: Reload is the only way the disk's text reaches it. */
export function DiskNote({
  query,
  baseHash,
  dirty,
  saving,
  conflict,
  onReload,
  onOverwrite,
}: {
  query: UseQueryResult<OpenFile>;
  baseHash: string | null;
  dirty: boolean;
  saving: boolean;
  conflict: { currentHash: string | null } | undefined;
  onReload(): void;
  onOverwrite(): void;
}) {
  if (conflict) {
    const reload = (
      <Button type="button" variant="ghost" size="sm" onClick={onReload}>
        Reload
      </Button>
    );
    return conflict.currentHash === null ? (
      <ConflictBlock message="This file was deleted on disk.">
        <Button type="button" variant="ghost" size="sm" onClick={onOverwrite}>
          Recreate file
        </Button>
      </ConflictBlock>
    ) : (
      <ConflictBlock
        key={conflict.currentHash}
        message="This file changed on disk since you opened it."
      >
        {reload}
        <Button type="button" variant="ghost" size="sm" onClick={onOverwrite}>
          Overwrite
        </Button>
      </ConflictBlock>
    );
  }
  const { data, error } = query;
  if (error && codeOf(error) !== "path_not_found") {
    return (
      <ErrorLine
        text={
          codeOf(error) === "workspace_deleted"
            ? WORKSPACE_GONE
            : `Couldn't check the file on disk: ${error.message}`
        }
        onRetry={() => void query.refetch()}
      />
    );
  }
  let note: ReactNode = null;
  if (saving) note = null;
  else if (error) note = "Deleted on disk. Your edits are kept.";
  else if (data && data.view.kind !== "text")
    note = "This file isn't text on disk any more. Your edits are kept.";
  else if (data?.view.kind === "text" && data.view.hash !== baseHash)
    note = (
      <>
        {dirty ? "Changed on disk. Your edits are kept." : "Changed on disk ·"}{" "}
        <Button type="button" variant="ghost" size="xs" onClick={onReload}>
          Reload
        </Button>
      </>
    );
  return (
    <div role="status" className="text-[0.8125rem] text-muted-foreground">
      {note}
    </div>
  );
}
