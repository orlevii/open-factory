import { principalById } from "../principals/principal-store.ts";

/**
 * The agent whose workspace (workdir, state, container, lock) this agent runs in: itself, or for a session its parent
 * (`reports_to`, which never changes for a session).
 */
export function workspaceOwner(agent: { id: string; kind: string; reportsTo: string }): string {
  return agent.kind === "session" ? agent.reportsTo : agent.id;
}

/**
 * The owner's ref: the key the workspace lock, the workdir and the state folder are named by. `store` is a database
 * or a transaction (the ref lives on `principals`).
 */
export async function ownerRef(
  store: Parameters<typeof principalById>[0],
  agent: { id: string; kind: string; reportsTo: string },
): Promise<string> {
  const id = workspaceOwner(agent);
  const p = await principalById(store, id);
  if (!p) throw new Error(`No principal ${id}`);
  return p.ref;
}
