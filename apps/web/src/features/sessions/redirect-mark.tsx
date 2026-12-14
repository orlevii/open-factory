import { Mention } from "@/components/mention/mention";

/**
 * B5 design §2.6: the mark on a message that was meant for an archived session and went to its parent: a muted 13px line
 * above the body, "For @of-cpo-pricing (archived)", the session as a Mention chip (a deleted one is its marked name).
 */
export function RedirectMark({ sessionRef }: { sessionRef: string }) {
  return (
    <p
      data-redirect-mark
      className="mb-1 text-[0.8125rem] leading-[1.125rem] text-muted-foreground"
    >
      For <Mention principalRef={sessionRef} /> (archived)
    </p>
  );
}
