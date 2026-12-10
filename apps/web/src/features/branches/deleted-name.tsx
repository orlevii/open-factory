import { cn } from "@/lib/utils";
import { deletedName } from "./copy";

/**
 * B4 Q117: a deleted branch wherever a DTO flags it `deleted`: "<name> (deleted)" in muted text, with no "@" and no
 * link (it has no page). `name` is the stored display name the DTO carries in its `handle` (or `name`).
 */
export function DeletedName({ name, className }: { name: string; className?: string }) {
  const text = deletedName(name);
  return (
    <span
      dir="auto"
      title={text}
      className={cn("min-w-0 truncate text-muted-foreground", className)}
    >
      {text}
    </span>
  );
}
