import type { EditorState } from "@codemirror/state";
import type { OpenFile } from "@open-factory/shared";
import type { UseQueryResult } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { useEffect, useId, useRef } from "react";
import { CodeSurface } from "@/components/code-editor/code-surface";
import { CONFIG_PAGE_COPY } from "@/features/config/messages";
import { PageFooter } from "@/features/config/page-footer";
import { rawUrl } from "@/features/files/api";
import { DiskNote } from "@/features/files/disk-note";
import { FileStrip } from "@/features/files/file-strip";
import { nameOf } from "@/features/files/paths";
import { useFileDraft } from "@/features/files/use-file-draft";

const NO_DIAGNOSTICS: [] = [];

/** The line ending the file was opened with, so saving writes it back: `\r\n` if any line has it, else a lone `\r`. */
function lineEndingOf(text: string): string | undefined {
  if (text.includes("\r\n")) return "\r\n";
  return text.includes("\r") ? "\r" : undefined;
}

/** A text file as an editor: its strip, the editor (the text is shown as text, never as markup) and the Save footer.
 *  Key it by path: the draft is seeded once and a refetch of the file never replaces it. */
export function TextFile({
  agentRef,
  path,
  file,
  view,
  query,
  onDirty,
}: {
  agentRef: string;
  path: string;
  file: OpenFile;
  view: Extract<OpenFile["view"], { kind: "text" }>;
  /** The open-file query: the disk, which the draft is compared with but never replaced by. */
  query: UseQueryResult<OpenFile>;
  /** Tells the page whether unsaved edits exist (false again when this unmounts). */
  onDirty(dirty: boolean): void;
}) {
  const name = nameOf(path);
  const nameId = useId();
  const editorId = useId();
  const states = useRef(new Map<string, EditorState>()).current;
  const d = useFileDraft(agentRef, path, view);
  // From the draft's own saved text, which changes only on save or reload: a refetch that changes the
  // disk's line endings mid-edit must not change how the untouched lines are read back.
  const lineSeparator = lineEndingOf(d.draft.saved);
  useBlocker({
    shouldBlockFn: () => d.dirty && !window.confirm(CONFIG_PAGE_COPY.leaveConfirm),
    enableBeforeUnload: () => d.dirty,
  });
  const dirty = d.dirty;
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);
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
      <DiskNote
        query={query}
        baseHash={d.draft.baseHash}
        dirty={d.dirty}
        saving={d.saving}
        conflict={d.conflict}
        onReload={() => void d.reload()}
        onOverwrite={() => void d.overwrite()}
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
        lineSeparator={lineSeparator}
      />
      <PageFooter
        outcome={d.outcome}
        sticky={d.dirty || d.outcome.success != null || d.outcome.error != null}
        pending={d.saving}
        canSave={d.dirty && !d.saving}
        canDiscard={d.dirty && !d.saving}
        onSave={() => void save()}
        onDiscard={() => {
          d.discard();
          focusEditor();
        }}
      />
    </>
  );
}
