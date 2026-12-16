/** The iframe of a workspace's frame (frames/workspace-frame.tsx titles it with the workspace's name). */
function frameOf(host: string): HTMLIFrameElement | null {
  return document.querySelector<HTMLIFrameElement>(`iframe[data-host="${CSS.escape(host)}"]`);
}

/** A frame that can take focus: not hidden, and not inert (a state panel covers it, frames/workspace-frame.tsx). */
const FOCUSABLE_FRAME = "iframe[data-host]:not([hidden]):not([inert])";

/** Puts focus in the current workspace's frame, or reports there is none to take it. */
export function focusFrame(host: string | null): boolean {
  const frame = host === null ? null : frameOf(host);
  if (!frame || frame.hidden || frame.hasAttribute("inert")) return false;
  frame.focus();
  return true;
}

/** The frames area: where focus goes when the frame can't take it (a state panel, no workspace). */
export function focusWorkspaceArea() {
  document.getElementById("workspace")?.focus();
}

/** Puts focus in the frame on screen, or on the frames area when none is there to take it. */
export function focusShown() {
  const frame = document.querySelector<HTMLIFrameElement>(FOCUSABLE_FRAME);
  if (frame) frame.focus();
  else focusWorkspaceArea();
}
