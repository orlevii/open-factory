import { cn } from "@/lib/utils";
import { deletedName } from "./copy";

/** The separator a session's display name puts before its own name ("Factory CPO · pricing"). */
const SEP = " · ";
/** Inline, so in running prose a deleted name wraps like text. Directly in a flex row (a caller's own container) it
 *  becomes a flex box that cuts the head and keeps the tail whole; `pre`, not `nowrap`, as the cut falls at a space. */
const ROOT = "[.flex>&]:flex";
const CUT = "[.flex>*>&]:overflow-hidden [.flex>*>&]:text-ellipsis [.flex>*>&]:whitespace-pre";

/**
 * B4 Q117: a deleted session wherever a DTO flags it `deleted`: "<name> (deleted)" in muted text, with no "@" and no
 * link (it has no page). `name` is the stored display name the DTO carries in its `handle` (or `name`). Short of room it
 * cuts the head (the parent's name) and keeps the tail whole, " · pricing (deleted)" (S7), as a chip keeps a handle's
 * last segment.
 */
export function DeletedName({ name, className }: { name: string; className?: string }) {
  const text = deletedName(name);
  const at = name.lastIndexOf(SEP);
  // A trailing space belongs to the tail: in the head it would sit between the ellipsis and the separator.
  const head = (at > 0 ? name.slice(0, at) : name).trimEnd();
  const tail = text.slice(head.length);
  return (
    <span
      dir="auto"
      title={text}
      data-deleted-name
      className={cn(ROOT, "min-w-0 max-w-full text-muted-foreground", className)}
    >
      <span data-deleted-head className={cn("min-w-0", CUT)}>
        {head}
      </span>
      <span data-deleted-tail className={cn("max-w-full shrink-0", CUT)}>
        {tail}
      </span>
    </span>
  );
}
