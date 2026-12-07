import type { AgentSummary } from "@open-factory/shared";
import { Link } from "@tanstack/react-router";
import { AppWindow, MessageSquare, SquareTerminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { handoffOf } from "@/features/viewport/request-line";
import { cn } from "@/lib/utils";
import type { AgentView } from "./view-memory";

/** Each view: its route, its label, the wording that opens it, and its icon (Chat, Session, Browser). */
const VIEWS = {
  chat: { to: "/agents/$ref/chat", label: "Chat", opens: "Open chat", Icon: MessageSquare },
  session: {
    to: "/agents/$ref/session",
    label: "Session",
    opens: "Open session",
    Icon: SquareTerminal,
  },
  browser: { to: "/agents/$ref/browser", label: "Browser", opens: "Open browser", Icon: AppWindow },
} as const;

/** The fixed order of the three views (amendment A). */
const ORDER = ["chat", "session", "browser"] as const;

/** The views other than the current one, in the fixed order: the ⋯ menu's copy of the switch, which
 *  always lists Browser (viewport spec §8.1). */
export const otherViews = (view: AgentView) => ORDER.filter((v) => v !== view).map((v) => VIEWS[v]);

/** Whether the header offers three views: the agent's Browser setting is on, it has an open handoff request
 *  or is taken over (browser spec §8.1). The Browser view itself always shows the three, so it has a way back. */
export const hasThreeViews = (
  agent: Pick<AgentSummary, "browser" | "takeover" | "handoff">,
  view: AgentView,
): boolean =>
  view === "browser" ||
  agent.browser != null ||
  agent.takeover != null ||
  handoffOf(agent) !== null;

/**
 * The header's Chat ↔ Session switch (spec §6.2): navigation, so a ghost button with icon and label. Its
 * slot keeps the width of the wider label (the other one is laid over it, hidden), so it never moves
 * between views. Below a 24rem header only the icon shows, the label is its accessible name and its
 * tooltip. The session header sets `inMenu`: the switch hides below a 30rem header (a phone, or 200% text on a tablet): the ⋯
 * menu then carries it.
 */
export function ViewSwitch({
  agentRef,
  view,
  inMenu = false,
}: {
  agentRef: string;
  view: Exclude<AgentView, "browser">;
  inMenu?: boolean;
}) {
  const to = VIEWS[view === "chat" ? "session" : "chat"];
  const other = VIEWS[view];
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          asChild
          variant="ghost"
          size="default"
          className={cn("@max-[24rem]:px-0 @max-[24rem]:w-8", inMenu && "@max-[30rem]:hidden")}
        >
          <Link data-view-switch to={to.to} params={{ ref: agentRef }}>
            <to.Icon aria-hidden="true" />
            {/* Both labels share one grid cell: the wider sets the width, the other is never seen. */}
            <span className="grid @max-[24rem]:sr-only">
              <span className="col-start-1 row-start-1">{to.label}</span>
              <span aria-hidden="true" className="invisible col-start-1 row-start-1">
                {other.label}
              </span>
            </span>
          </Link>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{to.opens}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The three views as one ghost group in a fixed order, Chat · Session · Browser (amendment A): the
 * current one in steel-selected with medium weight and `aria-current="page"`. Labels show from a 52rem
 * header (with the badge, Configure, Agent details and ⋯ beside them, a 1280px window with Agent details
 * open has a 45rem header); below, icons with tooltips (the label stays the accessible name); below 36rem the group
 * leaves the header and the ⋯ menu carries the views (with the name, the badge and four actions, the row needs about
 * 34rem on touch).
 */
export function ViewNav({ agentRef, view }: { agentRef: string; view: AgentView }) {
  return (
    <nav aria-label="Views" className="flex items-center gap-0.5 @max-[36rem]:hidden">
      {ORDER.map((v) => {
        const { to, label, Icon } = VIEWS[v];
        const current = v === view;
        return (
          <Tooltip key={v}>
            <TooltipTrigger asChild>
              <Button
                asChild
                variant="ghost"
                size="default"
                className={cn(
                  "@max-[52rem]:px-0 @max-[52rem]:w-8",
                  current ? "bg-selected font-medium hover:bg-selected" : "font-normal",
                )}
              >
                <Link
                  to={to}
                  params={{ ref: agentRef }}
                  aria-current={current ? "page" : undefined}
                  // The router's own active marking would also match a parent path: this one is exact.
                  activeProps={{ "aria-current": current ? "page" : undefined }}
                >
                  <Icon aria-hidden="true" />
                  <span className="@max-[52rem]:sr-only">{label}</span>
                </Link>
              </Button>
            </TooltipTrigger>
            <TooltipContent>{label}</TooltipContent>
          </Tooltip>
        );
      })}
    </nav>
  );
}
