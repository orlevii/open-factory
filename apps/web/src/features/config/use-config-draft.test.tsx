import { readFileSync } from "node:fs";
import path from "node:path";
import type { AgentConfigResponse } from "@open-factory/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { json, mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { agentConfigQueryOptions } from "./api";
import { useAgentConfigDraft, useConfigDraft } from "./use-config-draft";

type V = Record<string, unknown>;
const v1 = { value: { template: { model: "opus" } } as V, version: "v1" };

function setup(initial = v1) {
  return renderHook(({ loaded }) => useConfigDraft<V>(loaded), {
    initialProps: { loaded: initial },
  });
}

test("clean: the draft is the loaded value, not dirty, no drift", () => {
  const { result } = setup();
  expect(result.current.draft).toBe(v1.value);
  expect(result.current.dirty).toBe(false);
  expect(result.current.drift).toBe(false);
  expect(result.current.conflicts).toEqual([]);
});

test("the first edit snapshots the base; a refetch then shows drift, and the draft is kept", () => {
  const { result, rerender } = setup();
  act(() => result.current.setDraft((d) => ({ ...d, settings: { theme: "dark" } })));
  expect(result.current.dirty).toBe(true);
  expect(result.current.draft).toEqual({
    template: { model: "opus" },
    settings: { theme: "dark" },
  });
  rerender({ loaded: { value: { template: { model: "sonnet" } }, version: "v2" } });
  expect(result.current.drift).toBe(true);
  expect(result.current.draft).toEqual({
    template: { model: "opus" },
    settings: { theme: "dark" },
  });
});

test("a refetch while clean follows the loaded value", () => {
  const { result, rerender } = setup();
  const v2 = { value: { template: { model: "sonnet" } }, version: "v2" };
  rerender({ loaded: v2 });
  expect(result.current.draft).toBe(v2.value);
  expect(result.current.drift).toBe(false);
});

test("rebase re-applies my edits over the loaded value, reports conflicts, and stays unsaved", () => {
  const { result, rerender } = setup();
  act(() => result.current.setDraft(() => ({ template: { model: "haiku" }, settings: { a: 1 } })));
  rerender({
    loaded: { value: { template: { model: "sonnet" }, mcp: { mcpServers: {} } }, version: "v2" },
  });
  act(() => result.current.rebase());
  expect(result.current.draft).toEqual({
    template: { model: "haiku" },
    mcp: { mcpServers: {} },
    settings: { a: 1 },
  });
  expect(result.current.conflicts).toEqual(["template.model"]);
  expect(result.current.drift).toBe(false);
  expect(result.current.dirty).toBe(true);
});

test("rebase onto a version fetched in the same handler, before it renders, lands without drift", () => {
  const { result, rerender } = setup();
  act(() => result.current.setDraft((d) => ({ ...d, settings: { a: 1 } })));
  expect(result.current.baseVersion).toBe("v1");
  const v2 = { value: { template: { model: "sonnet" } } as V, version: "v2" };
  act(() => result.current.rebase(v2));
  rerender({ loaded: v2 });
  expect(result.current.drift).toBe(false);
  expect(result.current.baseVersion).toBe("v2");
  expect(result.current.draft).toEqual({ template: { model: "sonnet" }, settings: { a: 1 } });
  expect(result.current.conflicts).toEqual([]);
});

test("baseVersion is what the edits started from, or the loaded version while clean", () => {
  const { result, rerender } = setup();
  act(() => result.current.setDraft(() => ({})));
  rerender({ loaded: { value: {}, version: "v2" } });
  expect(result.current.baseVersion).toBe("v1");
  act(() => result.current.discard());
  expect(result.current.baseVersion).toBe("v2");
});

test("discard goes back to the loaded value; undo restores the edits until the next edit", () => {
  const { result } = setup();
  act(() => result.current.setDraft(() => ({ template: { model: "haiku" } })));
  act(() => result.current.discard());
  expect(result.current.dirty).toBe(false);
  expect(result.current.draft).toBe(v1.value);
  act(() => result.current.undoDiscard());
  expect(result.current.draft).toEqual({ template: { model: "haiku" } });
  act(() => result.current.discard());
  act(() => result.current.setDraft(() => ({ template: { model: "x" } })));
  act(() => result.current.undoDiscard());
  expect(result.current.draft).toEqual({ template: { model: "x" } });
});

test("a second discard while clean keeps Undo", () => {
  const { result } = setup();
  act(() => result.current.setDraft(() => ({ template: { model: "haiku" } })));
  act(() => result.current.discard());
  act(() => result.current.discard());
  act(() => result.current.undoDiscard());
  expect(result.current.draft).toEqual({ template: { model: "haiku" } });
});

test("touch (an edit that didn't reach the draft) ends Undo", () => {
  const { result } = setup();
  act(() => result.current.setDraft(() => ({ template: { model: "haiku" } })));
  act(() => result.current.discard());
  act(() => result.current.touch());
  act(() => result.current.undoDiscard());
  expect(result.current.dirty).toBe(false);
});

test("reset (after a save) clears the edits without offering undo", () => {
  const { result } = setup();
  act(() => result.current.setDraft(() => ({})));
  act(() => result.current.reset());
  expect(result.current.dirty).toBe(false);
  act(() => result.current.undoDiscard());
  expect(result.current.dirty).toBe(false);
});

test("setDraft is stable while the loaded value is", () => {
  const { result, rerender } = setup();
  const first = result.current.setDraft;
  act(() => result.current.setDraft((d) => ({ ...d, x: 1 })));
  rerender({ loaded: v1 });
  expect(result.current.setDraft).toBe(first);
});

test("the hooks hold no effect", () => {
  const src = readFileSync(path.join(import.meta.dirname, "use-config-draft.ts"), "utf8");
  expect(src).not.toMatch(/use(Layout)?Effect/);
});

// --- useAgentConfigDraft: the agent's config files, saved together with the hashes they were read at ---

const ANA = refFor("ana");
const URL = `/api/agents/${ANA}/config`;
const YAML = "# picked by Or\nruntime: docker\nmodel: opus # keep\n";
const loaded = (over: Partial<AgentConfigResponse> = {}): AgentConfigResponse => ({
  files: {
    "agent.yaml": { content: YAML, hash: "y1" },
    "AGENTS.md": { content: "# Role\n", hash: "a1" },
    "settings.json": { content: null, hash: null },
    "mcp.json": { content: '{ "mcpServers": {} }\n', hash: "m1" },
  },
  issues: [],
  effective: null,
  status: null,
  changes: [],
  bundledSkills: [],
  ...over,
});

afterEach(() => vi.unstubAllGlobals());

function setupAgent(data = loaded()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // The page renders the draft once the GET is in the cache (the route loader puts it there).
  qc.setQueryData(agentConfigQueryOptions(ANA).queryKey, data);
  // No refetch on mount: each test says when the GET runs (a save, a reload).
  qc.setQueryDefaults(agentConfigQueryOptions(ANA).queryKey, { refetchOnMount: false });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return { qc, ...renderHook(() => useAgentConfigDraft(ANA), { wrapper }) };
}

test("clean: the files are the loaded contents (an absent file is empty), nothing dirty", () => {
  mockApi({ [`GET ${URL}`]: () => json(loaded()) });
  const { result } = setupAgent(loaded({ status: "next_start" }));
  expect(result.current.state.files).toEqual({
    "agent.yaml": YAML,
    "AGENTS.md": "# Role\n",
    "settings.json": "",
    "mcp.json": '{ "mcpServers": {} }\n',
  });
  expect([...result.current.state.dirty]).toEqual([]);
  expect(result.current.state.status).toBe("next_start");
  expect(result.current.meta).toEqual({ saving: false, stale: false });
});

test("setFile marks a file dirty; editing it back to the loaded text makes it clean", () => {
  mockApi({});
  const { result } = setupAgent();
  act(() => result.current.actions.setFile("AGENTS.md", (prev) => `${prev}More.\n`));
  expect(result.current.state.files["AGENTS.md"]).toBe("# Role\nMore.\n");
  expect([...result.current.state.dirty]).toEqual(["AGENTS.md"]);
  act(() => result.current.actions.setFile("AGENTS.md", () => "# Role\n"));
  expect([...result.current.state.dirty]).toEqual([]);
});

test("setYaml edits agent.yaml as a record, keeping comments and the keys it didn't change", () => {
  mockApi({});
  const { result } = setupAgent();
  act(() =>
    result.current.actions.setYaml((y) => {
      expect(y).toEqual({ runtime: "docker", model: "opus" });
      return { ...y, env: { LOG_LEVEL: "debug" } };
    }),
  );
  expect(result.current.state.files["agent.yaml"]).toBe(
    "# picked by Or\nruntime: docker\nmodel: opus # keep\nenv:\n  LOG_LEVEL: debug\n",
  );
  act(() => result.current.actions.setYaml(({ model: _m, ...rest }) => rest));
  expect(result.current.state.files["agent.yaml"]).not.toMatch(/model/);
  expect(result.current.state.files["agent.yaml"]).toMatch(/^# picked by Or\nruntime: docker\n/);
});

test("save sends only the dirty files, each with the hash it was loaded at", async () => {
  let server = loaded();
  const api = mockApi({
    [`PUT ${URL}`]: (body) => {
      const c = (body as { changes: Record<string, { content: string }> }).changes;
      server = {
        ...server,
        files: {
          ...server.files,
          "AGENTS.md": { content: c["AGENTS.md"]?.content ?? null, hash: "a2" },
          "settings.json": { content: c["settings.json"]?.content ?? null, hash: "s2" },
        },
      };
      return json({ files: server.files, changes: ["persona"], restartChecked: true });
    },
    [`GET ${URL}`]: () => json(server),
  });
  const { result } = setupAgent();
  act(() => {
    result.current.actions.setFile("AGENTS.md", () => "# Role 2\n");
    result.current.actions.setFile("settings.json", () => '{ "a": 1 }\n');
  });
  let r: unknown;
  await act(async () => {
    r = await result.current.actions.save();
  });
  expect(api.calls.find((c) => c.method === "PUT")?.body).toEqual({
    changes: {
      "AGENTS.md": { content: "# Role 2\n", baseHash: "a1" },
      "settings.json": { content: '{ "a": 1 }\n', baseHash: null },
    },
  });
  expect(r).toMatchObject({ changes: ["persona"], restartChecked: true });
  expect([...result.current.state.dirty]).toEqual([]);
  expect(result.current.state.files["AGENTS.md"]).toBe("# Role 2\n");
});

test("a refetch while editing keeps the hash the edit started from, so the save is checked against it", async () => {
  const api = mockApi({
    [`PUT ${URL}`]: () => json({ error: { code: "config_stale", message: "stale" } }, 409),
  });
  const { result, qc } = setupAgent();
  act(() => result.current.actions.setFile("AGENTS.md", () => "mine\n"));
  act(() => {
    const next = loaded();
    next.files["AGENTS.md"] = { content: "theirs\n", hash: "a9" };
    qc.setQueryData(agentConfigQueryOptions(ANA).queryKey, next);
  });
  expect(result.current.state.files["AGENTS.md"]).toBe("mine\n");
  await act(async () => {
    await result.current.actions.save();
  });
  expect(api.calls.find((c) => c.method === "PUT")?.body).toEqual({
    changes: { "AGENTS.md": { content: "mine\n", baseHash: "a1" } },
  });
});

test("a 409 sets stale and keeps the draft; reload drops the edits and shows the files as they are now", async () => {
  const now = loaded();
  now.files["AGENTS.md"] = { content: "theirs\n", hash: "a9" };
  mockApi({
    [`PUT ${URL}`]: () => json({ error: { code: "config_stale", message: "stale" } }, 409),
    [`GET ${URL}`]: () => json(now),
  });
  const { result } = setupAgent();
  act(() => result.current.actions.setFile("AGENTS.md", () => "mine\n"));
  await act(async () => {
    expect(await result.current.actions.save()).toBeNull();
  });
  expect(result.current.meta.stale).toBe(true);
  expect(result.current.state.files["AGENTS.md"]).toBe("mine\n");
  await act(async () => {
    await result.current.actions.reload();
  });
  expect(result.current.meta.stale).toBe(false);
  expect(result.current.state.files["AGENTS.md"]).toBe("theirs\n");
  expect([...result.current.state.dirty]).toEqual([]);
});

test("a 400 puts the save's issues in state, for the fields; the next save that passes clears them", async () => {
  const issue = { severity: "error", file: "agent.yaml", path: "model", message: "Unknown model." };
  const api = mockApi({
    [`PUT ${URL}`]: () =>
      json({ error: { code: "config_invalid", message: "bad", issues: [issue] } }, 400),
    [`GET ${URL}`]: () => json(loaded()),
  });
  const { result } = setupAgent();
  act(() => result.current.actions.setYaml((y) => ({ ...y, model: "nope" })));
  await act(async () => {
    expect(await result.current.actions.save()).toBeNull();
  });
  expect(result.current.state.issues).toEqual([issue]);
  expect(result.current.meta.stale).toBe(false);
  expect([...result.current.state.dirty]).toEqual(["agent.yaml"]);
  api.on(`PUT ${URL}`, () => json({ files: loaded().files, changes: [], restartChecked: false }));
  await act(async () => {
    await result.current.actions.save();
  });
  expect(result.current.state.issues).toEqual([]);
});

test("any other save error is thrown to the page", async () => {
  mockApi({ [`PUT ${URL}`]: () => json({ error: { code: "boom", message: "Boom" } }, 500) });
  const { result } = setupAgent();
  act(() => result.current.actions.setFile("AGENTS.md", () => "x\n"));
  await act(async () => {
    await expect(result.current.actions.save()).rejects.toMatchObject({ code: "boom" });
  });
  expect([...result.current.state.dirty]).toEqual(["AGENTS.md"]);
});

test("discard restores the loaded files and clears stale", async () => {
  mockApi({
    [`PUT ${URL}`]: () => json({ error: { code: "config_stale", message: "stale" } }, 409),
  });
  const { result } = setupAgent();
  act(() => result.current.actions.setYaml((y) => ({ ...y, model: "haiku" })));
  await act(async () => {
    await result.current.actions.save();
  });
  act(() => result.current.actions.discard());
  expect(result.current.state.files["agent.yaml"]).toBe(YAML);
  expect([...result.current.state.dirty]).toEqual([]);
  expect(result.current.meta.stale).toBe(false);
});

test("saving reports while the PUT is in flight; a save with nothing dirty sends nothing", async () => {
  let release!: () => void;
  const api = mockApi({
    [`PUT ${URL}`]: () =>
      new Promise((res) => {
        release = () => res(json({ files: loaded().files, changes: [], restartChecked: false }));
      }),
    [`GET ${URL}`]: () => json(loaded()),
  });
  const { result } = setupAgent();
  await act(async () => {
    expect(await result.current.actions.save()).toBeNull();
  });
  expect(api.calls).toEqual([]);
  act(() => result.current.actions.setFile("AGENTS.md", () => "x\n"));
  let done!: Promise<unknown>;
  act(() => {
    done = result.current.actions.save();
  });
  await waitFor(() => expect(result.current.meta.saving).toBe(true));
  await act(async () => {
    release();
    await done;
  });
  expect(result.current.meta.saving).toBe(false);
});
