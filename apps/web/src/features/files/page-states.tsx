import { useQueries } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ErrorLine } from "@/components/error-line";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { visibleControls } from "@/components/untrusted-text";
import { folderQuery } from "@/features/files/api";
import { ancestorsOf, nameOf, parentOf } from "@/features/files/paths";

const heading = "font-heading text-base leading-5 font-semibold tracking-[-0.01em]";
const muted = "text-[0.8125rem] leading-[1.125rem] text-muted-foreground";

export function WorkspaceDeleted({ agentRef, name }: { agentRef: string; name: string }) {
  return (
    <div className="grid max-w-xl gap-3 py-2">
      <h2 className={heading}>This workspace was deleted</h2>
      <p className={muted}>Its files are no longer on this host.</p>
      <Button asChild variant="outline" size="sm" className="w-fit">
        <Link to="/agents/$ref/chat" params={{ ref: agentRef }}>
          Back to {name}
        </Link>
      </Button>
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
          params={{ ref: agentRef, _splat: deepest }}
          className="w-fit text-sm underline-offset-4 hover:underline"
        >
          Open {deepest === "" ? "Files" : visibleControls(nameOf(deepest))}
        </Link>
      )}
    </div>
  );
}

/** The failure line, under the name of what failed to open (the drill layout's strip keeps the name out of sight). */
export function OpenError({
  name,
  message,
  onRetry,
}: {
  name: string;
  message: string;
  onRetry(): void;
}) {
  return (
    <div className="grid gap-1">
      {name !== "" && <p className={`${muted} break-words`}>{visibleControls(name)}</p>}
      <ErrorLine text={`Couldn't open it: ${message}`} onRetry={onRetry} />
    </div>
  );
}

/** The server never shows a file that holds a credential: a plain statement under the name, nothing to retry. */
export function CredentialProtected({ name, message }: { name: string; message: string }) {
  return (
    <div className="grid gap-1">
      {name !== "" && <p className={`${muted} break-words`}>{visibleControls(name)}</p>}
      <p className="text-sm">{message}</p>
    </div>
  );
}

/** Static plates at the real heights: eight tree rows, then the pane's strip and body. */
export function TreeSkeleton() {
  return (
    <div className="grid w-56 shrink-0 content-start gap-0 border-r pt-1">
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
