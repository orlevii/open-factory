import {
  displayTeamName,
  SHELL_CONTRACT_MIN,
  SHELL_CONTRACT_VERSION,
  shellDiscoverySchema,
  shellUnreadSchema,
} from "@brownie/shared";
import type { FastifyInstance } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { clientOrigins, isClientOrigin } from "../auth/origins.ts";
import { signedInUser } from "../auth/scope.ts";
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

/**
 * The shell contract's own routes (spec §5.2). Discovery is public and answers any origin with `*`: it is not a
 * CORS contract route (`http/cors.ts`), and everything in it is public anyway. Unread is a bearer route, the same
 * number as `/api/inbox/unread-count` (one owner, `inbox.unreadCount`).
 */
export const shellRoutes: FastifyPluginAsyncZod = async (app) => {
  const { publicKey } = vapidKeys(app.config.secretKey);

  app.get(
    "/api/shell",
    { schema: { response: { 200: shellDiscoverySchema } } },
    async (req, reply) => {
      reply
        .header("access-control-allow-origin", "*")
        .header("vary", "Origin")
        .header("cache-control", "no-store");
      return {
        contract: { version: SHELL_CONTRACT_VERSION, min: SHELL_CONTRACT_MIN },
        server: { version: BROWNIE_VERSION },
        origin: app.config.publicOrigin,
        team: teamIdentity(app),
        push: { key: publicKey },
        allowed: isClientOrigin(app.config, req.headers.origin),
        apps: { origins: clientOrigins(app.config) },
      };
    },
  );

  app.get(
    "/api/shell/unread",
    { schema: { response: { 200: shellUnreadSchema } } },
    async (req) => ({
      count: await app.inbox.unreadCount(signedInUser(req).id),
    }),
  );
};
