import { ApiError, type CodexAttemptView } from "@open-factory/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { inboxQueryKey } from "@/features/inbox/api";
import { credentialsQueryOptions } from "@/features/settings/api";
import { isRetryableWaitError } from "@/features/settings/sign-in/api";
import { cancelCodexSignIn, startCodexSignIn, waitCodexSignIn } from "./api";

export const LIVE_STATES: ReadonlySet<CodexAttemptView["state"]> = new Set([
  "starting",
  "awaiting_approval",
  "storing",
]);
/** After a dropped wait: ask again after 1 s, 2 s, then 5 s. */
const BACKOFF_MS = [1000, 2000, 5000];
export const START_FAILED = "Couldn't start the sign-in. Try again.";

/** What the page last showed of the code. The server clears it from the view once the user has approved or it expired. */
export type Shown = { verificationUrl?: string; userCode?: string };

export type CodexSignIn = {
  attempt: CodexAttemptView | null;
  /** The last link and code seen, kept through a terminal state until a new start. */
  shown: Shown;
  starting: boolean;
  /** A start or wait that failed outright (not a terminal attempt state). */
  error: string | undefined;
  start(): Promise<void>;
  cancel(): Promise<void>;
};

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });
}

/**
 * One Codex device sign-in (spec §14, §17.4): start, then a long poll on the attempt until it settles, expires or fails.
 * The wait belongs to the mounted panel and ends with it; the server keeps the attempt for its own timeout.
 */
export function useCodexSignIn({
  purpose,
  name,
  beforeStart,
  onSettled,
  resume,
}: {
  purpose: "create" | "replace";
  name?: string;
  /** False refuses the start (the caller shows why, e.g. a Name check). */
  beforeStart?: () => boolean;
  onSettled(a: CodexAttemptView): void;
  /** A live attempt the server already holds (from `GET /api/codex-sign-in`): the hook opens on it and waits on it,
   *  so a refresh resumes rather than restarts. Read once, on mount. */
  resume?: CodexAttemptView | null | undefined;
}): CodexSignIn {
  const qc = useQueryClient();
  const [attempt, setAttempt] = useState<CodexAttemptView | null>(() =>
    resume && resume.purpose === purpose && LIVE_STATES.has(resume.state) ? resume : null,
  );
  const [shown, setShown] = useState<Shown>(() =>
    resume && resume.purpose === purpose && LIVE_STATES.has(resume.state)
      ? {
          ...(resume.verificationUrl !== undefined
            ? { verificationUrl: resume.verificationUrl }
            : {}),
          ...(resume.userCode !== undefined ? { userCode: resume.userCode } : {}),
        }
      : {},
  );
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string>();
  const settled = useRef(onSettled);
  settled.current = onSettled;
  const before = useRef(beforeStart);
  before.current = beforeStart;
  const done = useRef(new Set<string>());

  const apply = useCallback(
    (a: CodexAttemptView) => {
      setAttempt(a);
      if (a.userCode !== undefined || a.verificationUrl !== undefined)
        setShown((s) => ({
          ...s,
          ...(a.verificationUrl !== undefined ? { verificationUrl: a.verificationUrl } : {}),
          ...(a.userCode !== undefined ? { userCode: a.userCode } : {}),
        }));
      if (a.state === "settled" && !done.current.has(a.attemptId)) {
        done.current.add(a.attemptId);
        void qc.invalidateQueries({ queryKey: credentialsQueryOptions.queryKey });
        void qc.invalidateQueries({ queryKey: inboxQueryKey });
        settled.current(a);
      }
    },
    [qc],
  );

  const attemptId = attempt?.attemptId;
  const live = attempt !== null && LIVE_STATES.has(attempt.state);
  useEffect(() => {
    if (!attemptId || !live) return;
    const ctl = new AbortController();
    void (async () => {
      for (let n = 0; ; n++) {
        try {
          const a = await waitCodexSignIn(attemptId, ctl.signal);
          if (ctl.signal.aborted) return;
          n = -1;
          apply(a);
          if (!LIVE_STATES.has(a.state)) return;
        } catch (e) {
          if (ctl.signal.aborted) return;
          if (!isRetryableWaitError(e)) {
            setAttempt(null);
            setError(e instanceof ApiError ? e.message : START_FAILED);
            return;
          }
          await sleep(BACKOFF_MS[Math.min(n, BACKOFF_MS.length - 1)] ?? 5000, ctl.signal);
          if (ctl.signal.aborted) return;
        }
      }
    })();
    return () => ctl.abort();
  }, [attemptId, live, apply]);

  // Closing the panel ends a live attempt on the server too (not only its wait): fire and forget.
  const cancelOnClose = useRef<string | undefined>(undefined);
  cancelOnClose.current =
    attempt && (attempt.state === "starting" || attempt.state === "awaiting_approval")
      ? attempt.attemptId
      : undefined;
  // A start still in flight at close is cancelled once its response names the attempt (see `start`).
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      const id = cancelOnClose.current;
      if (id) void cancelCodexSignIn(id).catch(() => {});
    };
  }, []);

  const start = useCallback(async () => {
    if (before.current && !before.current()) return;
    setError(undefined);
    setShown({});
    setStarting(true);
    try {
      const a = await startCodexSignIn({
        ...(purpose === "create" && name ? { name } : {}),
        ...(purpose === "replace" && name ? { replace: name } : {}),
      });
      // Closed while the start was in flight: nobody is left to wait for it.
      if (closed.current) void cancelCodexSignIn(a.attemptId).catch(() => {});
      else apply(a);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : START_FAILED);
    } finally {
      setStarting(false);
    }
  }, [apply, purpose, name]);

  const cancel = useCallback(async () => {
    const id = attemptId;
    setAttempt(null);
    setShown({});
    if (id) await cancelCodexSignIn(id).catch(() => {});
  }, [attemptId]);

  return { attempt, shown, starting, error, start, cancel };
}
