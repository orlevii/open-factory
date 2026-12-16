/**
 * How many workspace frames stay loaded at once (spec §8.4, design §2.3). Beyond the cap the least recently used
 * frame is unloaded and reopens at its last path.
 *
 * Measured by the frame check (docs/spikes/2026-12-16-workspaces-frame.md): about 45 MB per extra live frame
 * (Chromium PSS, idle Inbox, each frame in its own renderer), 588 MB for five.
 */
export const LIVE_FRAMES_DESKTOP = 5;
export const LIVE_FRAMES_PHONE = 3;

/** A phone is a coarse pointer or a viewport under 768px. */
export function liveFrameCap(): number {
  const coarse =
    typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  return coarse || window.innerWidth < 768 ? LIVE_FRAMES_PHONE : LIVE_FRAMES_DESKTOP;
}
