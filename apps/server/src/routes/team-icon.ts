import type { FastifyReply } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { signedInActor, signedInUser } from "../auth/scope.ts";
import { ApiError, notFoundBody } from "../errors.ts";
import { pngSize } from "../settings/png.ts";

/** Each image's exact size and the decoded limit (spec §4.4). */
const ICON_SIZE = 256;
const MASKABLE_SIZE = 512;
const MAX_BYTES = 262_144;
/** The web build's Brownie mark, the favicon while the team has no icon. */
export const DEFAULT_FAVICON = "/icons/favicon-48.png";

const uploadSchema = z.object({ icon: z.string(), maskable: z.string() });
const HASH_FILE = /^([0-9a-f]{16})\.png$/;

/** Every rejection, whatever was wrong: only a buggy client or an API caller reaches it (spec §4.4). */
const invalidIcon = () => new ApiError(400, "invalid_icon", "This image couldn't be used.");

/** A base64 image that must be a PNG of exactly `size`×`size` and at most 256 KB decoded. */
function decodePng(b64: string, size: number): Buffer {
  const buf = Buffer.from(b64, "base64");
  if (buf.length > MAX_BYTES) throw invalidIcon();
  const dim = pngSize(buf);
  if (!dim || dim.width !== size || dim.height !== size) throw invalidIcon();
  return buf;
}

/**
 * The headers of a served icon: a PNG, never sniffed, never a document, never framed (the same as every served
 * file, spec §4.3). The caller adds its caching.
 */
const pngHeaders = (reply: FastifyReply) =>
  reply
    .header("content-type", "image/png")
    .header("x-content-type-options", "nosniff")
    .header("content-security-policy", "default-src 'none'; frame-ancestors 'none'");

/**
 * The team icon (spec §4.4): upload and reset with a session; the hash URLs (immutable) and the stable favicon URL
 * (revalidated by ETag) are public. Only these routes read the stored bytes (`TeamSettings.iconBytes`).
 */
export const teamIconRoutes: FastifyPluginAsyncZod = async (app) => {
  // The body is parsed here, not by a route schema, so every rejection is `invalid_icon`.
  app.put("/api/team/icon", { bodyLimit: 1_048_576 }, async (req) => {
    const body = uploadSchema.safeParse(req.body);
    if (!body.success) throw invalidIcon();
    const icon = decodePng(body.data.icon, ICON_SIZE);
    const maskable = decodePng(body.data.maskable, MASKABLE_SIZE);
    const iconHash = await app.teamSettings.setIcon(
      icon,
      maskable,
      signedInUser(req).id,
      signedInActor(req),
    );
    app.bus.publishAll({ type: "settings_changed" });
    return { iconHash };
  });

  app.delete("/api/team/icon", async (req, reply) => {
    await app.teamSettings.clearIcon(signedInUser(req).id, signedInActor(req));
    app.bus.publishAll({ type: "settings_changed" });
    return reply.code(204).send();
  });

  for (const kind of ["icon", "maskable"] as const) {
    app.get(
      `/api/team/${kind}/:file`,
      { schema: { params: z.object({ file: z.string() }) } },
      async (req, reply) => {
        const hash = HASH_FILE.exec(req.params.file)?.[1];
        const png = hash ? await app.teamSettings.iconBytes(kind, hash) : null;
        if (!png) return reply.code(404).send(notFoundBody);
        return pngHeaders(reply)
          .header("cache-control", "public, max-age=31536000, immutable")
          .send(png);
      },
    );
  }

  app.get("/api/team/icon.png", async (req, reply) => {
    const hash = app.teamSettings.get().iconHash;
    reply.header("cache-control", "no-cache");
    if (hash && req.headers["if-none-match"] === `"${hash}"`)
      return reply.header("etag", `"${hash}"`).code(304).send();
    const png = hash ? await app.teamSettings.iconBytes("icon", hash) : null;
    if (!hash || !png) return reply.redirect(DEFAULT_FAVICON, 302);
    return pngHeaders(reply).header("etag", `"${hash}"`).send(png);
  });
};
