import { Link } from "@tanstack/react-router";
import { ErrorLine } from "@/components/error-line";
import { Skeleton } from "@/components/ui/skeleton";
import { nameOf, parentOf, toSplat } from "@/features/files/paths";

const heading = "font-heading text-base leading-5 font-semibold tracking-[-0.01em]";
const muted = "text-[0.8125rem] leading-[1.125rem] text-muted-foreground";

export function WorkspaceDeleted({ agentRef, name }: { agentRef: string; name: string }) {
  return (
    <div className="grid max-w-xl gap-3 py-2">
      <h2 className={heading}>This workspace was deleted</h2>
      <p className={muted}>Its files are no longer on this host.</p>
      <Link
        to="/agents/$ref/chat"
        params={{ ref: agentRef }}
        className="w-fit text-sm underline-offset-4 hover:underline"
      >
        Back to {name}
      </Link>
    </div>
  );
}

/** The path isn't there: offers the deepest folder above it. */
export function NothingHere({ agentRef, path }: { agentRef: string; path: string }) {
  const folder = parentOf(path);
  return (
    <div className="grid max-w-xl gap-3 py-2">
      <h2 className={heading}>Nothing at this path</h2>
      <Link
        to="/agents/$ref/files/$"
        params={{ ref: agentRef, _splat: toSplat(folder) }}
        className="w-fit text-sm underline-offset-4 hover:underline"
      >
        Open {folder === "" ? "Files" : nameOf(folder)}
      </Link>
    </div>
  );
}

export function OpenError({ message, onRetry }: { message: string; onRetry(): void }) {
  return <ErrorLine text={`Couldn't open it: ${message}`} onRetry={onRetry} />;
}

/** Static plates at the real heights: eight tree rows, then the pane's strip and body. */
export function TreeSkeleton() {
  return (
    <div className="grid w-56 shrink-0 content-start gap-0">
      {Array.from({ length: 8 }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: identical static plates
        <Skeleton key={i} className="h-8" />
      ))}
    </div>
  );
}

export function PaneSkeleton() {
  return (
    <div className="grid min-w-0 flex-1 content-start gap-3">
      <Skeleton className="h-10" />
      <Skeleton className="h-64" />
    </div>
  );
}
