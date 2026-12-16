/** Below md (48rem): the same breakpoint as the rail, in rem so it follows the browser's text size. */
export const PHONE_QUERY = "(width < 48rem)";

/** Whether the viewport is phone-sized right now: a plain read, for the moment something asks to open the switcher. */
export function isPhoneNow(): boolean {
  return window.matchMedia(PHONE_QUERY).matches;
}
