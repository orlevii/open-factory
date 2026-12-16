/**
 * The server the HTTP contract tests talk to (spec §5): a real Brownie server over real HTTP, never `inject`, so
 * CORS, the auth scope and better-auth's origin checks all run as they do for the shell in a browser.
 *
 * With `CONTRACT_SERVER_URL` set, that server (a fresh one: the first sign-up is its bootstrap owner) and
 * `CONTRACT_CLIENT_ORIGIN` (one of its BROWNIE_CLIENT_ORIGINS). Otherwise a local test app (`makeTestApp`) on a free
 * port, allowing `http://localhost:5999` as the Brownie app. One path for both from there on.
 */
import { createServer } from "node:net";
import { makeTestApp } from "../../server/src/test/helpers.ts";

const LOCAL_CLIENT_ORIGIN = "http://localhost:5999";

export type ContractServer = {
  /** The server's origin, as its discovery names it. */
  origin: string;
  /** The Brownie app's origin the server allows. */
  clientOrigin: string;
  /** A bearer for the signed-up owner, from a sign-up sent from the client origin. */
  bearer: string;
  /** The same sign-up's cookie session, on the server's own origin (what apps/web holds). */
  cookie: string;
  /** The owner's name and email. */
  user: { name: string; email: string };
  /** Whether this is the local test app (false: `CONTRACT_SERVER_URL`). */
  local: boolean;
  /** A new session for the owner (a sign-in from the client origin), for tests that end one. */
  newBearer(): Promise<string>;
  close(): Promise<void>;
};

/** A `fetch` that sends `origin` as the Origin header, the one a browser adds on the shell's cross-origin calls. */
export function fetchFrom(origin: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set("origin", origin);
    return fetch(input, { ...init, headers });
  };
}

/** A port nothing listens on now, from the OS (never a fixed one: the machine is shared). */
async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "localhost", () => {
      const address = probe.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

async function startLocal(): Promise<{
  origin: string;
  clientOrigin: string;
  close(): Promise<void>;
}> {
  const port = await freePort();
  const origin = `http://localhost:${port}`;
  const t = await makeTestApp({
    env: { PUBLIC_URL: origin, BROWNIE_CLIENT_ORIGINS: LOCAL_CLIENT_ORIGIN },
  });
  try {
    await t.app.listen({ port, host: "localhost" });
  } catch (e) {
    await t.close();
    throw e;
  }
  return { origin, clientOrigin: LOCAL_CLIENT_ORIGIN, close: () => t.close() };
}

export async function contractServer(): Promise<ContractServer> {
  const remote = process.env.CONTRACT_SERVER_URL;
  const server = remote
    ? {
        origin: new URL(remote).origin,
        clientOrigin: process.env.CONTRACT_CLIENT_ORIGIN ?? "",
        close: async () => {},
      }
    : await startLocal();
  if (server.clientOrigin === "") {
    throw new Error("CONTRACT_CLIENT_ORIGIN must be set with CONTRACT_SERVER_URL");
  }
  const fromClient = fetchFrom(server.clientOrigin);
  const stamp = Date.now();
  const owner = {
    name: "Contract Owner",
    handle: `contract-${stamp % 100_000}`,
    email: `contract-${stamp}@example.com`,
    password: "contract-password-1",
  };
  try {
    // The bootstrap sign-up, from the Brownie app's origin: better-auth must trust it.
    const res = await fromClient(`${server.origin}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(owner),
    });
    if (res.status !== 200) throw new Error(`sign-up failed: ${res.status}`);
    const bearer = res.headers.get("set-auth-token");
    if (!bearer) throw new Error("sign-up gave no set-auth-token");
    const cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    return {
      ...server,
      bearer,
      cookie,
      user: { name: owner.name, email: owner.email },
      local: !remote,
      async newBearer() {
        const signIn = await fromClient(`${server.origin}/api/auth/sign-in/email`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: owner.email, password: owner.password }),
        });
        const token = signIn.headers.get("set-auth-token");
        if (signIn.status !== 200 || !token) throw new Error(`sign-in failed: ${signIn.status}`);
        return token;
      },
    };
  } catch (e) {
    await server.close();
    throw e;
  }
}
