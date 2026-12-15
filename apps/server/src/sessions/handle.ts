import { sessionHandle, sessionNameLimit } from "@brownie/shared";
import { ApiError } from "../errors.ts";
import { HandleTakenError } from "../principals/principal-store.ts";
import { randomSuffix } from "../spawning/handle.ts";

const SUFFIX_LENGTH = 5;
const TRIES = 5;

/** A name over the limit: the one refusal a session's name can get (names never repeat-refuse, Or's decision A). */
export type SessionHandleFailure = {
  ok: false;
  code: "name_too_long";
  limit: number;
  message: string;
};

/** No name, or only whitespace: the session is unnamed. */
const isUnnamed = (name: string | undefined): boolean => !name?.trim();

/**
 * Claims a session's handle: `sessionHandle` with a new random id, handed to `insert`. A handle another principal took
 * (`HandleTakenError`) retries with a new id, 5 tries at most, then 503 `handle_unavailable`. A name over
 * `sessionNameLimit` is refused with the limit and never cut (Q65).
 */
export async function claimSessionHandle<T>(
  agentHandle: string,
  name: string | undefined,
  insert: (handle: string) => Promise<T>,
  random: () => string = randomSuffix,
): Promise<{ ok: true; handle: string; claimed: T } | SessionHandleFailure> {
  const limit = sessionNameLimit(agentHandle);
  if (!isUnnamed(name) && (name ?? "").trim().length > limit)
    return {
      ok: false,
      code: "name_too_long",
      limit: Math.max(limit, 0),
      message:
        limit < 1
          ? "This agent's name leaves no room for a session name; start the session without one."
          : `A session name can be at most ${limit} characters here.`,
    };
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const handle = sessionHandle(agentHandle, name, random());
    try {
      return { ok: true, handle, claimed: await insert(handle) };
    } catch (err) {
      if (!(err instanceof HandleTakenError)) throw err;
    }
  }
  throw new ApiError(503, "handle_unavailable", "Couldn't start the session. Try again.");
}

/** `<parent display name> · <sessionName or suffix>`: stored on the session's principal, rewritten when the parent is renamed. */
export const sessionDisplayName = (
  parentDisplayName: string,
  sessionName: string | null,
  handle: string,
): string => `${parentDisplayName} · ${sessionName ?? handle.slice(-SUFFIX_LENGTH)}`;
