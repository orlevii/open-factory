import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { AgentRecord } from "../principals/principal-store.ts";
import { KeyedMutex } from "../workspace/lock.ts";
import { ConfigResolver, effectiveHash } from "./config-resolver.ts";
import { AgentConfigStore } from "./config-store.ts";
import { AgentStartError } from "./errors.ts";
import type { RunDefaults } from "./run-settings.ts";

let home: string;
let store: AgentConfigStore;
let defaults: RunDefaults;

const library = {
  resolveSkill: async (name: string) =>
    name === "tdd"
      ? { ok: true as const, name, dir: "/x/tdd", ref: "github:abc" }
      : { ok: false as const, reason: "not_added" as const },
};
const resolver = () => new ConfigResolver({ configs: store, library, runDefaults: () => defaults });
const rec = (ref: string, over: Partial<AgentRecord> = {}) =>
  ({ id: ref, ref, handle: ref, kind: "persistent", ...over }) as AgentRecord;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "cfg-res-"));
  store = new AgentConfigStore({ factoryHome: home, lock: new KeyedMutex() });
  defaults = { image: "img:1", warmWindowMinutes: 70, model: "opus", credential: "team" };
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe("ConfigResolver.effective", () => {
  test("an agent with no model gets the factory default, and a change reaches the next effective", async () => {
    await store.create("ana", { "agent.yaml": "runtime: docker\n" });
    const e = await resolver().effective(rec("ana"));
    expect(e.config).toMatchObject({
      model: "opus",
      image: "img:1",
      warmWindowMinutes: 70,
      credential: "team",
    });
    expect(e.sources.model).toBe("factory");
    expect(e.doc.yaml).toMatchObject({ model: "opus", image: "img:1", warm_window_minutes: 70 });
    defaults = { ...defaults, model: "sonnet" };
    expect((await resolver().effective(rec("ana"))).config.model).toBe("sonnet");
  });

  test("an agent's own key wins and is sourced agent", async () => {
    await store.create("ana", { "agent.yaml": "runtime: docker\nmodel: haiku\n" });
    const e = await resolver().effective(rec("ana"));
    expect(e.config.model).toBe("haiku");
    expect(e.sources.model).toBe("agent");
  });

  test("an invalid agent.yaml throws the invalid-config message", async () => {
    await store.create("ana", { "agent.yaml": "runtime: [x" });
    const err = await resolver()
      .effective(rec("ana"))
      .catch((e) => e);
    expect(err).toBeInstanceOf(AgentStartError);
    expect(err.message).toBe("The configuration of @ana is invalid. Fix it in Configure.");
    expect(err.fix).toBe("config");
  });

  test.each(["LD_PRELOAD", "OPEN_FACTORY_URL", "ANTHROPIC_API_KEY", "PATH"])(
    "a hand-edited yaml env naming %s throws the invalid-config message",
    async (name) => {
      await store.create("ana", { "agent.yaml": `runtime: local\nenv:\n  ${name}: x\n` });
      const err = await resolver()
        .effective(rec("ana"))
        .catch((e) => e);
      expect(err).toBeInstanceOf(AgentStartError);
      expect(err.message).toBe("The configuration of @ana is invalid. Fix it in Configure.");
      expect(err.fix).toBe("config");
    },
  );

  test("a spawned agent takes its spawner's credential and projects", async () => {
    await store.create("boss", {
      "agent.yaml": "runtime: docker\ncredential: boss-cred\nprojects: [p1]\n",
    });
    await store.create("kid", {
      "agent.yaml": "runtime: docker\ncredential: own\nprojects: [p2]\n",
    });
    const boss = rec("boss");
    const e = await resolver().effective(rec("kid", { kind: "ephemeral" }), boss);
    expect(e.config.credential).toBe("boss-cred");
    expect(e.config.projects).toEqual(["p1"]);
  });

  test.each(["LD_PRELOAD", "OPEN_FACTORY_URL", "ANTHROPIC_API_KEY", "PATH"])(
    "a hand-edited secrets: entry naming %s throws the invalid-config message",
    async (name) => {
      await store.create("ana", { "agent.yaml": `runtime: local\nsecrets:\n  ${name}: gh-work\n` });
      const err = await resolver()
        .effective(rec("ana"))
        .catch((e) => e);
      expect(err).toBeInstanceOf(AgentStartError);
      expect(err.message).toBe("The configuration of @ana is invalid. Fix it in Configure.");
      expect(err.fix).toBe("config");
    },
  );

  test("a hand-kept secrets: list (the old shape) throws the invalid-config message", async () => {
    await store.create("ana", { "agent.yaml": "runtime: local\nsecrets: [GH_TOKEN]\n" });
    const err = await resolver()
      .effective(rec("ana"))
      .catch((e) => e);
    expect(err).toBeInstanceOf(AgentStartError);
    expect(err.message).toBe("The configuration of @ana is invalid. Fix it in Configure.");
  });

  test("a spawned agent's secrets are its own map, never its spawner's", async () => {
    await store.create("boss", {
      "agent.yaml": "runtime: docker\ncredential: boss-cred\nsecrets:\n  BOSS_ONLY: boss-key\n",
    });
    await store.create("kid", {
      "agent.yaml": "runtime: docker\nsecrets:\n  GH_TOKEN: gh-work\n  GITHUB_TOKEN: gh-work\n",
    });
    const e = await resolver().effective(rec("kid", { kind: "ephemeral" }), rec("boss"));
    expect(e.config.secrets).toEqual({ GH_TOKEN: "gh-work", GITHUB_TOKEN: "gh-work" });
  });

  test("an ephemeral agent without a spawner throws and never uses its own yaml", async () => {
    await store.create("kid", {
      "agent.yaml": "runtime: docker\ncredential: own\nprojects: [p2]\n",
    });
    await expect(resolver().effective(rec("kid", { kind: "ephemeral" }))).rejects.toBeInstanceOf(
      AgentStartError,
    );
  });

  test("an ephemeral spawner without its own spawner throws", async () => {
    await store.create("boss", { "agent.yaml": "runtime: docker\ncredential: boss-cred\n" });
    await store.create("kid", { "agent.yaml": "runtime: docker\n" });
    await expect(
      resolver().effective(rec("kid", { kind: "ephemeral" }), rec("boss", { kind: "ephemeral" })),
    ).rejects.toBeInstanceOf(AgentStartError);
  });

  test("doc.yaml carries no undefined-valued keys", async () => {
    await store.create("ana", { "agent.yaml": "runtime: docker\n" });
    const e = await resolver().effective(rec("ana"));
    expect(Object.values(e.doc.yaml)).not.toContain(undefined);
    expect(Object.values(e.config)).not.toContain(undefined);
  });

  test("no credential anywhere throws the no-credential message", async () => {
    defaults = { image: "img:1", warmWindowMinutes: 70 };
    await store.create("ana", { "agent.yaml": "runtime: docker\n" });
    await expect(resolver().effective(rec("ana"))).rejects.toMatchObject({
      message: "No credential: set a default credential in Settings → Factory.",
      fix: "config",
    });
  });

  test("library and skillsOf read doc.yaml.skills; effectiveHash changes with persona", async () => {
    await store.create("ana", {
      "agent.yaml": "runtime: docker\nskills: [tdd, nope]\n",
      "AGENTS.md": "a",
    });
    const r = resolver();
    const e = await r.effective(rec("ana"));
    expect(e.library.skills).toEqual({ tdd: "github:abc", nope: "missing" });
    expect(await r.skillsOf(rec("ana"), undefined)).toEqual(["tdd", "nope"]);
    expect(await r.skillsOf(rec("ana"), e)).toEqual(["tdd", "nope"]);
    expect(effectiveHash(e)).toBe(effectiveHash(await r.effective(rec("ana"))));
    expect(effectiveHash({ ...e, persona: "b" })).not.toBe(effectiveHash(e));
  });

  test("effectiveHash ignores a default written out; a real change still moves it", async () => {
    await store.create("ana", { "agent.yaml": "runtime: docker\n" });
    await store.create("bo", {
      "agent.yaml": "runtime: docker\npermission_mode: auto\nprojects: []\nmodel: opus\n",
    });
    await store.create("cy", { "agent.yaml": "runtime: docker\npermission_mode: bypass\n" });
    const r = resolver();
    const ana = effectiveHash(await r.effective(rec("ana")));
    expect(effectiveHash(await r.effective(rec("bo")))).toBe(ana);
    expect(effectiveHash(await r.effective(rec("cy")))).not.toBe(ana);
  });
});
