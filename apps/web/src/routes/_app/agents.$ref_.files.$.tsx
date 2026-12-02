import { ApiError, normaliseRef } from "@open-factory/shared";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { ResourceNotFound } from "@/components/route-states";
import { NO_AGENT_LINE } from "@/features/config/messages";
import { folderQuery, openFileQuery } from "@/features/files/api";
import { FilesPage } from "@/features/files/files-page";
import { ancestorsOf } from "@/features/files/paths";
import { workspaceRoot } from "@/features/files/workspace-root";

// `$ref_` keeps this page out of the session view's layout: it's a sibling, not a child.
export const Route = createFileRoute("/_app/agents/$ref_/files/$")({
  // As agentRefParams, keeping the splat.
  params: {
    parse: ({ ref, _splat }: { ref: string; _splat?: string }) => ({
      ref: normaliseRef(ref) ?? ref,
      _splat,
    }),
    stringify: ({ ref, _splat }: { ref: string; _splat?: string }) => ({ ref, _splat }),
  },
  // Only so the first load shows the pending mark and an unknown agent the not-found state; every
  // other failure (a deleted workspace, a missing path) is the page's own state.
  loader: async ({ context, params, preload }) => {
    // A hover or focus on a link reads nothing: the file's content (up to 1 MiB) is for a visit.
    if (preload) return;
    const path = params._splat ?? "";
    const root = workspaceRoot(params.ref);
    // The editor chunk and the folders the tree lists start with the file, not after it. A failed chunk is
    // the editor's to handle (it falls back to the textarea); a failed list is the tree's own error row.
    import("@/components/code-editor/code-editor").catch(() => {});
    for (const ancestor of ancestorsOf(path)) {
      void context.queryClient.prefetchQuery(folderQuery(root, ancestor));
    }
    try {
      // Always fresh: the editor opens on the disk as it is now, never on an answer a hover or an earlier visit left.
      await context.queryClient.fetchQuery(openFileQuery(root, path));
    } catch (e) {
      if (e instanceof ApiError && e.code === "agent_not_found") throw notFound();
    }
  },
  notFoundComponent: () => (
    <ResourceNotFound title={NO_AGENT_LINE} backTo="/agents" backLabel="Back to agents" />
  ),
  component: FilesRoute,
});

function FilesRoute() {
  const params = Route.useParams();
  // Keyed by agent: another agent's page never starts from this one's draft and editor state.
  return <FilesPage key={params.ref} agentRef={params.ref} path={params._splat ?? ""} />;
}
