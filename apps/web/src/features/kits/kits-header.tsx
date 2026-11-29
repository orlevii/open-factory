import { Plus } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { preloadSheet } from "@/features/sheets/sheet-bodies";
import { openSheet } from "@/features/sheets/sheet-store";

/** The Kits header: New kit goes icon-only below sm. */
export function KitsHeader({ documentTitle }: { documentTitle?: string }) {
  return (
    <PageHeader
      title="Kits"
      documentTitle={documentTitle}
      actions={
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              aria-label="New kit"
              onClick={() => openSheet({ kind: "new-kit" })}
              onPointerEnter={() => preloadSheet("new-kit")}
              onFocus={() => preloadSheet("new-kit")}
            >
              <Plus aria-hidden="true" data-icon="inline-start" />
              <span className="max-sm:sr-only">New kit</span>
            </Button>
          </TooltipTrigger>
          {/* Only needed while the label is hidden. */}
          <TooltipContent className="sm:hidden">New kit</TooltipContent>
        </Tooltip>
      }
    />
  );
}
