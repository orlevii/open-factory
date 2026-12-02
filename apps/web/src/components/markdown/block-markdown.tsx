import { type ComponentProps, memo, type ReactNode, useId, useMemo } from "react";
import { type ExtraProps, Streamdown, useIsCodeFenceIncomplete } from "streamdown";
import { onCopyMentions } from "../mention/copy-mentions";
import { PlainCode } from "./code-block";
import {
  makeComponents,
  NewTabNote,
  PROSE_CLASS,
  REHYPE_PLUGINS,
  REMARK_PLUGINS_WITH_MENTIONS,
  VARIANT_CLASS,
} from "./markdown";

const CONTAINER_CLASS = `${PROSE_CLASS}${VARIANT_CLASS.detail}`;

/**
 * Agent text, live or persisted, through Streamdown (spike). Our remark/rehype plugins REPLACE its
 * defaults (rehype-raw, rehype-sanitize and rehype-harden are all dropped, so no raw HTML renders,
 * and `imagesAsLinks` + our `a` renderer own images and links). Our components own every element
 * we style; Streamdown's block splitting, memoization and `remend` do the streaming work.
 */
export const BlockMarkdown = memo(function BlockMarkdown({
  text,
  live = false,
}: {
  text: string;
  live?: boolean;
}) {
  const noteId = useId();
  const components = useComponents(noteId);
  return (
    <>
      <div className={CONTAINER_CLASS} onCopy={onCopyMentions}>
        <Streamdown
          mode={live ? "streaming" : "static"}
          isAnimating={live}
          parseIncompleteMarkdown={live}
          controls={false}
          className="contents"
          remarkPlugins={REMARK_PLUGINS_WITH_MENTIONS}
          rehypePlugins={REHYPE_PLUGINS}
          components={components}
        >
          {text}
        </Streamdown>
      </div>
      <NewTabNote id={noteId} />
    </>
  );
});

function useComponents(noteId: string) {
  return useMemo(() => {
    const base = makeComponents(noteId, false);
    const Pre = base.pre as PreRender;
    // An open fence (Streamdown closes it for the parse) stays plain until its closer arrives.
    return { ...base, pre: (props: PreProps) => <PreOrOpen Pre={Pre} props={props} /> };
  }, [noteId]);
}

type PreProps = ComponentProps<"pre"> & ExtraProps;
type PreRender = (p: PreProps) => ReactNode;

function PreOrOpen({
  Pre,
  props,
}: {
  Pre: PreRender;
  props: PreProps;
}) {
  const open = useIsCodeFenceIncomplete();
  if (open) {
    const code = props.node?.children[0];
    const text =
      code?.type === "element"
        ? code.children.map((c) => (c.type === "text" ? c.value : "")).join("").replace(/\n$/, "")
        : "";
    return <PlainCode code={text} />;
  }
  return Pre(props);
}
