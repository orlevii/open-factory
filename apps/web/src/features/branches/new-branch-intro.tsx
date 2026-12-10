import { Mention } from "@/components/mention/mention";
import { introParts } from "@/features/branches/copy";
import { usePrincipal } from "@/features/principals/use-principal";

type Spec = { sourceRef: string; sourceHandle: string; parentRef: string; parentHandle: string };

/** A parent's chip: the live mention once the principals cache knows it, the spec's handle in the same look until then. */
function HandleChip({ principalRef, handle }: { principalRef: string; handle: string }) {
  const found = usePrincipal(principalRef).status === "found";
  if (found) return <Mention principalRef={principalRef} />;
  return (
    <span className="inline rounded-[4px] bg-muted px-px font-medium dark:bg-selected">
      @{handle}
    </span>
  );
}

/** The sheet's intro (design §9): the source named as a chip, and from a branch the original parent as well. */
export function NewBranchIntro({ spec }: { spec: Spec }) {
  const sibling = spec.sourceRef !== spec.parentRef;
  const parts = introParts(sibling);
  const source = <HandleChip principalRef={spec.sourceRef} handle={spec.sourceHandle} />;
  return (
    <>
      {parts[0]}
      {source}
      {parts[1]}
      {source}
      {parts[2]}
      {sibling ? (
        <>
          <HandleChip principalRef={spec.parentRef} handle={spec.parentHandle} />
          {parts[3]}
        </>
      ) : null}
    </>
  );
}
