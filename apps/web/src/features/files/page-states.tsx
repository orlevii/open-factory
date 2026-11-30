import { useQueries } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ErrorLine } from "@/components/error-line";
import { Skeleton } from "@/components/ui/skeleton";
import { folderQuery } from "@/features/files/api";
import { ancestorsOf, nameOf, parentOf, toSplat } from "@/features/files/paths";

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

/**
 * The path isn't there: offers the deepest existing folder above it. The caller already holds the
 * parent's listing (`parentExists`), so the folders above the parent are probed here, in parallel.
 */
export function NothingHere({
  agentRef,
  path,
  parentExists,
}: {
  agentRef: string;
  path: string;
  parentExists: boolean;
}) {
  const parent = parentOf(path);
  const ancestors = ancestorsOf(parent);
  const probes = useQueries({
    queries: ancestors.map((a) => ({ ...folderQuery(agentRef, a), retry: false })),
  });
  const settled = probes.every((p) => !p.isPending);
  const deepest = parentExists ? parent : ancestors.findLast((_, i) => probes[i]?.isSuccess);
  return (
    <div className="grid max-w-xl gap-3 py-2">
      <h2 className={heading}>Nothing at this path</h2>
      {settled && deepest !== undefined && (
        <Link
          to="/agents/$ref/files/$"
          params={{ ref: agentRef, _splat: toSplat(deepest) }}
          className="w-fit text-sm underline-offset-4 hover:underline"
        >
          Open {deepest === "" ? "Files" : nameOf(deepest)}
        </Link>
      )}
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
