import { isTerminated } from "./is-terminated";

/**
 * Whether Configure is offered for an agent: not a terminated one (its configuration is gone), and a session only while
 * live (an ended one is archived). Shared by the ⋯ menu and the Agent details strip so the two agree.
 */
export const canConfigureAgent = (a: {
  kind: string;
  status: string;
  terminatedAt?: string | null;
  archivedAt: string | null;
}) => !isTerminated(a) && (a.kind !== "session" || a.archivedAt === null);
