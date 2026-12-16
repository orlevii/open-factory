/**
 * The keyboard switch (design §2.4): ⌘1–9 on a Mac, Ctrl+1–9 elsewhere, switch to the nth workspace in rail order,
 * in the installed app only (a browser tab keeps them for its own tabs). The shell's own `keydown` and a frame's
 * `key` message (spec §5.4) both go through `workspaceForKey`, so a frame can only ever ask for "workspace n".
 */

const DIGITS: Readonly<Record<string, number>> = {
  "1": 0,
  "2": 1,
  "3": 2,
  "4": 3,
  "5": 4,
  "6": 5,
  "7": 6,
  "8": 7,
  "9": 8,
};

export type SwitchKey = {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  /**
   * With Alt or Shift held it is another shortcut (⌘⇧3 is a macOS screenshot, Ctrl+Shift+1 and Alt+digit belong to
   * the browser or the window manager), never a switch. The frame's side refuses them too (apps/web's
   * global-shortcuts), so both paths agree.
   */
  altKey?: boolean;
  shiftKey?: boolean;
};

/**
 * The workspace a key press switches to, or null: only the platform's own modifier (⌘ on a Mac, Ctrl elsewhere, not
 * both), only a key that is exactly "1" to "9", only in the installed app, and null for a digit past the last
 * workspace. `hosts` is the rail's order.
 */
export function workspaceForKey(
  e: SwitchKey,
  installed: boolean,
  isMac: boolean,
  hosts: readonly string[],
): string | null {
  if (!installed || e.altKey === true || e.shiftKey === true) return null;
  const modifier = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!modifier || !Object.hasOwn(DIGITS, e.key)) return null;
  return hosts[DIGITS[e.key] as number] ?? null;
}

/**
 * The digit of the physical digit row's key ("Digit2" → "2"), or null. The shell reads the physical key, like the
 * frame does before it forwards one, so AZERTY's ⌘& is ⌘1 on both paths and the numpad is on neither.
 */
export function digitOfCode(code: string): string | null {
  return /^Digit([1-9])$/.exec(code)?.[1] ?? null;
}

type PlatformNavigator = { userAgentData?: { platform?: string }; platform?: string };

/** Apple's platforms (macOS, and iPadOS or iOS with a keyboard) use ⌘; the rest use Ctrl. */
export function isMacPlatform(
  nav: PlatformNavigator = navigator as Navigator & PlatformNavigator,
): boolean {
  const platform = nav.userAgentData?.platform || nav.platform || "";
  return /^(mac|iphone|ipad|ipod|ios)/i.test(platform);
}
