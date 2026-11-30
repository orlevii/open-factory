import type { OpenFile as Opened } from "@open-factory/shared";
import { rawUrl } from "@/features/files/api";
import { DownloadCard } from "@/features/files/download-card";
import { FileStrip } from "@/features/files/file-strip";
import { ImageFile } from "@/features/files/image-file";
import { nameOf } from "@/features/files/paths";

/** A non-folder file: its strip, then the body for its kind. */
export function OpenFile({
  agentRef,
  path,
  file,
  view,
}: {
  agentRef: string;
  path: string;
  file: Opened;
  view: Exclude<Opened["view"], { kind: "folder" }>;
}) {
  const name = nameOf(path);
  const facts = { name, size: file.size, modifiedAt: file.modifiedAt };
  const download = rawUrl(agentRef, path, true);
  switch (view.kind) {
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
