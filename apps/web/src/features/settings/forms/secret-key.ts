import { FORM_MSG } from "@/lib/form-messages.ts";

/** A key derived from a display name: lowercase, every run of other characters a hyphen, no hyphen at either end,
 *  at most 40 characters (a secret key's rule, `secretKeySchema`). The result may still be invalid (it may start with
 *  a digit or be under two characters): the form checks it like a typed key and says what's wrong. */
export const keyFromDisplayName = (displayName: string): string =>
  displayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 40)
    .replace(/-+$/, "");

/** The display-name rule the add and edit forms share: required, at most 80 characters (trimmed). */
export function checkDisplayName(displayName: string): string | undefined {
  const n = displayName.trim();
  if (n === "") return FORM_MSG.enterDisplayName;
  return n.length > 80 ? FORM_MSG.displayNameLength : undefined;
}
