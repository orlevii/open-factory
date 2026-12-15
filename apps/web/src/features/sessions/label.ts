/**
 * A session's label (design §7, M2). The server composes `displayName` as "Agent · name", or "Agent · id" for an unnamed
 * session, and says on the row whether the name repeats (`nameRepeats`): the web never works that out from siblings. A
 * repeated name adds the session's id, drawn muted where there is room for a second style.
 */
export type Labelled = {
  displayName: string;
  handle: string;
  kind?: string;
  session?: { name?: string | null; nameRepeats?: boolean } | null | undefined;
};

/** The id: the handle's last segment ("of-cpo-pricing-k7x2m" is "k7x2m"). */
export const idOf = (handle: string): string => handle.slice(handle.lastIndexOf("-") + 1);

/** The id to append after a name, only for a named session whose name repeats; otherwise null. */
export function labelId(row: Labelled): string | null {
  const s = row.kind === "session" ? row.session : undefined;
  return s?.name != null && s.nameRepeats ? idOf(row.handle) : null;
}

/** "Factory CPO · pricing", with " · k7x2m" after it when the name repeats. */
export function displayLabel(row: Labelled): string {
  const id = labelId(row);
  return id ? `${row.displayName} · ${id}` : row.displayName;
}

/** A session by itself (toasts, confirms): its name, or its id when unnamed; a repeated name adds its id. */
export function sessionLabel(row: {
  name: string | null;
  handle: string;
  nameRepeats?: boolean;
}): string {
  const id = idOf(row.handle);
  if (row.name === null) return id;
  return row.nameRepeats ? `${row.name} · ${id}` : row.name;
}
