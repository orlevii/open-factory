/**
 * The shell's calls to a workspace's server with its bearer (spec §5, §8.2). Every call goes to the workspace's
 * stored origin only (never a URL from a response), with no cookies, no referrer, and no redirect followed: the
 * bearer is for that origin and nothing else.
 */
import { shellClaimResponseSchema, shellUnreadSchema } from "@brownie/shared";
import { z } from "zod";
import { onOrigin } from "./origin.ts";

const UNREAD_TIMEOUT_MS = 10_000;
const CLAIM_TIMEOUT_MS = 10_000;
const SIGN_OUT_TIMEOUT_MS = 10_000;
const MAX_COUNT = 1_000_000;

/** The person's unread count, or signed out (a 401: the token no longer works), or null (any other failure). */
export type UnreadAnswer = { count: number } | { signedOut: true } | null;

/** `GET <origin>/api/shell/unread` with the bearer. The answer is parsed, never trusted: the count is clamped. */
export async function fetchUnread(
  origin: string,
  token: string,
  fetchImpl: typeof fetch,
): Promise<UnreadAnswer> {
  const url = onOrigin(origin, "/api/shell/unread");
  if (url === null) return null;
  try {
    const res = await fetchImpl(url.href, {
      method: "GET",
      headers: { authorization: `Bearer ${token}` },
      credentials: "omit",
      // A redirect is a failure, never followed: the bearer would go with it.
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal: AbortSignal.timeout(UNREAD_TIMEOUT_MS),
    });
    if (res.status === 401) return { signedOut: true };
    if (res.status !== 200) return null;
    const parsed = shellUnreadSchema.safeParse(await res.json());
    if (!parsed.success) return null;
    return { count: Math.min(MAX_COUNT, Math.max(0, Math.floor(parsed.data.count))) };
  } catch {
    // Offline, a timeout, a refused redirect, CORS, or a body that isn't JSON.
    return null;
  }
}

/**
 * The answer to an add code: this device's new session and the account it signs in as, or why not. `code_invalid`
 * covers a used, expired or unknown code alike (the server doesn't say which); `unreachable` is any other failure.
 */
export type ClaimAnswer =
  | { ok: true; token: string; user: { name: string; email: string } }
  | { ok: false; reason: "code_invalid" | "rate_limited" | "unreachable" };

/**
 * `POST <origin>/api/shell/claim` with the one-time code (spec §5.3). No bearer: the code is the credential. It
 * goes in the body only, never in a URL, a log or an error.
 */
export async function claimCode(
  origin: string,
  code: string,
  fetchImpl: typeof fetch,
): Promise<ClaimAnswer> {
  const url = onOrigin(origin, "/api/shell/claim");
  if (url === null) return { ok: false, reason: "unreachable" };
  try {
    const res = await fetchImpl(url.href, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code }),
      credentials: "omit",
      // A redirect is a failure, never followed: the code would go with it.
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal: AbortSignal.timeout(CLAIM_TIMEOUT_MS),
    });
    if (res.status === 400) return { ok: false, reason: "code_invalid" };
    if (res.status === 429) return { ok: false, reason: "rate_limited" };
    if (res.status !== 200) return { ok: false, reason: "unreachable" };
    const parsed = shellClaimResponseSchema.safeParse(await res.json());
    if (!parsed.success) return { ok: false, reason: "unreachable" };
    return { ok: true, token: parsed.data.token, user: parsed.data.user };
  } catch {
    // Offline, a timeout, a refused redirect, CORS, or a body that isn't JSON. Nothing is logged: the error may
    // carry the request.
    return { ok: false, reason: "unreachable" };
  }
}

/**
 * Ends the workspace's session on its server (spec §4.5): the bearer, never cookies. A failure is swallowed: the
 * shell forgets the token either way, and the session ends on its own when it expires.
 */
export async function signOutRemote(
  origin: string,
  token: string,
  fetchImpl: typeof fetch,
): Promise<void> {
  const url = onOrigin(origin, "/api/auth/sign-out");
  if (url === null) return;
  try {
    await fetchImpl(url.href, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: "{}",
      credentials: "omit",
      // The bearer is for this origin only: a redirect is a failure, never followed.
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal: AbortSignal.timeout(SIGN_OUT_TIMEOUT_MS),
    });
  } catch {
    // Offline, a timeout, or the server is gone.
  }
}

const PUSH_TIMEOUT_MS = 10_000;

/** A bearer call's init: no cookies, no referrer, no redirect followed, no cache, and a time limit. */
function bearerInit(token: string, method: string, body?: unknown): RequestInit {
  return {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    credentials: "omit",
    // The bearer is for this origin only: a redirect is a failure, never followed.
    redirect: "error",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
  };
}

/** What the shell registers for a workspace: the browser's subscription, and how Settings names this device. */
export type PushRegistration = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  deviceName: string;
  timeZone: string;
};

/** Only the id is read from the answer (R28: leniently; the rest is the server's). */
const pushCreatedSchema = z.object({ id: z.string().min(1).max(200) });

/**
 * `POST <origin>/api/push/subscriptions` with the bearer: the server's id for this subscription, or null for any
 * failure. Nothing about the request (the endpoint, the keys) is logged or put in an error.
 */
export async function subscribePush(
  origin: string,
  token: string,
  body: PushRegistration,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const url = onOrigin(origin, "/api/push/subscriptions");
  if (url === null) return null;
  try {
    const res = await fetchImpl(url.href, bearerInit(token, "POST", body));
    if (res.status !== 201 && res.status !== 200) return null;
    const parsed = pushCreatedSchema.safeParse(await res.json());
    return parsed.success ? parsed.data.id : null;
  } catch {
    return null;
  }
}

/** `DELETE <origin>/api/push/subscriptions/:id` with the bearer. Errors are swallowed: the caller drops it anyway. */
export async function deletePush(
  origin: string,
  token: string,
  id: string,
  fetchImpl: typeof fetch,
): Promise<void> {
  const url = onOrigin(origin, `/api/push/subscriptions/${encodeURIComponent(id)}`);
  if (url === null) return;
  try {
    await fetchImpl(url.href, bearerInit(token, "DELETE"));
  } catch {
    // Offline, a timeout, or the session is gone (and the row with it).
  }
}

/**
 * `POST <origin>/api/push/test` for this browser's endpoint. "stopped": the server no longer holds it (404, or 410
 * when the push service dropped it); "error": anything else.
 */
export async function testPush(
  origin: string,
  token: string,
  endpoint: string,
  fetchImpl: typeof fetch,
): Promise<"sent" | "stopped" | "error"> {
  const url = onOrigin(origin, "/api/push/test");
  if (url === null) return "error";
  try {
    const res = await fetchImpl(url.href, bearerInit(token, "POST", { endpoint }));
    if (res.status === 204 || res.status === 200) return "sent";
    if (res.status === 404 || res.status === 410) return "stopped";
    return "error";
  } catch {
    return "error";
  }
}
