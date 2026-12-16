import { SHELL_CONTRACT_VERSION } from "@brownie/shared";

export type Negotiation =
  | { kind: "ok"; v: number }
  | { kind: "too-old" }
  | { kind: "needs-newer-app" };

/**
 * The contract version the shell talks to a server (spec §5.1). A shell built for version S speaks S and S-1, so it
 * picks `v = min(S, server.version)`. A server below S-1 is too old ("Update this server"); one whose `min` is above
 * S no longer serves this shell ("This server needs a newer app"). Versions start at 1, so a v1 shell has no S-1 and
 * a server below 1 is too old.
 */
export function negotiate(
  server: { version: number; min: number },
  shell: number = SHELL_CONTRACT_VERSION,
): Negotiation {
  // The floor is 1: contract version 0 never existed (v1 is the first), so a server claiming 0 is too old.
  if (server.version < Math.max(shell - 1, 1)) return { kind: "too-old" };
  if (server.min > shell) return { kind: "needs-newer-app" };
  return { kind: "ok", v: Math.min(shell, server.version) };
}
