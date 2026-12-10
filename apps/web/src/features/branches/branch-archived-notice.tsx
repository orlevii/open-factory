import type { AgentSummary } from "@open-factory/shared";
import { ArchivedNotice } from "@/features/agents/archived-notice";
import { useHandle } from "@/features/agents/use-agent-index";
import { ENDED_NOTICE } from "./copy";

/** "3 Dec, 14:02", in the viewer's time. */
function endedAt(iso: string): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(iso))
      .map((x) => [x.type, x.value]),
  );
  return `${p.day} ${p.month}, ${p.hour}:${p.minute}`;
}

type Branch = NonNullable<AgentSummary["branch"]>;

function how(b: Branch, parent: string): string {
  switch (b.endedHow) {
    case "handed_back":
      return ENDED_NOTICE.how.handed_back(parent);
    case "human":
      return ENDED_NOTICE.how.human(b.endedByName);
    case "parent":
      return ENDED_NOTICE.how.parent(parent);
    case "with_parent":
      return ENDED_NOTICE.how.with_parent(parent);
    default:
      return ENDED_NOTICE.how.idle();
  }
}

/**
 * An ended branch's notice (design §5.4): how and when it ended, where messages sent to it go (to a live parent only),
 * and Restore, which waits for an archived parent.
 */
export function BranchArchivedNotice({
  agent,
  onRestored,
}: {
  agent: AgentSummary;
  onRestored?: () => void;
}) {
  const b = agent.branch;
  const parentHandle = useHandle(b?.parentRef ?? "");
  if (!b || !agent.archivedAt) return null;
  return (
    <ArchivedNotice.Root agent={agent} onRestored={onRestored}>
      <ArchivedNotice.Text>
        {ENDED_NOTICE.ended(endedAt(agent.archivedAt), how(b, parentHandle))}{" "}
        {b.parentArchived
          ? ENDED_NOTICE.notDelivered(parentHandle)
          : ENDED_NOTICE.goesToParent(parentHandle)}
      </ArchivedNotice.Text>
      <ArchivedNotice.Restore
        parent={{ ref: b.parentRef, handle: parentHandle, archived: b.parentArchived }}
      />
    </ArchivedNotice.Root>
  );
}
