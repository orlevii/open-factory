import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { schema } from "@open-factory/db";
import { refOf } from "@open-factory/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, test } from "vitest";
import { parse } from "yaml";
import { chiefHandle, chiefOfStaffId } from "../chief-of-staff/chief-of-staff-service.ts";
import { welcomeText } from "../chief-of-staff/welcome.ts";
import { FakeDockerClient } from "../runtime/docker/testing/fake-docker.ts";
import { makeTestApp } from "../test/helpers.ts";
import { agentConfigDir } from "../workspace/paths.ts";

type T = Awaited<ReturnType<typeof makeTestApp>>;
let t: T | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

/** An app with a Docker that answers (or not) and one credential named "work". */
async function setup(o: { docker?: boolean; allowLocal?: boolean } = {}) {
  const docker = new FakeDockerClient();
  if (o.docker === false) docker.down = new Error("Cannot connect to the Docker daemon");
  t = await makeTestApp({
    docker,
    env: { FACTORY_ALLOW_LOCAL_RUNTIME: String(o.allowLocal ?? true) },
  });
  const credId = randomUUID();
  await t.db.insert(schema.credentials).values({
    id: credId,
    name: "work",
    harness: "claude",
    kind: "oauth_token",
    valueEnc: t.app.vault.seal("tok", `credentials:${credId}`),
  });
  return t;
}

const start = (app: T, cookie: string, body: Record<string, unknown> = {}) =>
  app.app.inject({
    method: "POST",
    url: "/api/me/chief-of-staff",
    headers: { cookie },
    payload: { displayName: "Chief of Staff", credential: "work", ...body },
  });

const chiefRows = (app: T) =>
  app.db.select().from(schema.agents).where(eq(schema.agents.chiefOfStaff, true));

describe("create", () => {
  test("creates one Chief of Staff reporting to the signed-in human, with the id derived from their user id", async () => {
    const app = await setup();
    const or = await app.signUpUser({ handle: "or" });
    const ana = await app.signUpUser({ handle: "ana" });
    const res = await start(app, or.cookie);
    expect(res.statusCode).toBe(201);
    const { agent } = res.json();
    expect(agent).toMatchObject({
      handle: "or-chief-of-staff",
      displayName: "Chief of Staff",
      chiefOfStaff: true,
      kind: "persistent",
      runtime: "docker",
      reportsTo: { kind: "human", handle: "or", ref: or.user.ref },
    });
    // The face is known before creation, and it is the same for the same human.
    expect(agent.ref).toBe(refOf(chiefOfStaffId(or.user.id)));
    const [row] = await chiefRows(app);
    expect(row).toMatchObject({ id: chiefOfStaffId(or.user.id), reportsTo: or.user.id });
    // Its config is built in: the runtime chosen at create, no kits, no profile.
    const yaml = parse(
      readFileSync(path.join(agentConfigDir(app.factoryHome, agent.ref), "agent.yaml"), "utf8"),
    );
    expect(yaml).toMatchObject({ credential: "work", runtime: "docker", kits: [] });
    // Onboarding is done for the owner who started it, and for nobody else.
    const onboarding = async (id: string) =>
      (await app.db.select().from(schema.users).where(eq(schema.users.id, id)))[0]?.onboarding;
    expect(await onboarding(or.user.id)).toBe("done");
    expect(await onboarding(ana.user.id)).toBe("pending");
    // The other human gets their own, never the first one's.
    const other = (await start(app, ana.cookie)).json().agent;
    expect(other).toMatchObject({ handle: "ana-chief-of-staff", reportsTo: { handle: "ana" } });
    expect(other.ref).not.toBe(agent.ref);
  });

  test("a second create is 409 chief_of_staff_exists", async () => {
    const app = await setup();
    const { cookie } = await app.signUpUser({ handle: "or" });
    expect((await start(app, cookie)).statusCode).toBe(201);
    const again = await start(app, cookie, { displayName: "Another name" });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe("chief_of_staff_exists");
    expect(await chiefRows(app)).toHaveLength(1);
  });

  test("two creates at once leave exactly one Chief of Staff; the other is 409 chief_of_staff_exists", async () => {
    const app = await setup();
    const { cookie } = await app.signUpUser({ handle: "or" });
    // Two tabs press Start together, with different names so the handle can't be what refuses the second.
    const [a, b] = await Promise.all([
      start(app, cookie, { displayName: "Alpha" }),
      start(app, cookie, { displayName: "Beta" }),
    ]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 409]);
    const loser = a.statusCode === 409 ? a : b;
    expect(loser.json().error.code).toBe("chief_of_staff_exists");
    expect(await chiefRows(app)).toHaveLength(1);
    const principals = await app.db.select().from(schema.principals);
    expect(principals.filter((p) => p.handle.startsWith("or-"))).toHaveLength(1);
  });

  test("a principal already holding the derived id (another process won the race) is 409 chief_of_staff_exists, not a 500", async () => {
    const app = await setup();
    const { cookie, user } = await app.signUpUser({ handle: "or" });
    const id = chiefOfStaffId(user.id);
    // What a second process's uncommitted-then-committed create leaves visible to this one's insert.
    await app.db
      .insert(schema.principals)
      .values({ id, kind: "agent", handle: "someone-else", ref: refOf(id) });
    const res = await start(app, cookie);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("chief_of_staff_exists");
  });

  test("a failed create leaves no Chief of Staff and onboarding pending", async () => {
    const app = await setup();
    const { cookie, user } = await app.signUpUser({ handle: "or" });
    const res = await start(app, cookie, { credential: "no-such-credential" });
    expect(res.statusCode).toBe(400);
    expect(await chiefRows(app)).toHaveLength(0);
    const [u] = await app.db.select().from(schema.users).where(eq(schema.users.id, user.id));
    expect(u?.onboarding).toBe("pending");
    // The same human can try again.
    expect((await start(app, cookie)).statusCode).toBe(201);
  });

  test("a signed-out create is 401", async () => {
    const app = await setup();
    const res = await app.app.inject({
      method: "POST",
      url: "/api/me/chief-of-staff",
      payload: { displayName: "Chief of Staff", credential: "work" },
    });
    expect(res.statusCode).toBe(401);
    expect(await chiefRows(app)).toHaveLength(0);
  });
});

describe("the runtime", () => {
  test("Docker down and Local off is 409 with nothing created", async () => {
    const app = await setup({ docker: false, allowLocal: false });
    const { cookie } = await app.signUpUser({ handle: "or" });
    const res = await start(app, cookie);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe(
      "Docker isn't available on this server and local runtimes are turned off.",
    );
    expect(await chiefRows(app)).toHaveLength(0);
  });

  test("Docker down and Local allowed needs the risk acknowledgement, then creates on Local", async () => {
    const app = await setup({ docker: false, allowLocal: true });
    const { cookie } = await app.signUpUser({ handle: "or" });
    const refused = await start(app, cookie);
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error.fields).toHaveProperty("acknowledgedRisk");
    expect(await chiefRows(app)).toHaveLength(0);
    const ok = await start(app, cookie, { acknowledgedRisk: "accepted" });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().agent.runtime).toBe("local");
  });

  test("Docker up creates on Docker without any acknowledgement, even with Local allowed", async () => {
    const app = await setup({ docker: true, allowLocal: true });
    const { cookie } = await app.signUpUser({ handle: "or" });
    const ok = await start(app, cookie);
    expect(ok.statusCode).toBe(201);
    expect(ok.json().agent.runtime).toBe("docker");
  });
});

describe("chiefHandle", () => {
  test.each([
    ["or", "Chief of Staff", [], "or-chief-of-staff"],
    ["or", "幕僚长", [], "or-chief-of-staff"],
    ["or", "Max!", [], "or-max"],
    ["or", "Chief of Staff", ["or-chief-of-staff"], "or-chief-of-staff-2"],
    ["or", "Chief of Staff", ["or-chief-of-staff", "or-chief-of-staff-2"], "or-chief-of-staff-3"],
    [
      "or",
      "A very long display name that goes on and on",
      ["or-a-very-long-display-name-that-goes-on"],
      "or-a-very-long-display-name-that-goes-2",
    ],
  ])("%s + %j with %j taken is %s", async (owner, name, taken, want) => {
    const got = await chiefHandle(owner, name, async (h) => taken.includes(h));
    expect(got).toBe(want);
    expect(got.length).toBeLessThanOrEqual(40);
  });
});

describe("the welcome", () => {
  const welcomeTo = async (app: T, userId: string) =>
    (await app.db.select().from(schema.messages).where(eq(schema.messages.toId, userId)))[0];

  test("the first human's welcome is the first-human text, from the Chief of Staff, already delivered", async () => {
    const app = await setup();
    const or = await app.signUpUser({ handle: "or" });
    const { agent } = (await start(app, or.cookie)).json();
    const row = await welcomeTo(app, or.user.id);
    expect(row).toMatchObject({
      kind: "message",
      fromId: chiefOfStaffId(or.user.id),
      toId: or.user.id,
      recipientIds: [or.user.id],
      state: "delivered",
    });
    expect(row?.body).toBe(welcomeText({ otherAgents: [] }));
    expect(agent.chiefOfStaff).toBe(true);
  });

  test("the welcome counts agents visible to the owner, excluding other people's Chiefs of Staff", async () => {
    const app = await setup();
    const ana = await app.signUpUser({ handle: "ana" });
    const or = await app.signUpUser({ handle: "or" });
    await start(app, ana.cookie); // another person's Chief of Staff: never counted
    const cto = await app.seedAgent({ handle: "cto" });
    const dev = await app.seedAgent({ handle: "dev" });
    const qa = await app.seedAgent({ handle: "qa" });
    const gone = await app.seedAgent({ handle: "gone" });
    await app.db
      .update(schema.agents)
      .set({ archivedAt: new Date() })
      .where(eq(schema.agents.id, gone.id)); // archived: not here
    expect((await start(app, or.cookie)).statusCode).toBe(201);
    const row = await welcomeTo(app, or.user.id);
    expect(row?.body).toBe(
      welcomeText({
        otherAgents: [
          { handle: "cto", ref: cto.ref },
          { handle: "dev", ref: dev.ref },
          { handle: "qa", ref: qa.ref },
        ],
      }),
    );
    expect(row?.body).toContain("There are 3 agents here already");
    expect(row?.body).not.toContain("ana-chief-of-staff");
  });

  test("a failed create writes no welcome", async () => {
    const app = await setup();
    const or = await app.signUpUser({ handle: "or" });
    expect((await start(app, or.cookie, { credential: "no-such-credential" })).statusCode).toBe(
      400,
    );
    expect(await welcomeTo(app, or.user.id)).toBeUndefined();
  });
});

describe("the locks over REST", () => {
  test("its owner can't archive it, re-manage it or put anyone under it; a rename works", async () => {
    const app = await setup();
    const { cookie, user } = await app.signUpUser({ handle: "or" });
    const ana = await app.signUpUser({ handle: "ana" });
    const { agent } = (await start(app, cookie)).json();
    const as = (
      method: "POST" | "PUT",
      url: string,
      payload: Record<string, unknown>,
      c = cookie,
    ) => app.app.inject({ method, url, headers: { cookie: c }, payload });

    const archive = await as("POST", `/api/agents/${agent.ref}/archive`, {});
    expect(archive.statusCode).toBe(409);
    expect(archive.json().error.message).toBe("A Chief of Staff can't be archived.");

    const version = async () =>
      (
        await app.app.inject({
          method: "GET",
          url: `/api/agents/${agent.ref}/config`,
          headers: { cookie },
        })
      ).json().identity.version as string;
    const move = await as("PUT", `/api/agents/${agent.ref}/configure`, {
      identity: { reportsTo: ana.user.ref, version: await version() },
    });
    expect(move.statusCode).toBe(400);
    expect(move.json().error.message).toBe("A Chief of Staff always reports to its owner.");

    const handle = await as("PUT", `/api/agents/${agent.ref}/configure`, {
      identity: { handle: "renamed-chief", reportsTo: user.ref, version: await version() },
    });
    expect(handle.statusCode).toBe(400);
    expect(handle.json().error.message).toBe("A Chief of Staff's handle is built in.");

    const under = await as("POST", "/api/agents", {
      handle: "under-chief",
      harness: "claude",
      credential: "work",
      runtime: "docker",
      reportsTo: agent.ref,
    });
    expect(under.statusCode).toBe(400);
    expect(under.json().error.message).toBe("A Chief of Staff manages no agents.");

    const rename = await as("PUT", `/api/agents/${agent.ref}/configure`, {
      identity: { displayName: "Max", reportsTo: user.ref, version: await version() },
    });
    expect(rename.statusCode).toBe(200);

    const [row] = await chiefRows(app);
    expect(row).toMatchObject({ displayName: "Max", archivedAt: null, reportsTo: user.id });
    const names = await app.db.select().from(schema.agents);
    expect(names).toHaveLength(1);
  });
});
