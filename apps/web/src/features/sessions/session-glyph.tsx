import { CornerDownRight } from "lucide-react";
import { sessionOf } from "@/features/sessions/copy";
import { cn } from "@/lib/utils";

/**
 * A session's mark in a row's chevron slot (tree and index): 12px in a 16px box, hidden from screen readers because the
 * row's text already says ", session of <parent>".
 */
export function SessionGlyph({ className }: { className?: string }) {
  return (
    <span
      data-session-glyph=""
      aria-hidden="true"
      className={cn(
        "flex size-4 shrink-0 items-center justify-center text-muted-foreground",
        className,
      )}
    >
      <CornerDownRight className="size-3" strokeWidth={1.5} />
    </span>
  );
}

/** The same glyph for the page header, where nothing else says it: an image labelled "Session of <parent>". */
export function SessionMark({ parentName, className }: { parentName: string; className?: string }) {
  return (
    <span
      data-session-glyph=""
      role="img"
      aria-label={sessionOf(parentName)}
      className={cn(
        "flex size-4 shrink-0 items-center justify-center text-muted-foreground",
        className,
      )}
    >
      <CornerDownRight className="size-3" strokeWidth={1.5} aria-hidden="true" />
    </span>
  );
}

/** Whether the agent is a session (a type guard for the call sites that read `session`). */
export const isSession = <A extends { kind: string }>(a: A): a is A & { kind: "session" } =>
  a.kind === "session";
