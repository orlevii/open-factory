/** A terminated agent: its status says so, or it carries a terminatedAt (its configuration is gone either way). */
export const isTerminated = (a: { status: string; terminatedAt?: string | null }) =>
  a.status === "terminated" || !!a.terminatedAt;
