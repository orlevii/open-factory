import type { OpenFile as Opened } from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { folderQuery, rawUrl } from "@/features/files/api";
import { DownloadCard } from "@/features/files/download-card";
import { FileStrip } from "@/features/files/file-strip";
import { FolderListing } from "@/features/files/folder-listing";
// from "@/features/files/file-strip";
import { ImageFile } from "@/features/files/image-file";
import { OpenError, PaneSkeleton } from "@/features/files/page-states";
import { nameOf } from "@/features/files/paths";

/** A non-folder file: its strip, then the body for its kind (a folder: its listing). */
export function OpenFile({
  agentRef,
  path,
  file,
}: {
  agentRef: string;
  path: string;
  file: Opened;
}) {
  const name = nameOf(path);
  const { view } = file;
  const facts = { name, size: file.size, modifiedAt: file.modifiedAt };
  const download = rawUrl(agentRef, path, true);
  switch (view.kind) {
    case "folder":
      return <FolderBody agentRef={agentRef} path={path} />;
    case "text":
      return (
        <>
          <FileStrip {...facts} download={download} />
          <pre className="overflow-auto whitespace-pre-wrap break-words font-mono text-[0.8125rem] leading-5">
            {view.content}
          </pre>
        </>
      );
    case "image":
      return (
        <>
          <FileStrip {...facts} download={download} dims={`${view.width} × ${view.height}`} />
          <ImageFile agentRef={agentRef} path={path} name={name} />
        </>
      );
    case "file":
      return (
        <>
          <FileStrip {...facts} />
          <DownloadCard name={name} tooLarge={view.tooLarge} href={download} />
        </>
      );
  }
}

function FolderBody({ agentRef, path }: { agentRef: string; path: string }) {
  const list = useQuery(folderQuery(agentRef, path));
  if (list.isPending) return <PaneSkeleton />;
  if (list.isError)
    return <OpenError message={list.error.message} onRetry={() => void list.refetch()} />;
  return (
    <FolderListing agentRef={agentRef} listing={list.data} now={new Date(list.dataUpdatedAt)} />
  );
}
