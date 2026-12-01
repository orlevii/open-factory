import type { CodexAttemptView } from "@open-factory/shared";
import { CircleAlert, Copy, TriangleAlert } from "lucide-react";
import { createContext, type ReactNode, use, useEffect, useId } from "react";
import { CopyFailed, CopyIcon, useCopy } from "@/components/copy-feedback";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { notify } from "@/components/ui/toaster";
import { type CodexSignIn, LIVE_STATES, type Shown, useCodexSignIn } from "./use-codex-sign-in";

export const CHATGPT_MSG = {
  beta: "Device sign-in is beta: turn it on in ChatGPT → Settings → Security first.",
  apiKeys: "API keys are recommended for large fleets.",
  pending: "Waiting for you to approve in ChatGPT…",
  expiry: "Code expires in 5 minutes.",
  newTab: "Opens ChatGPT in a new tab",
  expired: "The code expired. Start sign-in again.",
  failed: "The sign-in didn't produce a usable login. Try again.",
  nameTaken: "That name is already in use. Pick another name and try again.",
  accountMismatch: "Sign in with the same ChatGPT account to replace this credential.",
} as const;

const FAILURE_TEXT: Record<NonNullable<CodexAttemptView["failure"]>, string> = {
  name_taken: CHATGPT_MSG.nameTaken,
  account_mismatch: CHATGPT_MSG.accountMismatch,
};

const Ctx = createContext<CodexSignIn | null>(null);
function useSignInCtx(): CodexSignIn {
  const s = use(Ctx);
  if (!s) throw new Error("ChatgptSignIn parts render inside <ChatgptSignIn>.");
  return s;
}

/** The untested badge (DESIGN.md, version-pin style): the warning icon plus the words, never colour alone. */
export function UntestedBadge() {
  return (
    <span className="inline-flex items-center gap-1 text-[0.8125rem] leading-[1.125rem]">
      <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0 text-warning" />
      Untested · beta
    </span>
  );
}

type Part = "before" | "waiting" | "done";
/** Which part shows is derived from the attempt's state alone. */
function partOf(a: CodexAttemptView | null): Part {
  if (a === null) return "before";
  return LIVE_STATES.has(a.state) ? "waiting" : "done";
}

/**
 * ChatGPT device sign-in for Codex (spec §17.4): `.Before`, `.Waiting` or `.Done`, chosen by the attempt's state.
 * Success toasts and calls `onDone` (the host closes its sheet or form).
 */
export function ChatgptSignIn({
  purpose,
  name,
  beforeStart,
  onDone,
  onLive,
}: {
  purpose: "create" | "replace";
  name?: string;
  beforeStart?: () => boolean;
  /** True while an attempt is in flight, so the host can lock its Name field. */
  onLive?(live: boolean): void;
  onDone?(r: { name: string; outcome: "added" | "updated" }): void;
}) {
  const s = useCodexSignIn({
    purpose,
    ...(name !== undefined ? { name } : {}),
    ...(beforeStart ? { beforeStart } : {}),
    onSettled(a) {
      const n = a.name ?? name ?? "";
      const outcome = a.outcome ?? "added";
      notify({ text: `${outcome === "updated" ? "Updated" : "Added"} ${n}` });
      onDone?.({ name: n, outcome });
    },
  });
  const part = partOf(s.attempt);
  const live = part === "waiting";
  useEffect(() => {
    onLive?.(live);
    return () => onLive?.(false);
  }, [live, onLive]);
  return (
    <Ctx value={s}>
      <div data-chatgpt-sign-in="" className="field-stack min-w-0">
        {part === "before" ? <ChatgptSignIn.Before /> : null}
        {part === "waiting" ? <ChatgptSignIn.Waiting /> : null}
        {part === "done" ? <ChatgptSignIn.Done /> : null}
      </div>
    </Ctx>
  );
}

function ErrorLine({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-1.5 text-sm text-destructive">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </p>
  );
}

function Before() {
  const s = useSignInCtx();
  return (
    <>
      {s.error ? <ErrorLine>{s.error}</ErrorLine> : null}
      <div className="grid gap-1 text-[0.8125rem] leading-[1.125rem] text-muted-foreground">
        <p>{CHATGPT_MSG.beta}</p>
        <p>{CHATGPT_MSG.apiKeys}</p>
      </div>
      <UntestedBadge />
      <div>
        <Button
          type="button"
          variant="outline"
          inForm
          data-skip-validate
          aria-disabled={s.starting || undefined}
          onClick={() => !s.starting && void s.start()}
        >
          Start sign-in
        </Button>
      </div>
    </>
  );
}

/** The code in mono, ≥ 1.25rem, selectable; it may break at the dash. The accessible name is spaced out letter by letter. */
function Code({ code }: { code: string }) {
  const [head = "", ...rest] = code.split("-");
  const spaced = code.split("").join(" ");
  return (
    <p className="font-mono text-xl leading-7 font-medium tracking-wide select-all">
      <span aria-hidden="true">
        {head}
        {rest.map((r, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: static split of one string
          <span key={i}>
            <span className="[overflow-wrap:anywhere]">-</span>
            {r}
          </span>
        ))}
      </span>
      <span className="sr-only">{spaced}</span>
    </p>
  );
}

function VerificationLink({ shown }: { shown: Shown }) {
  const noteId = useId();
  if (!shown.verificationUrl) return null;
  return (
    <>
      <a
        href={shown.verificationUrl}
        target="_blank"
        rel="noopener noreferrer"
        aria-describedby={noteId}
        className="text-sm underline underline-offset-2 [overflow-wrap:anywhere]"
      >
        {shown.verificationUrl}
      </a>
      <span id={noteId} className="sr-only">
        {CHATGPT_MSG.newTab}
      </span>
    </>
  );
}

function CopyCode({ code }: { code: string }) {
  const copy = useCopy();
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        inForm
        data-skip-validate
        onClick={(e) => void copy.copy(code, e.detail === 0)}
      >
        <CopyIcon
          state={copy.state}
          instant={copy.instant}
          idle={<Copy aria-hidden="true" className="size-3.5" />}
        />
        Copy code
      </Button>
      {copy.state === "failed" ? <CopyFailed /> : null}
    </div>
  );
}

function Waiting() {
  const s = useSignInCtx();
  return (
    <>
      <div className="grid min-w-0 gap-2">
        <VerificationLink shown={s.shown} />
        {s.shown.userCode ? (
          <>
            <Code code={s.shown.userCode} />
            <CopyCode code={s.shown.userCode} />
          </>
        ) : null}
      </div>
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner />
        {CHATGPT_MSG.pending}
      </p>
      <p className="text-[0.8125rem] leading-[1.125rem] text-muted-foreground">
        {CHATGPT_MSG.expiry}
      </p>
      <div>
        <Button
          type="button"
          variant="ghost"
          inForm
          data-skip-validate
          onClick={() => void s.cancel()}
        >
          Cancel
        </Button>
      </div>
    </>
  );
}

function Done() {
  const s = useSignInCtx();
  const a = s.attempt;
  // Settled: the host closes; nothing to show.
  if (!a || a.state === "settled") return null;
  const expired = a.state === "expired";
  return (
    <>
      {/* The code stays on screen until a new start replaces it. */}
      {s.shown.userCode ? <Code code={s.shown.userCode} /> : null}
      {expired ? (
        <p className="text-sm">{CHATGPT_MSG.expired}</p>
      ) : (
        <ErrorLine>{a.failure ? FAILURE_TEXT[a.failure] : CHATGPT_MSG.failed}</ErrorLine>
      )}
      <div>
        <Button
          type="button"
          variant="outline"
          inForm
          data-skip-validate
          aria-disabled={s.starting || undefined}
          onClick={() => !s.starting && void s.start()}
        >
          {expired ? "Start sign-in" : "Retry"}
        </Button>
      </div>
    </>
  );
}

ChatgptSignIn.Before = Before;
ChatgptSignIn.Waiting = Waiting;
ChatgptSignIn.Done = Done;
