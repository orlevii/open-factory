import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { schema } from "@open-factory/db";
import type { AgentSummary, PrincipalsResponse } from "@open-factory/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { makeTestApp, TEST_ORIGIN } from "../test/helpers.ts";
import { agentConfigDir } from "../workspace/paths.ts";

/**
 * Vis rows 1-4, 24 and 25: the REST lists, the principal directory and the agent pages, as the Chief of Staff's owner
 * (who sees it) and as another human (to whom it is not found). One app, one set of people.
 */
type T = Awaited<ReturnType<typeof makeTestApp>>;
let t: T;
let cookies: { owner: string; "other human": string };
let cRef: string;
let bAgentRef: string;

/** A ref no agent has: what "not found" looks like for a truly missing agent. */
const MISSING_REF = "abcd2345";

beforeAll(async () => {
  t = await makeTestApp();
  const o = await t.signUpUser({ handle: "or", name: "Or Levi" });
  const b = await t.signUpUser({ handle: "bea", name: "Bea Stone" });
  cookies = { owner: o.cookie, "other human": b.cookie };
  // C: a persistent agent of O that is a Chief of Staff.
  const c = await t.seedAgent({ handle: "or-chief-of-staff", reportsTo: o.user.id });
  await t.db.update(schema.agents).set({ chiefOfStaff: true }).where(eq(schema.agents.id, c.id));
  cRef = c.ref;
  // The owner's avatar request finds a file (an absent one is 404 for anyone).
  writeFileSync(path.join(agentConfigDir(t.factoryHome, cRef), "avatar.svg"), "<svg/>");
  const bAgent = await t.seedAgent({ handle: "bea-dev", reportsTo: b.user.id });
  bAgentRef = bAgent.ref;
});
afterAll(async () => t.close());

const as = (
  who: keyof typeof cookies,
  method: string,
  url: string,
  extra: { payload?: unknown; headers?: Record<string, string> } = {},
) =>
  t.app.inject({
    method: method as "GET",
    url,
    ...extra,
    headers: { cookie: cookies[who], origin: TEST_ORIGIN, ...extra.headers },
  } as never);

const idOfRef = async (ref: string) => {
  const [row] = await t.db
    .select({ id: schema.principals.id })
    .from(schema.principals)
    .where(eq(schema.principals.ref, ref));
  if (!row) throw new Error(`no principal ${ref}`);
  return row.id;
};

const viewers = [
  ["owner", true],
  ["other human", false],
] as const;

describe("row 1 and 25: GET /api/agents", () => {
  test.each(viewers)("%s: the Chief of Staff is listed: %s", async (who, sees) => {
    const res = await as(who, "GET", "/api/agents");
    expect(res.statusCode).toBe(200);
    const handles = (res.json() as { agents: AgentSummary[] }).agents.map((a) => a.handle);
    expect(handles.includes("or-chief-of-staff")).toBe(sees);
    expect(handles).toContain("bea-dev");
  });

  test.each(viewers)(
    "%s: an agent the Chief of Staff spawned names its manager: %s",
    async (who, sees) => {
      const child = await t.seedAgent({ handle: `c-child-${who.replace(" ", "-")}` });
      await t.db
        .update(schema.agents)
        .set({ kind: "ephemeral", reportsTo: await idOfRef(cRef) })
        .where(eq(schema.agents.id, child.id));
      const res = await as(who, "GET", "/api/agents");
      const row = (res.json() as { agents: AgentSummary[] }).agents.find(
        (a) => a.handle === child.handle,
      );
      expect(row).toBeDefined();
      expect(JSON.stringify(row).includes("or-chief-of-staff")).toBe(sees);
    },
  );

  test.each(viewers)(
    "%s: an agent the Chief of Staff terminated shows its terminator: %s",
    async (who, sees) => {
      const cId = await idOfRef(cRef);
      const victim = await t.seedAgent({ handle: `c-victim-${who.replace(" ", "-")}` });
      await t.db
        .update(schema.agents)
        .set({ kind: "ephemeral", terminatedAt: new Date(), terminatedBy: cId })
        .where(eq(schema.agents.id, victim.id));
      const res = await as(who, "GET", "/api/agents?ended=only");
      const row = (
        res.json() as { agents: (AgentSummary & { terminatedBy?: unknown })[] }
      ).agents.find((a) => a.handle === victim.handle);
      if (sees) expect(row?.terminatedBy).toMatchObject({ handle: "or-chief-of-staff" });
      else expect(row?.terminatedBy).toBeNull();
      expect(JSON.stringify(row).includes("or-chief-of-staff")).toBe(sees);
    },
  );
});

describe("row 2 and 25: GET /api/principals", () => {
  test.each(viewers)("%s: the Chief of Staff is in the directory: %s", async (who, sees) => {
    const res = await as(who, "GET", "/api/principals");
    const items = (res.json() as PrincipalsResponse).principals;
    expect(items.some((p) => p.ref === cRef)).toBe(sees);
    expect(items.some((p) => p.ref === bAgentRef)).toBe(true);
  });
});

describe("row 3 and 25: GET /api/principals?refs=", () => {
  test.each([
    ["owner", { ownerLabelOnly: false }],
    ["other human", { ownerLabelOnly: true }],
  ] as const)("%s: the Chief of Staff by ref", async (who, { ownerLabelOnly }) => {
    const res = await as(who, "GET", `/api/principals?refs=${cRef}`);
    const [item, ...rest] = (res.json() as PrincipalsResponse).principals;
    expect(rest).toEqual([]);
    if (ownerLabelOnly)
      expect(item).toEqual({
        ref: cRef,
        kind: "agent",
        private: { ownerLabel: "Or's Chief of Staff" },
      });
    else expect(item).toMatchObject({ ref: cRef, kind: "agent", handle: "or-chief-of-staff" });
  });
});

describe("row 4 and 25: every agent page and API", () => {
  const methodsOf = (m: string | string[]) => [m].flat().filter((x) => x !== "HEAD");
  /** A minimal valid request for a route: the body, query and headers its schema needs, or none. */
  function requestFor(
    method: string,
    url: string,
    ref: string,
  ): { url: string; payload?: unknown; headers?: Record<string, string> } {
    const path = url
      .replace(":ref", ref)
      .replace(":messageId", randomUUID())
      .replace(":id", randomUUID());
    if (method === "PUT" && url.endsWith("/files/file"))
      return {
        url: `${path}?path=a.txt&baseHash=none`,
        payload: "x",
        headers: { "content-type": "text/plain" },
      };
    if (method === "POST" && url.endsWith("/uploads"))
      return {
        url: path,
        payload: "x",
        headers: { "content-type": "application/octet-stream", "x-upload-name": "a.txt" },
      };
    const bodies: Record<string, object> = {
      "POST /api/agents/:ref/input": { text: "hi", clientMessageId: randomUUID() },
      "PUT /api/agents/:ref/configure": {
        files: { "AGENTS.md": { content: "# x\n", baseHash: "none" } },
      },
    };
    const body = bodies[`${method} ${url}`];
    if (method === "GET" || method === "DELETE") return { url: path };
    return { url: path, payload: body ?? {} };
  }

  const routes = () =>
    t.app.routeTable
      // The viewport is a WebSocket upgrade: it answers to the socket rows (5 and 6), not to a REST call.
      .filter((r) => r.url.startsWith("/api/agents/:ref") && r.access !== "upgrade")
      .flatMap((r) => methodsOf(r.method).map((method) => ({ method, url: r.url })));

  test("the table holds the agent pages, files and uploads routes", () => {
    const urls = routes().map((r) => r.url);
    for (const u of [
      "/api/agents/:ref",
      "/api/agents/:ref/files/list",
      "/api/agents/:ref/uploads",
      "/api/agents/:ref/uploads/:id",
      "/api/agents/:ref/usage",
      "/api/agents/:ref/avatar.svg",
    ])
      expect(urls).toContain(u);
  });

  test("another human: every route answers as for a missing ref", async () => {
    for (const { method, url } of routes()) {
      const label = `${method} ${url}`;
      const send = (ref: string) => {
        const { url: u, ...rest } = requestFor(method, url, ref);
        return as("other human", method, u, rest);
      };
      const hidden = await send(cRef);
      const missing = await send(MISSING_REF);
      expect([label, hidden.statusCode], label).toEqual([label, 404]);
      expect(hidden.json(), label).toMatchObject({ error: { code: "agent_not_found" } });
      expect([label, hidden.body]).toEqual([label, missing.body]);
    }
  });

  test("the owner: no route answers 404 for the Chief of Staff", async () => {
    for (const { method, url } of routes()) {
      const { url: u, ...rest } = requestFor(method, url, cRef);
      const res = await as("owner", method, u, rest);
      // An upload id that doesn't exist is its own 404 (upload_not_found): the agent itself must be found.
      const code =
        res.statusCode === 404 ? (res.json() as { error: { code: string } }).error.code : "";
      expect([`${method} ${url}`, code]).toEqual([
        `${method} ${url}`,
        code === "upload_not_found" ? code : "",
      ]);
    }
  });
});

describe("row 24: POST /api/inbox/read-from/:ref", () => {
  test.each([
    ["owner", 200],
    ["other human", 404],
  ] as const)("%s: the Chief of Staff's ref gives %s", async (who, status) => {
    const res = await as(who, "POST", `/api/inbox/read-from/${cRef}`, {
      payload: { upTo: new Date().toISOString() },
    });
    expect(res.statusCode).toBe(status);
    if (status === 404) {
      const missing = await as(who, "POST", `/api/inbox/read-from/${MISSING_REF}`, {
        payload: { upTo: new Date().toISOString() },
      });
      expect(res.body).toBe(missing.body);
    }
  });
});
