import type { EditorState } from "@codemirror/state";
import type { OpenFile } from "@open-factory/shared";
import type { UseQueryResult } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { type ReactNode, useEffect, useId, useRef } from "react";
import { CodeSurface } from "@/components/code-editor/code-surface";
import { CONFIG_PAGE_COPY } from "@/features/config/messages";
import { PageFooter } from "@/features/config/page-footer";
import { rawUrl } from "@/features/files/api";
import { DiskNote } from "@/features/files/disk-note";
import { FileStrip } from "@/features/files/file-strip";
import { Pane } from "@/features/files/pane";
import { PathStrip } from "@/features/files/path-strip";
import { nameOf } from "@/features/files/paths";
import type { useFileDraft } from "@/features/files/use-file-draft";

const NO_DIAGNOSTICS: [] = [];

/** The line ending the file was opened with, so saving writes it back: `\r\n` if any line has it, else a lone `\r`. */
function lineEndingOf(text: string): string | undefined {
  if (text.includes("\r\n")) return "\r\n";
  return text.includes("\r") ? "\r" : undefined;
}

export type TextView = Extract<OpenFile["view"], { kind: "text" }>;

/** A text file: its path strip, file strip, the disk note, the editor (the text is shown as text, never as markup) and
 *  the Save footer, for the draft `d` the page owns (it must know whether edits are held). While the disk's answer is anything but text (gone, another kind, an error) the editor stays if it holds
 *  unsaved edits or an Undo, and `fallback` shows otherwise. */
export function TextFile({
  agentRef,
  path,
  text,
  query,
  d,
  drill,
  fallback,
}: {
  agentRef: string;
  path: string;
  /** The latest text this path showed. */
  text: { file: OpenFile; view: TextView };
  /** The open-file query: the disk, which the draft is compared with but never replaced by. */
  query: UseQueryResult<OpenFile>;
  /** The path's draft, seeded from `text` once. */
  d: ReturnType<typeof useFileDraft>;
  drill: boolean;
  /** What the query's current answer shows when it isn't text and nothing needs the editor. */
  fallback: ReactNode;
}) {
  const { file } = text;
  const name = nameOf(path);
  const nameId = useId();
  const editorId = useId();
  const states = useRef(new Map<string, EditorState>()).current;
  // From the draft's own saved text, which changes only on save or reload: a refetch that changes the
  // disk's line endings mid-edit must not change how the untouched lines are read back.
  const lineSeparator = lineEndingOf(d.draft.saved);
  useBlocker({
    shouldBlockFn: () => d.dirty && !window.confirm(CONFIG_PAGE_COPY.leaveConfirm),
    enableBeforeUnload: () => d.dirty,
  });
  // Undo's button unmounts with its own click: once the text is back, focus goes to the editor.
  const undone = d.undone;
  useEffect(() => {
    if (undone > 0) document.getElementById(editorId)?.focus();
  }, [undone, editorId]);
  const onDisk = query.data?.view.kind === "text" && !query.isError;
  if (!onDisk && !d.dirty && !d.hasUndo) return fallback;
  const focusEditor = () => document.getElementById(editorId)?.focus();
  const save = () => {
    focusEditor();
    return d.save();
  };
  // Reload, Overwrite and Recreate file unmount with their own click: focus goes to the editor first.
  const reload = () => {
    focusEditor();
    return d.reload();
  };
  const overwrite = () => {
    focusEditor();
    return d.overwrite();
  };
  // Sticky only while dirty or an outcome shows (DESIGN.md → Page forms): a clean file has no footer.
  const footer = d.dirty || d.saving || d.outcome.success != null || d.outcome.error != null;
  return (
    <Pane>
      <PathStrip agentRef={agentRef} path={path} linkTarget={file.linkTarget} drill={drill} />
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
        busy={d.busy}
        conflict={d.conflict}
        onReload={() => void reload()}
        onOverwrite={() => void overwrite()}
      />
      {/* The editor fills what the strip, note and footer leave; its own scroller keeps the cursor in view. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <CodeSurface
          className="min-h-0 flex-1 [&_.cm-editor]:h-full [&_.cm-editor]:min-h-0"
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
      </div>
      {footer && (
        <div className="shrink-0">
          <PageFooter
            outcome={d.outcome}
            sticky
            pending={d.saving}
            canSave={d.dirty && !d.busy}
            canDiscard={d.dirty && !d.busy}
            onSave={() => void save()}
            onDiscard={() => {
              d.discard();
              focusEditor();
            }}
          />
        </div>
      )}
    </Pane>
  );
}
