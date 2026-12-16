import { Download } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { notify } from "@/components/ui/toaster";
import { downloadSigned } from "@/lib/signed-url";

/** A Download that mints its signed link when clicked (a link minted at render could be expired by the click). */
export function DownloadButton({
  path,
  className,
  children,
}: {
  /** The root's `rawPath(path, true)`. */
  path: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Button
      variant="outline"
      size="sm"
      className={className}
      onClick={() =>
        void downloadSigned(path).catch(() =>
          notify({ text: "Couldn't start the download: can't reach the server." }),
        )
      }
    >
      <Download aria-hidden="true" />
      {children}
    </Button>
  );
}
