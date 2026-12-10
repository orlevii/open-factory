import { ApiError } from "@open-factory/shared";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { ResourceNotFound } from "@/components/route-states";
import { agentRefParams } from "@/features/agents/ref-params";
import { agentConfigQueryOptions } from "@/features/config/api";
import { AgentConfigPage } from "@/features/config/config-page";
import { NO_AGENT_LINE } from "@/features/config/messages";
import { isSectionId, type SectionId } from "@/features/config/sections";
import { profilesQueryOptions } from "@/features/profiles/api";
import { agentDetailQueryOptions, summaryFromAgentsList } from "@/features/session/api";
import {
  credentialsQueryOptions,
  factorySettingsQueryOptions,
  secretsQueryOptions,
} from "@/features/settings/api";
import { libraryQueryOptions } from "@/lib/library";

// `$ref_` keeps this page out of the session view's layout: it's a sibling of Usage, not a child.
export const Route = createFileRoute("/_app/agents/$ref_/config")({
  params: agentRefParams,
  // One of the eleven section ids, else dropped: the page opens at that section.
  validateSearch: (search: Record<string, unknown>): { section?: SectionId } =>
    isSectionId(search.section) ? { section: search.section } : {},
  loader: async ({ context, params, preload }) => {
    const qc = context.queryClient;
    // The file tabs' editor chunk loads with the data on a real visit; a hover elsewhere doesn't fetch it. A failed
    // load is the editor's to handle (it falls back to the textarea).
    if (!preload) import("@/components/code-editor/code-editor").catch(() => {});
    try {
      // In parallel: the agent, its config and the factory settings (a prefetch never
      // throws, so the settings failing to load never stops the page).
      // Only the agent decides not-found: a terminated agent's config is gone, and its page says so.
      // A branch has no config of its own (the server answers 409; its page points to the parent's), so it is never
      // asked for: a branch the cached lists know skips it, and an agent they don't know waits for its detail first.
      const known = summaryFromAgentsList(qc, params.ref);
      const detail = qc.ensureQueryData(agentDetailQueryOptions(params.ref));
      const config =
        known === undefined
          ? detail.then((d) =>
              d.agent.kind === "branch"
                ? undefined
                : qc.prefetchQuery(agentConfigQueryOptions(params.ref)),
            )
          : known.kind === "branch"
            ? undefined
            : qc.prefetchQuery(agentConfigQueryOptions(params.ref));
      await Promise.all([detail, config, qc.prefetchQuery(factorySettingsQueryOptions)]);
    } catch (e) {
      if (e instanceof ApiError && e.code === "agent_not_found") throw notFound();
      // Anything else: the page shows the error line.
    }
    // The pickers' lists: started now, never waited on.
    void qc.prefetchQuery(libraryQueryOptions);
    void qc.prefetchQuery(secretsQueryOptions);
    void qc.prefetchQuery(credentialsQueryOptions);
    void qc.prefetchQuery(profilesQueryOptions);
  },
  notFoundComponent: NotFound,
  component: ConfigRoute,
});

function NotFound() {
  return <ResourceNotFound title={NO_AGENT_LINE} backTo="/agents" backLabel="Back to agents" />;
}

function ConfigRoute() {
  const { ref: agentRef } = Route.useParams();
  const { section } = Route.useSearch();
  return <AgentConfigPage agentRef={agentRef} section={section} />;
}
