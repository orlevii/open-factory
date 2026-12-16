import type { FormEvent, ReactNode, Ref } from "react";
import { DefaultIcon } from "@/components/default-icon";
import { FormOutcome, type Outcome } from "@/components/forms/form-outcome";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Wordmark } from "@/components/wordmark";
import { useTeamIdentity } from "@/lib/team-identity";
import { useDocumentTitle } from "@/lib/use-document-title";

/** The auth page's bare narrow column on the page background, headed by the team's icon and name (the Wordmark with the defaults). */
export function AuthColumn({ children }: { children: ReactNode }) {
  const team = useTeamIdentity();
  return (
    <main className="flex min-h-svh justify-center px-4 pt-[calc(3rem_+_var(--safe-top))] pb-[calc(3rem_+_var(--safe-bottom))] sm:items-center">
      <div className="w-full max-w-[22rem]">
        {team.isDefault ? (
          <Wordmark className="mb-10 h-8" />
        ) : (
          <div className="mb-10 flex h-10 items-center gap-3">
            {team.iconUrl ? (
              <img
                src={team.iconUrl}
                alt={team.name}
                width={40}
                height={40}
                className="size-10 rounded-xl"
              />
            ) : (
              <>
                <DefaultIcon size={40} className="rounded-xl" />
                <span className="sr-only">{team.name}</span>
              </>
            )}
            <span aria-hidden className="truncate font-heading text-lg font-bold">
              {team.name}
            </span>
          </div>
        )}
        {children}
      </div>
    </main>
  );
}

/** The auth page frame (UI design §4.1): a bare narrow column on the page background, no card. */
export function AuthCard(props: {
  title: string;
  submitLabel: string;
  pendingLabel: string;
  submitting: boolean;
  /** Hides the submit button (states with no form to submit). */
  hideSubmit?: boolean;
  outcome: Outcome;
  ref?: Ref<HTMLFormElement>;
  onSubmit(form: HTMLFormElement): void;
  footer: ReactNode;
  children: ReactNode;
}) {
  const team = useTeamIdentity();
  useDocumentTitle(props.title);
  // On a team's own server the sign-in page is for that team (design §8, §13.6).
  const heading =
    !team.isDefault && props.title === "Sign in" ? `Sign in to ${team.name}` : props.title;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    props.onSubmit(e.currentTarget);
  };
  return (
    <AuthColumn>
      <h1 className="mb-6 font-heading text-[1.375rem] leading-7 font-bold tracking-[-0.015em]">
        {heading}
      </h1>
      <form ref={props.ref} onSubmit={submit} noValidate className="field-stack">
        {props.children}
        <FormOutcome outcome={props.outcome} className="-mt-2" />
        {!props.hideSubmit && (
          <Button type="submit" className="h-9 w-full" disabled={props.submitting}>
            {props.submitting && <Spinner size="text" />}
            {props.submitting ? props.pendingLabel : props.submitLabel}
          </Button>
        )}
      </form>
      <div className="mt-6 text-[0.8125rem] text-muted-foreground">{props.footer}</div>
    </AuthColumn>
  );
}
