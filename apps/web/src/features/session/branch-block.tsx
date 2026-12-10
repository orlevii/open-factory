import { GitBranch } from "lucide-react";
import { z } from "zod";
import { InlineMentions } from "@/components/mention/inline-mentions";
import { DeletedName } from "@/features/branches/deleted-name";
import { usePrincipal } from "@/features/principals/use-principal";
import { AgentLink, ClampedMarkdown } from "./message-block";
import { CallBlock, FailedNote } from "./outgoing-message";
import { factoryArgs, type Row } from "./rows";
import { parseWho, refOfWho } from "./who";

type BranchRow = Extract<Row, { kind: "branch" }>;

const branchResultSchema = z.object({ branch: z.string(), note: z.string().optional() });

/** The tool's success result (`{ branch: "<@ref|handle>", note? }`), or undefined for an error or odd text. */
export function parseBranchResult(result: BranchRow["result"]) {
  if (!result || result.isError) return undefined;
  try {
    const r = branchResultSchema.safeParse(JSON.parse(result.text));
    const ref = r.success ? refOfWho(r.data.branch) : undefined;
    if (!r.success || !ref) return undefined;
    return { ref, handle: parseWho(r.data.branch)?.handle, note: r.data.note };
  } catch {
    return undefined;
  }
}

/** The branch a started call names: its link (a deleted one is its stored name, marked, with no link). */
function BranchName({ branchRef }: { branchRef: string }) {
  const found = usePrincipal(branchRef);
  if (found.status === "found" && found.principal.deleted)
    return <DeletedName name={found.principal.name} />;
  return <AgentLink agentRef={branchRef} known={found.status === "found"} />;
}

/**
 * The agent's own `start_branch` call (B5, design §2.6), on the outgoing-block shell like `SpawnBlock`: a GitBranch
 * sender line "Started branch @of-cpo-pricing" and the brief as Markdown under the usual 40-line clamp. Before the
 * result arrives, and when the call failed, it is the call as `SpawnBlock` shows its own: the branch's name as given,
 * the failure's sentence, no new copy.
 */
export function BranchBlock({
  row,
  showCall,
  onToggleCall,
  rowProps,
}: {
  agentRef: string;
  row: BranchRow;
  showCall: boolean;
  onToggleCall(): void;
  rowProps: Record<string, unknown>;
}) {
  const input = factoryArgs(row.call) as { name: string; brief: string };
  const started = parseBranchResult(row.result);
  const failed = row.result?.isError === true || !!row.denial;
  const done = started !== undefined && !failed;
  return (
    <CallBlock
      row={row}
      label={done ? `Started branch @${started.handle ?? input.name}` : input.name}
      showCall={showCall}
      onToggleCall={onToggleCall}
      rowProps={rowProps}
      sender={
        <>
          <GitBranch aria-hidden="true" className="size-3.5 text-muted-foreground" />
          <span>
            {done ? (
              <>
                <span className="text-muted-foreground">Started branch</span>{" "}
                <BranchName branchRef={started.ref} />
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
          // The server's sentence names agents as `<@ref|handle>`: chips, as the timeline's factory text does.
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
