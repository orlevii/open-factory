/**
 * A refusal's dependants the viewer can't see (another human's Chief of Staff): the server lists them at
 * `error.chiefsOfStaff` by their owner labels ("Or's Chief of Staff"), never by handle (vis §8). Plain text, never a
 * mention or a link.
 */
export const chiefsOfStaffOf = (body: Record<string, unknown>): string[] =>
  Array.isArray(body.chiefsOfStaff)
    ? body.chiefsOfStaff.filter((l): l is string => typeof l === "string")
    : [];
