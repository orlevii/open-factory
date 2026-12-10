import { GitBranch } from "lucide-react";
import { branchOf } from "@/features/branches/copy";
import { cn } from "@/lib/utils";

/**
 * A branch's mark in a row's chevron slot (tree and index): 12px in a 16px box, hidden from screen readers because the
 * row's text already says ", branch of <parent>".
 */
export function BranchGlyph({ className }: { className?: string }) {
  return (
    <span
      data-branch-glyph=""
      aria-hidden="true"
      className={cn(
        "flex size-4 shrink-0 items-center justify-center text-muted-foreground",
        className,
      )}
    >
      <GitBranch className="size-3" strokeWidth={1.5} />
    </span>
  );
}

/** The same glyph for the page header, where nothing else says it: an image labelled "Branch of <parent>". */
export function BranchMark({ parentName, className }: { parentName: string; className?: string }) {
  return (
    <span
      data-branch-glyph=""
      role="img"
      aria-label={branchOf(parentName)}
      className={cn(
        "flex size-4 shrink-0 items-center justify-center text-muted-foreground",
        className,
      )}
    >
      <GitBranch className="size-3" strokeWidth={1.5} aria-hidden="true" />
    </span>
  );
}

/** Whether the agent is a branch (a type guard for the call sites that read `branch`). */
export const isBranch = <A extends { kind: string }>(a: A): a is A & { kind: "branch" } =>
  a.kind === "branch";
