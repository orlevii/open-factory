import type { AgentSummary } from "@brownie/shared";
import { ArchivedNotice } from "@/features/agents/archived-notice";
import { useHandle } from "@/features/agents/use-agent-index";
import { formatModified } from "@/features/files/format";
import { ENDED_NOTICE, endedHow } from "./copy";

/**
 * An ended session's notice (design §5.4): how and when it ended, where messages sent to it go (to a live parent only),
 * and Restore, which waits for an archived parent. An ex-main says it was main instead of how it ended; a Chief of
 * Staff's has no Restore.
 */
export function SessionEndedNotice({
  agent,
  onRestored,
}: {
  agent: AgentSummary;
  onRestored?: () => void;
}) {
  const b = agent.session;
  const parentHandle = useHandle(b?.parentRef ?? "");
  if (!b || !agent.archivedAt) return null;
  // A Chief of Staff's ex-main stays its owner's to read: no Restore, and the sentence that offers it goes too.
  const wasMainUntil = b.wasMainUntil;
  const exMain = wasMainUntil !== undefined;
  const noRestore = exMain && b.parentChiefOfStaff === true;
  const restorable = exMain && !noRestore;
  return (
    <ArchivedNotice.Root agent={agent} onRestored={onRestored}>
      <ArchivedNotice.Text>
        {/* "3 Dec, 14:02" this year, "3 Dec 2025, 14:02" before it, in the viewer's time. */}
        {exMain
          ? ENDED_NOTICE.exMain(parentHandle, formatModified(wasMainUntil, new Date()))
          : ENDED_NOTICE.ended(
              formatModified(agent.archivedAt, new Date()),
              endedHow(b, parentHandle),
            )}{" "}
        {restorable ? `${ENDED_NOTICE.exMainRestore} ` : ""}
        {b.parentArchived
          ? ENDED_NOTICE.notDelivered(parentHandle)
          : ENDED_NOTICE.goesToParent(parentHandle)}
      </ArchivedNotice.Text>
      {!noRestore && (
        <ArchivedNotice.Restore
          parent={{ ref: b.parentRef, handle: parentHandle, archived: b.parentArchived }}
        />
      )}
    </ArchivedNotice.Root>
  );
}
