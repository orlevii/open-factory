import { HANDLE_PATTERN } from "@open-factory/shared";

/**
 * A principal a server row names by a string field (`reportsTo`, `terminatedBy`): for a Chief of Staff the viewer can't
 * see, that field carries its owner label ("Or's Chief of Staff", vis §5.1), which is no handle. Where a ref lookup
 * isn't at hand (a sentence built outside React), this tells the two apart: a label never fits the handle pattern.
 */
export const isOwnerLabel = (p: { handle: string }) => !HANDLE_PATTERN.test(p.handle);

/** `@handle`, or a hidden Chief of Staff's owner label as plain text: never `@` before a label. */
export const whoText = (p: { handle: string }) => (isOwnerLabel(p) ? p.handle : `@${p.handle}`);
