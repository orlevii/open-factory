import { z } from "zod";

/** Spec §4.6: at most this many URLs are signed in one `POST /api/links`. */
export const MAX_LINKS_PER_BATCH = 100;

/**
 * `POST /api/links`: same-origin `/api/…` paths (path and query) to sign for the caller's session. `ttlS` is the
 * links' life in seconds, 60 by default and clamped to 300.
 */
export const mintLinksBodySchema = z.object({
  urls: z.array(z.string().min(1).max(4096)).min(1).max(MAX_LINKS_PER_BATCH),
  ttlS: z.number().int().min(1).optional(),
});
export type MintLinksBody = z.infer<typeof mintLinksBodySchema>;

/** The signed links in the order asked, and when they all stop working (ISO 8601). */
export const mintLinksResponseSchema = z.object({
  links: z.array(z.string()),
  expiresAt: z.string(),
});
export type MintLinksResponse = z.infer<typeof mintLinksResponseSchema>;
