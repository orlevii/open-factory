import { File as FileIcon } from "lucide-react";
import { visibleControls } from "@/components/untrusted-text";
import { DownloadButton } from "@/features/files/download-button";
import { formatSize } from "@/features/files/format";
import { useFileRoot } from "@/features/files/root";

export function DownloadCard({
  name,
  tooLarge,
  path,
}: {
  name: string;
  tooLarge: boolean;
  /** The root's `rawPath(path, true)`. */
  path: string;
}) {
  const { textCap } = useFileRoot();
  return (
    <div className="mt-2 grid max-w-md justify-items-start gap-3 rounded-lg border border-border bg-card p-6">
      <FileIcon aria-hidden="true" className="size-4 text-muted-foreground" />
      <p className="text-sm text-muted-foreground">
        {tooLarge ? `Larger than ${formatSize(textCap)}` : "This type isn't previewed"}
      </p>
      <DownloadButton path={path}>Download {visibleControls(name)}</DownloadButton>
    </div>
  );
}
