import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { schema } from "@open-factory/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { ConfigReadModel } from "../agents/config-read-model.ts";
import { AgentConfigStore } from "../agents/config-store.ts";
import { seedConfigAgent } from "../agents/testing/config-agents.ts";
import { Vault } from "../crypto/vault.ts";
import { createTestDb } from "../test/helpers.ts";
import { seedTestUser } from "../test/principals.ts";
import { KeyedMutex } from "../workspace/lock.ts";
import { SecretService } from "./secret-service.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
let home: string;
let readModel: ConfigReadModel;
let svc: SecretService;
const vault = new Vault("t".repeat(40));
const restarts: string[] = [];
const VALUE = "ghp_SUPER-SECRET-VALUE-123";

beforeAll(async () => {
  t = await createTestDb();
  await seedTestUser(t.db, "or");
  home = mkdtempSync(path.join(tmpdir(), "secrets-"));
  readModel = new ConfigReadModel({
    db: t.db,
    configs: new AgentConfigStore({ factoryHome: home, lock: new KeyedMutex() }),
  });
  const runtimes = { requestRestart: async (id: string) => void restarts.push(id) };
  svc = new SecretService({ db: t.db, vault, readModel, runtimes: runtimes as never });
});
afterAll(() => t.close());

const agent = (
  handle: string,
  o: { secrets?: string[]; archived?: boolean; reportsTo?: string } = {},
) =>
  seedConfigAgent(t.db, home, {
    handle,
    yaml: `runtime: local\nsecrets: [${(o.secrets ?? []).join(", ")}]\n`,
    ...(o.archived ? { archived: true } : {}),
    ...(o.reportsTo ? { reportsTo: o.reportsTo } : {}),
  });

async function rowOf(name: string) {
  const [row] = await t.db.select().from(schema.secrets).where(eq(schema.secrets.name, name));
  if (!row) throw new Error(`no secret ${name}`);
  return row;
}

test("put creates, then updates in place (same id, new updatedAt); bytes never hold the value", async () => {
  const first = await svc.put("GH_TOKEN", VALUE);
  expect(first).toMatchObject({ name: "GH_TOKEN", usedBy: [], archivedUsedBy: [] });
  const r1 = await rowOf("GH_TOKEN");
  expect(r1.valueEnc.includes(Buffer.from(VALUE))).toBe(false);
  expect(vault.open(r1.valueEnc, `secrets:${r1.id}`)).toBe(VALUE);
  await new Promise((r) => setTimeout(r, 15));
  const second = await svc.put("GH_TOKEN", "new-value-456");
  const r2 = await rowOf("GH_TOKEN");
  expect(r2.id).toBe(r1.id);
  expect(vault.open(r2.valueEnc, `secrets:${r2.id}`)).toBe("new-value-456");
  expect(second.updatedAt).not.toBe(first.updatedAt);
  expect(JSON.stringify([first, second, await svc.list()])).not.toContain(VALUE);
  expect(JSON.stringify(await svc.list())).not.toContain("new-value-456");
});

test("usedBy comes from agent.yaml; an archived user is listed marked archived; put and remove restart only live users", async () => {
  const a = await agent("alpha", { secrets: ["GH_TOKEN"] });
  const b = await agent("beta", { secrets: ["GH_TOKEN", "OTHER"] });
  await agent("old", { secrets: ["GH_TOKEN"], archived: true });
  await agent("none", { secrets: ["OTHER"] });
  expect((await svc.list()).find((s) => s.name === "GH_TOKEN")).toMatchObject({
    usedBy: ["alpha", "beta"],
    archivedUsedBy: ["old"],
  });

  restarts.length = 0;
  const put = await svc.put("GH_TOKEN", "v3");
  expect(put).toMatchObject({ usedBy: ["alpha", "beta"], archivedUsedBy: ["old"] });
  expect(restarts.sort()).toEqual([a.id, b.id].sort());

  restarts.length = 0;
  await svc.remove("GH_TOKEN");
  expect(restarts.sort()).toEqual([a.id, b.id].sort());
  expect((await svc.list()).map((s) => s.name)).not.toContain("GH_TOKEN");
});

test("a spawned agent is a user by its own agent.yaml; a terminated one never is", async () => {
  const lead = await agent("sp-lead", { secrets: ["KID_TOKEN"] });
  const kid = await agent("sp-kid", { secrets: ["KID_TOKEN"], reportsTo: lead.id });
  await agent("sp-other", { reportsTo: lead.id });
  const dead = await seedConfigAgent(t.db, home, {
    handle: "sp-dead",
    reportsTo: lead.id,
    terminated: true,
    yaml: "runtime: local\nsecrets: [KID_TOKEN]\n",
  });
  restarts.length = 0;
  const put = await svc.put("KID_TOKEN", VALUE);
  expect(put.usedBy).toEqual(["sp-kid", "sp-lead"]);
  expect(restarts.sort()).toEqual([kid.id, lead.id].sort());
  expect(restarts).not.toContain(dead.id);
});

test("remove of a missing secret is a 404", async () => {
  await expect(svc.remove("NOPE")).rejects.toMatchObject({
    status: 404,
    code: "secret_not_found",
    message: "No secret named NOPE.",
  });
});

test("one failed restart does not abort the others or the write, and is logged by handle only", async () => {
  const a = await agent("sec-fail-a", { secrets: ["FAILS"] });
  const b = await agent("sec-fail-b", { secrets: ["FAILS"] });
  const seen: string[] = [];
  const warns: { obj: object; msg: string }[] = [];
  const failing = new SecretService({
    db: t.db,
    vault,
    readModel,
    log: { warn: (obj, msg) => void warns.push({ obj, msg }) },
    runtimes: {
      requestRestart: async (id: string) => {
        seen.push(id);
        if (id === a.id) throw new Error("boom");
      },
    } as never,
  });
  const out = await failing.put("FAILS", VALUE);
  expect(out.name).toBe("FAILS");
  expect(seen.sort()).toEqual([a.id, b.id].sort());
  const row = await rowOf("FAILS");
  expect(vault.open(row.valueEnc, `secrets:${row.id}`)).toBe(VALUE);
  expect(warns).toHaveLength(1);
  expect(warns[0]?.obj).toEqual({ handle: "sec-fail-a" });
  expect(JSON.stringify(warns)).not.toContain("boom");
  await failing.remove("FAILS");
});
