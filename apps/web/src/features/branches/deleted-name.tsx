import { cn } from "@/lib/utils";
import { deletedName } from "./copy";

/** The separator a branch's display name puts before its own name ("Factory CPO · pricing"). */
const SEP = " · ";
/** `pre`, not `nowrap`: the cut falls at a space, which `nowrap` would strip from the part's edge. */
const CUT = "overflow-hidden text-ellipsis whitespace-pre";

/**
 * B4 Q117: a deleted branch wherever a DTO flags it `deleted`: "<name> (deleted)" in muted text, with no "@" and no
 * link (it has no page). `name` is the stored display name the DTO carries in its `handle` (or `name`). Short of room it
 * cuts the head (the parent's name) and keeps the tail whole, " · pricing (deleted)" (S7), as a chip keeps a handle's
 * last segment.
 */
export function DeletedName({ name, className }: { name: string; className?: string }) {
  const text = deletedName(name);
  const at = name.lastIndexOf(SEP);
  const head = at > 0 ? name.slice(0, at) : name;
  const tail = text.slice(head.length);
  return (
    <span
      dir="auto"
      title={text}
      data-deleted-name
      className={cn("inline-flex min-w-0 max-w-full text-muted-foreground", className)}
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
