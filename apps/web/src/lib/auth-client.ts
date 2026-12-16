import { createAuthClient } from "better-auth/react";
import { captureToken, embedded, getToken } from "./embed";

export const authClient = createAuthClient({
  basePath: "/api/auth",
  ...(embedded
    ? {
        fetchOptions: {
          auth: { type: "Bearer" as const, token: () => getToken() },
          credentials: "omit" as const,
          onSuccess: (ctx: { response: Response }) => captureToken(ctx.response),
        },
      }
    : {}),
});
