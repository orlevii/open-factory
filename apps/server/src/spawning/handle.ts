import { randomInt } from "node:crypto";
import { HANDLE_PATTERN, RESERVED_HANDLES } from "@open-factory/shared";

export const HANDLE_MAX = 40;
const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
/** The server's 5 random `[a-z0-9]` characters that end every spawned handle; a caller never picks them. */
export const randomSuffix = () =>
  Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

/** A spawned agent's handle: `<profile>-<suffix>-<r>` with a suffix, else `<profile>-<r>`; `<r>` is `random()`. */
export function spawnHandle(
  profile: string,
  suffix: string | undefined,
  random: () => string = randomSuffix,
): { ok: true; handle: string } | { ok: false; message: string } {
  if (suffix?.endsWith("-")) return { ok: false, message: "A suffix can't end with a hyphen." };
  // The profile alone, plus `-` and the 5 random characters, must fit.
  if (profile.length + 6 > HANDLE_MAX)
    return { ok: false, message: `Profile ${profile}'s name is too long to spawn from.` };
  const handle = `${profile}${suffix === undefined ? "" : `-${suffix}`}-${random()}`;
  if (handle.length > HANDLE_MAX)
    return {
      ok: false,
      message: `That suffix is too long for profile ${profile}; use a shorter one.`,
    };
  if (!HANDLE_PATTERN.test(handle) || (RESERVED_HANDLES as readonly string[]).includes(handle))
    return { ok: false, message: `@${handle} isn't a valid name; pick another suffix.` };
  return { ok: true, handle };
}
