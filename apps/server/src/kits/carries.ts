/** The always-on kit: every agent and every profile carries it (spec §5.1). */
export const DEFAULT_KIT = "default";

/**
 * Whether a `kits:` list (an agent.yaml's or a profile's) carries any of `kits`: every list carries `default`, so a
 * `default` among them matches every list, a missing one included.
 */
export const carriesAny = (kits: Iterable<string>) => {
  const want = new Set(kits);
  return (list: readonly string[] | undefined): boolean =>
    want.has(DEFAULT_KIT) || (list ?? []).some((k) => want.has(k));
};
