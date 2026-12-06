import { actsAsHuman, type Actor as SharedActor } from "@open-factory/shared";

/** Who acts on a task (spec §4.1): the shared actor, with the human's user id too, which task rows and events key on. */
export type Actor =
  | Extract<SharedActor, { kind: "agent" }>
  | (Extract<SharedActor, { kind: "human" }> & { id: string });

/**
 * Spec §6.3: who may change a task. Humans and an agent acting for one always; any other agent when it is the creator, the current assignee, or a manager
 * above either. This is the only place that decides: REST and MCP both reach it through `TaskService`, which re-runs it
 * on the task as re-read under its lock.
 */
export function canChange(
  actor: Actor,
  t: { createdById: string; assigneeAgentId: string | null },
  managersOf: (agentId: string) => readonly string[],
): boolean {
  if (actsAsHuman(actor)) return true;
  const id = actor.id;
  if (t.createdById === id || t.assigneeAgentId === id) return true;
  for (const who of [t.createdById, t.assigneeAgentId]) {
    if (who && managersOf(who).includes(id)) return true;
  }
  return false;
}

export function forbiddenSentence(key: string, creator: string, assignee: string | null): string {
  const who = assignee
    ? `creator (${creator}), its assignee (${assignee})`
    : `creator (${creator})`;
  return `Only ${key}'s ${who} or their managers can change it; comment on it instead.`;
}
