import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { useHandle } from "@/features/agents/use-agent-index";
import { BRANCH_CONFIG } from "./copy";

/** A branch's config route (design §4.2): a plain state page, since a branch has no settings of its own. */
export function BranchConfigState({ parentRef }: { parentRef: string }) {
  const handle = useHandle(parentRef);
  return (
    <section className="grid justify-items-start gap-2">
      <h2 className="text-sm font-medium leading-5 [overflow-wrap:anywhere]">
        {BRANCH_CONFIG.heading(handle)}
      </h2>
      <Button variant="ghost" size="sm" asChild>
        <Link to="/agents/$ref/config" params={{ ref: parentRef }}>
          {BRANCH_CONFIG.link(handle)}
        </Link>
      </Button>
    </section>
  );
}
