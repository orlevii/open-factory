import type { AgentRecord } from "../principals/principal-store.ts";

/**
 * The credential the agent's current or last process started on (run state, `started_credential_id`). Only an agent
 * that has started holds one; a terminated agent can lose it when its credential is deleted.
 */
export function liveCredentialId(row: Pick<AgentRecord, "handle" | "startedCredentialId">): string {
  if (!row.startedCredentialId)
    throw new Error(
      `@${row.handle} has no started credential: it never started, or its credential was deleted`,
    );
  return row.startedCredentialId;
}
