import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { agentRefParams } from "@/features/agents/ref-params";
import { SessionsPage, sessionsSearchSchema } from "@/features/sessions/sessions-page";

// `$ref_` keeps this page out of the session view's layout: it's a sibling, not a child, like Usage.
export const Route = createFileRoute("/_app/agents/$ref_/sessions")({
  params: agentRefParams,
  validateSearch: sessionsSearchSchema,
  component: AgentSessionsPage,
});

function AgentSessionsPage() {
  const { ref } = Route.useParams();
  const search = Route.useSearch();
  const navigate = useNavigate();
  return (
    <SessionsPage
      agentRef={ref}
      search={search}
      onSearch={(next, { replace }) =>
        void navigate({ to: "/agents/$ref/sessions", params: { ref }, search: next, replace })
      }
    />
  );
}
