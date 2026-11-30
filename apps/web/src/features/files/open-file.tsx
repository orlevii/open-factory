import type { OpenFile as Opened } from "@open-factory/shared";
import type { UseQueryResult } from "@tanstack/react-query";
import { rawUrl } from "@/features/files/api";
import { DownloadCard } from "@/features/files/download-card";
import { FileStrip } from "@/features/files/file-strip";
import { ImageFile } from "@/features/files/image-file";
import { nameOf } from "@/features/files/paths";
import { TextFile } from "@/features/files/text-file";

/** A non-folder file: its strip, then the body for its kind. */
export function OpenFile({
  agentRef,
  path,
  file,
  view,
  query,
  onDirty,
}: {
  agentRef: string;
  path: string;
  file: Opened;
  view: Exclude<Opened["view"], { kind: "folder" }>;
  query: UseQueryResult<Opened>;
  onDirty(dirty: boolean): void;
}) {
  const name = nameOf(path);
  const facts = { name, size: file.size, modifiedAt: file.modifiedAt };
  const download = rawUrl(agentRef, path, true);
  switch (view.kind) {
    case "text":
      return (
        <TextFile
          key={path}
          agentRef={agentRef}
          path={path}
          file={file}
          view={view}
          query={query}
          onDirty={onDirty}
        />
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
