// biome-ignore-all lint/suspicious/noExplicitAny: capture files read untyped API JSON and the db client is loaded lazily
// Seeding for `pnpm shots` capture files: the public HTTP API as one signed-in user, so schema changes
// in other PRs don't break a capture file. All values are fake. `db` is the escape hatch for states the API can't express.
export interface ApiResult<T = unknown> {
  status: number;
  json: T;
}

export interface Seed {
  /** The factory's origin, e.g. http://127.0.0.1:3153. */
  base: string;
  /** The signed-in session cookie (`name=value; ...`). */
  cookie: string;
  /** Calls the API; throws on a non-2xx unless `allow` lists the status. */
  api<T = any>(
    method: string,
    path: string,
    body?: unknown,
    allow?: number[],
  ): Promise<ApiResult<T>>;
  credential(o: {
    name: string;
    harness?: string;
    kind?: string;
    value?: string;
  }): Promise<unknown>;
  profile(o: {
    name: string;
    harness?: string;
    displayName?: string;
    description?: string;
  }): Promise<unknown>;
  /** Creates an agent (`reportsTo` defaults to the signed-in user). */
  agent(o: {
    reportsTo?: string;
    handle: string;
    profile?: string;
    harness?: string;
    credential?: string;
    displayName?: string;
    description?: string;
  }): Promise<any>;
  /** handle -> ref of every agent made with `agent()`; URLs name agents by ref. */
  refs: Record<string, string>;
  /** Raw SQL on the throwaway database, for states the API can't express. Prefer `api`. */
  sql(query: string): Promise<unknown[]>;
}

export const FAKE_PASSWORD = "shots-password-1";

export function makeSeed(
  base: string,
  databaseUrl: string,
): Omit<Seed, "cookie"> & { setCookie(c: string): void; cookie: string; close(): Promise<void> } {
  let dbHandle: Promise<{ sql: any; close(): Promise<void> }> | undefined;
  const db = () => {
    dbHandle ??= import("@open-factory/db").then((m) => m.createDb(databaseUrl));
    return dbHandle;
  };
  const self = {
    base,
    refs: {} as Record<string, string>,
    cookie: "",
    setCookie(c: string) {
      self.cookie = c;
    },
    async api(method: string, path: string, body?: unknown, allow: number[] = []) {
      const res = await fetch(base + path, {
        method,
        headers: { "content-type": "application/json", origin: base, cookie: self.cookie },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      let json: any = text;
      try {
        json = JSON.parse(text);
      } catch {}
      if (!res.ok && !allow.includes(res.status)) {
        // The body is an API error, never an env value; trimmed to keep logs short.
        throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 300)}`);
      }
      return { status: res.status, json };
    },
    credential: (o: { name: string; harness?: string; kind?: string; value?: string }) =>
      self.api("POST", "/api/credentials", {
        name: o.name,
        harness: o.harness ?? "claude",
        kind: o.kind ?? "api_key",
        value: o.value ?? "fake-credential-value-for-shots",
      }),
    profile: (o: { name: string; harness?: string; displayName?: string; description?: string }) =>
      self.api("POST", "/api/profiles", o),
    /** Creates an agent; `reportsTo` defaults to the signed-in user. */
    async agent(o: Record<string, unknown>) {
      const me = (await self.api("GET", "/api/me")).json as { ref: string };
      const json = (await self.api("POST", "/api/agents", { reportsTo: me.ref, ...o })).json;
      self.refs[json.agent.handle] = json.agent.ref;
      return json;
    },
    async sql(query: string) {
      const { sql } = await db();
      return await sql.unsafe(query);
    },
    async close() {
      if (dbHandle) await (await dbHandle).close();
    },
  };
  return self as never;
}
