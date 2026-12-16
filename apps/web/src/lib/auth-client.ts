import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient({
  basePath: "/api/auth",
  // The page's fetch at call time, not at load: an embedded frame's adds its token (lib/embedded.ts).
  fetchOptions: { customFetchImpl: (input, init) => fetch(input, init) },
});
