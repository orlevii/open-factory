import { Download, File as FileIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { visibleControls } from "@/components/untrusted-text";

export function DownloadCard({
  name,
  tooLarge,
  href,
}: {
  name: string;
  tooLarge: boolean;
  href: string;
}) {
  return (
    <div className="mt-2 grid max-w-md justify-items-start gap-3 rounded-lg border border-border bg-card p-6">
      <FileIcon aria-hidden="true" className="size-4 text-muted-foreground" />
      <p className="text-sm text-muted-foreground">
        {tooLarge ? "Larger than 1 MB" : "This type isn't previewed"}
      </p>
      <Button asChild variant="outline" size="sm">
        <a href={href} download>
          <Download aria-hidden="true" />
          Download {visibleControls(name)}
        </a>
      </Button>
    </div>
  );
}
