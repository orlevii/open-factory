// A notification's title in the shell (the CPO's rules, plan Global Constraints). No DOM globals: the worker runs it.

type Named = { name: string; host: string };

const SEPARATOR = " · ";

/**
 * The title a workspace's push shows:
 * - with fewer than 2 workspaces, the server's title as sent (it already leads with a custom team name);
 * - otherwise every title leads with a prefix: the server's team name, or the workspace's when it sent none;
 * - when another workspace has that name too, the prefix is `"<name> (<host>) · "`;
 * - the server's own `"<team> · "` prefix is replaced, never doubled.
 */
export function notificationTitle(
  p: { title: string; team: string },
  ws: Named,
  all: readonly Named[],
): string {
  if (all.length < 2) return p.title;
  const name = p.team || ws.name;
  const own = `${p.team}${SEPARATOR}`;
  const rest = p.team && p.title.startsWith(own) ? p.title.slice(own.length) : p.title;
  const shared = all.some((o) => o.host !== ws.host && o.name === name);
  return `${shared ? `${name} (${ws.host})` : name}${SEPARATOR}${rest}`;
}
