import type { ReactNode } from "react";
import { ROW_GRID } from "@/components/row-grid";

/** A muted line (text, or a link on it). `inRows`: on the inbox rows' grid, its text aligned with theirs. */
export function EmptyState({ text, inRows }: { text: ReactNode; inRows?: boolean }) {
  return inRows ? (
    <p className={`grid ${ROW_GRID} pl-0 text-muted-foreground text-sm`}>
      <span className="col-start-2">{text}</span>
    </p>
  ) : (
    <p className="text-muted-foreground text-sm">{text}</p>
  );
}
