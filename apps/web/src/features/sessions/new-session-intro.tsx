import { HandleMention } from "@/components/mention/mention";
import { introParts } from "@/features/sessions/copy";

type Spec = { sourceRef: string; sourceHandle: string; parentRef: string; parentHandle: string };

/** The sheet's intro (design §9): the source named as a chip, and from a session the original parent as well. */
export function NewSessionIntro({ spec }: { spec: Spec }) {
  const sibling = spec.sourceRef !== spec.parentRef;
  const parts = introParts(sibling);
  const source = <HandleMention principalRef={spec.sourceRef} handle={spec.sourceHandle} />;
  return (
    <>
      {parts[0]}
      {source}
      {parts[1]}
      {source}
      {parts[2]}
      {sibling ? (
        <>
          <HandleMention principalRef={spec.parentRef} handle={spec.parentHandle} />
          {parts[3]}
        </>
      ) : null}
    </>
  );
}
