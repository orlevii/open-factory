import { ApiError, normaliseRef } from "@open-factory/shared";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { ResourceNotFound } from "@/components/route-states";
import { NO_AGENT_LINE } from "@/features/config/messages";
import { openFileQuery } from "@/features/files/api";
import { FilesPage } from "@/features/files/files-page";
import { fromSplat } from "@/features/files/paths";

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
  loader: async ({ context, params }) => {
    try {
      await context.queryClient.ensureQueryData(
        openFileQuery(params.ref, fromSplat(params._splat)),
      );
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
  return <FilesPage agentRef={params.ref} path={fromSplat(params._splat)} />;
}
