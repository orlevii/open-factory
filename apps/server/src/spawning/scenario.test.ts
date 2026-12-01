import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { schema } from "@open-factory/db";
import { eq } from "drizzle-orm";
import { afterEach, expect, test } from "vitest";
import { ev, FakeDriver, type FakeProcess } from "../agents/testing/fake-driver.ts";
import { callTool, mcpCall } from "../mcp/testing/mcp-client.ts";
import { agentRefOf, agentRowOf, makeTestApp, runtimeOf } from "../test/helpers.ts";
import { seedTestUser } from "../test/principals.ts";
import { agentConfigDir, agentWorkdir } from "../workspace/paths.ts";

let t: Awaited<ReturnType<typeof makeTestApp>> | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

/** An envelope sender is a mention; the scenario reads its handle. */
const handleOf = (from: string) => from.replace(/^<@[0-9a-z]{8}\|(.+)>$/, "@$1");
const writeProfile = (home: string, name: string, extraYaml = "") => {
  const d = path.join(home, "profiles", name);
  mkdirSync(d, { recursive: true });
  writeFileSync(
    path.join(d, "profile.yaml"),
    `description: The ${name}.\nharness: claude\nruntime: local\n${extraYaml}`,
  );
  writeFileSync(path.join(d, "AGENTS.md"), `# ${name}\n`);
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf8" },
  );

test("S7 scenario: a lead spawns a pair, they collaborate, it terminates them and spawns a developer", async () => {
  const driver = new FakeDriver();
  t = await makeTestApp({
    harnesses: { claude: { driver } },
    // A debounce of 0: member updates go out at once, without waiting on a clock.
    factorySettings: { memberUpdateDebounceSeconds: 0 },
  });
  const h = t;
  await seedTestUser(h.db, "or");
  const url = `http://127.0.0.1:${h.app.agentListener.port}`;

  // The project is a real git repo with one commit.
  const repo = realpathSync(mkdtempSync(path.join(tmpdir(), "of-scn-")));
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(path.join(repo, "README.md"), "# app\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");
  await h.app.projects.create({ name: "app", hostPath: repo });

  for (const n of ["lead", "tech-lead", "proxy-reviewer", "developer"])
    writeProfile(h.factoryHome, n);
  await h.app.profiles.scan();
  const credentialId = randomUUID();
  await h.db.insert(schema.credentials).values({
    id: credentialId,
    name: "scn-cred",
    harness: "claude",
    kind: "oauth_token",
    valueEnc: h.app.vault.seal("test-token", `credentials:${credentialId}`),
  });
  await h.app.agents.create(
    {
      profile: "lead",
      handle: "lead",
      displayName: "Lead",
      description: "",
      reportsTo: "or",
      credential: "scn-cred",
      projects: ["app"],
      maySpawn: ["tech-lead", "proxy-reviewer", "developer"],
    },
    { kind: "human", ref: "k7x2m9qd", handle: "or" },
  );
  const lead = await agentRowOf(h.app, "lead");
  if (!lead) throw new Error("no lead");

  const procOf = (handle: string) => {
    const p = driver.startsOf(handle).at(-1);
    if (!p) throw new Error(`${handle} not started`);
    return p;
  };
  const tokenOf = (handle: string) => procOf(handle).spec.env.OPEN_FACTORY_AGENT_TOKEN as string;
  const settle = async (handle: string) => void (await (await runtimeOf(h.app, handle))?.settled());
  const call = async (handle: string, name: string, args: object) => {
    const r = await callTool(url, tokenOf(handle), name, args);
    return { isError: r.isError ?? false, out: JSON.parse(r.content[0]?.text ?? "null") };
  };
  /** The agent's part: opens its turn, says `text`; `endTurn` closes it. */
  const open = (p: FakeProcess, sessionId: string) => p.emit(ev.session(sessionId), ev.turn());
  const close = async (handle: string, p: FakeProcess, text?: string) => {
    if (text) p.emit(ev.text(text));
    p.emit(ev.usage(), ev.end());
    await settle(handle);
  };
  /** A batch the factory wrote starts a turn when the process says so, and the turn ends. */
  const turn = async (handle: string, p: FakeProcess, text?: string) => {
    p.emit(ev.turn());
    await close(handle, p, text);
  };
  const batches = async (handle: string) => {
    const row = await agentRowOf(h.app, handle);
    return (await h.app.store.after(row?.id ?? "", 0, 1000)).flatMap((e) =>
      e.event.type === "message_in" ? [e.event.messages] : [],
    );
  };
  const rows = async (handle: string, kind: string) => {
    const row = await agentRowOf(h.app, handle);
    return h.db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.toId, row?.id ?? ""))
      .then((r) => r.filter((m) => m.kind === kind));
  };

  // 1. The human starts the lead; it spawns the pair and names each in the other's brief.
  const { cookie } = await h.signUpUser();
  const sent = await h.app.inject({
    method: "POST",
    url: "/api/messages",
    headers: { cookie },
    payload: { to: [await agentRefOf(h.app, "lead")], body: "start" },
  });
  expect(sent.statusCode).toBeLessThan(300);
  const leadProc = procOf("lead");
  open(leadProc, "sess-lead");

  const tl = await call("lead", "spawn_agent", {
    profile: "tech-lead",
    suffix: "t1",
    description: "Plans the work",
    prompt: "Plan the change and agree it with @proxy-reviewer-r1.",
  });
  const rv = await call("lead", "spawn_agent", {
    profile: "proxy-reviewer",
    suffix: "r1",
    description: "Reviews the plan",
    prompt: "Review @tech-lead-t1's plan.",
  });
  expect(tl).toMatchObject({
    isError: false,
    out: { handle: expect.stringMatching(/^tech-lead-t1-/) },
  });
  expect(rv).toMatchObject({
    isError: false,
    out: { handle: expect.stringMatching(/^proxy-reviewer-r1-/) },
  });
  // Spawned handles end in a random suffix: the scenario uses the returned ones.
  const TL: string = tl.out.handle;
  const RV: string = rv.out.handle;
  // The first child hears (held) of the second joining; the second finds the first already there.
  const joined = async (handle: string, about: string) => {
    const subject = await agentRowOf(h.app, about);
    return (await rows(handle, "peer_joined")).filter((m) => m.subjectAgentId === subject?.id);
  };
  expect(await joined(TL, RV)).toHaveLength(1);
  expect(await joined(RV, TL)).toHaveLength(0);
  await close("lead", leadProc, "Spawned the pair.");

  // 2. The tech lead (woken by its brief) messages the reviewer, who wakes and replies; the plan lands in the repo.
  await settle(TL);
  await settle(RV);
  const tlProc = procOf(TL);
  const rvProc = procOf(RV);
  expect(tlProc.sent.flat().some((m) => m.kind === "message" && handleOf(m.from) === "@lead")).toBe(
    true,
  );
  open(tlProc, "sess-tl");
  open(rvProc, "sess-rv");
  const ask = await call(TL, "send_message", {
    to: [RV],
    body: "Is plan.md the right scope?",
  });
  expect(ask.isError).toBe(false);
  await close(RV, rvProc); // the message waits for the turn boundary, then wakes it
  expect(
    rvProc.sent.flat().some((m) => m.kind === "message" && handleOf(m.from) === `@${TL}`),
  ).toBe(true);
  open(rvProc, "sess-rv");
  const reply = await call(RV, "send_message", {
    to: [TL],
    body: "Yes, ship it.",
  });
  expect(reply.isError).toBe(false);
  await close(RV, rvProc, "Approved the plan.");

  writeFileSync(path.join(repo, "plan.md"), "# Plan\n");
  await close(TL, tlProc, "Plan written to plan.md");
  expect(
    tlProc.sent.flat().some((m) => m.kind === "message" && handleOf(m.from) === `@${RV}`),
  ).toBe(true);

  // 3. The lead's next batches carry member updates from both children. The reviewer's came first and opened a turn;
  // the tech lead's was held until that turn ended.
  await settle("lead");
  await turn("lead", leadProc, "Reviewer is happy.");
  await turn("lead", leadProc, "Plan is in.");
  const updates = (await batches("lead"))
    .flat()
    .filter((m) => m.kind === "member_update")
    .map((m) => handleOf(m.from));
  expect(updates).toContain(`@${TL}`);
  expect(updates).toContain(`@${RV}`);

  // 4. The lead terminates both and spawns the developer.
  leadProc.emit(ev.turn());
  for (const handle of [TL, RV]) {
    expect(await call("lead", "terminate_agent", { target: handle })).toMatchObject({
      isError: false,
      out: { handle, status: "terminated" },
    });
    const row = await agentRowOf(h.app, handle);
    expect(row?.terminatedAt).toBeInstanceOf(Date);
    // Local: no container to remove.
    expect(
      readFileSync(path.join(agentConfigDir(h.factoryHome, row?.ref ?? ""), "agent.yaml"), "utf8"),
    ).toContain("harness: claude\nruntime: local");
    await settle(handle);
    expect(procOf(handle).stopped).toBe(true);
  }
  const dev = await call("lead", "spawn_agent", {
    profile: "developer",
    suffix: "d1",
    description: "Implements the plan",
    prompt: "Implement plan.md",
  });
  expect(dev).toMatchObject({
    isError: false,
    out: { handle: expect.stringMatching(/^developer-d1-/) },
  });
  const DEV: string = dev.out.handle;
  await close("lead", leadProc);

  // 5. The developer works on its own worktree of the repo (the test stands in for its Bash tool).
  await settle(DEV);
  const devProc = procOf(DEV);
  expect(
    devProc.sent
      .flat()
      .some((m) => handleOf(m.from) === "@lead" && m.body.includes("Implement plan.md")),
  ).toBe(true);
  open(devProc, "sess-dev");
  const wt = path.join(repo, ".worktrees", `${DEV}-impl`);
  git(repo, "worktree", "add", wt, "-b", "impl");
  writeFileSync(path.join(wt, "feature.txt"), "done\n");
  git(wt, "add", "-A");
  git(wt, "commit", "-q", "-m", "implement plan");
  await close(DEV, devProc, "Committed on impl");
  await settle("lead");
  await turn("lead", leadProc); // the developer's update opened a turn

  // 6. The result is in git, the lead heard from all three, and its own terminations left no peer_left behind.
  expect(existsSync(path.join(wt, "feature.txt"))).toBe(true);
  expect(git(repo, "log", "impl", "--oneline")).toContain("implement plan");
  await settle("lead");
  const heard = new Set(
    (await batches("lead"))
      .flat()
      .filter((m) => m.kind === "member_update")
      .map((m) => handleOf(m.from)),
  );
  expect([...heard].sort()).toEqual([`@${DEV}`, `@${RV}`, `@${TL}`]);
  expect(await rows("lead", "peer_left")).toEqual([]);
  expect((await batches("lead")).flat().filter((m) => m.kind === "peer_left")).toEqual([]);

  const peers = await call(DEV, "list_peers", {});
  expect(
    peers.out.peers
      .filter((p: { kind: string }) => p.kind === "agent")
      .map((p: { handle: string; relation: string }) => [p.handle, p.relation]),
  ).toEqual([["@lead", "manager"]]);
});

test("spawn grants kit and default secrets and lists the profile's kits: the child has them, the spawner none", async () => {
  const driver = new FakeDriver();
  t = await makeTestApp({ harnesses: { claude: { driver } } });
  const h = t;
  await seedTestUser(h.db, "or");
  const url = `http://127.0.0.1:${h.app.agentListener.port}`;
  const FIGMA = "fake-figma-bot-value";
  const secretId = randomUUID();
  await h.db.insert(schema.secrets).values({
    id: secretId,
    key: "figma-bot-token",
    displayName: "Figma bot",
    valueEnc: h.app.vault.seal(FIGMA, `secrets:${secretId}`),
  });
  writeProfile(h.factoryHome, "cto");
  const other = randomUUID();
  await h.db.insert(schema.secrets).values({
    id: other,
    key: "kit-key",
    displayName: "Kit key",
    valueEnc: h.app.vault.seal("kit-value", `secrets:${other}`),
  });
  const kitDir = path.join(h.factoryHome, "kits", "design");
  mkdirSync(kitDir, { recursive: true });
  writeFileSync(
    path.join(kitDir, "kit.yaml"),
    "description: Design.\nsecrets:\n  KIT_TOKEN: kit-key\n",
  );
  mkdirSync(path.join(kitDir, "skills", "figma"), { recursive: true });
  writeFileSync(
    path.join(kitDir, "skills", "figma", "SKILL.md"),
    "---\nname: figma\ndescription: Figma.\n---\n",
  );
  writeProfile(
    h.factoryHome,
    "designer",
    "kits: [design]\nsecrets:\n  FIGMA_TOKEN: figma-bot-token\n",
  );
  await h.app.profiles.scan();
  const credentialId = randomUUID();
  await h.db.insert(schema.credentials).values({
    id: credentialId,
    name: "fig-cred",
    harness: "claude",
    kind: "oauth_token",
    valueEnc: h.app.vault.seal("test-token", `credentials:${credentialId}`),
  });
  await h.app.agents.create(
    {
      profile: "cto",
      handle: "cto",
      displayName: "CTO",
      description: "",
      reportsTo: "or",
      credential: "fig-cred",
      projects: [],
      maySpawn: ["designer"],
    },
    { kind: "human", ref: "k7x2m9qd", handle: "or" },
  );
  const { cookie } = await h.signUpUser();
  await h.app.inject({
    method: "POST",
    url: "/api/messages",
    headers: { cookie },
    payload: { to: [await agentRefOf(h.app, "cto")], body: "start" },
  });
  const ctoProc = driver.startsOf("cto").at(-1);
  if (!ctoProc) throw new Error("cto not started");
  const listed = await mcpCall(
    url,
    ctoProc.spec.env.OPEN_FACTORY_AGENT_TOKEN as string,
    "tools/list",
    {},
  );
  const spawnTool = (listed.json.result.tools as { name: string; description: string }[]).find(
    (x) => x.name === "spawn_agent",
  );
  expect(spawnTool?.description).toContain("- designer: The designer. Skills: figma. Kits: design");
  expect(spawnTool?.description).not.toContain("KIT_TOKEN");
  const r = await callTool(
    url,
    ctoProc.spec.env.OPEN_FACTORY_AGENT_TOKEN as string,
    "spawn_agent",
    {
      profile: "designer",
      suffix: "d1",
      description: "Designs",
      prompt: "Design it",
    },
  );
  const out = JSON.parse(r.content[0]?.text ?? "null");
  expect(r.isError ?? false).toBe(false);
  await (await runtimeOf(h.app, out.handle))?.settled();
  const child = driver.startsOf(out.handle).at(-1);
  if (!child) throw new Error("child not started");
  expect(child.spec.env.FIGMA_TOKEN).toBe(FIGMA);
  expect(child.spec.env.KIT_TOKEN).toBe("kit-value");
  expect(ctoProc.spec.env.FIGMA_TOKEN).toBeUndefined();
  expect(ctoProc.spec.env.KIT_TOKEN).toBeUndefined();
});

// ---------- kits (T-4 PR 4 done-whens 3 and 4): the real KitIndex, resolver, spawn service and start ----------

const writeKit = (home: string, name: string, yaml: string) => {
  const d = path.join(home, "kits", name);
  mkdirSync(d, { recursive: true });
  writeFileSync(path.join(d, "kit.yaml"), yaml);
};
const seedSecret = async (h: NonNullable<typeof t>, key: string, value: string) => {
  const id = randomUUID();
  await h.db.insert(schema.secrets).values({
    id,
    key,
    displayName: key,
    valueEnc: h.app.vault.seal(value, `secrets:${id}`),
  });
};
/** A CTO that may spawn `designer`, started by a human message; the test spawns through its MCP token. */
const startCto = async (h: NonNullable<typeof t>, driver: FakeDriver, projects: string[]) => {
  await h.app.profiles.scan();
  const credentialId = randomUUID();
  await h.db.insert(schema.credentials).values({
    id: credentialId,
    name: "cto-cred",
    harness: "claude",
    kind: "oauth_token",
    valueEnc: h.app.vault.seal("test-token", `credentials:${credentialId}`),
  });
  await h.app.agents.create(
    {
      profile: "cto",
      handle: "cto",
      displayName: "CTO",
      description: "",
      reportsTo: "or",
      credential: "cto-cred",
      projects,
      maySpawn: ["designer"],
    },
    { kind: "human", ref: "k7x2m9qd", handle: "or" },
  );
  const { cookie } = await h.signUpUser();
  await h.app.inject({
    method: "POST",
    url: "/api/messages",
    headers: { cookie },
    payload: { to: [await agentRefOf(h.app, "cto")], body: "start" },
  });
  const cto = driver.startsOf("cto").at(-1);
  if (!cto) throw new Error("cto not started");
  return cto;
};
const spawnDesigner = async (h: NonNullable<typeof t>, driver: FakeDriver, cto: FakeProcess) => {
  const r = await callTool(
    `http://127.0.0.1:${h.app.agentListener.port}`,
    cto.spec.env.OPEN_FACTORY_AGENT_TOKEN as string,
    "spawn_agent",
    { profile: "designer", suffix: "d1", description: "Designs", prompt: "Design it" },
  );
  expect(r.isError ?? false).toBe(false);
  const out = JSON.parse(r.content[0]?.text ?? "null") as { handle: string; note?: string };
  await (await runtimeOf(h.app, out.handle))?.settled();
  const child = driver.startsOf(out.handle).at(-1);
  if (!child) throw new Error("child not started");
  return { out, child };
};

test("designer gets FIGMA_TOKEN: the kit design maps it, the CTO has none in its chain; a default kit secret reaches both", async () => {
  const driver = new FakeDriver();
  t = await makeTestApp({ harnesses: { claude: { driver } } });
  const h = t;
  await seedTestUser(h.db, "or");
  const FIGMA = "fake-figma-kit-value-d3w";
  const EVERYONE = "fake-default-kit-value-e5r";
  await seedSecret(h, "figma-bot-token", FIGMA);
  await seedSecret(h, "everyone-key", EVERYONE);
  writeKit(
    h.factoryHome,
    "default",
    "description: Every agent.\nsecrets:\n  EVERYONE_TOKEN: everyone-key\n",
  );
  writeKit(
    h.factoryHome,
    "design",
    "description: Design.\nsecrets:\n  FIGMA_TOKEN: figma-bot-token\n",
  );
  writeProfile(h.factoryHome, "cto");
  // The profile carries the kit; FIGMA_TOKEN is the kit's, not the profile's own.
  writeProfile(h.factoryHome, "designer", "kits: [design]\n");
  const cto = await startCto(h, driver, []);
  const { child } = await spawnDesigner(h, driver, cto);

  expect(child.spec.env.FIGMA_TOKEN === FIGMA).toBe(true);
  expect(cto.spec.env.FIGMA_TOKEN).toBeUndefined();
  expect(child.spec.env.EVERYONE_TOKEN === EVERYONE).toBe(true);
  expect(cto.spec.env.EVERYONE_TOKEN === EVERYONE).toBe(true);
});

test("kit projects stay with the spawner: kit design lists acme-web; the CTO holds acme-api only; the child gets acme-api, and the note names acme-web", async () => {
  const driver = new FakeDriver();
  t = await makeTestApp({ harnesses: { claude: { driver } } });
  const h = t;
  await seedTestUser(h.db, "or");
  // A kit may list only projects that exist.
  for (const name of ["acme-web", "acme-api"])
    await h.app.projects.create({
      name,
      hostPath: realpathSync(mkdtempSync(path.join(tmpdir(), `of-${name}-`))),
    });
  writeKit(h.factoryHome, "design", "description: Design.\nprojects: [acme-web]\n");
  writeProfile(h.factoryHome, "cto");
  writeProfile(h.factoryHome, "designer", "kits: [design]\n");
  const cto = await startCto(h, driver, ["acme-api"]);
  const { out, child } = await spawnDesigner(h, driver, cto);

  expect(out.note).toBe("Not passed on, because you don't hold them: projects acme-web.");
  const childRow = await agentRowOf(h.app, out.handle);
  if (!childRow) throw new Error("no child row");
  expect(child.spec.env.GIT_AUTHOR_NAME).toBe(out.handle);
  // The child's workdir links the projects it was granted: the spawner's only.
  expect(readdirSync(path.join(agentWorkdir(h.factoryHome, childRow.ref), "projects"))).toEqual([
    "acme-api",
  ]);
  const ctoRow = await agentRowOf(h.app, "cto");
  expect(
    readdirSync(path.join(agentWorkdir(h.factoryHome, ctoRow?.ref ?? ""), "projects")),
  ).toEqual(["acme-api"]);
});
