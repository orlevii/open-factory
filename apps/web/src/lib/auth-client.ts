import { createAuthClient } from "better-auth/react";
import { captureToken, cookieOnly, embedded, getToken } from "./embed";

export const authClient = createAuthClient({
  basePath: "/api/auth",
  ...(embedded
    ? {
        fetchOptions: {
          auth: { type: "Bearer" as const, token: () => getToken() },
          ...(cookieOnly ? {} : { credentials: "omit" as const }),
          onSuccess: (ctx: { response: Response }) => captureToken(ctx.response),
        },
      }
    : {}),
});
