import { X } from "lucide-react";
import type { ReactNode, Ref } from "react";
import { IssueIcon } from "@/components/code-editor/issue-list";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { RowNote } from "./config-list";

/**
 * The Environment rows' one shell (spec §13.0 row anatomy): the env name, the value, the row's action, then a note
 * line across the row. Literal rows, secret rows and the add-secret row all use it, so their columns line up.
 */
export function EnvRowShell({
  as: Tag = "li",
  ref,
  children,
  note,
  source,
  envName,
}: {
  ref?: Ref<HTMLLIElement & HTMLDivElement>;
  /** The add row is not a list item. */
  as?: "li" | "div";
  children: ReactNode;
  /** Under the row, across every column. */
  note?: ReactNode;
  /** Line 2 of an own row that overrides a kit ("this agent · overrides kit github ▸"), above the note. */
  source?: ReactNode;
  /** A listed entry's env name: the row a `?env=NAME` arrival focuses and tints (DESIGN.md → Rows). */
  envName?: string;
}) {
  return (
    <Tag
      ref={ref}
      data-env-row={envName}
      tabIndex={envName === undefined ? undefined : -1}
      className="grid gap-1 rounded-md px-2 py-1 outline-none md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] md:items-start md:gap-2"
    >
      {children}
      {source ? <div className="md:col-span-3">{source}</div> : null}
      {note ? <div className="md:col-span-3">{note}</div> : null}
    </Tag>
  );
}

/** Line 1's key: an env name, in mono. Names have no break points. */
export function EnvName({ children }: { children: ReactNode }) {
  return (
    <span className="min-w-0 py-1.5 font-mono text-[0.8125rem] [overflow-wrap:anywhere]">
      {children}
    </span>
  );
}

export function ItemNote({ note, id }: { note: RowNote; id?: string }) {
  return (
    <p
      id={id}
      className={cn(
        "flex items-start gap-1.5 text-[0.8125rem]",
        note.severity === "error" ? "text-destructive" : "text-foreground",
      )}
    >
      <IssueIcon severity={note.severity} />
      <span className="min-w-0 [overflow-wrap:anywhere]">{note.message}</span>
    </p>
  );
}

export function RemoveButton({
  label,
  noteId,
  onClick,
}: {
  label: string;
  noteId?: string | undefined;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="justify-self-end"
      data-remove=""
      aria-label={label}
      aria-describedby={noteId}
      onClick={onClick}
    >
      <X aria-hidden="true" />
    </Button>
  );
}
