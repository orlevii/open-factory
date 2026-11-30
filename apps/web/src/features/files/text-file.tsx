import type { EditorState } from "@codemirror/state";
import type { OpenFile } from "@open-factory/shared";
import { useBlocker } from "@tanstack/react-router";
import { useId, useState } from "react";
import { CodeSurface } from "@/components/code-editor/code-surface";
import { CONFIG_PAGE_COPY } from "@/features/config/messages";
import { PageFooter } from "@/features/config/page-footer";
import { rawUrl } from "@/features/files/api";
import { FileStrip } from "@/features/files/file-strip";
import { nameOf } from "@/features/files/paths";
import { useFileDraft } from "@/features/files/use-file-draft";

const NO_DIAGNOSTICS: [] = [];

/** A text file as an editor: its strip, the editor (the text is shown as text, never as markup) and the Save footer.
 *  Key it by path: the draft is seeded once and a refetch of the file never replaces it. */
export function TextFile({
  agentRef,
  path,
  file,
  view,
}: {
  agentRef: string;
  path: string;
  file: OpenFile;
  view: Extract<OpenFile["view"], { kind: "text" }>;
}) {
  const name = nameOf(path);
  const nameId = useId();
  const editorId = useId();
  const states = useState(() => new Map<string, EditorState>())[0];
  const d = useFileDraft(agentRef, path, view);
  useBlocker({
    shouldBlockFn: () => d.dirty && !window.confirm(CONFIG_PAGE_COPY.leaveConfirm),
    enableBeforeUnload: () => d.dirty,
  });
  const focusEditor = () => document.getElementById(editorId)?.focus();
  const save = () => {
    focusEditor();
    return d.save();
  };
  return (
    <>
      <FileStrip
        name={name}
        nameId={nameId}
        size={file.size}
        modifiedAt={file.modifiedAt}
        download={rawUrl(agentRef, path, true)}
      />
      <CodeSurface
        id={editorId}
        label={name}
        labelledBy={nameId}
        language={{ fileName: name }}
        value={d.draft.content}
        onChange={d.edit}
        onSave={() => void save()}
        fileKey={path}
        states={states}
        diagnostics={NO_DIAGNOSTICS}
        wrap
      />
      <PageFooter
        outcome={d.outcome}
        sticky={d.dirty || d.outcome.success != null || d.outcome.error != null}
        pending={d.saving}
        canSave={d.dirty}
        canDiscard={d.dirty}
        onSave={() => void save()}
        onDiscard={() => {
          d.discard();
          focusEditor();
        }}
      />
    </>
  );
}
