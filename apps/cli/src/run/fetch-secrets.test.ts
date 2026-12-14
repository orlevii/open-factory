import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, test, vi } from "vitest";
import { fetchSecrets, RunError } from "./fetch-secrets.ts";

const TOKEN = "synthetic-agent-token-abc123";
const SECRET_VALUE = "synthetic-secret-value-xyz789";

type Handler = (req: IncomingMessage, res: ServerResponse) => void;
const servers: Server[] = [];

async function serve(handler: Handler): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

afterEach(async () => {
  vi.restoreAllMocks();
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
});

async function failure(p: Promise<unknown>): Promise<RunError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(RunError);
    return e as RunError;
  }
  throw new Error("expected rejection");
}

function expectClean(e: RunError) {
  expect(e.message).not.toContain(TOKEN);
  expect(e.message).not.toContain(SECRET_VALUE);
  expect(e.cause).toBeUndefined();
  expect(String(e.stack)).not.toContain(TOKEN);
}

describe("fetchSecrets", () => {
  test("outside an agent: a missing variable is a 125", async () => {
    for (const env of [
      {},
      { BROWNIE_URL: "http://x" },
      { BROWNIE_AGENT_TOKEN: TOKEN },
      { BROWNIE_URL: "", BROWNIE_AGENT_TOKEN: TOKEN },
    ]) {
      const e = await failure(fetchSecrets(env, fetch));
      expect(e.message).toBe("bwn run works only inside a Brownie agent.");
      expect(e.code).toBe(125);
      expectClean(e);
    }
  });

  test("200 maps the secrets, sends the bearer, strips trailing slashes", async () => {
    let seen: { method?: string; url?: string; auth?: string } = {};
    const url = await serve((req, res) => {
      seen = { method: req.method, url: req.url, auth: req.headers.authorization };
      json(res, 200, { secrets: [{ env: "GH_TOKEN", value: SECRET_VALUE }] });
    });
    const got = await fetchSecrets({ BROWNIE_URL: `${url}//`, BROWNIE_AGENT_TOKEN: TOKEN }, fetch);
    expect(got).toEqual([{ name: "GH_TOKEN", value: SECRET_VALUE }]);
    expect(seen).toEqual({ method: "POST", url: "/api/secrets", auth: `Bearer ${TOKEN}` });
  });

  test("401 is a refused token", async () => {
    const url = await serve((_q, res) => json(res, 401, { error: { code: "unauthorized" } }));
    const e = await failure(fetchSecrets({ BROWNIE_URL: url, BROWNIE_AGENT_TOKEN: TOKEN }, fetch));
    expect(e.message).toBe("bwn run: this agent's token was refused.");
    expect(e.code).toBe(125);
    expectClean(e);
  });

  test("409 carries the server's message", async () => {
    const url = await serve((_q, res) =>
      json(res, 409, { error: { code: "secret_unavailable", message: "GH_TOKEN is locked." } }),
    );
    const e = await failure(fetchSecrets({ BROWNIE_URL: url, BROWNIE_AGENT_TOKEN: TOKEN }, fetch));
    expect(e.message).toBe("bwn run: GH_TOKEN is locked.");
    expect(e.code).toBe(125);
    expectClean(e);
  });

  test("409 with a malformed body gets a generic message that never echoes the body", async () => {
    for (const body of [
      `not json ${SECRET_VALUE}`,
      { error: { message: 42, extra: SECRET_VALUE } },
      { secrets: SECRET_VALUE },
    ]) {
      const url = await serve((_q, res) => json(res, 409, body));
      const e = await failure(
        fetchSecrets({ BROWNIE_URL: url, BROWNIE_AGENT_TOKEN: TOKEN }, fetch),
      );
      expect(e.code).toBe(125);
      expect(e.message).toMatch(/^bwn run: /);
      expectClean(e);
    }
  });

  test("an unexpected status is a 125 naming the status only", async () => {
    const url = await serve((_q, res) => json(res, 500, `boom ${SECRET_VALUE} ${TOKEN}`));
    const e = await failure(fetchSecrets({ BROWNIE_URL: url, BROWNIE_AGENT_TOKEN: TOKEN }, fetch));
    expect(e.message).toBe("bwn run: Brownie answered 500.");
    expect(e.code).toBe(125);
    expectClean(e);
  });

  test("malformed 200 bodies are rejected without echoing", async () => {
    for (const body of [
      `garbage ${SECRET_VALUE}`,
      { secrets: "nope", v: SECRET_VALUE },
      { secrets: [{ env: "A", value: 1, x: SECRET_VALUE }] },
      { secrets: [{ env: 1, value: SECRET_VALUE }] },
      { secrets: [null] },
      {},
    ]) {
      const url = await serve((_q, res) => json(res, 200, body));
      const e = await failure(
        fetchSecrets({ BROWNIE_URL: url, BROWNIE_AGENT_TOKEN: TOKEN }, fetch),
      );
      expect(e.code).toBe(125);
      expect(e.message).toMatch(/^bwn run: /);
      expectClean(e);
    }
  });

  test("unreachable server", async () => {
    const url = await serve((_q, res) => json(res, 200, { secrets: [] }));
    await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
    const e = await failure(fetchSecrets({ BROWNIE_URL: url, BROWNIE_AGENT_TOKEN: TOKEN }, fetch));
    expect(e.message).toBe(`bwn run: can't reach Brownie at ${url}.`);
    expect(e.code).toBe(125);
    expectClean(e);
  });

  test("a URL with userinfo prints only its origin", async () => {
    const e = await failure(
      fetchSecrets(
        { BROWNIE_URL: `http://u:${TOKEN}@127.0.0.1:1`, BROWNIE_AGENT_TOKEN: TOKEN },
        fetch,
      ),
    );
    expect(e.message).toBe("bwn run: can't reach Brownie at http://127.0.0.1:1.");
    expectClean(e);
  });

  test("a query string or fragment never reaches the message", async () => {
    const e = await failure(
      fetchSecrets(
        {
          BROWNIE_URL: "http://127.0.0.1:1?token=synthetic-q-123456#frag",
          BROWNIE_AGENT_TOKEN: TOKEN,
        },
        fetch,
      ),
    );
    expect(e.message).toBe("bwn run: can't reach Brownie at http://127.0.0.1:1.");
    expect(e.message).not.toContain("synthetic-q");
    expectClean(e);
  });

  test("409 message is stripped of control characters and capped at 300 chars", async () => {
    const send = async (message: string) => {
      const url = await serve((_q, res) => json(res, 409, { error: { message } }));
      return failure(fetchSecrets({ BROWNIE_URL: url, BROWNIE_AGENT_TOKEN: TOKEN }, fetch));
    };
    const a = await send("GH_TOKEN \u001b[31mlocked\u001b[0m\r\nnow\u0007\u007f.");
    expect(a.message).toBe("bwn run: GH_TOKEN [31mlocked[0mnow.");
    const b = await send("x".repeat(1000));
    expect(b.message).toBe(`bwn run: ${"x".repeat(300)}`);
  });

  test("an unparseable URL does not echo it", async () => {
    const e = await failure(
      fetchSecrets({ BROWNIE_URL: `not a url ${TOKEN}`, BROWNIE_AGENT_TOKEN: TOKEN }, fetch),
    );
    expect(e.message).toBe("bwn run: BROWNIE_URL is not a valid URL.");
    expect(e.code).toBe(125);
    expectClean(e);
  });

  test("a server that never answers times out", async () => {
    const url = await serve(() => {});
    const e = await failure(
      fetchSecrets({ BROWNIE_URL: url, BROWNIE_AGENT_TOKEN: TOKEN }, fetch, { timeoutMs: 50 }),
    );
    expect(e.message).toBe(`bwn run: can't reach Brownie at ${url}.`);
    expect(e.code).toBe(125);
    expectClean(e);
  });

  test("redirects are refused, not followed with the bearer", async () => {
    let targetHit = false;
    const target = await serve((_q, res) => {
      targetHit = true;
      json(res, 200, { secrets: [] });
    });
    const url = await serve((_q, res) => {
      res.writeHead(302, { location: `${target}/api/secrets` });
      res.end();
    });
    const spy = vi.fn(fetch);
    const e = await failure(fetchSecrets({ BROWNIE_URL: url, BROWNIE_AGENT_TOKEN: TOKEN }, spy));
    expect(e.message).toBe(`bwn run: can't reach Brownie at ${url}.`);
    expect(e.code).toBe(125);
    expect(targetHit).toBe(false);
    expect(spy.mock.calls[0]?.[1]).toMatchObject({ redirect: "error" });
    expectClean(e);
  });
});
