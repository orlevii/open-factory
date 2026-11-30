import { ApiError, type OpenFile as Opened } from "@open-factory/shared";
import {
  type UseQueryResult,
  useIsFetching,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { BackToAgent } from "@/features/agents/back-to-agent";
import { filesKey, folderQuery, openFileQuery } from "@/features/files/api";
import { BrokenLink } from "@/features/files/broken-link";
import { FileTree } from "@/features/files/file-tree";
import { FolderListing } from "@/features/files/folder-listing";
import { OpenFile } from "@/features/files/open-file";
import {
  NothingHere,
  OpenError,
  PaneSkeleton,
  TreeSkeleton,
  WorkspaceDeleted,
} from "@/features/files/page-states";
import { PathStrip } from "@/features/files/path-strip";
import { nameOf, parentOf } from "@/features/files/paths";
import { useDrill } from "@/features/files/use-drill";
import { useDrillFocus } from "@/features/files/use-drill-focus";
import { agentDetailQueryOptions } from "@/features/session/api";

type TextView = Extract<Opened["view"], { kind: "text" }>;

const errorCode = (e: unknown) => (e instanceof ApiError ? e.code : undefined);

export function FilesPage({ agentRef, path }: { agentRef: string; path: string }) {
  const agent = useQuery(agentDetailQueryOptions(agentRef)).data?.agent;
  const file = useQuery(openFileQuery(agentRef, path));
  const body = useRef<HTMLDivElement>(null);
  const drill = useDrill(body);
  useDrillFocus(body, path, drill);
  // Whether the open text holds unsaved edits: a deleted workspace keeps the page only for them.
  const [dirty, setDirty] = useState(false);
  const onDirty = useCallback((d: boolean) => setDirty(d), []);
  const deleted = file.isError && errorCode(file.error) === "workspace_deleted" && !dirty;
  const name = agent?.displayName ?? `@${agent?.handle ?? "…"}`;
  const title = path === "" ? "Files" : `${nameOf(path)} · Files`;
  return (
    <>
      <PageHeader
        title="Files"
        documentTitle={`${title} · ${name}`}
        actions={deleted ? undefined : <RefreshButton agentRef={agentRef} />}
      />
      <div ref={body} className="@container grid gap-3 px-4 py-6 md:px-6">
        <BackToAgent agentRef={agentRef} handle={agent?.handle} />
        {deleted ? (
          <WorkspaceDeleted agentRef={agentRef} name={name} />
        ) : (
          <div className="flex gap-4">
            {!drill &&
              (file.isPending ? (
                <TreeSkeleton />
              ) : (
                <FileTree agentRef={agentRef} openPath={path} />
              ))}
            <Pane
              agentRef={agentRef}
              path={path}
              file={file}
              drill={drill}
              dirty={dirty}
              onDirty={onDirty}
            />
          </div>
        )}
      </div>
    </>
  );
}

function RefreshButton({ agentRef }: { agentRef: string }) {
  const qc = useQueryClient();
  const [pressed, setPressed] = useState(false);
  const fetching = useIsFetching({ queryKey: filesKey(agentRef) }) > 0;
  const refreshing = pressed && fetching;
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={refreshing}
      onClick={() => {
        setPressed(true);
        void qc
          .invalidateQueries({ queryKey: filesKey(agentRef) })
          .finally(() => setPressed(false));
      }}
    >
      {refreshing ? <Spinner /> : <RefreshCw aria-hidden="true" />}
      <span className="@max-[40rem]:sr-only">{refreshing ? "Refreshing…" : "Refresh"}</span>
    </Button>
  );
}

function Pane({
  agentRef,
  path,
  file,
  drill,
  dirty,
  onDirty,
}: {
  agentRef: string;
  path: string;
  file: UseQueryResult<Opened>;
  drill: boolean;
  dirty: boolean;
  onDirty(dirty: boolean): void;
}) {
  // The last text this path showed. While it holds unsaved edits, no refetch (gone, another kind, an error)
  // may unmount the editor: the edits stay on screen with a note about the disk.
  const lastText = useRef<{ path: string; file: Opened; view: TextView }>(undefined);
  if (file.data?.view.kind === "text")
    lastText.current = { path, file: file.data, view: file.data.view };
  const kept = dirty && lastText.current?.path === path ? lastText.current : undefined;
  if (kept)
    return (
      <div className="min-w-0 flex-1">
        <PathStrip
          agentRef={agentRef}
          path={path}
          linkTarget={kept.file.linkTarget}
          drill={drill}
        />
        <OpenFile
          agentRef={agentRef}
          path={path}
          file={kept.file}
          view={kept.view}
          query={file}
          onDirty={onDirty}
        />
      </div>
    );
  if (file.isPending) return <PaneSkeleton />;
  if (file.isError) {
    return (
      <div className="min-w-0 flex-1">
        <PathStrip agentRef={agentRef} path={path} drill={drill} />
        {errorCode(file.error) === "path_not_found" ? (
          <Missing agentRef={agentRef} path={path} />
        ) : (
          <OpenError message={file.error.message} onRetry={() => void file.refetch()} />
        )}
      </div>
    );
  }
  const { view } = file.data;
  if (view.kind === "folder") return <FolderPane agentRef={agentRef} path={path} drill={drill} />;
  return (
    <div className="min-w-0 flex-1">
      <PathStrip agentRef={agentRef} path={path} linkTarget={file.data.linkTarget} drill={drill} />
      <OpenFile
        agentRef={agentRef}
        path={path}
        file={file.data}
        view={view}
        query={file}
        onDirty={onDirty}
      />
    </div>
  );
}

/** The open-file query 404s for a broken link: the parent's listing says whether this name is one. */
function Missing({ agentRef, path }: { agentRef: string; path: string }) {
  const parent = useQuery({ ...folderQuery(agentRef, parentOf(path)), retry: false });
  const hit = parent.data?.entries.find((e) => e.name === nameOf(path));
  if (parent.isPending) return <PaneSkeleton />;
  if (hit?.kind === "broken") return <BrokenLink target={hit.linkTarget ?? ""} />;
  return <NothingHere agentRef={agentRef} path={path} parentExists={parent.isSuccess} />;
}

/** A folder: its strip (the link target comes with the listing) and the listing, one query. */
function FolderPane({ agentRef, path, drill }: { agentRef: string; path: string; drill: boolean }) {
  const list = useQuery(folderQuery(agentRef, path));
  return (
    <div className="min-w-0 flex-1">
      <PathStrip agentRef={agentRef} path={path} linkTarget={list.data?.linkTarget} drill={drill} />
      {list.isPending ? (
        <PaneSkeleton />
      ) : list.isError ? (
        <OpenError message={list.error.message} onRetry={() => void list.refetch()} />
      ) : (
        <FolderListing agentRef={agentRef} listing={list.data} now={new Date(list.dataUpdatedAt)} />
      )}
    </div>
  );
}
