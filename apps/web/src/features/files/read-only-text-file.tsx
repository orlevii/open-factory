import type { EditorState } from "@codemirror/state";
import type { OpenFile } from "@open-factory/shared";
import { type ReactNode, useId, useRef } from "react";
import { CodeSurface } from "@/components/code-editor/code-surface";
import type { TextView } from "@/features/files/editable-text-file";
import { FileStrip } from "@/features/files/file-strip";
import { isMarkdownPath, MarkdownFile } from "@/features/files/markdown-file";
import { Pane } from "@/features/files/pane";
import { PathStrip } from "@/features/files/path-strip";
import { nameOf } from "@/features/files/paths";
import { useFileRoot } from "@/features/files/root";

const NO_DIAGNOSTICS: [] = [];
const NOOP = () => {};

/** A text of a root that can't be saved: the strips and the text in a read-only editor. The text is untrusted
 *  (a skill's): it is shown only through CodeSurface, as text, never as markup. */
export function ReadOnlyTextFile({
  path,
  file,
  view,
  drill,
}: {
  path: string;
  file: OpenFile;
  view: TextView;
  drill: boolean;
}) {
  const root = useFileRoot();
  const name = nameOf(path);
  const nameId = useId();
  const states = useRef(new Map<string, EditorState>()).current;
  const strip = (actions: ReactNode) => (
    <FileStrip
      name={name}
      nameId={nameId}
      size={file.size}
      modifiedAt={file.modifiedAt}
      download={root.rawUrl(path, true)}
      runsCode={file.executable === true}
      actions={actions}
    />
  );
  const source = (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-2">
      <CodeSurface
        className="min-h-0 flex-1 [&_.cm-editor]:h-full [&_.cm-editor]:min-h-0"
        id={`${nameId}-text`}
        label={name}
        labelledBy={nameId}
        language={{ fileName: name }}
        value={view.content}
        onChange={NOOP}
        fileKey={path}
        states={states}
        diagnostics={NO_DIAGNOSTICS}
        readOnly
        wrap
      />
    </div>
  );
  const md = isMarkdownPath(path);
  return (
    <Pane>
      <PathStrip path={path} linkTarget={file.linkTarget} drill={drill} />
      {md ? (
        <MarkdownFile path={path} text={view.content} strip={strip} source={source} />
      ) : (
        <>
          {strip(null)}
          {source}
        </>
      )}
    </Pane>
  );
}
