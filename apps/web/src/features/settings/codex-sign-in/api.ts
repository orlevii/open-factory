import { ApiError, codexAttemptResponseSchema, codexSignInStatusSchema } from "@brownie/shared";
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { apiFetch } from "@/lib/api-fetch";

export const codexSignInQueryOptions = queryOptions({
  queryKey: ["codex-sign-in"],
  staleTime: 2_000,
  // A failed GET reads as unavailable at once, not after the app's retries.
  retry: false,
  queryFn: ({ signal }) =>
    apiFetch("/api/codex-sign-in", { schema: codexSignInStatusSchema, signal }),
});

export const startCodexSignIn = (body: { name?: string; replace?: string }) =>
  apiFetch("/api/codex-sign-in", {
    method: "POST",
    body,
    schema: codexAttemptResponseSchema,
  }).then((r) => r.attempt);

/** The long poll: answers when the attempt changes state, or after the server's own timeout with the same state. */
export const waitCodexSignIn = (attemptId: string, signal?: AbortSignal) =>
  apiFetch("/api/codex-sign-in/wait", {
    method: "POST",
    body: { attemptId },
    schema: codexAttemptResponseSchema,
    ...(signal ? { signal } : {}),
  }).then((r) => r.attempt);

/** An attempt that already ended may 404: the goal (no attempt) is met. */
export const cancelCodexSignIn = (attemptId: string) =>
  apiFetch(`/api/codex-sign-in/${encodeURIComponent(attemptId)}`, {
    method: "DELETE",
    schema: z.undefined(),
  }).catch((e: unknown) => {
    if (e instanceof ApiError && e.status === 404) return;
    throw e;
  });
