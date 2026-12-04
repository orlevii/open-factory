import { useAgentSummary } from "@/features/agents/use-agent-summary";
import { Frame } from "./frame";
import { HelpLine } from "./help-line";
import { PageLine } from "./page-line";
import { RequestLine } from "./request-line";
import { Strip } from "./strip";
import { useViewport } from "./viewport-context";

/**
 * The Browser view (viewport spec §8.2), top to bottom: the page line, the request line, the control
 * strip, the frame and the help line. The socket is the layout's (`ViewportProvider`); this view only
 * reads it. With the Browser setting off it is the empty state, with no Take over (an open request still
 * shows: it alone brings the Browser view).
 */
export function BrowserView({ agentRef }: { agentRef: string }) {
  const agent = useAgentSummary(agentRef, { refetchOnMount: false });
  if (!agent) return null;
  if (!agent.browser)
    return (
      <div className="flex flex-col gap-2 px-4 pt-2 md:px-6">
        <RequestLine />
        <NoBrowser name={agent.displayName} />
      </div>
    );
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4 pt-2 pb-4 md:px-6">
      <PageLine />
      <RequestLine />
      <Strip />
      <HelpPlacement />
      <div className="overflow-hidden rounded-lg border border-border bg-sidebar">
        <Frame />
      </div>
    </div>
  );
}

/** The help line sits under the strip; while driving on a phone it moves under the frame (design 17),
 *  so the strip and the frame stay together. */
function HelpPlacement() {
  const { state } = useViewport();
  if (state.you === "driver")
    return (
      <div className="max-md:order-last">
        <HelpLine />
      </div>
    );
  return <HelpLine />;
}

/** The Browser setting is off (browser spec §8.1): "<agent> doesn't have a browser", and how to give it one. */
function NoBrowser({ name }: { name: string }) {
  return (
    <div className="flex flex-col gap-1 pt-4 pb-6">
      <p className="text-sm">{`${name} doesn't have a browser`}</p>
      <p className="text-[0.8125rem] text-muted-foreground">
        Turn on the Browser setting in its configuration.
      </p>
    </div>
  );
}
