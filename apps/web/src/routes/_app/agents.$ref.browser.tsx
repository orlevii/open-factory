import { createFileRoute } from "@tanstack/react-router";
import { BrowserView } from "@/features/viewport/browser-view";

export const Route = createFileRoute("/_app/agents/$ref/browser")({
  component: function BrowserRoute() {
    const { ref: agentRef } = Route.useParams();
    // The key remounts the view for each agent, never the layout (which owns the socket).
    return <BrowserView key={agentRef} agentRef={agentRef} />;
  },
});
