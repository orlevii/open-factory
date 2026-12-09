/** Splits `[registry/]repo[:tag]` into the repository and the tag (a digest is dropped; none for an untagged reference). */
function split(ref: string): { repo: string; tag: string | undefined } {
  const at = ref.indexOf("@");
  if (at >= 0) ref = ref.slice(0, at);
  const slash = ref.lastIndexOf("/");
  const colon = ref.indexOf(":", slash + 1);
  return colon < 0
    ? { repo: ref, tag: undefined }
    : { repo: ref.slice(0, colon), tag: ref.slice(colon + 1) };
}

/**
 * T-12: the new tag when `to` is the same image as `from` at another tag (the factory's default moving, such as
 * `base:0.0.4` to `base:0.0.5`), else undefined: a different repository is a different image, and the same reference
 * is no move.
 */
export function movedDefaultTag(from: string, to: string): string | undefined {
  const a = split(from);
  const b = split(to);
  return b.tag !== undefined && a.repo === b.repo && a.tag !== b.tag ? b.tag : undefined;
}
