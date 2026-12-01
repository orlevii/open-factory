import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { agentsListQueryOptions } from "@/features/agents/api";

/**
 * Who can manage: persistent agents other than `agentRef` and everything under it (picking one would make a cycle).
 * The excluded refs, joined: a status frame rebuilds the list but not this key, so the returned function keeps its identity.
 */
export function useCanManage(agentRef?: string): (ref: string) => boolean {
  const agents = useQuery(agentsListQueryOptions("exclude"));
  const excludedKey = useMemo(() => {
    const list = agents.data ?? [];
    const excluded = new Set<string>(agentRef ? [agentRef] : []);
    let grew = true;
    while (grew) {
      grew = false;
      for (const a of list) {
        if (a.reportsTo.kind === "agent" && excluded.has(a.reportsTo.ref) && !excluded.has(a.ref)) {
          excluded.add(a.ref);
          grew = true;
        }
      }
    }
    return [...excluded].sort().join("\n");
  }, [agents.data, agentRef]);
  return useMemo(() => {
    const excluded = new Set(excludedKey.split("\n"));
    return (ref: string) => !excluded.has(ref);
  }, [excludedKey]);
}
