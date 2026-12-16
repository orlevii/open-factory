import { createAuthClient } from "better-auth/react";
import { bearerFetch } from "./auth-transport";

export const authClient = createAuthClient({
  basePath: "/api/auth",
  // An embedded frame's requests carry its token (lib/auth-transport.ts).
  fetchOptions: { customFetchImpl: bearerFetch },
});
