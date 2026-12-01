import {
  AGENT_CONFIG_FILES,
  type AgentConfigFile,
  type AgentConfigResponse,
  ApiError,
  type CapabilityView,
  type ProfileIssue,
  type PutAgentConfigBody,
  type PutAgentConfigResponse,
  profileIssueSchema,
} from "@open-factory/shared";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { z } from "zod";
import { agentConfigQueryOptions, cacheSavedAgentConfig, saveAgentConfigMutation } from "./api";
import { writeYamlRecord } from "./yaml-record";

type Rec = Record<string, unknown>;
type FileState = { content: string; hash: string | null };
/** One edited file: its text, and the file as it was read when the edit started (what a save is checked against). */
type FileEdit = { content: string; base: FileState };
type FileEdits = Partial<Record<AgentConfigFile, FileEdit>>;

const NO_EDITS: FileEdits = {};
const issuesBody = z.object({ issues: z.array(profileIssueSchema) });
const read = (files: AgentConfigResponse["files"], f: AgentConfigFile): FileState => ({
  content: files[f].content ?? "",
  hash: files[f].hash,
});

/**
 * A config draft as the form reads it (spec §13.3): the files as edited, what the page shows beside them, the edits,
 * and the save. `R` is what a save resolves to: the agent's PUT response, or a profile's.
 */
export type ConfigDraft<R = unknown> = {
  state: {
    /** Every file's text as edited: the loaded text where unedited, "" for an absent file. */
    files: Record<AgentConfigFile, string>;
    dirty: ReadonlySet<AgentConfigFile>;
    /** The last refused save's issues while there is one, else the loaded files' issues. */
    issues: readonly ProfileIssue[];
    effective: AgentConfigResponse["effective"];
    status: AgentConfigResponse["status"];
    /** The change lines behind the status ("What changed"); empty without one. */
    changes: AgentConfigResponse["changes"];
    /** The bundled skills' names (`config/skills/`): read-only rows, edited on the host, never here. */
    bundledSkills: AgentConfigResponse["bundledSkills"];
    /**
     * The saved effective capabilities with their sources (spec §7.2): the kits in layer order, and per key the winner
     * and what it overrides. Null where there is none (a kit's own form, files that don't parse).
     */
    capabilities: CapabilityView | null;
  };
  actions: {
    setFile: (file: AgentConfigFile, next: (prev: string) => string) => void;
    /** Edits agent.yaml as a record; a no-op while the file doesn't parse as a mapping. */
    setYaml: (update: (prev: Rec) => Rec) => void;
    discard: () => void;
    /**
     * Sends the dirty files with the hashes they were read at. Resolves to the response, or null when nothing was
     * sent, the files changed since they were read (`meta.stale`) or the server refused them (`state.issues`).
     * Throws any other error.
     */
    save: () => Promise<R | null>;
    /**
     * After a stale save: fetches the files as they are now and drops the edits (nothing is merged, spec §8.3). A
     * failed fetch rejects and keeps the edits.
     */
    reload: () => Promise<void>;
  };
  meta: { saving: boolean; stale: boolean };
};
export type AgentConfigDraft = ConfigDraft<PutAgentConfigResponse>;

/**
 * The Configure page's draft of an agent's config files (spec §8.3, §13.3), shared by the form and the raw tabs. Each
 * edited file keeps the hash it was read at, so a refetch while editing never moves what a save is checked against;
 * display state is derived in render. The page renders it once the GET is in the cache (the route loader puts it there).
 */
export function useAgentConfigDraft(ref: string): AgentConfigDraft {
  const qc = useQueryClient();
  const { data, refetch } = useSuspenseQuery(agentConfigQueryOptions(ref));
  const { mutateAsync, isPending } = useMutation(saveAgentConfigMutation(ref));
  const [edits, setEdits] = useState<FileEdits>(NO_EDITS);
  const [stale, setStale] = useState(false);
  const [refused, setRefused] = useState<readonly ProfileIssue[] | null>(null);
  const loaded = data.files;

  const files = useMemo(
    () =>
      Object.fromEntries(
        AGENT_CONFIG_FILES.map((f) => [f, edits[f]?.content ?? read(loaded, f).content]),
      ) as Record<AgentConfigFile, string>,
    [edits, loaded],
  );
  // An edit back to the text it started from is dropped (setFile), so every kept edit is a change.
  const dirty = useMemo(
    () => new Set(AGENT_CONFIG_FILES.filter((f) => edits[f] !== undefined)),
    [edits],
  );

  const setFile = useCallback(
    (file: AgentConfigFile, next: (prev: string) => string) =>
      setEdits((prev) => {
        const base = prev[file]?.base ?? read(loaded, file);
        const content = next(prev[file]?.content ?? base.content);
        const { [file]: _was, ...rest } = prev;
        return content === base.content ? rest : { ...rest, [file]: { content, base } };
      }),
    [loaded],
  );

  const setYaml = useCallback(
    (update: (prev: Rec) => Rec) => setFile("agent.yaml", (text) => writeYamlRecord(text, update)),
    [setFile],
  );

  const settle = useCallback(() => {
    setEdits(NO_EDITS);
    setStale(false);
    setRefused(null);
  }, []);

  const save = useCallback(async () => {
    const changes: PutAgentConfigBody["changes"] = {};
    for (const f of AGENT_CONFIG_FILES) {
      const e = edits[f];
      if (e) changes[f] = { content: e.content, baseHash: e.base.hash };
    }
    if (Object.keys(changes).length === 0) return null;
    try {
      const r = await mutateAsync({ changes });
      // Same tick: the saved files land in the cache as the edits that were sent leave the draft. An edit made while
      // the save was in flight stays: on a sent file it is based on the file as saved (its new hash), so the next save
      // isn't stale; on a file the save didn't send it keeps the base it was edited against.
      cacheSavedAgentConfig(qc, ref, r);
      setEdits((prev) => {
        const out: FileEdits = {};
        for (const f of AGENT_CONFIG_FILES) {
          const e = prev[f];
          if (!e) continue;
          const sent = changes[f];
          // A file this save didn't send keeps its base: a host change to it since must still refuse as stale.
          if (!sent) {
            out[f] = e;
            continue;
          }
          if (e.content === sent.content) continue;
          const base = read(r.files, f);
          if (e.content !== base.content) out[f] = { content: e.content, base };
        }
        return out;
      });
      setStale(false);
      setRefused(null);
      return r;
    } catch (e) {
      if (e instanceof ApiError && e.code === "config_stale") {
        setStale(true);
        return null;
      }
      const body =
        e instanceof ApiError && e.code === "config_invalid" ? issuesBody.safeParse(e.body) : null;
      if (body?.success) {
        setRefused(body.data.issues);
        return null;
      }
      throw e;
    }
  }, [edits, mutateAsync, qc, ref]);

  const reload = useCallback(async () => {
    // A failed fetch keeps the edits: dropping them against stale files would lose them for nothing.
    await refetch({ throwOnError: true });
    settle();
  }, [refetch, settle]);

  const actions = useMemo(
    () => ({ setFile, setYaml, discard: settle, save, reload }),
    [setFile, setYaml, settle, save, reload],
  );

  return {
    state: {
      files,
      dirty,
      issues: refused ?? data.issues,
      effective: data.effective,
      status: data.status,
      changes: data.changes,
      bundledSkills: data.bundledSkills,
      capabilities: data.capabilities,
    },
    actions,
    meta: { saving: isPending, stale },
  };
}
