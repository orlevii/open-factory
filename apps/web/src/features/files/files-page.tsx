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
import { visibleControls } from "@/components/untrusted-text";
import { BackToAgent } from "@/features/agents/back-to-agent";
import { folderQuery, openFileQuery } from "@/features/files/api";
import { BrokenLink } from "@/features/files/broken-link";
import { FileTree } from "@/features/files/file-tree";
import { FolderListing } from "@/features/files/folder-listing";
import { OpenFile } from "@/features/files/open-file";
import {
  CredentialProtected,
  NothingHere,
  OpenError,
  PaneSkeleton,
  TreeSkeleton,
  WorkspaceDeleted,
} from "@/features/files/page-states";
import { Pane, PaneScroll } from "@/features/files/pane";
import { PathStrip } from "@/features/files/path-strip";
import { nameOf, parentOf } from "@/features/files/paths";
import { FileRootProvider, useFileRoot } from "@/features/files/root";
import { TextFile, type TextView } from "@/features/files/text-file";
import { useDrill } from "@/features/files/use-drill";
import { useDrillFocus } from "@/features/files/use-drill-focus";
import { useFileDraft } from "@/features/files/use-file-draft";
import { workspaceRoot } from "@/features/files/workspace-root";
import { agentDetailQueryOptions } from "@/features/session/api";

/** The latest text a path showed: while a draft is held, the disk's later answers don't unmount its editor. */
type Shown = { path: string; file: Opened; view: TextView };

const errorCode = (e: unknown) => (e instanceof ApiError ? e.code : undefined);

export function FilesPage({ agentRef, path }: { agentRef: string; path: string }) {
  return (
    <FileRootProvider root={workspaceRoot(agentRef)}>
      <FilesBody agentRef={agentRef} path={path} />
    </FileRootProvider>
  );
}

function FilesBody({ agentRef, path }: { agentRef: string; path: string }) {
  // The page owns the workspace: its draft needs the editable root, which the context only types as a FileRoot.
  const root = workspaceRoot(agentRef);
  const agent = useQuery(agentDetailQueryOptions(agentRef)).data?.agent;
  const file = useQuery(openFileQuery(root, path));
  const body = useRef<HTMLDivElement>(null);
  const drill = useDrill(body);
  useDrillFocus(body, path, drill);
  const [shown, setShown] = useState<Shown>();
  const view = file.data?.view;
  if (file.data && view?.kind === "text" && (shown?.path !== path || shown.view !== view)) {
    setShown({ path, file: file.data, view });
  }
  // The freshest text of this path: a draft seeded on a return to a path never starts from an older answer.
  const fresh = file.data && view?.kind === "text" ? { path, file: file.data, view } : undefined;
  const text = fresh ?? (shown?.path === path ? shown : undefined);
  // The tree skeleton is for the first load only: after that the tree stays mounted, keeping its expanded folders.
  const [treeSeen, setTreeSeen] = useState(false);
  if (!treeSeen && !file.isPending) setTreeSeen(true);
  const d = useFileDraft(root, path, text?.view);
  // A deleted workspace replaces the page, unless the editor holds edits (or an Undo): they stay, with the error line.
  const held = d.dirty || d.hasUndo;
  const deleted = file.isError && errorCode(file.error) === "workspace_deleted" && !held;
  const name = agent?.displayName ?? `@${agent?.handle ?? "…"}`;
  const title = path === "" ? "Files" : `${visibleControls(nameOf(path))} · Files`;
  return (
    // As the Inbox: the page is one screen tall, so the tree and the pane each scroll inside it and the header stays put.
    <div className="flex h-svh min-h-0 flex-col">
      <PageHeader
        title="Files"
        documentTitle={`${title} · ${name}`}
        actions={deleted ? undefined : <RefreshButton />}
      />
      <div
        ref={body}
        className="@container flex min-h-0 flex-1 flex-col gap-3 px-4 pt-6 pb-4 md:px-6"
      >
        <BackToAgent agentRef={agentRef} handle={agent?.handle} />
        {deleted ? (
          <WorkspaceDeleted agentRef={agentRef} name={name} />
        ) : (
          <div className="flex min-h-0 flex-1 gap-4">
            {!drill && (!treeSeen ? <TreeSkeleton /> : <FileTree openPath={path} />)}
            <FilePane
              agentRef={agentRef}
              name={name}
              path={path}
              file={file}
              text={text}
              d={d}
              drill={drill}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function RefreshButton() {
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
        void qc.invalidateQueries({ queryKey: root.key }).finally(() => setPressed(false));
      }}
    >
      {refreshing ? <Spinner /> : <RefreshCw aria-hidden="true" />}
      <span className="@max-[40rem]:sr-only">{refreshing ? "Refreshing…" : "Refresh"}</span>
    </Button>
  );
}

/** Once a path has shown a text, its editor stays through any later answer of the disk (gone, another kind,
 *  an error) while it holds edits; `rest` shows otherwise. */
function FilePane({
  agentRef,
  name,
  path,
  file,
  text,
  d,
  drill,
}: {
  agentRef: string;
  name: string;
  path: string;
  file: UseQueryResult<Opened>;
  text: Shown | undefined;
  d: ReturnType<typeof useFileDraft>;
  drill: boolean;
}) {
  const rest = <QueryPane agentRef={agentRef} name={name} path={path} file={file} drill={drill} />;
  return text ? (
    <TextFile path={path} text={text} query={file} d={d} drill={drill} fallback={rest} />
  ) : (
    rest
  );
}

/** What the open-file query's current answer shows, for everything but an editor. */
function QueryPane({
  agentRef,
  name,
  path,
  file,
  drill,
}: {
  agentRef: string;
  name: string;
  path: string;
  file: UseQueryResult<Opened>;
  drill: boolean;
}) {
  if (file.isPending) return <PaneSkeleton />;
  if (file.isError) {
    return (
      <Pane>
        <PathStrip path={path} drill={drill} />
        {errorCode(file.error) === "workspace_deleted" ? (
          <WorkspaceDeleted agentRef={agentRef} name={name} />
        ) : errorCode(file.error) === "path_not_found" ? (
          <Missing path={path} />
        ) : errorCode(file.error) === "credential_protected" ? (
          <CredentialProtected name={nameOf(path)} message={file.error.message} />
        ) : (
          <OpenError
            name={nameOf(path)}
            message={file.error.message}
            onRetry={() => void file.refetch()}
          />
        )}
      </Pane>
    );
  }
  const { view } = file.data;
  if (view.kind === "folder") return <FolderPane key={path} path={path} drill={drill} />;
  if (view.kind === "text") return null;
  return (
    <Pane key={path}>
      <PathStrip path={path} linkTarget={file.data.linkTarget} drill={drill} />
      <PaneScroll>
        <OpenFile path={path} file={file.data} view={view} />
      </PaneScroll>
    </Pane>
  );
}

/** The open-file query 404s for a broken link: the parent's listing says whether this name is one. */
function Missing({ path }: { path: string }) {
  const root = useFileRoot();
  const parent = useQuery({ ...folderQuery(root, parentOf(path)), retry: false });
  const hit = parent.data?.entries.find((e) => e.name === nameOf(path));
  if (parent.isPending) return <PaneSkeleton />;
  if (hit?.kind === "broken") return <BrokenLink target={hit.linkTarget ?? ""} />;
  return <NothingHere path={path} parentExists={parent.isSuccess} />;
}

/** A folder: its strip (the link target comes with the listing) and the listing, one query. */
function FolderPane({ path, drill }: { path: string; drill: boolean }) {
  const root = useFileRoot();
  const list = useQuery(folderQuery(root, path));
  return (
    <Pane>
      <PathStrip path={path} linkTarget={list.data?.linkTarget} drill={drill} />
      {path !== "" && (
        // The folder's name, as the file strip names a file: where focus lands when a folder opens in the drill layout.
        <div className="flex min-h-10 shrink-0 items-center py-1">
          <h2
            tabIndex={-1}
            className="min-w-0 break-words font-heading text-base leading-5 font-semibold tracking-[-0.01em]"
          >
            {visibleControls(nameOf(path))}
          </h2>
        </div>
      )}
      <PaneScroll>
        {list.isPending ? (
          <PaneSkeleton />
        ) : list.isError ? (
          <OpenError
            name={nameOf(path)}
            message={list.error.message}
            onRetry={() => void list.refetch()}
          />
        ) : (
          <FolderListing listing={list.data} now={new Date(list.dataUpdatedAt)} />
        )}
      </PaneScroll>
    </Pane>
  );
}
