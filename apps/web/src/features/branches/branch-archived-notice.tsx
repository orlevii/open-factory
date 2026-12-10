import type { AgentSummary } from "@open-factory/shared";
import { ArchivedNotice } from "@/features/agents/archived-notice";
import { useHandle } from "@/features/agents/use-agent-index";
import { ENDED_NOTICE } from "./copy";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "3 Dec, 14:02", in the viewer's time (month names fixed: ICU's short forms vary, "Sept"). */
function endedAt(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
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
