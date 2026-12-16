import { negotiate } from "./contract.ts";
import type { Discovery, discover } from "./discovery.ts";
import { canonicalHost } from "./host.ts";
import type { Store } from "./store.ts";

export type AddFailure =
  | "empty"
  | "invalid"
  | "not-https"
  | "local"
  | "offline"
  | "unreachable"
  | "not-brownie"
  | "not-allowed"
  | "too-old"
  | "needs-newer-app"
  | "exists"
  | "storage";

export type AddResult =
  | { ok: true; host: string; origin: string; info: Discovery; v: number }
  | {
      ok: false;
      failure: AddFailure;
      host?: string;
      origin?: string;
      suggestion?: string;
      serverVersion?: string;
    };

export type AddDeps = {
  discover: typeof discover;
  store: Pick<Store, "get">;
  /** `import.meta.env.DEV`: lets `http://localhost:<port>` through in a dev build only. */
  dev: boolean;
};

/**
 * The design's checks 1, 2, 3, 3b, 4, 5, 6, 7, 7b and 8, in that order, stopping at the first failure
 * (design §4.2). Nothing touches the network until the address is a public https host.
 */
export async function runAddChecks(input: string, deps: AddDeps): Promise<AddResult> {
  const parsed = canonicalHost(input, { dev: deps.dev });
  if (!parsed.ok)
    return {
      ok: false,
      failure: parsed.reason,
      ...(parsed.suggestion === undefined ? {} : { suggestion: parsed.suggestion }),
    };
  const { host, origin } = parsed;

  const found = await deps.discover(origin);
  if (found.kind !== "ok") return { ok: false, failure: found.kind, host, origin };
  const { info } = found;
  if (!info.allowed) return { ok: false, failure: "not-allowed", host, origin };

  const negotiated = negotiate(info.contract);
  if (negotiated.kind === "too-old")
    return { ok: false, failure: "too-old", host, origin, serverVersion: info.server.version };
  if (negotiated.kind === "needs-newer-app")
    return { ok: false, failure: "needs-newer-app", host, origin };

  let existing: unknown;
  try {
    existing = await deps.store.get(host);
  } catch {
    // IndexedDB refused (a private window, a full disk, a blocked upgrade): nothing here can fix that.
    return { ok: false, failure: "storage", host, origin };
  }
  if (existing) return { ok: false, failure: "exists", host, origin };
  return { ok: true, host, origin, info, v: negotiated.v };
}
