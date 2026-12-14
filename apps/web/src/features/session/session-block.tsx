import { MessageSquarePlus } from "lucide-react";
import { z } from "zod";
import { InlineMentions } from "@/components/mention/inline-mentions";
import { usePrincipal } from "@/features/principals/use-principal";
import { DeletedName } from "@/features/sessions/deleted-name";
import { AgentLink, ClampedMarkdown } from "./message-block";
import { CallBlock, FailedNote } from "./outgoing-message";
import { brownieArgs, type Row } from "./rows";
import { parseWho, refOfWho } from "./who";

type SessionRow = Extract<Row, { kind: "session" }>;

const sessionResultSchema = z.object({ session: z.string(), note: z.string().optional() });

/** The tool's success result (`{ session: "<@ref|handle>", note? }`), or undefined for an error or odd text. */
export function parseSessionResult(result: SessionRow["result"]) {
  if (!result || result.isError) return undefined;
  try {
    const r = sessionResultSchema.safeParse(JSON.parse(result.text));
    const ref = r.success ? refOfWho(r.data.session) : undefined;
    if (!r.success || !ref) return undefined;
    return { ref, handle: parseWho(r.data.session)?.handle, note: r.data.note };
  } catch {
    return undefined;
  }
}

/** The session a started call names: its link (a deleted one is its stored name, marked, with no link). */
function SessionName({ sessionRef }: { sessionRef: string }) {
  const found = usePrincipal(sessionRef);
  if (found.status === "found" && found.principal.deleted)
    return <DeletedName name={found.principal.name} />;
  return <AgentLink agentRef={sessionRef} known={found.status === "found"} />;
}

/**
 * The agent's own `start_session` call (B5, design §2.6), on the outgoing-block shell like `SpawnBlock`: a MessageSquarePlus
 * sender line "Started session @of-cpo-pricing" and the brief as Markdown under the usual 40-line clamp. Before the
 * result arrives, and when the call failed, it is the call as `SpawnBlock` shows its own: the session's name as given,
 * the failure's sentence, no new copy.
 */
export function SessionBlock({
  row,
  showCall,
  onToggleCall,
  rowProps,
}: {
  agentRef: string;
  row: SessionRow;
  showCall: boolean;
  onToggleCall(): void;
  rowProps: Record<string, unknown>;
}) {
  const input = brownieArgs(row.call) as { name: string; brief: string };
  const started = parseSessionResult(row.result);
  const failed = row.result?.isError === true || !!row.denial;
  const done = started !== undefined && !failed;
  return (
    <CallBlock
      row={row}
      label={done ? `Started session @${started.handle ?? input.name}` : input.name}
      showCall={showCall}
      onToggleCall={onToggleCall}
      rowProps={rowProps}
      sender={
        <>
          <MessageSquarePlus aria-hidden="true" className="size-3.5 text-muted-foreground" />
          <span>
            {done ? (
              <>
                <span className="text-muted-foreground">Started session</span>{" "}
                <SessionName sessionRef={started.ref} />
              </>
            ) : (
              <span className="font-mono text-foreground">{input.name}</span>
            )}
          </span>
        </>
      }
      footer={
        failed ? (
          <FailedNote row={row} />
        ) : started?.note ? (
          // The server's sentence names agents as `<@ref|handle>`: chips, as the timeline's Brownie text does.
          <span className="[overflow-wrap:anywhere]">
            <InlineMentions text={started.note} />
          </span>
        ) : null
      }
    >
      <ClampedMarkdown source={input.brief} />
    </CallBlock>
  );
}
