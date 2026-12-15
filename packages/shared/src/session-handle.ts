/** The longest session name, in characters (spec §5). */
export const SESSION_NAME_MAX = 24;

/** An agent handle's longest length (`handleSchema`). */
const HANDLE_MAX = 40;

/** The longest name that fits: `<agent>-<slug>-<id>` is the agent, the slug and 7 more characters (`-`, `-`, the 5 id characters). */
export const sessionNameLimit = (agentHandle: string): number =>
  Math.min(SESSION_NAME_MAX, HANDLE_MAX - agentHandle.length - 7);

/** The name's slug: lowercase, every run of other characters a hyphen, trimmed. Empty when nothing is left. */
export const sessionSlug = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/**
 * A session's handle: `<agent>-<slug>-<id>` for a name with a slug, else `<agent>-<id>` (an unnamed session, or a name
 * with no usable slug). When that doesn't fit in 40 characters the agent part is cut, never the id.
 */
export const sessionHandle = (
  agentHandle: string,
  name: string | undefined,
  id: string,
): string => {
  // A slug that lowercases longer than its name (24 "İ") is cut to what fits after `<agent>-` and `-<id>`; when the
  // agent leaves no room the slug is capped at the name limit and the agent part gives way instead.
  const full = sessionSlug(name ?? "");
  const fit = HANDLE_MAX - agentHandle.length - id.length - 2;
  const slug = full.slice(0, fit >= 1 ? fit : SESSION_NAME_MAX).replace(/-+$/, "");
  const tail = slug ? `-${slug}-${id}` : `-${id}`;
  const room = Math.max(HANDLE_MAX - tail.length, 0);
  return `${agentHandle.slice(0, room).replace(/-+$/, "")}${tail}`;
};
