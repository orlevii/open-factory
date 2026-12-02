import { Download, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { visibleControls } from "@/components/untrusted-text";
import { formatModified, formatSize } from "@/features/files/format";

/** The open file's name, facts and (for files with a preview) its Download. */
export function FileStrip({
  name,
  size,
  modifiedAt,
  download,
  dims,
  runsCode,
  nameId,
  actions,
}: {
  name: string;
  size: number;
  modifiedAt: string;
  download?: string;
  dims?: string;
  /** The file is executable: it runs code when used. */
  runsCode?: boolean;
  /** The id of the name, for an editor it labels. */
  nameId?: string;
  /** Controls beside the facts (the markdown view toggle). */
  actions?: ReactNode;
}) {
  const facts = [formatSize(size), formatModified(modifiedAt, new Date())].join(" · ");
  return (
    <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-4 gap-y-1 py-1">
      <h2
        id={nameId}
        tabIndex={-1}
        className="min-w-0 break-words font-heading text-base leading-5 font-semibold tracking-[-0.01em] outline-none"
      >
        {visibleControls(name)}
      </h2>
      {runsCode && (
        <span className="inline-flex items-center gap-1 text-[0.8125rem] leading-[1.125rem]">
          <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0 text-warning" />
          Runs code
        </span>
      )}
      {dims !== undefined && (
        <span className="text-[0.8125rem] text-muted-foreground tabular-nums">{dims}</span>
      )}
      <span className="text-[0.8125rem] text-muted-foreground tabular-nums">{facts}</span>
      {actions}
      {download !== undefined && (
        <Button asChild variant="outline" size="sm" className="ml-auto">
          <a href={download} download>
            <Download aria-hidden="true" />
            Download {visibleControls(name)}
          </a>
        </Button>
      )}
    </div>
  );
}
