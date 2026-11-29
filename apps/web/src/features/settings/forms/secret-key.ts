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
