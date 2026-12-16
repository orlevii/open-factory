/**
 * Whether the shell runs as the installed app (design §2.4, §3.5): the one definition, used by shell-state
 * (`installed`, `shortcuts`), the switch keys and the app menu's Install item. A desktop app that draws its own title
 * bar (`window-controls-overlay`) is as installed as a `standalone` one.
 */
export const INSTALLED_QUERIES = [
  "(display-mode: standalone)",
  "(display-mode: window-controls-overlay)",
] as const;

export function isInstalled(): boolean {
  if (typeof window.matchMedia !== "function") return false;
  return INSTALLED_QUERIES.some((q) => window.matchMedia(q).matches);
}

/** Calls `onChange` when either display mode changes (the app was installed, or opened in a tab). */
export function onInstalledChange(onChange: () => void): () => void {
  if (typeof window.matchMedia !== "function") return () => {};
  const lists = INSTALLED_QUERIES.map((q) => window.matchMedia(q));
  for (const l of lists) l.addEventListener("change", onChange);
  return () => {
    for (const l of lists) l.removeEventListener("change", onChange);
  };
}
