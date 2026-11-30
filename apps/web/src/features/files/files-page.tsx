import { ApiError, type OpenFile as Opened } from "@open-factory/shared";
import {
  type UseQueryResult,
  useIsFetching,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useRef, useState } from "react";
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

const errorCode = (e: unknown) => (e instanceof ApiError ? e.code : undefined);

export function FilesPage({ agentRef, path }: { agentRef: string; path: string }) {
  const agent = useQuery(agentDetailQueryOptions(agentRef)).data?.agent;
  const file = useQuery(openFileQuery(agentRef, path));
  const body = useRef<HTMLDivElement>(null);
  const drill = useDrill(body);
  useDrillFocus(body, path, drill);
  const deleted = file.isError && errorCode(file.error) === "workspace_deleted";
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
            <Pane agentRef={agentRef} path={path} file={file} drill={drill} />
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
}: {
  agentRef: string;
  path: string;
  file: UseQueryResult<Opened>;
  drill: boolean;
}) {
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
      <OpenFile agentRef={agentRef} path={path} file={file.data} view={view} />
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
