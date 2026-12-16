import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef } from "react";
import { ErrorLine } from "@/components/error-line";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Wordmark } from "@/components/wordmark";
import { signOut } from "@/features/session/sign-out";
import { useDocumentTitle } from "@/lib/use-document-title";

export type OnboardingStep = 1 | 2;
/** A step draws its body only once every query it needs has resolved (spec §7.3). */
export type StepState = "loading" | "error" | "ready";

const TITLE = "Set up";
const LOAD_FAILED = "Couldn't load this step.";

/**
 * The layout both onboarding steps share (spec §7.3): the auth pages' column, topped by one line with the Wordmark on
 * the left and Sign out on the right; then "Step N of 2", the heading (focused on arrival at each step) and its help line, then the step's body. While the
 * step loads, static plates at the body's real size stand in, with its primary disabled-shaped; a failed load is one
 * crimson line with Retry. The heading and Sign out stay in every state.
 */
export function OnboardingFrame(props: {
  step: OnboardingStep;
  heading: string;
  /** The one muted line under the heading (design §2: 14px). */
  help?: ReactNode;
  /** Step 2's "← Back" (spec §7.3), above the step line. */
  back?: ReactNode;
  state: StepState;
  onRetry(): void;
  children?: ReactNode;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useDocumentTitle(TITLE);
  // Arrival at each step puts focus on its heading, so Tab then follows reading order (spec §7.3).
  // biome-ignore lint/correctness/useExhaustiveDependencies: the step is the arrival this re-runs for.
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, [props.step]);
  return (
    <main className="min-h-svh px-4 pt-[calc(3rem_+_env(safe-area-inset-top))] pb-[calc(3rem_+_env(safe-area-inset-bottom))]">
      <div className="mx-auto w-full max-w-[28rem]">
        {/* The auth pages' Wordmark line (AuthCard), with Sign out on the column's right edge. The row is the
            Wordmark's 32px, so the Wordmark sits where it does on sign-in, level with the 32px button. */}
        <header className="mb-10 flex h-8 items-center justify-between gap-4">
          <Wordmark className="h-8" />
          <Button
            variant="ghost"
            // Out by its own padding: the label, not the hover plate, lines up with the column's edge.
            className="-mr-2.5"
            onClick={() =>
              void (async () => {
                await signOut(qc);
                await navigate({ to: "/sign-in" });
              })()
            }
          >
            Sign out
          </Button>
        </header>
        {props.back}
        <p className="text-[0.8125rem] leading-[1.125rem] text-muted-foreground tabular-nums">
          Step {props.step} of 2
        </p>
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="mt-1 font-heading text-[1.375rem] leading-7 font-bold tracking-[-0.015em] outline-none" // ui-contract:allow focus target on arrival, not interactive
        >
          {props.heading}
        </h1>
        {props.help && <p className="mt-1 text-sm leading-5 text-muted-foreground">{props.help}</p>}
        <div className="mt-6">
          {props.state === "loading" ? (
            <StepSkeleton step={props.step} />
          ) : props.state === "error" ? (
            <ErrorLine text={LOAD_FAILED} onRetry={props.onRetry} />
          ) : (
            props.children
          )}
        </div>
      </div>
    </main>
  );
}

/** Static plates at the body's real size (DESIGN.md Empty states and loading): step 1's method rows, step 2's
 *  48px face with its name and handle lines; then the step's primary, disabled-shaped. Nothing a press could start. */
function StepSkeleton({ step }: { step: OnboardingStep }) {
  return (
    <div role="status" aria-label="Loading" className="grid gap-6">
      {step === 1 ? (
        <div className="grid gap-2">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      ) : (
        <div className="flex items-center gap-3">
          <Skeleton className="size-12 shrink-0 rounded-full" />
          <div className="grid flex-1 gap-1.5">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-4 w-56" />
          </div>
        </div>
      )}
      <Button disabled className="w-full sm:w-auto sm:justify-self-start">
        {step === 1 ? "Continue" : "Start"}
      </Button>
    </div>
  );
}
