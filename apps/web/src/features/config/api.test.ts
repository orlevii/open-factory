import type { AgentConfigResponse, PutAgentConfigResponse } from "@open-factory/shared";
import { QueryClient } from "@tanstack/react-query";
import { expect, test } from "vitest";
import { refFor } from "@/test/refs";
import {
  agentConfigQueryOptions,
  cacheSavedAgentConfig,
  saveAgentConfigMutation,
  templateConfigQueryOptions,
} from "./api";

const absent = { content: null, hash: null };

test("config queries are keyed per agent and template and never served stale", () => {
  expect(agentConfigQueryOptions(refFor("ana")).queryKey).toEqual(["agent-config", refFor("ana")]);
  expect(templateConfigQueryOptions("dev").queryKey).toEqual(["template-config", "dev"]);
  expect(agentConfigQueryOptions(refFor("ana")).staleTime).toBe(0);
  expect(templateConfigQueryOptions("dev").staleTime).toBe(0);
  expect(saveAgentConfigMutation(refFor("ana")).mutationKey).toEqual([
    "agent-config",
    refFor("ana"),
    "save",
  ]);
});

test("a saved config writes the files into the cached GET and marks it for a refetch", () => {
  const qc = new QueryClient();
  const key = agentConfigQueryOptions(refFor("ana")).queryKey;
  const before: AgentConfigResponse = {
    files: {
      "agent.yaml": { content: "runtime: docker\n", hash: "h1" },
      "AGENTS.md": absent,
      "settings.json": absent,
      "mcp.json": absent,
    },
    issues: [],
    effective: null,
    status: null,
    changes: [],
    bundledSkills: [],
  };
  qc.setQueryData(key, before);
  const r: PutAgentConfigResponse = {
    files: {
      ...before.files,
      "agent.yaml": { content: "runtime: docker\nmodel: opus\n", hash: "h2" },
    },
    changes: ["model: → opus"],
    restartChecked: true,
  };
  cacheSavedAgentConfig(qc, refFor("ana"), r);
  expect(qc.getQueryData(key)).toEqual({ ...before, files: r.files });
  // effective and status come only from the GET: the cached one is stale until it refetches.
  expect(qc.getQueryState(key)?.isInvalidated).toBe(true);
});
