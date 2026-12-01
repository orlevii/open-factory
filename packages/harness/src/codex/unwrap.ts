/** Codex's own wrapper (F12): an absolute shell path, `-lc`, and one single-quoted script with no quote inside. */
const WRAPPED = /^\/(?:[^\s'/]+\/)+(?:ba|z)?sh -lc '([^']*)'$/;

/**
 * The command the agent wrote, out of Codex's `/<path>/(ba|z)?sh -lc '<x>'` wrapper (spec §10.3). Only that exact form
 * is unwrapped: anything else (an inner quote, extra text, another shell) is returned as is, never guessed at.
 */
export function unwrapShell(command: string): string {
  return WRAPPED.exec(command)?.[1] ?? command;
}
