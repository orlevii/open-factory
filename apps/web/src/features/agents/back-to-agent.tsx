import { Link } from "@tanstack/react-router";
import { useHandle } from "@/features/agents/use-agent-index";
import { DeletedName } from "@/features/sessions/deleted-name";

/** The way back from an agent's own page (Usage, Configuration) to its Chat: "← @ana". */
export function BackToAgent({
  agentRef,
  handle: known,
  deleted,
}: {
  agentRef: string;
  handle?: string | undefined;
  /** A deleted session has no page to go back to: its name, muted. */
  deleted?: true | undefined;
}) {
  const looked = useHandle(agentRef);
  const handle = known ?? looked;
  if (deleted && known)
    return (
      <span className="flex w-fit text-[0.8125rem] leading-[1.125rem]">
        ← <DeletedName name={known} />
      </span>
    );
  return (
    <Link
      to="/agents/$ref/chat"
      params={{ ref: agentRef }}
      className="w-fit text-[0.8125rem] leading-[1.125rem] text-muted-foreground hover:text-foreground hover:underline"
    >
      ← @{handle}
    </Link>
  );
}
