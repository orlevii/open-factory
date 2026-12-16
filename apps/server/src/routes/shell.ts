import {
  displayTeamName,
  SHELL_CONTRACT_MIN,
  SHELL_CONTRACT_VERSION,
  type ShellClaimResponse,
  shellClaimBodySchema,
  shellClaimResponseSchema,
  shellCodeResponseSchema,
  shellDiscoverySchema,
  shellUnreadSchema,
} from "@brownie/shared";
import { isAPIError } from "better-auth/api";
import { fromNodeHeaders } from "better-auth/node";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { clientOrigins, isClientOrigin } from "../auth/origins.ts";
import { signedInUser } from "../auth/scope.ts";
import { ApiError } from "../errors.ts";
import { createFixedWindowLimiter } from "../http/fixed-window.ts";
import { vapidKeys } from "../push/vapid.ts";
import { BROWNIE_VERSION } from "../version.ts";

/** The team's name and icons as the shell shows them (spec §4.4). Icons are absolute URLs, or null for the default. */
export function teamIdentity(app: FastifyInstance): {
  name: string;
  iconUrl: string | null;
  maskableIconUrl: string | null;
} {
  const { name, iconHash } = app.teamSettings.get();
  const url = (kind: "icon" | "maskable") =>
    iconHash ? `${app.config.publicOrigin}/api/team/${kind}/${iconHash}.png` : null;
  return {
    name: displayTeamName(name),
    iconUrl: url("icon"),
    maskableIconUrl: url("maskable"),
  };
}

/** How long an add code lives: the plugin's `expiresIn: 2` (minutes, `auth/options.ts`). */
const CODE_TTL_MS = 120_000;

/** Used, expired and unknown codes all get this one answer (spec §5.3). */
const codeInvalid = () =>
  new ApiError(400, "code_invalid", "This link has expired or was already used.");

/**
 * Exchanges an add code for a new session of its user (spec §5.3), or null when the code is used, expired or unknown,
 * or its user is disabled. The plugin consumes the code and finds the session that minted it, which stays on the
 * server: the device gets its own session, named by its address and user agent so the person can see and revoke it.
 */
async function claimCode(
  app: FastifyInstance,
  code: string,
  req: FastifyRequest,
): Promise<ShellClaimResponse | null> {
  const refusal = (e: unknown) => {
    if (isAPIError(e)) return null;
    throw e;
  };
  // No request or headers: server-side, so the client refusal in `auth/options.ts` doesn't apply.
  const minted = await app.auth.api.verifyOneTimeToken({ body: { token: code } }).catch(refusal);
  if (!minted) return null;
  const user = minted.user as { id: string; name: string; email: string; disabledAt?: Date | null };
  if (user.disabledAt) return null;
  const { internalAdapter } = await app.auth.$context;
  // The session.create hook refuses a disabled user too (S10 §9.4), so a disable racing the check above claims nothing.
  const session = await internalAdapter
    .createSession(user.id, false, {
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"] ?? "",
    })
    .catch(refusal);
  if (!session) return null;
  return { token: session.token, user: { name: user.name, email: user.email } };
}

/**
 * The shell contract's own routes (spec §5.2). Discovery is public and answers any origin with `*`: it is not a
 * CORS contract route (`http/cors.ts`), and everything in it is public anyway. Unread is a bearer route, the same
 * number as `/api/inbox/unread-count` (one owner, `inbox.unreadCount`).
 */
export const shellRoutes: FastifyPluginAsyncZod = async (app) => {
  const { publicKey } = vapidKeys(app.config.secretKey);

  app.get("/api/shell", { schema: { response: { 200: shellDiscoverySchema } } }, async (req) => {
    return {
      contract: { version: SHELL_CONTRACT_VERSION, min: SHELL_CONTRACT_MIN },
      server: { version: BROWNIE_VERSION },
      origin: app.config.publicOrigin,
      team: teamIdentity(app),
      push: { key: publicKey },
      allowed: isClientOrigin(app.config, req.headers.origin),
      apps: { origins: clientOrigins(app.config) },
    };
  });

  app.get(
    "/api/shell/unread",
    { schema: { response: { 200: shellUnreadSchema } } },
    async (req) => ({
      count: await app.inbox.unreadCount(signedInUser(req).id),
    }),
  );

  /**
   * Mints an add code (spec §5.3): session, same-origin only (not a CORS contract route). The link opens the first
   * allowed Brownie app's `/add` for this server, with the code in the fragment, so it never reaches that host's
   * request logs or a Referer.
   */
  app.post(
    "/api/shell/codes",
    { schema: { response: { 201: shellCodeResponseSchema } } },
    async (req, reply) => {
      const [appOrigin] = clientOrigins(app.config);
      if (!appOrigin)
        throw new ApiError(409, "apps_off", "This server doesn't allow the Brownie app.");
      const expiresAt = new Date(Date.now() + CODE_TTL_MS);
      const { token: code } = await app.auth.api.generateOneTimeToken({
        headers: fromNodeHeaders(req.headers),
      });
      const host = new URL(app.config.publicOrigin).host;
      return reply.code(201).send({
        url: `${appOrigin}/add?server=${host}#code=${code}`,
        expiresAt: expiresAt.toISOString(),
      });
    },
  );

  // 10 claims a minute per address (spec §5.3, T8): in memory, one process (ADR 0013).
  const claims = createFixedWindowLimiter({ limit: 10, windowMs: 60_000, now: Date.now });

  /** Claims an add code (spec §5.3): public, CORS for the allowed apps only (`http/cors.ts`). */
  app.post(
    "/api/shell/claim",
    { schema: { body: shellClaimBodySchema, response: { 200: shellClaimResponseSchema } } },
    async (req) => {
      if (!claims.hit(req.ip))
        throw new ApiError(429, "rate_limited", "Too many tries. Try again in a minute.");
      const claimed = await claimCode(app, req.body.code, req);
      if (!claimed) throw codeInvalid();
      return claimed;
    },
  );
};
