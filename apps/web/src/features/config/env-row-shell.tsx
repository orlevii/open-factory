import { X } from "lucide-react";
import type { ReactNode, Ref } from "react";
import { IssueIcon } from "@/components/code-editor/issue-list";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { RowNote } from "./config-list";

/**
 * The Environment rows' one shell (spec §13.0 row anatomy): the env name, the value, the row's action, then a note
 * line across the row. Listed rows and both add rows use it. Each row is a column subgrid of `ENV_ROWS`, so every row
 * shares one set of columns (a wide "Add" and a narrow remove X can't shift the value column) and a row's controls are
 * centred on one line. Below `md` the name (the first child) takes its own line, and the value and action share the next.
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
      className={cn(
        "grid items-center gap-y-1 rounded-md px-2 py-1 outline-none md:gap-y-2 [&>:first-child]:col-span-2 md:[&>:first-child]:col-span-1",
        ENV_SUBGRID,
      )}
    >
      {children}
      {source ? <div className="col-span-full">{source}</div> : null}
      {note ? <div className="col-span-full">{note}</div> : null}
    </Tag>
  );
}

/**
 * The Environment rows' columns, on the grid holding every row: name, value and action from `md`; below it value and
 * action, with the name on its own line above them. Each level between this grid and a row is a column subgrid too
 * (`ENV_SUBGRID`), so all rows share these tracks.
 */
export const ENV_ROWS =
  "grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto]";
/** A level between `ENV_ROWS` and the rows: it passes the columns down. Sets no column gap, so it keeps the parent's. */
export const ENV_SUBGRID = "col-span-full grid-cols-subgrid";

/**
 * Line 1's key: an env name, in mono. Names have no break points. It stays on the row's first line when a value beside
 * it wraps (a long read-only value, a missing secret's line); a one-line row centres the same either way.
 */
export function EnvName({ children }: { children: ReactNode }) {
  return (
    <span className="min-w-0 self-start py-1.5 font-mono text-[0.8125rem] [overflow-wrap:anywhere]">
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
