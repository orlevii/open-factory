import type { ReactNode } from "react";

/** The help under a profile's folder name: names are permanent (spec §18a), only the display name is edited. */
export const FOLDER_NAME_HELP = "Can't be changed later.";

/** A profile's display name with its permanent folder name in mono beneath (spec §13.5). The list, editor and
 *  sheet share it; `label` is the display name, as plain text, the row's link, or the editor's input. */
export function ProfileName({ name, label }: { name: string; label: ReactNode }) {
  return (
    <span className="grid min-w-0 gap-0.5">
      <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
      <span className="min-w-0 font-mono text-[0.8125rem] text-muted-foreground [overflow-wrap:anywhere]">
        {name}
      </span>
    </span>
  );
}

/** The folder name as a permanent line (spec §13.5, §18a): mono, with "Can't be changed later." and no Change. */
export function PermanentName({ name, id }: { name: string; id?: string }) {
  return (
    <p
      id={id}
      className="flex flex-wrap items-baseline gap-x-2 text-[0.8125rem] leading-[1.125rem]"
    >
      <span className="min-w-0 font-mono [overflow-wrap:anywhere]">{name}</span>
      <span className="text-muted-foreground">{FOLDER_NAME_HELP}</span>
    </p>
  );
}
