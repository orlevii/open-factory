import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { MSG } from "@open-factory/shared";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { ConfigReadModel } from "../agents/config-read-model.ts";
import { AgentConfigStore } from "../agents/config-store.ts";
import { seedConfigAgent } from "../agents/testing/config-agents.ts";
import { FIELD_MSG } from "../field-messages.ts";
import { createTestDb } from "../test/helpers.ts";
import { seedTestUser } from "../test/principals.ts";
import { KeyedMutex } from "../workspace/lock.ts";
import { ProjectService } from "./project-service.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
let svc: ProjectService;
let readModel: ConfigReadModel;
const restarts: string[] = [];
let root: string;
let home: string;
/** The templates `scan()` returns: name and the projects its template.yaml lists. */
const tpls: { name: string; config?: { projects: string[] } }[] = [];
const templates = { scan: async () => tpls } as never;

beforeAll(async () => {
  t = await createTestDb();
  await seedTestUser(t.db, "or");
  home = mkdtempSync(path.join(tmpdir(), "of-proj-home-"));
  readModel = new ConfigReadModel({
    db: t.db,
    configs: new AgentConfigStore({ factoryHome: home, lock: new KeyedMutex() }),
  });
  const runtimes = { requestRestart: async (id: string) => void restarts.push(id) };
  svc = new ProjectService({ db: t.db, runtimes: runtimes as never, templates, readModel });
  root = mkdtempSync(path.join(tmpdir(), "of-proj-"));
});
afterAll(() => t.close());

const dir = (name: string) => {
  const d = path.join(root, name);
  mkdirSync(d, { recursive: true });
  return d;
};

/** An agent whose agent.yaml lists `project`. */
async function grant(handle: string, project: string, archived = false) {
  const a = await seedConfigAgent(t.db, home, {
    handle,
    yaml: `runtime: local\nprojects: [${project}]\n`,
    archived,
  });
  return a.id;
}

test("create stores the realpath of a symlinked folder", async () => {
  const real = dir("real-app");
  const link = path.join(root, "link-app");
  symlinkSync(real, link);
  const p = await svc.create({ name: "app", hostPath: link });
  expect(p).toEqual({
    name: "app",
    hostPath: realpathSync(real),
    grantedTo: [],
    archivedGrantedTo: [],
    templates: [],
  });
});

test("a missing path or a file path is a hostPath field error", async () => {
  await expect(svc.create({ name: "x", hostPath: "/x" })).rejects.toMatchObject({
    status: 400,
    code: "validation_error",
    message: FIELD_MSG.noFolder,
    extra: { fields: { hostPath: FIELD_MSG.noFolder } },
  });
  const file = path.join(root, "a-file");
  writeFileSync(file, "hi");
  await expect(svc.create({ name: "x", hostPath: file })).rejects.toMatchObject({
    message: FIELD_MSG.noFolder,
  });
  for (const bad of ["relative/dir", "~other/x"]) {
    await expect(svc.create({ name: "x", hostPath: bad })).rejects.toMatchObject({
      extra: { fields: { hostPath: MSG.hostPathStart } },
    });
  }
});

test("~/… is stored as the realpath under HOME; update with ~ to the same folder is a no-op", async () => {
  const home = dir("home");
  mkdirSync(path.join(home, "code", "tilde"), { recursive: true });
  vi.stubEnv("HOME", home);
  try {
    const p = await svc.create({ name: "tilde", hostPath: "~/code/tilde" });
    expect(p.hostPath).toBe(realpathSync(path.join(home, "code/tilde")));
    const again = await svc.update("tilde", "~/code/tilde");
    expect(again.hostPath).toBe(p.hostPath);
  } finally {
    vi.unstubAllEnvs();
  }
});

test("duplicate name is 409 project_exists; duplicate path is a hostPath field error", async () => {
  await expect(svc.create({ name: "app", hostPath: dir("other") })).rejects.toMatchObject({
    status: 409,
    code: "project_exists",
  });
  await expect(
    svc.create({ name: "second", hostPath: path.join(root, "link-app") }),
  ).rejects.toMatchObject({
    code: "validation_error",
    message: FIELD_MSG.folderInUse,
    extra: { fields: { hostPath: FIELD_MSG.folderInUse } },
  });
});

test("update re-points the folder and restarts exactly the granted active agents", async () => {
  const a = await grant("alpha", "app");
  await grant("gone", "app", true);
  restarts.length = 0;
  const moved = dir("moved");
  const p = await svc.update("app", moved);
  expect(p.hostPath).toBe(realpathSync(moved));
  expect(p.grantedTo).toEqual(["alpha"]);
  expect(p.archivedGrantedTo).toEqual(["gone"]);
  expect(restarts).toEqual([a]);
  await expect(svc.update("ghost", moved)).rejects.toMatchObject({
    status: 404,
    code: "project_not_found",
    message: "No project named ghost.",
  });
  await svc.create({ name: "web", hostPath: dir("web") });
  await expect(svc.update("web", moved)).rejects.toMatchObject({
    message: FIELD_MSG.folderInUse,
  });
});

test("remove while granted is 409 project_in_use; archived holders listed separately", async () => {
  await svc.create({ name: "held", hostPath: dir("held") });
  await grant("holder", "held", true);
  await expect(svc.remove("held")).rejects.toMatchObject({
    status: 409,
    code: "project_in_use",
    message: "Archived agents @holder still hold a grant.",
    extra: { grantedTo: [], archivedGrantedTo: ["holder"], templates: [] },
  });
  await grant("h1", "held");
  await grant("h2", "held");
  await expect(svc.remove("held")).rejects.toMatchObject({
    message:
      "Granted to @h1, @h2. Remove the grant first. Archived agents @holder still hold a grant.",
    extra: { grantedTo: ["h1", "h2"], archivedGrantedTo: ["holder"], templates: [] },
  });
});

test("a spawned agent follows its spawner's projects: never blocks by its own file, restarts with its spawner", async () => {
  await svc.create({ name: "kids", hostPath: dir("kids") });
  const boss = await grant("boss", "kids");
  const kid = await seedConfigAgent(t.db, home, { handle: "tl-ab12", reportsTo: boss });
  // A spawned agent's file naming a project grants nothing: its projects are its spawner's (spec §9).
  await seedConfigAgent(t.db, home, {
    handle: "tl-cd34",
    reportsTo: await grant("boss2", "web2"),
    yaml: "runtime: local\nprojects: [kids]\n",
  });
  await expect(svc.remove("kids")).rejects.toMatchObject({
    status: 409,
    code: "project_in_use",
    message: "Granted to @boss. Remove the grant first.",
    extra: { grantedTo: ["boss"], archivedGrantedTo: [], templates: [] },
  });
  restarts.length = 0;
  await svc.update("kids", dir("kids-moved"));
  expect(restarts.sort()).toEqual([boss, kid.id].sort());
});

test("a hand-edited agent.yaml naming a project blocks its delete; a terminated agent never does", async () => {
  await svc.create({ name: "hand", hostPath: dir("hand") });
  await seedConfigAgent(t.db, home, {
    handle: "hand-dead",
    terminated: true,
    reportsTo: await grant("hand-lead", "elsewhere"),
    yaml: "runtime: local\nprojects: [hand]\n",
  });
  await svc.remove("hand");
  await svc.create({ name: "hand", hostPath: dir("hand") });
  await grant("hand-holder", "hand");
  await expect(svc.remove("hand")).rejects.toMatchObject({
    code: "project_in_use",
    extra: { grantedTo: ["hand-holder"] },
  });
});

test("remove when unused works; unknown is 404", async () => {
  await svc.create({ name: "spare", hostPath: dir("spare") });
  await svc.remove("spare");
  expect((await svc.list()).map((p) => p.name)).not.toContain("spare");
  await expect(svc.remove("spare")).rejects.toMatchObject({ status: 404 });
});

test("list includes the templates that list the project", async () => {
  tpls.push({ name: "uses-app", config: { projects: ["app"] } });
  const list = await svc.list();
  expect(list.find((p) => p.name === "app")?.templates).toEqual(["uses-app"]);
  expect(list.find((p) => p.name === "web")?.templates).toEqual([]);
});

test("remove lists the templates that name the project", async () => {
  await svc.create({ name: "tpl-held", hostPath: dir("tpl-held") });
  await grant("tpl-holder", "tpl-held");
  tpls.push({ name: "uses-held", config: { projects: ["tpl-held"] } });
  await expect(svc.remove("tpl-held")).rejects.toMatchObject({
    code: "project_in_use",
    extra: { grantedTo: ["tpl-holder"], archivedGrantedTo: [], templates: ["uses-held"] },
  });
});

test("update with an unchanged path restarts nobody; one failed restart does not abort the rest", async () => {
  await svc.create({ name: "same", hostPath: dir("same") });
  const a = await grant("same-a", "same");
  const b = await grant("same-b", "same");
  restarts.length = 0;
  await svc.update("same", dir("same"));
  expect(restarts).toEqual([]);
  const failing = new ProjectService({
    db: t.db,
    runtimes: {
      requestRestart: async (id: string) => {
        if (id === a) throw new Error("boom");
        restarts.push(id);
      },
    } as never,
    templates,
    readModel,
  });
  const p = await failing.update("same", dir("same-moved"));
  expect(p.hostPath).toBe(realpathSync(dir("same-moved")));
  expect(restarts).toEqual([b]);
});
